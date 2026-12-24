// Tests for the rights matrix: which Entra group may create which request
// kind in kratix-workloads (the <promise>-requester RoleBindings in
// promises/*/rbac.yaml). envtest runs a real kube-apiserver with RBAC, and a
// SubjectAccessReview asks it, so no request has to be created.
//
// Run like the admission tests (see admission_test.go).
package policy

import (
	"context"
	"strings"
	"testing"

	authorizationv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

const (
	groupResearch = "oidc:ee30e4b0-08d2-4327-9ad2-f16d7fda862e"
	// The removed Commerce group must not match any binding any more.
	groupCommerceRemoved = "oidc:e09d0b83-07d9-405b-b9de-ee6b79478fe9"
)

var rightsManifests = []string{
	"tenants/platform/kratix/base/configs/workload/namespace.yaml",
	"promises/namespace/rbac.yaml",
	"promises/keyvault/rbac.yaml",
	"promises/storage-account/rbac.yaml",
	"promises/storage-account-terraform/rbac.yaml",
	"promises/team-onboarding/rbac.yaml",
	"promises/resource-group/rbac.yaml",
}

func TestRightsMatrix(t *testing.T) {
	h := startEnv(t, rightsManifests...)
	clientset, err := kubernetes.NewForConfig(h.cfg)
	if err != nil {
		t.Fatal(err)
	}

	groups := map[string]string{
		"platform": groupPlatform, "product": groupProduct, "research": groupResearch,
		"commerce (removed)": groupCommerceRemoved,
	}
	// request kind -> business units that may create it (Architecture.md Team Model)
	matrix := map[string][]string{
		"namespacerequests":               {"platform", "product", "research"},
		"keyvaultrequests":                {"platform", "product", "research"},
		"storageaccountrequests":          {"platform", "product"},
		"storageaccountterraformrequests": {"platform"},
		"teamonboardingrequests":          {"platform", "product"},
		"resourcegrouprequests":           {"platform"},
	}

	for plural := range requestKinds {
		allowedFor := map[string]bool{}
		for _, g := range matrix[plural] {
			allowedFor[g] = true
		}
		for name, gid := range groups {
			t.Run(plural+"/"+name, func(t *testing.T) {
				sar := &authorizationv1.SubjectAccessReview{
					Spec: authorizationv1.SubjectAccessReviewSpec{
						User:   "oidc:someone@x",
						Groups: []string{gid},
						ResourceAttributes: &authorizationv1.ResourceAttributes{
							Namespace: requestNamespace, Verb: "create",
							Group: "marketplace.kratix.io", Resource: plural,
						},
					},
				}
				res, err := clientset.AuthorizationV1().SubjectAccessReviews().Create(context.Background(), sar, metav1.CreateOptions{})
				if err != nil {
					t.Fatal(err)
				}
				if res.Status.Allowed != allowedFor[name] {
					t.Fatalf("create %s as %s: allowed=%v, want %v", plural, name, res.Status.Allowed, allowedFor[name])
				}
			})
		}
	}
}

// The pipelines of Key Vault and Storage Account create ResourceGroupRequests
// (createResourceGroup) with their own service account. The Role is scoped to
// that kind in kratix-workloads: no other kind, no delete, no other namespace.
func TestPipelineServiceAccountsMayOnlyCreateResourceGroupRequests(t *testing.T) {
	h := startEnv(t, rightsManifests...)
	clientset, err := kubernetes.NewForConfig(h.cfg)
	if err != nil {
		t.Fatal(err)
	}
	accounts := []string{
		"system:serviceaccount:kratix-workloads:keyvault-resource-configure-configure-keyvault",
		"system:serviceaccount:kratix-workloads:storage-account-resource-configure-configure-storage-account",
	}
	cases := []struct {
		verb, namespace, resource string
		allowed                   bool
	}{
		{"create", requestNamespace, "resourcegrouprequests", true},
		{"get", requestNamespace, "resourcegrouprequests", true},
		{"delete", requestNamespace, "resourcegrouprequests", false},
		{"update", requestNamespace, "resourcegrouprequests", false},
		{"create", requestNamespace, "keyvaultrequests", false},
		{"create", requestNamespace, "namespacerequests", false},
		{"create", "default", "resourcegrouprequests", false},
	}
	for _, account := range accounts {
		for _, tc := range cases {
			t.Run(account[strings.LastIndex(account, ":")+1:]+"/"+tc.verb+"/"+tc.namespace+"/"+tc.resource, func(t *testing.T) {
				sar := &authorizationv1.SubjectAccessReview{
					Spec: authorizationv1.SubjectAccessReviewSpec{
						User: account,
						ResourceAttributes: &authorizationv1.ResourceAttributes{
							Namespace: tc.namespace, Verb: tc.verb,
							Group: "marketplace.kratix.io", Resource: tc.resource,
						},
					},
				}
				res, err := clientset.AuthorizationV1().SubjectAccessReviews().Create(context.Background(), sar, metav1.CreateOptions{})
				if err != nil {
					t.Fatal(err)
				}
				if res.Status.Allowed != tc.allowed {
					t.Fatalf("%s %s in %s: allowed=%v, want %v", tc.verb, tc.resource, tc.namespace, res.Status.Allowed, tc.allowed)
				}
			})
		}
	}
}

// The pr-watcher of Team onboarding creates the requests of the team after
// the approval is merged. Its Role names the four kinds it composes: nothing
// else, no delete, no other namespace.
func TestOnboardingWatcherMayOnlyCreateTheComposedRequests(t *testing.T) {
	h := startEnv(t, rightsManifests...)
	clientset, err := kubernetes.NewForConfig(h.cfg)
	if err != nil {
		t.Fatal(err)
	}
	const watcher = "system:serviceaccount:kratix-workloads:team-onboarding-resource-configure-pr-watcher"
	cases := []struct {
		verb, namespace, resource string
		allowed                   bool
	}{
		{"create", requestNamespace, "namespacerequests", true},
		{"create", requestNamespace, "resourcegrouprequests", true},
		{"create", requestNamespace, "keyvaultrequests", true},
		{"create", requestNamespace, "storageaccountrequests", true},
		{"get", requestNamespace, "keyvaultrequests", true},
		{"delete", requestNamespace, "keyvaultrequests", false},
		{"update", requestNamespace, "namespacerequests", false},
		{"create", requestNamespace, "teamonboardingrequests", false},
		{"create", requestNamespace, "storageaccountterraformrequests", false},
		{"create", "default", "namespacerequests", false},
	}
	for _, tc := range cases {
		t.Run(tc.verb+"/"+tc.namespace+"/"+tc.resource, func(t *testing.T) {
			sar := &authorizationv1.SubjectAccessReview{
				Spec: authorizationv1.SubjectAccessReviewSpec{
					User: watcher,
					ResourceAttributes: &authorizationv1.ResourceAttributes{
						Namespace: tc.namespace, Verb: tc.verb,
						Group: "marketplace.kratix.io", Resource: tc.resource,
					},
				},
			}
			res, err := clientset.AuthorizationV1().SubjectAccessReviews().Create(context.Background(), sar, metav1.CreateOptions{})
			if err != nil {
				t.Fatal(err)
			}
			if res.Status.Allowed != tc.allowed {
				t.Fatalf("%s %s in %s: allowed=%v, want %v", tc.verb, tc.resource, tc.namespace, res.Status.Allowed, tc.allowed)
			}
		})
	}
}
