"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { errorMessage } from "@/lib/errors";
import { formatDate, timeAgo, todayIso } from "@/lib/format";

export type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

const STATUS_CLASS: Record<Loan["status"], string> = {
  pending: "warn",
  approved: "ok",
  declined: "danger",
  returned: "",
  cancelled: "",
};

const KIND_LABEL = {
  overdue_reminder: "Reminder",
  request_notification: "Notification",
} as const;

export function StatusBadge({ loan }: { loan: Pick<Loan, "status" | "overdue" | "startDate"> }) {
  if (loan.overdue) return <span className="badge danger">Overdue</span>;
  // An approved loan that hasn't started yet is booked, not out on loan.
  const label =
    loan.status === "approved" ? (loan.startDate > todayIso() ? "Approved" : "On loan") : loan.status;
  return <span className={`badge ${STATUS_CLASS[loan.status]}`}>{label}</span>;
}

export function Activity({ items }: { items: Loan["activity"] }) {
  if (!items.length) return null;
  return (
    <ul className="activity" aria-label="Automation activity">
      {items.map((a, i) => (
        <li key={i}>
          {KIND_LABEL[a.kind]}{" "}
          {a.status === "sent" ? "sent" : a.status === "failed" ? "failed" : "in progress"}{" "}
          {timeAgo(a.at)}
        </li>
      ))}
    </ul>
  );
}

export function LoanCard({ loan, view }: { loan: Loan; view: "borrower" | "lender" }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const cancel = useMutation(api.loans.cancel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="row">
        <h3>{loan.toolName}</h3>
        <span className="spacer" />
        <StatusBadge loan={loan} />
      </div>
      <p className="meta">
        {formatDate(loan.startDate)} → {formatDate(loan.endDate)} ·{" "}
        {view === "lender" ? `Requested by ${loan.borrowerName}` : `From ${loan.ownerName}`}
        {view === "borrower" && loan.ownerTrusted && (
          <>
            {" "}
            <span className="badge trusted">Trusted Lender</span>
          </>
        )}
      </p>

      <div className="row">
        {view === "lender" && loan.status === "pending" && (
          <>
            <button className="primary" disabled={busy} onClick={() => run(() => approve({ loanId: loan._id }))}>
              Approve
            </button>
            <button disabled={busy} onClick={() => run(() => decline({ loanId: loan._id }))}>
              Decline
            </button>
          </>
        )}
        {view === "lender" && loan.status === "approved" && (
          <button className="primary" disabled={busy} onClick={() => run(() => markReturned({ loanId: loan._id }))}>
            Mark returned
          </button>
        )}
        {view === "borrower" && loan.status === "pending" && (
          <button className="danger" disabled={busy} onClick={() => run(() => cancel({ loanId: loan._id }))}>
            Cancel request
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <Activity items={loan.activity} />
    </div>
  );
}
