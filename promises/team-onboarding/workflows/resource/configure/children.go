package main

// Team onboarding composes the other Promises: once the approval PR is merged
// the pipeline creates one request per resource, each for the Promise that owns
// it. The children are ordinary requests (NamespaceRequest, ResourceGroupRequest,
// KeyVaultRequest, StorageAccountRequest): they get their own pipelines, names,
// ownership claims and status, and one approval covers all of them.

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

const (
	requestNamespace  = "kratix-workloads"
	ownerAnnotation   = "teknologi.io/request-owner"
	businessUnitLabel = "teknologi.io/business-unit"
	createdByKey      = "teknologi.io/created-by"
	kratixAPIVersion  = "marketplace.kratix.io/v1alpha1"
)

var resourceGroupPattern = regexp.MustCompile(`^teknologi-eur1-(dev|tst|acc|prd)-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)-rg$`)

// resourceGroupFor returns the Azure resource group the team's Key Vault and
// Storage Account use: the existing one that was chosen, the new one named
// after the team, or "" when neither resource needs one.
func resourceGroupFor(req Request) string {
	r := req.Spec.Resources
	switch {
	case r.ExistingResourceGroup != "":
		return r.ExistingResourceGroup
	case r.ResourceGroup:
		return fmt.Sprintf("teknologi-eur1-%s-%s-rg", req.Spec.Environment, req.Spec.AppName)
	}
	return ""
}

// validateResources is the rule set of the CRD (x-kubernetes-validations),
// repeated here because the approval file and the PR are made from the same
// data and must never describe something the CRD would refuse.
func validateResources(req Request) error {
	r := req.Spec.Resources
	if !r.Namespace {
		return fmt.Errorf("resources.namespace must be true: every team gets a namespace")
	}
	if r.ResourceGroup && r.ExistingResourceGroup != "" {
		return fmt.Errorf("choose either resources.resourceGroup (a new group) or resources.existingResourceGroup, not both")
	}
	if (r.KeyVault || r.StorageAccount) && resourceGroupFor(req) == "" {
		return fmt.Errorf("a Key Vault or Storage Account needs a resource group: set resources.resourceGroup (new) or resources.existingResourceGroup")
	}
	if rg := resourceGroupFor(req); rg != "" {
		m := resourceGroupPattern.FindStringSubmatch(rg)
		if m == nil || (r.ResourceGroup && len(m[2]) > 40) { // the length limit is for a name we derive; an existing group is as it is
			return fmt.Errorf("resource group %q must look like teknologi-eur1-{environment}-{name}-rg", rg)
		}
		if r.ResourceGroup && m[1] != req.Spec.Environment {
			return fmt.Errorf("resource group %q does not match environment %s", rg, req.Spec.Environment)
		}
	}
	return nil
}

type child struct {
	Plural string
	Kind   string
	Name   string
	Spec   map[string]interface{}
}

func childName(req Request, suffix string) string {
	return fmt.Sprintf("%s-%s-%s", req.Spec.AppName, req.Spec.Environment, suffix)
}

// buildChildren lists the requests an approved onboarding creates, in the
// order they are created (the resource group first).
func buildChildren(req Request) ([]child, error) {
	if err := validateResources(req); err != nil {
		return nil, err
	}
	r := req.Spec.Resources
	rg := resourceGroupFor(req)
	var out []child
	if r.ResourceGroup {
		out = append(out, child{"resourcegrouprequests", "ResourceGroupRequest", childName(req, "rg"), map[string]interface{}{
			"name": req.Spec.AppName, "environment": req.Spec.Environment, "location": req.Spec.Location,
		}})
	}
	out = append(out, child{"namespacerequests", "NamespaceRequest", childName(req, "ns"), map[string]interface{}{
		"namespaceName": fmt.Sprintf("%s-%s", req.Spec.AppName, req.Spec.Environment),
		"environment":   req.Spec.Environment, "networkVisibility": "private",
	}})
	if r.KeyVault {
		out = append(out, child{"keyvaultrequests", "KeyVaultRequest", childName(req, "kv"), map[string]interface{}{
			"appName": req.Spec.AppName, "environment": req.Spec.Environment, "location": req.Spec.Location,
			"resourceGroupName": rg, "createResourceGroup": false,
		}})
	}
	if r.StorageAccount {
		out = append(out, child{"storageaccountrequests", "StorageAccountRequest", childName(req, "sa"), map[string]interface{}{
			"appName": req.Spec.AppName, "environment": req.Spec.Environment, "location": req.Spec.Location,
			"resourceGroupName": rg, "createResourceGroup": false,
		}})
	}
	return out, nil
}

