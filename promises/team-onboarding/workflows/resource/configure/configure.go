package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/ioutil"
	"log"
	"strings"

	"gopkg.in/yaml.v2"
)

// orchestrationOwner/orchestrationRepo/baseBranch address every GitHub API call
// in this package (getFileContent, createBranch, putFile, createPullRequest,
// findPR, getPullRequest all need to know which repo, which branch). Sourced
// from platform-config (ConfigMap).
var (
	orchestrationOwner string
	orchestrationRepo  string
	baseBranch         string
)

func init() {
	orchestrationOwner = requireEnv("ORCHESTRATION_OWNER")
	orchestrationRepo = requireEnv("ORCHESTRATION_REPO")
	baseBranch = requireEnv("ORCHESTRATION_BASE_BRANCH")
}

// runConfigure opens a single PR in the ORCHESTRATION repo containing the team's SSoT
// definition, and records phase=waiting-for-pr-merge. It does NOT provision any
// resources — that only happens once pr-watcher confirms the PR was merged.
func runConfigure() {
	log.Println("TeamOnboarding configure stage starting...")

	raw, err := ioutil.ReadFile("/kratix/input/object.yaml")
	if err != nil {
		log.Fatalf("read request: %v", err)
	}
	var req Request
	if err := yaml.Unmarshal(raw, &req); err != nil {
		log.Fatalf("parse request: %v", err)
	}
	gh, err := newGitHubClient()
	if err != nil {
		log.Fatalf("github client: %v", err)
	}

	teamFilePath := fmt.Sprintf("model/organization/%s/teams/%s.yaml", req.Spec.BusinessUnit, req.Spec.AppName)
	if req.Metadata.UID == "" {
		log.Fatal("request metadata.uid is required for approval binding")
	}
	if err := validateResources(req); err != nil {
		log.Fatalf("invalid resources: %v", err)
	}
	teamYAML := renderTeamEntity(req)

	// Kratix re-runs this configure workflow for every existing resource whenever
	// the Promise definition changes. Without this check,
	// every promise.yaml update would re-open an approval PR for teams that are
	// already onboarded and provisioned. If the team file already exists on main
	// with exactly the content we'd render, there's nothing to review: skip the
	// PR and let pr-watcher proceed straight to provisioning.
	if existing, exists, err := gh.getFileContent(orchestrationOwner, orchestrationRepo, teamFilePath, baseBranch); err != nil {
		log.Fatalf("check existing team file: %v", err)
	} else if exists && existing == teamYAML {
		log.Printf("Team file %s already on %s with matching content — skipping PR, team is already onboarded", teamFilePath, baseBranch)
		// Already approved earlier: write Approved, not a Pending with an
		// empty url. approvedStatus keeps the url from the live object and
		// omits approvedBy/approvedAt, so the merge keeps the old record.
		writeStatus(approvedStatus(req, "", ""))
		writeNotify(req)
		log.Println("TeamOnboarding configure stage completed — already onboarded, no PR needed")
		return
	}

	branch := approvalBranch(req)
	mainSHA, err := gh.getDefaultBranchSHA(orchestrationOwner, orchestrationRepo, baseBranch)
	if err != nil {
		log.Fatalf("get default branch sha: %v", err)
	}
	if err := gh.createBranch(orchestrationOwner, orchestrationRepo, branch, mainSHA); err != nil {
		log.Fatalf("create branch: %v", err)
	}

	if err := gh.putFile(orchestrationOwner, orchestrationRepo, branch, teamFilePath,
		fmt.Sprintf("Add team: %s", req.Spec.AppName), teamYAML); err != nil {
		log.Fatalf("commit team definition: %v", err)
	}

	pr, err := gh.createPullRequest(orchestrationOwner, orchestrationRepo, branch, baseBranch,
		fmt.Sprintf("Add team: %s", req.Spec.AppName), renderPRBody(req))
	if err != nil {
		log.Fatalf("create pull request: %v", err)
	}
	log.Printf("Opened PR %s", pr.HTMLURL)

	writeConfigureStatus(req, pr.HTMLURL)
	writeNotify(req)

	log.Println("TeamOnboarding configure stage completed — awaiting PR approval")
}

