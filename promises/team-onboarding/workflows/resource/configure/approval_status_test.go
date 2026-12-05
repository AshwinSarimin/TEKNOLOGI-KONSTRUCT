package main

import (
	"encoding/json"
	"testing"

	"gopkg.in/yaml.v2"
)

// statusJSON round-trips a status map through JSON, the form Kratix reads
// from /kratix/metadata/status.json, so omitempty is part of what we test.
func statusJSON(t *testing.T, s map[string]interface{}) map[string]interface{} {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatalf("marshal status: %v", err)
	}
	var out map[string]interface{}
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("unmarshal status: %v", err)
	}
	return out
}

func approvalOf(t *testing.T, s map[string]interface{}) map[string]interface{} {
	t.Helper()
	a, ok := s["approval"].(map[string]interface{})
	if !ok {
		t.Fatalf("status has no approval block: %v", s)
	}
	return a
}

// assertCompleteStatus checks every status write carries the whole contract,
// so a key-by-key merge in Kratix never leaves a stale field from an earlier stage.
func assertCompleteStatus(t *testing.T, s map[string]interface{}, req Request) {
	t.Helper()
	if s["appName"] != req.Spec.AppName || s["environment"] != req.Spec.Environment {
		t.Fatalf("appName/environment missing: %v", s)
	}
	for _, legacy := range []string{"prUrl", "approvedBy", "approvedAt"} {
		if _, ok := s[legacy]; ok {
			t.Fatalf("legacy top-level key %q still written: %v", legacy, s)
		}
	}
	if _, ok := approvalOf(t, s)["url"]; !ok {
		t.Fatalf("approval.url key missing: %v", s)
	}
}

func TestApprovalStatus(t *testing.T) {
	req := approvalRequest()
	const prURL = "https://github.com/AshwinSarimin/TEKNOLOGI-KONSTRUCT-STATE/pull/42"

	t.Run("pending", func(t *testing.T) {
		s := statusJSON(t, pendingStatus(req, prURL))
		assertCompleteStatus(t, s, req)
		if s["phase"] != "waiting-for-pr-merge" {
			t.Fatalf("phase = %v", s["phase"])
		}
		a := approvalOf(t, s)
		if a["state"] != "Pending" || a["url"] != prURL {
			t.Fatalf("approval = %v", a)
		}
		if _, ok := a["approvedBy"]; ok {
			t.Fatalf("pending carries approvedBy: %v", a)
		}
	})

	t.Run("approved", func(t *testing.T) {
		r := req
		r.Status.Approval.URL = prURL
		s := statusJSON(t, approvedStatus(r, "ashwin", "2026-12-05T10:00:00Z"))
		assertCompleteStatus(t, s, req)
		if s["phase"] != "provisioning" {
			t.Fatalf("phase = %v", s["phase"])
		}
		a := approvalOf(t, s)
		if a["state"] != "Approved" || a["approvedBy"] != "ashwin" || a["approvedAt"] != "2026-12-05T10:00:00Z" {
			t.Fatalf("approval = %v", a)
		}
		if a["url"] != prURL {
			t.Fatalf("approved dropped the known url: %v", a)
		}
	})

	t.Run("approved fast path", func(t *testing.T) {
		s := statusJSON(t, approvedStatus(req, "", ""))
		assertCompleteStatus(t, s, req)
		a := approvalOf(t, s)
		if a["state"] != "Approved" {
			t.Fatalf("state = %v", a["state"])
		}
		for _, k := range []string{"approvedBy", "approvedAt"} {
			if _, ok := a[k]; ok {
				t.Fatalf("fast path writes empty %s: %v", k, a)
			}
		}
	})

	t.Run("rejected", func(t *testing.T) {
		s := statusJSON(t, rejectedStatus(req, prURL))
		assertCompleteStatus(t, s, req)
		a := approvalOf(t, s)
		if a["state"] != "Rejected" || a["url"] != prURL {
			t.Fatalf("approval = %v", a)
		}
		if _, ok := a["approvedBy"]; ok {
			t.Fatalf("rejected carries approvedBy: %v", a)
		}
	})
}

// The watcher is a fresh Job with an empty /kratix/metadata: the PR link
// written by configure only survives if it is read back from the live object.
func TestWatcherReadsExistingApprovalFromObject(t *testing.T) {
	obj := `
metadata:
  name: t
  uid: 11111111-1111-1111-1111-111111111111
spec:
  appName: approval-test
  environment: dev
status:
  phase: waiting-for-pr-merge
  approval:
    state: Pending
    url: https://github.com/o/r/pull/7
`
	var req Request
	if err := yaml.Unmarshal([]byte(obj), &req); err != nil {
		t.Fatalf("parse: %v", err)
	}
	if req.Status.Approval.URL != "https://github.com/o/r/pull/7" {
		t.Fatalf("status.approval.url not read: %+v", req.Status)
	}
	a := approvalOf(t, statusJSON(t, approvedStatus(req, "", "")))
	if a["url"] != "https://github.com/o/r/pull/7" {
		t.Fatalf("approved status lost the url: %v", a)
	}
}

// approvedFromMain returns a fresh Request; the watcher must carry the
// previous approval record over, or the fast path would blank it.
func TestWatcherApprovalCarriesPreviousRecord(t *testing.T) {
	live := approvalRequest()
	live.Status.Approval = Approval{State: "Approved", URL: "u", ApprovedBy: "ashwin", ApprovedAt: "t0"}
	approved, ok := approvedFromMain(live, renderTeamEntity(live))
	if !ok {
		t.Fatal("matching file should be accepted")
	}

	// No merged PR observed in this run: keep what the object already had.
	got := watcherApproval(approved, live, nil)
	if got.Status.Approval != (Approval{URL: "u", ApprovedBy: "ashwin", ApprovedAt: "t0"}) {
		t.Fatalf("previous record not carried: %+v", got.Status.Approval)
	}

	// A merged PR observed in this run wins.
	pr := &pullRequest{HTMLURL: "u2", Merged: true, MergedAt: "t1"}
	pr.MergedBy = &struct {
		Login string `json:"login"`
	}{Login: "bob"}
	got = watcherApproval(approved, live, pr)
	if got.Status.Approval != (Approval{URL: "u2", ApprovedBy: "bob", ApprovedAt: "t1"}) {
		t.Fatalf("merged PR not used: %+v", got.Status.Approval)
	}
}
