package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func request() Request {
	var req Request
	req.Kind = "StorageAccountRequest"
	req.Metadata.Name = "app-a-dev-sa"
	req.Metadata.Labels = map[string]string{businessUnitLabel: "product", "other": "x"}
	req.Metadata.Annotations = map[string]string{ownerAnnotation: "oidc:alice@x", "other": "y"}
	req.Spec.AppName = "app-a"
	req.Spec.Environment = "dev"
	req.Spec.Location = "northeurope"
	req.Spec.ResourceGroupName = "teknologi-eur1-dev-platform-rg"
	req.Spec.CreateResourceGroup = true
	return req
}

func TestParseResourceGroup(t *testing.T) {
	cases := []struct {
		in, env, name string
		wantErr       bool
	}{
		{in: "teknologi-eur1-dev-platform-rg", env: "dev", name: "platform"},
		{in: "teknologi-eur1-prd-app-a-rg", env: "prd", name: "app-a"},
		{in: "teknologi-eur1-test-platform-rg", wantErr: true},
		{in: "teknologi-eur1-dev-Platform-rg", wantErr: true},
		{in: "teknologi-eur1-dev--rg", wantErr: true},
		{in: "my-resource-group", wantErr: true},
		{in: "teknologi-eur1-dev-" + strings.Repeat("a", 41) + "-rg", wantErr: true},
		{in: "", wantErr: true},
	}
	for _, tc := range cases {
		env, name, err := parseResourceGroup(tc.in)
		if tc.wantErr {
			if err == nil {
				t.Errorf("parseResourceGroup(%q): want an error", tc.in)
			}
			continue
		}
		if err != nil || env != tc.env || name != tc.name {
			t.Errorf("parseResourceGroup(%q) = %q, %q, %v; want %q, %q", tc.in, env, name, err, tc.env, tc.name)
		}
	}
}

func TestBuildResourceGroupRequest(t *testing.T) {
	rg, err := buildResourceGroupRequest(request())
	if err != nil {
		t.Fatal(err)
	}
	meta := rg["metadata"].(map[string]interface{})
	if meta["name"] != "platform-dev-rg" || meta["namespace"] != "kratix-workloads" {
		t.Errorf("metadata = %v", meta)
	}
	labels := meta["labels"].(map[string]string)
	if labels[businessUnitLabel] != "product" || len(labels) != 1 {
		t.Errorf("only the business unit label is copied, got %v", labels)
	}
	ann := meta["annotations"].(map[string]string)
	if ann[ownerAnnotation] != "oidc:alice@x" || ann[createdByAnnotation] != "StorageAccountRequest/app-a-dev-sa" || len(ann) != 2 {
		t.Errorf("annotations = %v", ann)
	}
	if _, owned := meta["ownerReferences"]; owned {
		t.Error("the group must not be owned by the request: other resources share it")
	}
	spec := rg["spec"].(map[string]interface{})
	if spec["name"] != "platform" || spec["environment"] != "dev" || spec["location"] != "northeurope" {
		t.Errorf("spec = %v", spec)
	}
}

func TestBuildResourceGroupRequestWithoutOwnerOrBusinessUnit(t *testing.T) {
	req := request()
	req.Metadata.Labels = nil
	req.Metadata.Annotations = nil
	req.Spec.Location = ""
	rg, err := buildResourceGroupRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	meta := rg["metadata"].(map[string]interface{})
	if len(meta["labels"].(map[string]string)) != 0 {
		t.Error("a request without a business unit gives a group without one")
	}
	if _, ok := meta["annotations"].(map[string]string)[ownerAnnotation]; ok {
		t.Error("no owner annotation to copy")
	}
	if rg["spec"].(map[string]interface{})["location"] != "westeurope" {
		t.Error("default location")
	}
}

func TestEnvironmentMismatchIsRefused(t *testing.T) {
	req := request()
	req.Spec.Environment = "prd"
	if _, err := buildResourceGroupRequest(req); err == nil || !strings.Contains(err.Error(), "environment dev but the request is for prd") {
		t.Fatalf("want an environment mismatch error, got %v", err)
	}
}

func TestEnsureResourceGroup(t *testing.T) {
	var gotPath string
	var gotBody []byte
	stub := func(status int, err error) kubeCreate {
		return func(_ context.Context, path string, body []byte) (int, []byte, error) {
			gotPath, gotBody = path, body
			return status, []byte(`{"message":"x"}`), err
		}
	}
	for _, status := range []int{http.StatusCreated, http.StatusOK, http.StatusConflict} {
		if err := ensureResourceGroup(context.Background(), request(), stub(status, nil)); err != nil {
			t.Errorf("HTTP %d should be accepted: %v", status, err)
		}
	}
	if gotPath != "/apis/marketplace.kratix.io/v1alpha1/namespaces/kratix-workloads/resourcegrouprequests" {
		t.Errorf("path = %s", gotPath)
	}
	var sent map[string]interface{}
	if err := json.Unmarshal(gotBody, &sent); err != nil || sent["kind"] != "ResourceGroupRequest" {
		t.Errorf("body = %s (%v)", gotBody, err)
	}
	if err := ensureResourceGroup(context.Background(), request(), stub(http.StatusForbidden, nil)); err == nil || !strings.Contains(err.Error(), "403") {
		t.Errorf("a 403 must fail the pipeline, got %v", err)
	}
	if err := ensureResourceGroup(context.Background(), request(), stub(0, errors.New("dial"))); err == nil {
		t.Error("a transport error must fail the pipeline")
	}
}

func TestEnsureResourceGroupDoesNothingWithoutTheFlag(t *testing.T) {
	req := request()
	req.Spec.CreateResourceGroup = false
	req.Spec.ResourceGroupName = "not a valid name" // would be refused if it were parsed
	called := false
	err := ensureResourceGroup(context.Background(), req, func(context.Context, string, []byte) (int, []byte, error) {
		called = true
		return 201, nil, nil
	})
	if err != nil || called {
		t.Errorf("err=%v called=%v: an existing group is used as it is", err, called)
	}
}
