// The resource-group pipeline turns a ResourceGroupRequest into an XResourceGroup
// (Crossplane, workload cluster) named teknologi-eur1-{environment}-{name}-rg.
// The ownership gate that runs after it reserves azure-rg/<that name>, so two
// requests cannot claim the same group.
package main

import (
	"encoding/json"
	"fmt"
	"io/ioutil"
	"log"
	"os"
	"regexp"

	"gopkg.in/yaml.v2"
)

type Request struct {
	APIVersion string `yaml:"apiVersion"`
	Kind       string `yaml:"kind"`
	Metadata   struct {
		Name      string `yaml:"name"`
		Namespace string `yaml:"namespace"`
	} `yaml:"metadata"`
	Spec struct {
		Name        string `yaml:"name"`
		Environment string `yaml:"environment"`
		Location    string `yaml:"location"`
	} `yaml:"spec"`
}

const (
	namePrefix = "teknologi-eur1"
	// The short name is at most 40 characters, so the Azure name (90 allowed)
	// and the claims derived from it stay well inside every limit.
	maxShortName = 40
)

var (
	shortNamePattern = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)
	environments     = map[string]bool{"dev": true, "tst": true, "acc": true, "prd": true}
)

// azureName is the Azure resource group name for a short name and environment.
func azureName(name, environment string) (string, error) {
	if !environments[environment] {
		return "", fmt.Errorf("environment %q must be one of dev, tst, acc, prd", environment)
	}
	if len(name) > maxShortName || !shortNamePattern.MatchString(name) {
		return "", fmt.Errorf("name %q must be lowercase letters, digits and single hyphens, start with a letter, at most %d characters", name, maxShortName)
	}
	return fmt.Sprintf("%s-%s-%s-rg", namePrefix, environment, name), nil
}

func buildXResourceGroup(req Request, rgName string) map[string]interface{} {
	location := req.Spec.Location
	if location == "" {
		location = "westeurope"
	}
	return map[string]interface{}{
		"apiVersion": "platform.teknologi.io/v1alpha1",
		"kind":       "XResourceGroup",
		"metadata": map[string]interface{}{
			"name": rgName,
			"annotations": map[string]string{
				"argocd.argoproj.io/sync-wave": "1", // after the XRD (wave 0)
			},
			"labels": map[string]string{
				"kratix.io/promise-name":  "resource-group",
				"kratix.io/resource-name": req.Metadata.Name,
			},
		},
		"spec": map[string]interface{}{
			"location": location,
		},
	}
}

func buildStatus(req Request, rgName string) map[string]interface{} {
	return map[string]interface{}{
		"message":           fmt.Sprintf("Resource group %s scheduled for provisioning", rgName),
		"resourceGroupName": rgName,
		"environment":       req.Spec.Environment,
	}
}

func buildNotify(req Request, rgName string) map[string]string {
	return map[string]string{
		"resourceName":       rgName,
		"resourceType":       "ResourceGroup",
		"requesterNamespace": req.Metadata.Namespace,
		"xrPlural":           "xresourcegroups",
	}
}

func main() {
	log.Println("ResourceGroup pipeline starting...")
	data, err := ioutil.ReadFile("/kratix/input/object.yaml")
	if err != nil {
		log.Fatalf("Failed to read request: %v", err)
	}
	var req Request
	if err := yaml.Unmarshal(data, &req); err != nil {
		log.Fatalf("Failed to parse request: %v", err)
	}
	rgName, err := azureName(req.Spec.Name, req.Spec.Environment)
	if err != nil {
		log.Fatalf("Invalid ResourceGroupRequest: %v", err)
	}
	log.Printf("Processing ResourceGroupRequest %s: %s", req.Metadata.Name, rgName)

	out, err := yaml.Marshal(buildXResourceGroup(req, rgName))
	if err != nil {
		log.Fatalf("marshal failed: %v", err)
	}
	if err := os.MkdirAll("/kratix/output", 0755); err != nil {
		log.Fatalf("mkdir failed: %v", err)
	}
	if err := ioutil.WriteFile("/kratix/output/xresourcegroup.yaml", out, 0644); err != nil {
		log.Fatalf("write failed: %v", err)
	}

	if err := writeJSON("/kratix/metadata/status.yaml", buildStatus(req, rgName)); err != nil {
		log.Printf("Failed to write status: %v", err)
	}
	if err := writeJSON("/kratix/metadata/notify.json", buildNotify(req, rgName)); err != nil {
		log.Printf("Failed to write notify.json: %v", err)
	}
	log.Println("Pipeline completed successfully")
}

func writeJSON(path string, v interface{}) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return ioutil.WriteFile(path, data, 0644)
}