func renderTeamEntity(req Request) string {
	var b strings.Builder
	fmt.Fprintf(&b, "apiVersion: backstage.io/v1alpha1\n")
	fmt.Fprintf(&b, "kind: Group\n")
	fmt.Fprintf(&b, "metadata:\n")
	fmt.Fprintf(&b, "  name: %s\n", req.Spec.AppName)
	fmt.Fprintf(&b, "  namespace: default\n")
	fmt.Fprintf(&b, "  description: %q\n", req.Spec.Description)
	fmt.Fprintf(&b, "  annotations:\n")
	fmt.Fprintf(&b, "    backstage.io/kubernetes-id: %s\n", req.Spec.AppName)
	fmt.Fprintf(&b, "    teknologi.io/onboarding-request-uid: %q\n", req.Metadata.UID)
	fmt.Fprintf(&b, "    teknologi.io/onboarding-environment: %q\n", req.Spec.Environment)
	fmt.Fprintf(&b, "    teknologi.io/onboarding-location: %q\n", req.Spec.Location)
	fmt.Fprintf(&b, "    teknologi.io/onboarding-namespace: %q\n", fmt.Sprint(req.Spec.Resources.Namespace))
	fmt.Fprintf(&b, "    teknologi.io/onboarding-keyvault: %q\n", fmt.Sprint(req.Spec.Resources.KeyVault))
	fmt.Fprintf(&b, "    teknologi.io/onboarding-storage-account: %q\n", fmt.Sprint(req.Spec.Resources.StorageAccount))
	fmt.Fprintf(&b, "    teknologi.io/onboarding-resource-group: %q\n", fmt.Sprint(req.Spec.Resources.ResourceGroup))
	fmt.Fprintf(&b, "    teknologi.io/onboarding-existing-resource-group: %q\n", req.Spec.Resources.ExistingResourceGroup)
	fmt.Fprintf(&b, "spec:\n")
	fmt.Fprintf(&b, "  type: team\n")
	fmt.Fprintf(&b, "  profile:\n")
	fmt.Fprintf(&b, "    displayName: %q\n", req.Spec.DisplayName)
	fmt.Fprintf(&b, "  parent: %s\n", req.Spec.BusinessUnit)
	fmt.Fprintf(&b, "  children: []\n")
	members := uniqueTeamMembers(req)
	if len(members) > 0 {
		fmt.Fprintf(&b, "  members:\n")
		for _, member := range members {
			fmt.Fprintf(&b, "    - %q\n", member)
		}
	}
	return b.String()
}

func uniqueTeamMembers(req Request) []string {
	seen := make(map[string]bool)
	var members []string
	for _, member := range append([]string{req.Spec.ProductOwner, req.Spec.EngineeringManager}, req.Spec.TeamMembers...) {
		if member == "" || seen[member] {
			continue
		}
		seen[member] = true
		members = append(members, member)
	}
	return members
}

// A request mutation gets a new approval branch. Generation also lets a later
// attempt at the same spec recover after an earlier PR was closed unmerged.
// The UID prevents an unrelated request from inheriting an old candidate.
func approvalBranch(req Request) string {
	digest := sha256.Sum256([]byte(renderTeamEntity(req)))
	return fmt.Sprintf("team/%s/%s/g%d-%x", req.Spec.AppName, req.Metadata.UID, req.Metadata.Generation, digest[:8])
}

func renderPRBody(req Request) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Registers **%s** (`%s`) in the organisation SSoT.\n\n", req.Spec.DisplayName, req.Spec.AppName)
	fmt.Fprintf(&b, "Opened automatically by the `team-onboarding` Kratix Promise.\n\n")
	fmt.Fprintf(&b, "### Requested resources (environment: `%s`)\n\n", req.Spec.Environment)
	fmt.Fprintf(&b, "Azure location: `%s`\n\n", req.Spec.Location)
	fmt.Fprintf(&b, "| Resource | Requested |\n|---|---|\n")
	fmt.Fprintf(&b, "| Kubernetes Namespace | %s |\n", checkmark(req.Spec.Resources.Namespace))
	fmt.Fprintf(&b, "| Azure resource group (new) | %s |\n", checkmark(req.Spec.Resources.ResourceGroup))
	if rg := req.Spec.Resources.ExistingResourceGroup; rg != "" {
		fmt.Fprintf(&b, "| Existing resource group | `%s` |\n", rg)
	}
	fmt.Fprintf(&b, "| Azure KeyVault | %s |\n", checkmark(req.Spec.Resources.KeyVault))
	fmt.Fprintf(&b, "| Azure Storage Account | %s |\n", checkmark(req.Spec.Resources.StorageAccount))
	fmt.Fprintf(&b, "\n**Merging this PR approves resource provisioning.** A `pr-watcher` pipeline stage is polling for the merge — once merged, a request for each resource above is created for its own Promise and provisioned automatically.\n")
	return b.String()
}

func checkmark(v bool) string {
	if v {
		return "✅"
	}
	return "—"
}

func writeConfigureStatus(req Request, prURL string) {
	writeStatus(pendingStatus(req, prURL))
}

func writeNotify(req Request) {
	notify := map[string]string{
		// Stage 2 waits for the team's XNamespace: the namespace is the one
		// resource every team gets, so it is what "TeamOnboarding is live" means.
		"resourceName":       fmt.Sprintf("%s-%s", req.Spec.AppName, req.Spec.Environment),
		"resourceType":       "TeamOnboarding",
		"requesterNamespace": req.Metadata.Namespace,
		"xrPlural":           "xnamespaces",
	}
	data, _ := json.MarshalIndent(notify, "", "  ")
	if err := ioutil.WriteFile("/kratix/metadata/notify.json", data, 0644); err != nil {
		log.Printf("WARNING: write notify: %v", err)
	}
}
