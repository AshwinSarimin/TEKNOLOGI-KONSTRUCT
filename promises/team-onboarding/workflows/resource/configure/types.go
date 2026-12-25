package main

import (
	"log"
	"os"
)

type Request struct {
	APIVersion string `yaml:"apiVersion"`
	Kind       string `yaml:"kind"`
	Metadata   struct {
		Name       string `yaml:"name"`
		Namespace  string `yaml:"namespace"`
		UID        string `yaml:"uid"`
		Generation int64  `yaml:"generation"`
		// Labels and Annotations carry the business unit and the owner that the
		// admission policy and the broker stamp on the request; the children copy them.
		Labels      map[string]string `yaml:"labels"`
		Annotations map[string]string `yaml:"annotations"`
		// CreationTimestamp is the resource's own creation time, always present on
		// the live object /kratix/input/object.yaml is rendered from (Kratix's
		// reader init container re-fetches the resource fresh on every pipeline
		// run). Used by pr-watcher as the wait-clock anchor for its timeout, since
		// it's the one timestamp guaranteed to survive across the separate Jobs
		// that Kratix creates for each retryAfter cycle — /kratix/metadata does not.
		CreationTimestamp string `yaml:"creationTimestamp"`
	} `yaml:"metadata"`
	Spec struct {
		AppName            string    `yaml:"appName"`
		DisplayName        string    `yaml:"displayName"`
		BusinessUnit       string    `yaml:"businessUnit"`
		Description        string    `yaml:"description"`
		ProductOwner       string    `yaml:"productOwner"`
		EngineeringManager string    `yaml:"engineeringManager"`
		TeamMembers        []string  `yaml:"teamMembers"`
		Environment        string    `yaml:"environment"`
		Location           string    `yaml:"location"`
		Resources          Resources `yaml:"resources"`
	} `yaml:"spec"`
	// Status is read back by pr-watcher so the approval link written by
	// configure survives into the Approved status (each stage is a fresh Job).
	Status struct {
		Approval Approval `yaml:"approval"`
		// Children is set by the watcher after it created the requests; it is
		// written to the status, never read back.
		Children []string `yaml:"-"`
	} `yaml:"status"`
}

type Resources struct {
	Namespace      bool `yaml:"namespace"`
	KeyVault       bool `yaml:"keyvault"`
	StorageAccount bool `yaml:"storageAccount"`
	// ResourceGroup creates a new group teknologi-eur1-{env}-{appName}-rg;
	// ExistingResourceGroup names one that exists. Not both.
	ResourceGroup         bool   `yaml:"resourceGroup"`
	ExistingResourceGroup string `yaml:"existingResourceGroup"`
}

func getEnv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func requireEnv(key string) string {
	v := os.Getenv(key)
	if v == "" {
		log.Fatalf("required env var %s is not set", key)
	}
	return v
}
