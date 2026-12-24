package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func composerRequest() Request {
	req := approvalRequest() // namespace + storage account
	req.Metadata.Name = "approval-test-dev-onboarding"
	req.Metadata.Labels = map[string]string{businessUnitLabel: "product"}
	req.Metadata.Annotations = map[string]string{ownerAnnotation: "oidc:alice@x"}
	req.Spec.Resources = Resources{Namespace: true, KeyVault: true, StorageAccount: true, ResourceGroup: true}
	return req
}

func names(cs []child) []string {
	var out []string
	for _, c := range cs {
		out = append(out, c.Kind+"/"+c.Name)
	}
	return out
}

func TestBuildChildrenNewResourceGroup(t *testing.T) {
	cs, err := buildChildren(composerRequest())
	if err != nil {
		t.Fatal(err)
	}
	want := "ResourceGroupRequest/approval-test-dev-rg NamespaceRequest/approval-test-dev-ns KeyVaultRequest/approval-test-dev-kv StorageAccountRequest/approval-test-dev-sa"
	if got := strings.Join(names(cs), " "); got != want {
		t.Fatalf("children = %s\nwant      %s", got, want)
	}
	rg := cs[0].Spec
	if rg["name"] != "approval-test" || rg["environment"] != "dev" || rg["location"] != "westeurope" {
		t.Errorf("resource group spec = %v", rg)
	}
	ns := cs[1].Spec
	if ns["namespaceName"] != "approval-test-dev" || ns["networkVisibility"] != "private" {
		t.Errorf("namespace spec = %v", ns)
	}
	for _, c := range cs[2:] {
		if c.Spec["resourceGroupName"] != "teknologi-eur1-dev-approval-test-rg" || c.Spec["createResourceGroup"] != false {
			t.Errorf("%s spec = %v: both use the same new group and do not create it themselves", c.Kind, c.Spec)
		}
	}
}

func TestBuildChildrenExistingResourceGroup(t *testing.T) {
	req := composerRequest()
	req.Spec.Resources.ResourceGroup = false
	req.Spec.Resources.ExistingResourceGroup = "teknologi-eur1-dev-platform-rg"
	cs, err := buildChildren(req)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(names(cs), " "); strings.Contains(got, "ResourceGroupRequest") {
		t.Fatalf("an existing group is not created again: %s", got)
	}
	for _, c := range cs[1:] {
		if c.Spec["resourceGroupName"] != "teknologi-eur1-dev-platform-rg" {
			t.Errorf("%s uses %v", c.Kind, c.Spec["resourceGroupName"])
		}
	}
}

func TestBuildChildrenNamespaceOnly(t *testing.T) {
	req := composerRequest()
	req.Spec.Resources = Resources{Namespace: true}
	cs, err := buildChildren(req)
	if err != nil || strings.Join(names(cs), " ") != "NamespaceRequest/approval-test-dev-ns" {
		t.Fatalf("children = %v, %v: a namespace-only team gets no resource group", names(cs), err)
	}
}

func TestResourceGroupOnlyWithoutVaultOrStorage(t *testing.T) {
	req := composerRequest()
	req.Spec.Resources = Resources{Namespace: true, ResourceGroup: true}
	cs, err := buildChildren(req)
	if err != nil || strings.Join(names(cs), " ") != "ResourceGroupRequest/approval-test-dev-rg NamespaceRequest/approval-test-dev-ns" {
		t.Fatalf("children = %v, %v", names(cs), err)
	}
}

func TestValidateResources(t *testing.T) {
	cases := map[string]struct {
		change  func(*Resources)
		wantErr string
	}{
		"no namespace":             {func(r *Resources) { r.Namespace = false }, "namespace must be true"},
		"both groups":              {func(r *Resources) { r.ExistingResourceGroup = "teknologi-eur1-dev-platform-rg" }, "not both"},
		"keyvault without group":   {func(r *Resources) { r.ResourceGroup = false }, "needs a resource group"},
		"storage without group":    {func(r *Resources) { r.ResourceGroup, r.KeyVault = false, false }, "needs a resource group"},
		"existing wrong pattern":   {func(r *Resources) { r.ResourceGroup, r.ExistingResourceGroup = false, "my-group" }, "must look like"},
		"existing upper case":      {func(r *Resources) { r.ResourceGroup, r.ExistingResourceGroup = false, "teknologi-eur1-dev-Platform-rg" }, "must look like"},
		"valid existing other env": {func(r *Resources) { r.ResourceGroup, r.ExistingResourceGroup = false, "teknologi-eur1-prd-platform-rg" }, ""},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			req := composerRequest()
			tc.change(&req.Spec.Resources)
			err := validateResources(req)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("err = %v, want %q", err, tc.wantErr)
			}
		})
	}
}

func TestNewResourceGroupNameMustFitTheTeamName(t *testing.T) {
	req := composerRequest()
	req.Spec.AppName = strings.Repeat("a", 41)
	if err := validateResources(req); err == nil {
		t.Fatal("a team name over 40 characters cannot make a resource group")
	}
}

