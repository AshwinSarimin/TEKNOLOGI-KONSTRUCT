package main

import (
	"encoding/json"
	"fmt"
	"io/ioutil"
	"log"
	"path/filepath"
)

// metadataDir is where Kratix reads status.yaml and workflow-control.yaml
// from. A variable so tests can point it at a temp dir.
var metadataDir = "/kratix/metadata"

// Approval is the status.approval contract the Headlamp plugin reads. It is
// the only place the approval state lives; the old top-level prUrl,
// approvedBy and approvedAt fields are gone. The yaml tags let the watcher
// read the block back from /kratix/input/object.yaml.
type Approval struct {
	State      string `json:"state" yaml:"state"`
	URL        string `json:"url" yaml:"url"`
	ApprovedBy string `json:"approvedBy,omitempty" yaml:"approvedBy"`
	ApprovedAt string `json:"approvedAt,omitempty" yaml:"approvedAt"`
}

const (
	approvalPending  = "Pending"
	approvalApproved = "Approved"
	approvalRejected = "Rejected"
)

// Every status write returns the complete map (phase, appName, environment
// and the whole approval block), so whichever stage wrote last fully
// describes the approval, whatever way Kratix merges status maps.
func approvalStatus(req Request, phase string, a interface{}) map[string]interface{} {
	return map[string]interface{}{
		"phase":       phase,
		"appName":     req.Spec.AppName,
		"environment": req.Spec.Environment,
		"approval":    a,
	}
}

// pendingStatus is written by the configure stage. prURL is "" when the team
// is already onboarded and no PR was opened.
func pendingStatus(req Request, prURL string) map[string]interface{} {
	return approvalStatus(req, "waiting-for-pr-merge", unapproved(approvalPending, prURL))
}

// unapproved builds the approval block for Pending and Rejected. Kratix
// applies status as a JSON merge patch, so an omitted key keeps its old
// value: approvedBy and approvedAt are set to null explicitly to remove a
// stale record from an earlier Approved run.
func unapproved(state, url string) map[string]interface{} {
	return map[string]interface{}{
		"state":      state,
		"url":        url,
		"approvedBy": nil,
		"approvedAt": nil,
	}
}

// approvedStatus is written by the watcher once main holds the approved
// specification. The url comes from req.Status.Approval.URL (the link
// configure wrote, read back from the live object). Empty approvedBy and
// approvedAt are omitted: the already-onboarded fast path has no merge to
// attribute.
func approvedStatus(req Request, approvedBy, approvedAt string) map[string]interface{} {
	s := approvalStatus(req, "provisioning", Approval{
		State:      approvalApproved,
		URL:        req.Status.Approval.URL,
		ApprovedBy: approvedBy,
		ApprovedAt: approvedAt,
	})
	if len(req.Status.Children) > 0 {
		s["children"] = req.Status.Children
	}
	return s
}

// rejectedStatus is written by the watcher when the approval PR was closed
// without merging. message tells the requester how to recover.
func rejectedStatus(req Request, prURL string) map[string]interface{} {
	s := approvalStatus(req, "approval-rejected", unapproved(approvalRejected, prURL))
	s["message"] = rejectedMessage(prURL)
	return s
}

func rejectedMessage(prURL string) string {
	return fmt.Sprintf("The approval PR %s was closed without merging. Ask the platform team to delete this TeamOnboardingRequest, then submit it again.", prURL)
}

// rejectApproval ends the watcher for a PR closed without merging. It must
// not exit non-zero: Kratix applies status.yaml only after the pipeline
// containers succeed. Rejected is written, then the workflow is suspended so
// Kratix stops retrying; the caller returns with exit code 0.
func rejectApproval(req Request, prURL string) {
	writeStatus(rejectedStatus(req, prURL))
	writeWorkflowControl(workflowControl{Suspend: true, Message: rejectedMessage(prURL)})
}

// watcherApproval sets the approval record on the request decoded from main
// (approvedFromMain returns a fresh Request without status). A merged PR seen
// in this run wins; otherwise the record already on the live object is kept,
// so a later fast-path run does not blank who approved.
func watcherApproval(approved, live Request, pr *pullRequest) Request {
	a := Approval{
		URL:        live.Status.Approval.URL,
		ApprovedBy: live.Status.Approval.ApprovedBy,
		ApprovedAt: live.Status.Approval.ApprovedAt,
	}
	if pr != nil && pr.Merged {
		a.URL = pr.HTMLURL
		a.ApprovedAt = pr.MergedAt
		a.ApprovedBy = ""
		if pr.MergedBy != nil {
			a.ApprovedBy = pr.MergedBy.Login
		}
	}
	approved.Status.Approval = a
	return approved
}

// writeStatus writes /kratix/metadata/status.yaml, the only status file
// Kratix reads. The content is JSON, which is valid YAML.
func writeStatus(s map[string]interface{}) {
	data, _ := json.MarshalIndent(s, "", "  ")
	if err := ioutil.WriteFile(filepath.Join(metadataDir, "status.yaml"), data, 0644); err != nil {
		log.Printf("WARNING: write status: %v", err)
	}
}
