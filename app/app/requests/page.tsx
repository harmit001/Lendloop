"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <>
      <div className="page-head">
        <h1>My requests</h1>
      </div>
      {loans === undefined ? (
        <p className="empty">Loading…</p>
      ) : loans.length === 0 ? (
        <p className="empty">You haven&apos;t asked to borrow anything yet.</p>
      ) : (
        <div className="grid">
          {loans.map((l) => <LoanCard key={l._id} loan={l} view="borrower" />)}
        </div>
      )}
    </>
  );
}
