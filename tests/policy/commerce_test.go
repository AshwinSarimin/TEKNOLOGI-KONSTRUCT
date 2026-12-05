// Tests for the ValidatingAdmissionPolicy konstruct-commerce-resources:
// business unit commerce gets a namespace only, for every requester.
package policy

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"
)

const (
	commercePolicyName = "konstruct-commerce-resources"
	commercePolicyFile = "tenants/platform/kratix/base/configs/workload/commerce-resource-policy.yaml"
)

// Applied before the commerce policy. The RBAC files let the impersonated
// users create the requests, so a denial comes from a policy and not RBAC.
// RBAC already keeps the commerce Entra group away from Key Vault and Storage
// Account, so those cases run as Platform Core or as Backstage's service account.
var commerceManifests = []string{
	"tenants/platform/kratix/base/configs/workload/namespace.yaml",
	"tenants/platform/kratix/base/configs/workload/business-unit-groups.yaml",
	"promises/keyvault/rbac.yaml",
	"promises/storage-account/rbac.yaml",
	"promises/storage-account-terraform/rbac.yaml",
	"promises/team-onboarding/rbac.yaml",
	"tenants/platform/kratix/base/configs/workload/request-admission-policy.yaml",
}

func gvr(kind string) schema.GroupVersionResource {
	for plural, k := range requestKinds {
		if k == kind {
			return schema.GroupVersionResource{Group: "marketplace.kratix.io", Version: "v1alpha1", Resource: plural}
		}
	}
	panic("unknown kind " + kind)
}

// client returns a client for kind that impersonates u, or the admin client
// when u is nil.
func (h *harness) client(t *testing.T, u *user, kind string) dynamic.ResourceInterface {
	t.Helper()
	if u == nil {
		return h.admin.Resource(gvr(kind)).Namespace(requestNamespace)
	}
	cfg := rest.CopyConfig(h.cfg)
	cfg.Impersonate = rest.ImpersonationConfig{UserName: u.name, Groups: u.groups}
	c, err := dynamic.NewForConfig(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return c.Resource(gvr(kind)).Namespace(requestNamespace)
}

// commerceRequest builds a request of kind. owner is the request-owner
// annotation, bu the business-unit label (both optional).
func commerceRequest(kind, name, owner, bu string, spec map[string]interface{}) *unstructured.Unstructured {
	if spec == nil {
		spec = map[string]interface{}{"name": name}
	}
	obj := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "marketplace.kratix.io/v1alpha1",
		"kind":       kind,
		"metadata":   map[string]interface{}{"name": name, "namespace": requestNamespace},
		"spec":       spec,
	}}
	if owner != "" {
		obj.SetAnnotations(map[string]string{ownerAnnotation: owner})
	}
	if bu != "" {
		obj.SetLabels(map[string]string{buLabel: bu})
	}
	return obj
}

func onboardingSpec(bu string, namespace, keyvault, storageAccount bool) map[string]interface{} {
	return map[string]interface{}{
		"appName":      "shop",
		"businessUnit": bu,
		"resources": map[string]interface{}{
			"namespace": namespace, "keyvault": keyvault, "storageAccount": storageAccount,
		},
	}
}

// waitForCommercePolicy retries an admin create that the policy must deny.
func (h *harness) waitForCommercePolicy(t *testing.T) {
	t.Helper()
	client := h.client(t, nil, "KeyVaultRequest")
	deadline := time.Now().Add(30 * time.Second)
	for i := 0; ; i++ {
		name := fmt.Sprintf("commerce-probe-%d", i)
		_, err := client.Create(context.Background(), commerceRequest("KeyVaultRequest", name, "", "commerce", nil), metav1.CreateOptions{})
		if isDenialBy(err, commercePolicyName) {
			return
		}
		if err == nil {
			_ = client.Delete(context.Background(), name, metav1.DeleteOptions{})
		}
		if time.Now().After(deadline) {
			t.Fatalf("policy %s not active after 30s, last error: %v", commercePolicyName, err)
		}
		time.Sleep(250 * time.Millisecond)
	}
}