func TestChildObject(t *testing.T) {
	req := composerRequest()
	cs, _ := buildChildren(req)
	obj := childObject(req, cs[2])
	meta := obj["metadata"].(map[string]interface{})
	if meta["namespace"] != "kratix-workloads" || obj["kind"] != "KeyVaultRequest" {
		t.Fatalf("object = %v", obj)
	}
	if meta["labels"].(map[string]string)[businessUnitLabel] != "product" {
		t.Error("business unit label is copied")
	}
	ann := meta["annotations"].(map[string]string)
	if ann[ownerAnnotation] != "oidc:alice@x" || ann[createdByKey] != "TeamOnboardingRequest/approval-test-dev-onboarding" {
		t.Errorf("annotations = %v", ann)
	}
	ref := meta["ownerReferences"].([]interface{})[0].(map[string]interface{})
	if ref["kind"] != "TeamOnboardingRequest" || ref["uid"] != req.Metadata.UID || ref["name"] != req.Metadata.Name {
		t.Errorf("ownerReference = %v", ref)
	}
}

func TestChildObjectBusinessUnitFallsBackToTheSpec(t *testing.T) {
	req := composerRequest()
	req.Metadata.Labels = nil
	req.Metadata.Annotations = nil
	cs, _ := buildChildren(req)
	meta := childObject(req, cs[0])["metadata"].(map[string]interface{})
	if meta["labels"].(map[string]string)[businessUnitLabel] != "product" {
		t.Error("spec.businessUnit is the fallback")
	}
	if _, ok := meta["annotations"].(map[string]string)[ownerAnnotation]; ok {
		t.Error("no owner to copy")
	}
}

func TestCreateChildren(t *testing.T) {
	var paths []string
	var bodies [][]byte
	stub := func(status int) kubeCreate {
		return func(_ context.Context, path string, body []byte) (int, []byte, error) {
			paths = append(paths, path)
			bodies = append(bodies, body)
			return status, []byte(`{}`), nil
		}
	}
	for _, status := range []int{http.StatusCreated, http.StatusConflict} {
		paths, bodies = nil, nil
		got, err := createChildren(context.Background(), composerRequest(), stub(status))
		if err != nil || len(got) != 4 || len(paths) != 4 {
			t.Fatalf("HTTP %d: %v, %v, %v", status, got, paths, err)
		}
	}
	if paths[0] != "/apis/marketplace.kratix.io/v1alpha1/namespaces/kratix-workloads/resourcegrouprequests" {
		t.Errorf("first path = %s: the resource group comes first", paths[0])
	}
	var sent map[string]interface{}
	if err := json.Unmarshal(bodies[0], &sent); err != nil || sent["kind"] != "ResourceGroupRequest" {
		t.Errorf("body = %s", bodies[0])
	}
	if _, err := createChildren(context.Background(), composerRequest(), stub(http.StatusForbidden)); err == nil || !strings.Contains(err.Error(), "403") {
		t.Errorf("403 must fail: %v", err)
	}
}

func TestCreateChildrenRefusesAnInvalidApproval(t *testing.T) {
	req := composerRequest()
	req.Spec.Resources.ResourceGroup = false
	called := false
	_, err := createChildren(context.Background(), req, func(context.Context, string, []byte) (int, []byte, error) {
		called = true
		return 201, nil, nil
	})
	if err == nil || called {
		t.Fatalf("err=%v called=%v: nothing is created for an invalid approved file", err, called)
	}
}

func TestApprovalBindsTheResourceGroupChoice(t *testing.T) {
	approved := composerRequest()
	file := renderTeamEntity(approved)
	got, ok := approvedFromMain(approved, file)
	if !ok || !got.Spec.Resources.ResourceGroup || got.Spec.Resources.ExistingResourceGroup != "" {
		t.Fatalf("round trip failed: %v %+v", ok, got.Spec.Resources)
	}
	for name, change := range map[string]func(*Request){
		"new group off":  func(r *Request) { r.Spec.Resources.ResourceGroup = false },
		"existing group": func(r *Request) { r.Spec.Resources.ExistingResourceGroup = "teknologi-eur1-dev-other-rg" },
	} {
		mutated := approved
		change(&mutated)
		if _, ok := approvedFromMain(mutated, file); ok {
			t.Errorf("%s: an approved file authorized a different resource group choice", name)
		}
	}
	existing := composerRequest()
	existing.Spec.Resources.ResourceGroup = false
	existing.Spec.Resources.ExistingResourceGroup = "teknologi-eur1-dev-platform-rg"
	got, ok = approvedFromMain(existing, renderTeamEntity(existing))
	if !ok || got.Spec.Resources.ExistingResourceGroup != "teknologi-eur1-dev-platform-rg" {
		t.Fatalf("existing group not carried: %v %+v", ok, got.Spec.Resources)
	}
}
