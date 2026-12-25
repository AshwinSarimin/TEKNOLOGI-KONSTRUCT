// The TeamOnboardingRequest CRD of promises/team-onboarding/promise.yaml,
// installed in a real kube-apiserver: its x-kubernetes-validations decide what
// a team can ask for, before a pipeline ever runs.
package policy

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
	"sigs.k8s.io/yaml"
)

func promiseAPI(t *testing.T, rel string) *apiextensionsv1.CustomResourceDefinition {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", rel))
	if err != nil {
		t.Fatal(err)
	}
	var promise struct {
		Spec struct {
			API map[string]interface{} `json:"api"`
		} `json:"spec"`
	}
	if err := yaml.Unmarshal(data, &promise); err != nil {
		t.Fatal(err)
	}
	crd := &apiextensionsv1.CustomResourceDefinition{}
	if err := runtime.DefaultUnstructuredConverter.FromUnstructured(promise.Spec.API, crd); err != nil {
		t.Fatal(err)
	}
	return crd
}

func TestTeamOnboardingResourcesValidation(t *testing.T) {
	if os.Getenv("KUBEBUILDER_ASSETS") == "" {
		t.Fatal("KUBEBUILDER_ASSETS is not set: run setup-envtest use 1.33.x -p path")
	}
	env := &envtest.Environment{CRDInstallOptions: envtest.CRDInstallOptions{
		CRDs: []*apiextensionsv1.CustomResourceDefinition{promiseAPI(t, "promises/team-onboarding/promise.yaml")},
	}}
	cfg, err := env.Start()
	if err != nil {
		t.Fatalf("start envtest: %v", err)
	}
	t.Cleanup(func() { _ = env.Stop() })
	client, err := dynamic.NewForConfig(cfg)
	if err != nil {
		t.Fatal(err)
	}
	gvr := schema.GroupVersionResource{Group: "marketplace.kratix.io", Version: "v1alpha1", Resource: "teamonboardingrequests"}

	const dev = "teknologi-eur1-dev-platform-rg"
	cases := []struct {
		name      string
		resources map[string]interface{} // nil: the field is left out
		wantErr   string                 // "": accepted
	}{
		{"resources left out: namespace only", nil, ""},
		{"namespace only", map[string]interface{}{"namespace": true}, ""},
		{"new group with key vault and storage", map[string]interface{}{"resourceGroup": true, "keyvault": true, "storageAccount": true}, ""},
		{"existing group with key vault", map[string]interface{}{"existingResourceGroup": dev, "keyvault": true}, ""},
		{"group only", map[string]interface{}{"resourceGroup": true}, ""},
		{"namespace false", map[string]interface{}{"namespace": false}, "namespace must be true"},
		{"key vault without a group", map[string]interface{}{"keyvault": true}, "needs a resource group"},
		{"storage account without a group", map[string]interface{}{"storageAccount": true}, "needs a resource group"},
		{"new and existing group", map[string]interface{}{"resourceGroup": true, "existingResourceGroup": dev}, "not both"},
		{"existing group with a bad name", map[string]interface{}{"existingResourceGroup": "my-group", "keyvault": true}, "must look like"},
		{"existing group with upper case", map[string]interface{}{"existingResourceGroup": "teknologi-eur1-dev-Platform-rg", "keyvault": true}, "must look like"},
	}
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			spec := map[string]interface{}{
				"appName": "app", "displayName": "App", "businessUnit": "product", "description": "d",
				"environment": "dev", "location": "westeurope",
			}
			if tc.resources != nil {
				spec["resources"] = tc.resources
			}
			obj := &unstructured.Unstructured{Object: map[string]interface{}{
				"apiVersion": "marketplace.kratix.io/v1alpha1", "kind": "TeamOnboardingRequest",
				"metadata": map[string]interface{}{"name": "t" + string(rune('a'+i)), "namespace": "default"},
				"spec":     spec,
			}}
			_, err := client.Resource(gvr).Namespace("default").Create(context.Background(), obj, metav1.CreateOptions{})
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("should be accepted: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("err = %v, want %q", err, tc.wantErr)
			}
		})
	}
}
