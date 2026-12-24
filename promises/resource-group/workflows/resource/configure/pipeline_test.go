package main

import (
	"strings"
	"testing"
)

func TestAzureName(t *testing.T) {
	cases := []struct {
		name, env, want, wantErr string
	}{
		{name: "platform", env: "dev", want: "teknologi-eur1-dev-platform-rg"},
		{name: "app-a", env: "prd", want: "teknologi-eur1-prd-app-a-rg"},
		{name: "a1", env: "tst", want: "teknologi-eur1-tst-a1-rg"},
		{name: "Platform", env: "dev", wantErr: "lowercase"},
		{name: "1app", env: "dev", wantErr: "start with a letter"},
		{name: "app--b", env: "dev", wantErr: "single hyphens"},
		{name: "app-", env: "dev", wantErr: "single hyphens"},
		{name: "", env: "dev", wantErr: "lowercase"},
		{name: strings.Repeat("a", 41), env: "dev", wantErr: "at most 40"},
		{name: strings.Repeat("a", 40), env: "dev", want: "teknologi-eur1-dev-" + strings.Repeat("a", 40) + "-rg"},
		{name: "app", env: "test", wantErr: "dev, tst, acc, prd"},
		{name: "app", env: "", wantErr: "dev, tst, acc, prd"},
	}
	for _, tc := range cases {
		got, err := azureName(tc.name, tc.env)
		if tc.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("azureName(%q, %q): want error containing %q, got %q, %v", tc.name, tc.env, tc.wantErr, got, err)
			}
			continue
		}
		if err != nil || got != tc.want {
			t.Errorf("azureName(%q, %q) = %q, %v; want %q", tc.name, tc.env, got, err, tc.want)
		}
	}
}

func TestBuildXResourceGroup(t *testing.T) {
	var req Request
	req.Metadata.Name = "platform-dev-rg"
	req.Spec.Location = "northeurope"
	xr := buildXResourceGroup(req, "teknologi-eur1-dev-platform-rg")
	if xr["kind"] != "XResourceGroup" || xr["apiVersion"] != "platform.teknologi.io/v1alpha1" {
		t.Fatalf("wrong type: %v", xr)
	}
	meta := xr["metadata"].(map[string]interface{})
	if meta["name"] != "teknologi-eur1-dev-platform-rg" {
		t.Errorf("metadata.name = %v", meta["name"])
	}
	if meta["annotations"].(map[string]string)["argocd.argoproj.io/sync-wave"] != "1" {
		t.Error("sync-wave must be 1 (after the XRD)")
	}
	if meta["labels"].(map[string]string)["kratix.io/resource-name"] != "platform-dev-rg" {
		t.Error("resource-name label missing")
	}
	if xr["spec"].(map[string]interface{})["location"] != "northeurope" {
		t.Error("location not copied")
	}
}

func TestBuildXResourceGroupDefaultsLocation(t *testing.T) {
	xr := buildXResourceGroup(Request{}, "teknologi-eur1-dev-x-rg")
	if xr["spec"].(map[string]interface{})["location"] != "westeurope" {
		t.Errorf("default location = %v", xr["spec"])
	}
}

func TestStatusAndNotify(t *testing.T) {
	var req Request
	req.Metadata.Namespace = "kratix-workloads"
	req.Spec.Environment = "dev"
	status := buildStatus(req, "teknologi-eur1-dev-platform-rg")
	if status["resourceGroupName"] != "teknologi-eur1-dev-platform-rg" {
		t.Errorf("status = %v", status)
	}
	notify := buildNotify(req, "teknologi-eur1-dev-platform-rg")
	if notify["xrPlural"] != "xresourcegroups" || notify["resourceType"] != "ResourceGroup" || notify["requesterNamespace"] != "kratix-workloads" {
		t.Errorf("notify = %v", notify)
	}
}
