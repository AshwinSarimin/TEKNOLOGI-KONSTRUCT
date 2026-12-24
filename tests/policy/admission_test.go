// Tests for the ValidatingAdmissionPolicy konstruct-request-admission.
//
// envtest starts a real kube-apiserver (and etcd), so the real CEL engine
// evaluates the policy with the business-unit-groups ConfigMap as params.
// The manifests are read from disk, exactly as Argo CD applies them.
//
// Run: KUBEBUILDER_ASSETS=$(go run sigs.k8s.io/controller-runtime/tools/setup-envtest@v0.25.3 use 1.33.x --bin-dir ~/.cache/envtest -p path) go test ./...
package policy

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	utilyaml "k8s.io/apimachinery/pkg/util/yaml"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/discovery/cached/memory"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/restmapper"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
)

const (
	requestNamespace = "kratix-workloads"
	ownerAnnotation  = "teknologi.io/request-owner"
	buLabel          = "teknologi.io/business-unit"
	policyName       = "konstruct-request-admission"

	groupPlatform = "oidc:f9863138-c260-46b4-bd2e-6f1525df9b15"
	groupProduct  = "oidc:3d9e6a13-c479-4d12-8f85-38b1ccb8236b"
)

var namespaceRequests = schema.GroupVersionResource{
	Group: "marketplace.kratix.io", Version: "v1alpha1", Resource: "namespacerequests",
}

// Manifests applied from disk, in order. promises/namespace/rbac.yaml lets the
// impersonated users create NamespaceRequests, so a denial in these tests
// comes from the policy and not from RBAC.
var manifests = []string{
	"tenants/platform/kratix/base/configs/workload/namespace.yaml",
	"tenants/platform/kratix/base/configs/workload/business-unit-groups.yaml",
	"promises/namespace/rbac.yaml",
	"tenants/platform/kratix/base/configs/workload/request-admission-policy.yaml",
}

// The smallest CRD that the policies can match: spec is free-form.
func testCRD(plural, kind string) *apiextensionsv1.CustomResourceDefinition {
	preserve := true
	return &apiextensionsv1.CustomResourceDefinition{
		ObjectMeta: metav1.ObjectMeta{Name: plural + ".marketplace.kratix.io"},
		Spec: apiextensionsv1.CustomResourceDefinitionSpec{
			Group: "marketplace.kratix.io",
			Scope: apiextensionsv1.NamespaceScoped,
			Names: apiextensionsv1.CustomResourceDefinitionNames{
				Plural: plural, Singular: strings.ToLower(kind),
				Kind: kind, ListKind: kind + "List",
			},
			Versions: []apiextensionsv1.CustomResourceDefinitionVersion{{
				Name: "v1alpha1", Served: true, Storage: true,
				Schema: &apiextensionsv1.CustomResourceValidation{
					OpenAPIV3Schema: &apiextensionsv1.JSONSchemaProps{
						Type: "object",
						Properties: map[string]apiextensionsv1.JSONSchemaProps{
							"spec": {Type: "object", XPreserveUnknownFields: &preserve},
						},
					},
				},
			}},
		},
	}
}

// The request kinds of the Promises (plural -> kind).
var requestKinds = map[string]string{
	"namespacerequests":               "NamespaceRequest",
	"keyvaultrequests":                "KeyVaultRequest",
	"storageaccountrequests":          "StorageAccountRequest",
	"storageaccountterraformrequests": "StorageAccountTerraformRequest",
	"teamonboardingrequests":          "TeamOnboardingRequest",
	"resourcegrouprequests":           "ResourceGroupRequest",
}

func testCRDs() []*apiextensionsv1.CustomResourceDefinition {
	var crds []*apiextensionsv1.CustomResourceDefinition
	for plural, kind := range requestKinds {
		crds = append(crds, testCRD(plural, kind))
	}
	return crds
}

type user struct {
	name   string
	groups []string
}

var (
	productUser  = user{"oidc:alice@x", []string{groupProduct}}
	platformUser = user{"oidc:carol@x", []string{groupPlatform}}
	backstageSA  = user{"system:serviceaccount:backstage:default", nil}
)