func TestCommerceResources(t *testing.T) {
	h := startEnv(t, commerceManifests...)
	isKind := func(kind string) func(*unstructured.Unstructured) bool {
		return func(o *unstructured.Unstructured) bool { return o.GetKind() == kind }
	}

	// A violating request that exists before the policy is bound: Kratix must
	// still be able to update it (finalizers, labels), or it cannot be deleted.
	h.applyFile(t, commercePolicyFile, isKind("ValidatingAdmissionPolicy"))
	existing, err := h.client(t, nil, "KeyVaultRequest").Create(context.Background(),
		commerceRequest("KeyVaultRequest", "existing", "", "commerce", nil), metav1.CreateOptions{})
	if err != nil {
		t.Fatalf("create the existing request before the binding: %v", err)
	}
	h.applyFile(t, commercePolicyFile, isKind("ValidatingAdmissionPolicyBinding"))
	h.waitForCommercePolicy(t)

	sa := backstageSA
	pc := platformCoreUser
	cu := commerceUser

	cases := []struct {
		name     string
		as       *user // nil: admin
		obj      *unstructured.Unstructured
		existing *unstructured.Unstructured       // when set: update this object instead of creating obj
		update   func(*unstructured.Unstructured) // when set: create obj (must pass), then update it
		allowed  bool
		message  string
	}{
		{
			name: "commerce key vault, oidc user", as: &pc,
			obj:     commerceRequest("KeyVaultRequest", "kv-commerce", pc.name, "commerce", nil),
			message: "business unit commerce gets a namespace only: KeyVaultRequest is not allowed",
		},
		{
			name: "commerce storage account, backstage", as: &sa,
			obj:     commerceRequest("StorageAccountRequest", "sa-commerce", "", "commerce", nil),
			message: "business unit commerce gets a namespace only: StorageAccountRequest is not allowed",
		},
		{
			name: "commerce storage account terraform, backstage", as: &sa,
			obj:     commerceRequest("StorageAccountTerraformRequest", "sat-commerce", "", "commerce", nil),
			message: "business unit commerce gets a namespace only: StorageAccountTerraformRequest is not allowed",
		},
		{
			name: "commerce onboarding namespace only", as: &cu,
			obj:     commerceRequest("TeamOnboardingRequest", "to-ns", cu.name, "commerce", onboardingSpec("commerce", true, false, false)),
			allowed: true,
		},
		{
			name: "commerce onboarding with key vault", as: &cu,
			obj:     commerceRequest("TeamOnboardingRequest", "to-kv", cu.name, "commerce", onboardingSpec("commerce", true, true, false)),
			message: "business unit commerce gets a namespace only: resources.keyvault is not allowed",
		},
		{
			name: "spec.businessUnit commerce with storage account", as: &sa,
			obj:     commerceRequest("TeamOnboardingRequest", "to-spec-bu", "", "product", onboardingSpec("commerce", true, false, true)),
			message: "business unit commerce gets a namespace only: resources.storageAccount is not allowed",
		},
		{
			name: "product key vault", as: &pc,
			obj:     commerceRequest("KeyVaultRequest", "kv-product", pc.name, "product", nil),
			allowed: true,
		},
		{
			name: "existing violating request can be updated", as: nil,
			existing: existing,
			update: func(o *unstructured.Unstructured) {
				o.SetFinalizers(append(o.GetFinalizers(), "kratix.io/test"))
			},
			allowed: true,
		},
		{
			name: "update turns key vault on", as: &sa,
			obj: commerceRequest("TeamOnboardingRequest", "to-update", "", "commerce", onboardingSpec("commerce", true, false, false)),
			update: func(o *unstructured.Unstructured) {
				if err := unstructured.SetNestedField(o.Object, true, "spec", "resources", "keyvault"); err != nil {
					panic(err)
				}
			},
			message: "business unit commerce gets a namespace only: resources.keyvault is not allowed",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			target := tc.obj
			if tc.existing != nil {
				target = tc.existing
			}
			client := h.client(t, tc.as, target.GetKind())

			var err error
			switch {
			case tc.existing != nil:
				tc.update(target)
				_, err = client.Update(ctx, target, metav1.UpdateOptions{})
			case tc.update != nil:
				created, cerr := client.Create(ctx, tc.obj, metav1.CreateOptions{})
				if cerr != nil {
					t.Fatalf("setup create denied: %v", cerr)
				}
				tc.update(created)
				_, err = client.Update(ctx, created, metav1.UpdateOptions{})
			default:
				_, err = client.Create(ctx, tc.obj, metav1.CreateOptions{})
			}

			if tc.allowed {
				if err != nil {
					t.Fatalf("expected allowed, got: %v", err)
				}
				return
			}
			if err == nil {
				t.Fatal("expected denied, got allowed")
			}
			if !isDenialBy(err, commercePolicyName) {
				t.Fatalf("expected a denial by %s, got: %v", commercePolicyName, err)
			}
			if !strings.Contains(err.Error(), tc.message) {
				t.Fatalf("denial message %q does not contain %q", err.Error(), tc.message)
			}
		})
	}
}
