"use client";

import { useCallback, useEffect, useState } from "react";

type Approval = {
  id: string;
  tool_key: string;
  status: "pending" | "approved" | "rejected" | "consumed" | "expired";
  expires_at: string;
  approved_at: string | null;
  rejected_at: string | null;
  consumed_at: string | null;
  created_at: string;
  preview: Record<string, unknown> | null;
};

export default function AgentToolApprovalsPanel({ employeeId }: { employeeId: string }) {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [canApprove, setCanApprove] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tool-approvals`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load approval requests.");
      setApprovals(Array.isArray(data.approvals) ? data.approvals : []);
      setCanApprove(data.can_approve === true);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load approval requests.");
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function decide(approvalId: string, action: "approve" | "reject") {
    setBusy(approvalId);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/tool-approvals`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approval_id: approvalId, action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Approval decision failed.");
      setNotice(action === "approve" ? "Action approved and executed successfully." : "Action rejected.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Approval decision failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="agent-approvals-card">
      <div className="agent-approvals-head">
        <div>
          <span className="agent-approvals-eyebrow">CONTROL CENTER</span>
          <h3>Action approvals</h3>
          <p>Review high-impact actions requested by this AI employee. Approval never bypasses tool or provider safety checks.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || !!busy}>Refresh</button>
      </div>
      {error && <p className="agent-approvals-error" role="alert">{error}</p>}
      {notice && <p className="agent-approvals-notice" role="status">{notice}</p>}
      {loading ? <p className="agent-approvals-empty">Loading approval requests…</p> :
        approvals.length === 0 ? <p className="agent-approvals-empty">No action approvals have been requested yet.</p> :
        <div className="agent-approvals-list">
          {approvals.map((approval) => {
            const pending = approval.status === "pending" && new Date(approval.expires_at).getTime() > Date.now();
            return (
              <article className="agent-approval-row" key={approval.id}>
                <div className="agent-approval-main">
                  <div>
                    <strong>{approval.tool_key}</strong>
                    <small>Requested {new Date(approval.created_at).toLocaleString()}</small>
                  </div>
                  <span className={`agent-approval-status ${approval.status}`}>{approval.status}</span>
                </div>
                {pending && <p className="agent-approval-expiry">Expires {new Date(approval.expires_at).toLocaleString()}</p>}
                {canApprove && approval.preview && <details className="agent-approval-preview">
                  <summary>Review action details</summary>
                  <pre>{JSON.stringify(approval.preview, null, 2)}</pre>
                </details>}
                {pending && canApprove && <div className="agent-approval-actions">
                  <button type="button" onClick={() => void decide(approval.id, "approve")} disabled={busy === approval.id}>{busy === approval.id ? "Saving…" : "Approve"}</button>
                  <button type="button" className="secondary" onClick={() => void decide(approval.id, "reject")} disabled={busy === approval.id}>Reject</button>
                </div>}
              </article>
            );
          })}
        </div>
      }
      {!canApprove && !loading && <p className="agent-approvals-footnote">Only workspace owners and admins can approve or reject actions.</p>}
    </section>
  );
}
