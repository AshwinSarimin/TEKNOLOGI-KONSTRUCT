package main

import (
	"encoding/json"
	"io/ioutil"
	"log"
)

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
func approvalStatus(req Request, phase string, a Approval) map[string]interface{} {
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
	return approvalStatus(req, "waiting-for-pr-merge", Approval{State: approvalPending, URL: prURL})
}

// approvedStatus is written by the watcher once main holds the approved
// specification. The url comes from req.Status.Approval.URL (the link
// configure wrote, read back from the live object). Empty approvedBy and
// approvedAt are omitted: the already-onboarded fast path has no merge to
// attribute.
func approvedStatus(req Request, approvedBy, approvedAt string) map[string]interface{} {
	return approvalStatus(req, "provisioning", Approval{
		State:      approvalApproved,
		URL:        req.Status.Approval.URL,
		ApprovedBy: approvedBy,
		ApprovedAt: approvedAt,
	})
}

// rejectedStatus is written by the watcher when the approval PR was closed
// without merging.
func rejectedStatus(req Request, prURL string) map[string]interface{} {
	return approvalStatus(req, "approval-rejected", Approval{State: approvalRejected, URL: prURL})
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

func writeStatus(s map[string]interface{}) {
	data, _ := json.MarshalIndent(s, "", "  ")
	if err := ioutil.WriteFile("/kratix/metadata/status.json", data, 0644); err != nil {
		log.Printf("WARNING: write status: %v", err)
	}
}