// childObject is the request body for one child: owner and business unit of
// the onboarding request, and an ownerReference so deleting the onboarding
// request deletes what it created.
func childObject(req Request, c child) map[string]interface{} {
	labels := map[string]string{}
	if bu := req.Metadata.Labels[businessUnitLabel]; bu != "" {
		labels[businessUnitLabel] = bu
	} else if req.Spec.BusinessUnit != "" {
		labels[businessUnitLabel] = req.Spec.BusinessUnit
	}
	annotations := map[string]string{createdByKey: fmt.Sprintf("TeamOnboardingRequest/%s", req.Metadata.Name)}
	if owner := req.Metadata.Annotations[ownerAnnotation]; owner != "" {
		annotations[ownerAnnotation] = owner
	}
	return map[string]interface{}{
		"apiVersion": kratixAPIVersion,
		"kind":       c.Kind,
		"metadata": map[string]interface{}{
			"name": c.Name, "namespace": requestNamespace,
			"labels": labels, "annotations": annotations,
			"ownerReferences": []interface{}{map[string]interface{}{
				"apiVersion": kratixAPIVersion, "kind": "TeamOnboardingRequest",
				"name": req.Metadata.Name, "uid": req.Metadata.UID,
			}},
		},
		"spec": c.Spec,
	}
}

// kubeCreate posts body to path with the pipeline's service account.
type kubeCreate func(ctx context.Context, path string, body []byte) (int, []byte, error)

func childPath(plural string) string {
	return "/apis/marketplace.kratix.io/v1alpha1/namespaces/" + requestNamespace + "/" + plural
}

// createChildren creates every child. An existing one (HTTP 409, an earlier
// attempt or another run of the watcher) is fine; any other answer stops the
// pipeline and Kratix runs the watcher again. It returns the names created or
// already present.
func createChildren(ctx context.Context, req Request, create kubeCreate) ([]string, error) {
	children, err := buildChildren(req)
	if err != nil {
		return nil, err
	}
	var names []string
	for _, c := range children {
		body, err := json.Marshal(childObject(req, c))
		if err != nil {
			return names, err
		}
		status, resp, err := create(ctx, childPath(c.Plural), body)
		if err != nil {
			return names, fmt.Errorf("create %s %s: %w", c.Kind, c.Name, err)
		}
		switch status {
		case http.StatusCreated, http.StatusOK:
			log.Printf("Created %s %s", c.Kind, c.Name)
		case http.StatusConflict:
			log.Printf("%s %s exists already", c.Kind, c.Name)
		default:
			return names, fmt.Errorf("create %s %s: HTTP %d: %s", c.Kind, c.Name, status, strings.TrimSpace(string(resp)))
		}
		names = append(names, c.Kind+"/"+c.Name)
	}
	return names, nil
}

func inClusterCreate(ctx context.Context, path string, body []byte) (int, []byte, error) {
	token, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/token")
	if err != nil {
		return 0, nil, err
	}
	ca, err := os.ReadFile("/var/run/secrets/kubernetes.io/serviceaccount/ca.crt")
	if err != nil {
		return 0, nil, err
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(ca) {
		return 0, nil, fmt.Errorf("invalid Kubernetes CA")
	}
	host, port := os.Getenv("KUBERNETES_SERVICE_HOST"), os.Getenv("KUBERNETES_SERVICE_PORT")
	if host == "" || port == "" {
		return 0, nil, fmt.Errorf("Kubernetes service endpoint missing")
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://"+host+":"+port+path, strings.NewReader(string(body)))
	if err != nil {
		return 0, nil, err
	}
	httpReq.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(token)))
	httpReq.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}}}
	resp, err := client.Do(httpReq)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	return resp.StatusCode, respBody, err
}
