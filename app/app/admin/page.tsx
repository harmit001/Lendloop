"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Activity, StatusBadge } from "@/components/LoanCard";
import { errorMessage } from "@/lib/errors";
import { CATEGORY_LABELS, formatDate, timeAgo } from "@/lib/format";

type LoanStatus = "pending" | "approved" | "declined" | "returned" | "cancelled";

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="empty">Loading…</p>;
  // UI guard only; every admin query/mutation calls requireAdmin() server-side.
  if (me?.role !== "admin") return <p className="empty">Admins only.</p>;
  return <AdminPanels />;
}

function AdminPanels() {
  const [status, setStatus] = useState<LoanStatus | "">("");
  const loans = useQuery(api.loans.adminListAll, status ? { status } : {});
  const users = useQuery(api.users.listForAdmin);
  const tools = useQuery(api.tools.listAll, {});
  const failed = useQuery(api.loans.adminFailedDeliveries);

  const setTrusted = useMutation(api.users.setTrustedLender);
  const removeTool = useMutation(api.tools.remove);
  const retry = useMutation(api.admin.retryDelivery);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="stack" style={{ gap: 28 }}>
      <h1>Admin</h1>
      {error && <p className="error">{error}</p>}

      {failed && failed.length > 0 && (
        <section className="card">
          <h2>Failed automation deliveries</h2>
          <p className="meta">These webhooks to n8n exhausted their automatic retries.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Event</th><th>Attempts</th><th>Last error</th><th>When</th><th /></tr></thead>
              <tbody>
                {failed.map((d) => (
                  <tr key={d._id}>
                    <td>{d.eventType}</td>
                    <td>{d.attempts}</td>
                    <td className="meta">{d.lastError}</td>
                    <td className="meta">{timeAgo(d.at)}</td>
                    <td><button onClick={() => run(() => retry({ deliveryId: d._id }))}>Retry</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section>
        <div className="page-head">
          <h2>All loans</h2>
          <select style={{ maxWidth: 200 }} value={status} onChange={(e) => setStatus(e.target.value as LoanStatus | "")}>
            <option value="">All statuses</option>
            {(["pending", "approved", "declined", "returned", "cancelled"] as const).map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="table-wrap card">
          <table>
            <thead><tr><th>Tool</th><th>Lender</th><th>Borrower</th><th>Dates</th><th>Status</th><th>Automation</th></tr></thead>
            <tbody>
              {loans?.map((l) => (
                <tr key={l._id}>
                  <td>{l.toolName}</td>
                  <td>{l.ownerName}</td>
                  <td>{l.borrowerName}</td>
                  <td>{formatDate(l.startDate)} → {formatDate(l.endDate)}</td>
                  <td><StatusBadge loan={l} /></td>
                  <td><Activity items={l.activity.slice(0, 2)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {loans?.length === 0 && <p className="empty">No loans.</p>}
        </div>
      </section>

      <section>
        <h2>Lenders</h2>
        <div className="table-wrap card">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Trusted Lender</th></tr></thead>
            <tbody>
              {users?.map((u) => (
                <tr key={u._id}>
                  <td>{u.name}</td>
                  <td className="meta">{u.email}</td>
                  <td>{u.role}</td>
                  <td>
                    <label className="row" style={{ margin: 0 }}>
                      <input type="checkbox" style={{ width: "auto" }} checked={u.trustedLender}
                        onChange={(e) => run(() => setTrusted({ userId: u._id as Id<"users">, trusted: e.target.checked }))} />
                      {u.trustedLender ? "Trusted" : "—"}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>Moderate listings</h2>
        <div className="table-wrap card">
          <table>
            <thead><tr><th>Tool</th><th>Category</th><th>Owner</th><th /></tr></thead>
            <tbody>
              {tools?.map((t) => (
                <tr key={t._id}>
                  <td>{t.name}</td>
                  <td>{CATEGORY_LABELS[t.category]}</td>
                  <td>{t.ownerName}</td>
                  <td>
                    <button className="danger" onClick={() => {
                      if (confirm(`Remove "${t.name}"? Open requests will be cancelled.`)) run(() => removeTool({ toolId: t._id }));
                    }}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
