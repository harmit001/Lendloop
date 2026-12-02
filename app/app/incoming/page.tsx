"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";

export default function IncomingRequestsPage() {
  const loans = useQuery(api.loans.incoming);
  const open = loans?.filter((l) => l.status === "pending" || l.status === "approved") ?? [];
  const past = loans?.filter((l) => l.status !== "pending" && l.status !== "approved") ?? [];

  return (
    <>
      <div className="page-head">
        <h1>Incoming requests</h1>
      </div>
      {loans === undefined ? (
        <p className="empty">Loading…</p>
      ) : loans.length === 0 ? (
        <p className="empty">No one has asked to borrow your tools yet.</p>
      ) : (
        <div className="stack">
          <h2>Needs attention</h2>
          {open.length ? (
            <div className="grid">{open.map((l) => <LoanCard key={l._id} loan={l} view="lender" />)}</div>
          ) : (
            <p className="meta">All caught up.</p>
          )}
          {past.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>History</h2>
              <div className="grid">{past.map((l) => <LoanCard key={l._id} loan={l} view="lender" />)}</div>
            </>
          )}
        </div>
      )}
    </>
  );
}
