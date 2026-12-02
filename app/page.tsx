"use client";

import Link from "next/link";
import { Show, SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/format";

export default function PublicHome() {
  // Public, unauthenticated query: returns { name, category } only.
  const tools = useQuery(api.tools.listPublic);

  return (
    <>
      <header className="header">
        <div className="container">
          <Link href="/" className="logo">
            Lend<span>Loop</span>
          </Link>
          <div className="spacer" />
          <Show when="signed-in">
            <Link href="/app" className="btn primary">
              Open the board
            </Link>
          </Show>
        </div>
      </header>

      <div className="container">
        <section className="hero">
          <h1>Borrow what you need. Lend what you don&apos;t.</h1>
          <p>The neighborhood shelf for drills, ladders, tents and everything in between.</p>
          <Show when="signed-out">
            <SignInButton mode="modal" forceRedirectUrl="/app">
              <button className="primary">Sign in to lend or borrow</button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <Link href="/app" className="btn primary">
              Go to the board
            </Link>
          </Show>
        </section>

        <main>
          <div className="page-head">
            <h2>Available right now</h2>
            {tools && <span className="meta">{tools.length} {tools.length === 1 ? "tool" : "tools"}</span>}
          </div>
          {tools === undefined ? (
            <p className="empty">Loading…</p>
          ) : tools.length === 0 ? (
            <p className="empty">Nothing listed yet. Be the first to share a tool.</p>
          ) : (
            <div className="grid">
              {tools.map((t, i) => (
                <div className="card" key={`${t.name}-${i}`}>
                  <h3>{t.name}</h3>
                  <span className="badge">{CATEGORY_LABELS[t.category]}</span>
                </div>
              ))}
            </div>
          )}
        </main>
      </div>
    </>
  );
}
