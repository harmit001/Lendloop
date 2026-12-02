"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/errors";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CONDITION_LABELS,
  Category,
  formatDate,
  todayIso,
} from "@/lib/format";

type Tool = FunctionReturnType<typeof api.tools.listAll>[number];

function BorrowForm({ tool, onDone }: { tool: Tool; onDone: () => void }) {
  const request = useMutation(api.loans.request);
  const today = todayIso();
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await request({ toolId: tool._id, startDate, endDate });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} style={{ marginTop: 10 }}>
      <div className="two">
        <div className="field">
          <label htmlFor={`s-${tool._id}`}>From</label>
          <input id={`s-${tool._id}`} type="date" min={today} value={startDate}
            onChange={(e) => { setStart(e.target.value); if (e.target.value > endDate) setEnd(e.target.value); }} required />
        </div>
        <div className="field">
          <label htmlFor={`e-${tool._id}`}>Until</label>
          <input id={`e-${tool._id}`} type="date" min={startDate} value={endDate}
            onChange={(e) => setEnd(e.target.value)} required />
        </div>
      </div>
      <div className="row">
        <button className="primary" disabled={busy}>Send request</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function ToolCard({ tool }: { tool: Tool }) {
  const [borrowing, setBorrowing] = useState(false);
  const [sent, setSent] = useState(false);

  return (
    <div className="card">
      <div className="row">
        <h3>{tool.name}</h3>
        <span className="spacer" />
        {tool.availability === "available" ? (
          <span className="badge ok">Available</span>
        ) : (
          <span className="badge warn">On loan{tool.dueBack ? ` · back ${formatDate(tool.dueBack)}` : ""}</span>
        )}
      </div>
      <p className="meta">
        {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} condition
      </p>
      <p style={{ margin: "6px 0 10px" }}>{tool.description}</p>
      <p className="meta">
        {tool.isMine ? "Your listing" : `Lent by ${tool.ownerName}`}{" "}
        {tool.ownerTrusted && <span className="badge trusted">Trusted Lender</span>}
      </p>
      {tool.upcoming.length > 0 && (
        <p className="meta">
          Booked: {tool.upcoming.map((u) => `${formatDate(u.startDate)}–${formatDate(u.endDate)}`).join(", ")}
        </p>
      )}
      {!tool.isMine && !borrowing && (
        <div className="row" style={{ marginTop: 8 }}>
          <button className="primary" onClick={() => { setBorrowing(true); setSent(false); }}>
            Request to borrow
          </button>
          {sent && <span className="meta">Request sent ✓</span>}
        </div>
      )}
      {borrowing && <BorrowForm tool={tool} onDone={() => { setBorrowing(false); setSent(true); }} />}
    </div>
  );
}

export default function BrowsePage() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.listAll, category ? { category } : {});

  return (
    <>
      <div className="page-head">
        <h1>All tools</h1>
        <div style={{ minWidth: 200 }}>
          <label htmlFor="cat" className="sr-only">Category</label>
          <select id="cat" value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </div>
      </div>
      {tools === undefined ? (
        <p className="empty">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="empty">No tools in this category yet.</p>
      ) : (
        <div className="grid">
          {tools.map((t) => <ToolCard key={t._id} tool={t} />)}
        </div>
      )}
    </>
  );
}