type harness struct {
	cfg   *rest.Config
	admin dynamic.Interface
}

func repoRoot(t *testing.T) string {
	t.Helper()
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	return root
}

// startEnv starts envtest with the request CRDs and applies files from disk.
func startEnv(t *testing.T, files ...string) *harness {
	t.Helper()
	if os.Getenv("KUBEBUILDER_ASSETS") == "" {
		t.Fatal("KUBEBUILDER_ASSETS is not set: run setup-envtest use 1.33.x -p path")
	}
	// ValidatingAdmissionPolicy is GA (admissionregistration.k8s.io/v1) and
	// on by default in 1.30+; envtest's default admission plugins include it.
	env := &envtest.Environment{
		CRDInstallOptions: envtest.CRDInstallOptions{
			CRDs: testCRDs(),
		},
		ErrorIfCRDPathMissing: false,
	}
	cfg, err := env.Start()
	if err != nil {
		t.Fatalf("start envtest: %v", err)
	}
	t.Cleanup(func() {
		if err := env.Stop(); err != nil {
			t.Logf("stop envtest: %v", err)
		}
	})
	admin, err := dynamic.NewForConfig(cfg)
	if err != nil {
		t.Fatal(err)
	}
	h := &harness{cfg: cfg, admin: admin}
	for _, rel := range files {
		h.applyFile(t, rel, nil)
	}
	return h
}

// applyFile creates the objects of one manifest file; when keep is set, only
// the objects for which it returns true.
func (h *harness) applyFile(t *testing.T, rel string, keep func(*unstructured.Unstructured) bool) {
	t.Helper()
	dc, err := discovery.NewDiscoveryClientForConfig(h.cfg)
	if err != nil {
		t.Fatal(err)
	}
	mapper := restmapper.NewDeferredDiscoveryRESTMapper(memory.NewMemCacheClient(dc))
	data, err := os.ReadFile(filepath.Join(repoRoot(t), rel))
	if err != nil {
		t.Fatalf("read %s: %v", rel, err)
	}
	dec := utilyaml.NewYAMLOrJSONDecoder(bytes.NewReader(data), 4096)
	for {
		var obj unstructured.Unstructured
		if err := dec.Decode(&obj.Object); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			t.Fatalf("decode %s: %v", rel, err)
		}
		if len(obj.Object) == 0 || (keep != nil && !keep(&obj)) {
			continue
		}
		gvk := obj.GroupVersionKind()
		mapping, err := mapper.RESTMapping(gvk.GroupKind(), gvk.Version)
		if err != nil {
			t.Fatalf("map %s %s: %v", rel, gvk, err)
		}
		var ri dynamic.ResourceInterface = h.admin.Resource(mapping.Resource)
		if obj.GetNamespace() != "" {
			ri = h.admin.Resource(mapping.Resource).Namespace(obj.GetNamespace())
		}
		if _, err := ri.Create(context.Background(), &obj, metav1.CreateOptions{}); err != nil {
			t.Fatalf("create %s %s/%s from %s: %v", gvk.Kind, obj.GetNamespace(), obj.GetName(), rel, err)
		}
	}
}

// as returns a client that impersonates u.
func (h *harness) as(t *testing.T, u user) dynamic.ResourceInterface {
	t.Helper()
	cfg := rest.CopyConfig(h.cfg)
	cfg.Impersonate = rest.ImpersonationConfig{UserName: u.name, Groups: u.groups}
	c, err := dynamic.NewForConfig(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return c.Resource(namespaceRequests).Namespace(requestNamespace)
}

func request(name, owner, bu string) *unstructured.Unstructured {
	obj := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "marketplace.kratix.io/v1alpha1",
		"kind":       "NamespaceRequest",
		"metadata":   map[string]interface{}{"name": name, "namespace": requestNamespace},
		"spec":       map[string]interface{}{"name": name},
	}}
	if owner != "" {
		obj.SetAnnotations(map[string]string{ownerAnnotation: owner})
	}
	if bu != "" {
		obj.SetLabels(map[string]string{buLabel: bu})
	}
	return obj
}

