package main

// A request may ask for its resource group to be created (createResourceGroup:
// true). The pipeline then creates a ResourceGroupRequest for it, with the
// owner and business unit of the request, before it writes its own XR. The
// ResourceGroupRequest is not owned by the request: Key Vault and Storage
// Account can share one group, and deleting one of them must not delete it.
//
// This file is identical in the keyvault and storage-account pipelines (they
// are separate Go modules built from separate folders).

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

const (
	requestNamespace    = "kratix-workloads"
	ownerAnnotation     = "teknologi.io/request-owner"
	businessUnitLabel   = "teknologi.io/business-unit"
	createdByAnnotation = "teknologi.io/created-by"
)

var resourceGroupPattern = regexp.MustCompile(`^teknologi-eur1-(dev|tst|acc|prd)-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)-rg$`)

// parseResourceGroup splits teknologi-eur1-{env}-{name}-rg into env and name.
func parseResourceGroup(full string) (env, name string, err error) {
	m := resourceGroupPattern.FindStringSubmatch(full)
	if m == nil || len(m[2]) > 40 {
		return "", "", fmt.Errorf("resourceGroupName %q must look like teknologi-eur1-{environment}-{name}-rg (name: lowercase, hyphenated, at most 40 characters) when createResourceGroup is true", full)
	}
	return m[1], m[2], nil
}

// buildResourceGroupRequest is the ResourceGroupRequest a request creates for
// its resource group. The labels and annotations of the parent that identify
// the owner and the business unit are copied, so the group shows up for the
// same people; nothing else is.
func buildResourceGroupRequest(req Request) (map[string]interface{}, error) {
	env, name, err := parseResourceGroup(req.Spec.ResourceGroupName)
	if err != nil {
		return nil, err
	}
	if env != req.Spec.Environment {
		return nil, fmt.Errorf("resourceGroupName %q is for environment %s but the request is for %s", req.Spec.ResourceGroupName, env, req.Spec.Environment)
	}
	labels := map[string]string{}
	if bu := req.Metadata.Labels[businessUnitLabel]; bu != "" {
		labels[businessUnitLabel] = bu
	}
	annotations := map[string]string{
		createdByAnnotation: fmt.Sprintf("%s/%s", req.Kind, req.Metadata.Name),
	}
	if owner := req.Metadata.Annotations[ownerAnnotation]; owner != "" {
		annotations[ownerAnnotation] = owner
	}
	location := req.Spec.Location
	if location == "" {
		location = "westeurope"
	}
	return map[string]interface{}{
		"apiVersion": "marketplace.kratix.io/v1alpha1",
		"kind":       "ResourceGroupRequest",
		"metadata": map[string]interface{}{
			"name":        fmt.Sprintf("%s-%s-rg", name, env),
			"namespace":   requestNamespace,
			"labels":      labels,
			"annotations": annotations,
		},
		"spec": map[string]interface{}{
			"name":        name,
			"environment": env,
			"location":    location,
		},
	}, nil
}

// kubeCreate posts body to path with the pipeline's service account.
type kubeCreate func(ctx context.Context, path string, body []byte) (int, []byte, error)

const resourceGroupRequestsPath = "/apis/marketplace.kratix.io/v1alpha1/namespaces/" + requestNamespace + "/resourcegrouprequests"

// ensureResourceGroup creates the ResourceGroupRequest when the request asks
// for it. An existing one (another request created the same group first) is
// fine, but it must not belong to a different group: the name is derived from
// the group, so an existing object with that name is the same group.
func ensureResourceGroup(ctx context.Context, req Request, create kubeCreate) error {
	if !req.Spec.CreateResourceGroup {
		return nil
	}
	rg, err := buildResourceGroupRequest(req)
	if err != nil {
		return err
	}
	body, err := json.Marshal(rg)
	if err != nil {
		return err
	}
	status, resp, err := create(ctx, resourceGroupRequestsPath, body)
	if err != nil {
		return fmt.Errorf("create ResourceGroupRequest: %w", err)
	}
	switch status {
	case http.StatusCreated, http.StatusOK, http.StatusConflict: // 409: it exists already
		return nil
	default:
		return fmt.Errorf("create ResourceGroupRequest: HTTP %d: %s", status, strings.TrimSpace(string(resp)))
	}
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
