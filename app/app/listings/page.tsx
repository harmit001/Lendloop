"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorMessage } from "@/lib/errors";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CONDITIONS,
  CONDITION_LABELS,
  Category,
  Condition,
  formatDate,
} from "@/lib/format";

type Listing = FunctionReturnType<typeof api.tools.myListings>[number];
type FormValues = { name: string; category: Category; condition: Condition; description: string };

const EMPTY: FormValues = { name: "", category: "power_tools", condition: "good", description: "" };

function ToolForm({
  initial = EMPTY,
  toolId,
  onDone,
}: {
  initial?: FormValues;
  toolId?: Id<"tools">;
  onDone: () => void;
}) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const [values, setValues] = useState<FormValues>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormValues>(k: K, v: FormValues[K]) => setValues((s) => ({ ...s, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (toolId) await update({ toolId, ...values });
      else await create(values);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h3>{toolId ? "Edit listing" : "List a tool"}</h3>
      <div className="field">
        <label htmlFor="name">Name</label>
        <input id="name" value={values.name} maxLength={80} required
          placeholder="e.g. Cordless drill" onChange={(e) => set("name", e.target.value)} />
      </div>
      <div className="two">
        <div className="field">
          <label htmlFor="category">Category</label>
          <select id="category" value={values.category} onChange={(e) => set("category", e.target.value as Category)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="condition">Condition</label>
          <select id="condition" value={values.condition} onChange={(e) => set("condition", e.target.value as Condition)}>
            {CONDITIONS.map((c) => <option key={c} value={c}>{CONDITION_LABELS[c]}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="description">Short description</label>
        <textarea id="description" value={values.description} maxLength={500} required
          placeholder="Comes with two batteries and a bit set." onChange={(e) => set("description", e.target.value)} />
      </div>
      <div className="row">
        <button className="primary" disabled={busy}>{toolId ? "Save changes" : "Publish listing"}</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function ListingCard({ tool }: { tool: Listing }) {
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (editing) {
    return (
      <ToolForm
        toolId={tool._id}
        initial={{ name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }}
        onDone={() => setEditing(false)}
      />
    );
  }

  const onDelete = async () => {
    if (!confirm(`Delete "${tool.name}"? Open requests will be cancelled.`)) return;
    setError(null);
    try {
      await remove({ toolId: tool._id });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="card">
      <div className="row">
        <h3>{tool.name}</h3>
        <span className="spacer" />
        {tool.availability === "available" ? (
          <span className="badge ok">Available</span>
        ) : (
          <span className="badge warn">On loan · back {tool.dueBack && formatDate(tool.dueBack)}</span>
        )}
      </div>
      <p className="meta">
        {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
        {tool.pendingRequests > 0 && ` · ${tool.pendingRequests} pending request${tool.pendingRequests > 1 ? "s" : ""}`}
      </p>
      <p style={{ margin: "6px 0 10px" }}>{tool.description}</p>
      <div className="row">
        <button onClick={() => setEditing(true)}>Edit</button>
        <button className="danger" onClick={onDelete}>Delete</button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export default function MyListingsPage() {
  const listings = useQuery(api.tools.myListings);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <div className="page-head">
        <h1>My listings</h1>
        {!adding && <button className="primary" onClick={() => setAdding(true)}>+ List a tool</button>}
      </div>
      {adding && (
        <div style={{ marginBottom: 16 }}>
          <ToolForm onDone={() => setAdding(false)} />
        </div>
      )}
      {listings === undefined ? (
        <p className="empty">Loading…</p>
      ) : listings.length === 0 ? (
        <p className="empty">You haven&apos;t listed anything yet.</p>
      ) : (
        <div className="grid">
          {listings.map((t) => <ListingCard key={t._id} tool={t} />)}
        </div>
      )}
    </>
  );
}