// isPolicyDenial is true when err is a denial by this policy (not RBAC).
func isPolicyDenial(err error) bool {
	return isDenialBy(err, policyName)
}

// isDenialBy is true when err is a denial by the named policy (not RBAC).
func isDenialBy(err error, policy string) bool {
	return err != nil && (apierrors.IsInvalid(err) || apierrors.IsForbidden(err)) && strings.Contains(err.Error(), policy)
}

// waitForPolicy retries a create that the policy must deny until it is denied:
// a ValidatingAdmissionPolicy takes effect asynchronously after it is created.
// The denial must name request-owner: until the params ConfigMap is loaded,
// parameterNotFoundAction denies with a "no params found" message instead.
func (h *harness) waitForPolicy(t *testing.T) {
	t.Helper()
	client := h.as(t, productUser)
	deadline := time.Now().Add(30 * time.Second)
	for i := 0; ; i++ {
		name := fmt.Sprintf("probe-%d", i)
		_, err := client.Create(context.Background(), request(name, "oidc:bob@x", "product"), metav1.CreateOptions{})
		if isPolicyDenial(err) && strings.Contains(err.Error(), "request-owner") {
			return
		}
		if err == nil {
			_ = h.admin.Resource(namespaceRequests).Namespace(requestNamespace).Delete(context.Background(), name, metav1.DeleteOptions{})
		}
		if time.Now().After(deadline) {
			t.Fatalf("policy %s not active after 30s, last error: %v", policyName, err)
		}
		time.Sleep(250 * time.Millisecond)
	}
}

func TestRequestAdmission(t *testing.T) {
	h := startEnv(t, manifests...)
	h.waitForPolicy(t)

	cases := []struct {
		name    string
		as      user
		owner   string
		bu      string
		update  func(*unstructured.Unstructured) // when set: create (must pass), then update as the same user
		allowed bool
		message string // denial message must contain this
	}{
		{name: "owner and bu match", as: productUser, owner: productUser.name, bu: "product", allowed: true},
		{name: "wrong owner", as: productUser, owner: "oidc:bob@x", bu: "product", message: "request-owner"},
		{name: "bu not member", as: productUser, owner: productUser.name, bu: "research", message: "business-unit"},
		{name: "missing bu label", as: productUser, owner: productUser.name, bu: "", message: "business-unit"},
		{name: "unknown bu", as: productUser, owner: productUser.name, bu: "finance", message: "business-unit"},
		{name: "platform any bu", as: platformUser, owner: platformUser.name, bu: "research", allowed: true},
		{
			name: "bu change on update", as: productUser, owner: productUser.name, bu: "product",
			update: func(o *unstructured.Unstructured) {
				labels := o.GetLabels()
				labels[buLabel] = "research"
				o.SetLabels(labels)
			},
			message: "business-unit",
		},
		{
			name: "owner change on update", as: productUser, owner: productUser.name, bu: "product",
			update: func(o *unstructured.Unstructured) {
				o.SetAnnotations(map[string]string{ownerAnnotation: "oidc:bob@x"})
			},
			message: "request-owner",
		},
		{name: "non-oidc user untouched", as: backstageSA, owner: "", bu: "", allowed: true},
	}

	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			client := h.as(t, tc.as)
			name := fmt.Sprintf("case-%d", i)

			created, err := client.Create(ctx, request(name, tc.owner, tc.bu), metav1.CreateOptions{})
			if tc.update != nil {
				if err != nil {
					t.Fatalf("setup create denied: %v", err)
				}
				tc.update(created)
				_, err = client.Update(ctx, created, metav1.UpdateOptions{})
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
			if !isPolicyDenial(err) {
				t.Fatalf("expected a denial by %s, got: %v", policyName, err)
			}
			if !strings.Contains(err.Error(), tc.message) {
				t.Fatalf("denial message %q does not contain %q", err.Error(), tc.message)
			}
		})
	}
}
