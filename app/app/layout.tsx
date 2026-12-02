"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useStoreUser } from "@/components/useStoreUser";

const LINKS = [
  { href: "/app", label: "All tools" },
  { href: "/app/listings", label: "My listings" },
  { href: "/app/requests", label: "My requests" },
  { href: "/app/incoming", label: "Incoming requests" },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { isLoading } = useStoreUser();
  const me = useQuery(api.users.me);

  // Admin link is a convenience only — admin queries/mutations re-check the role.
  const links = me?.role === "admin" ? [...LINKS, { href: "/app/admin", label: "Admin" }] : LINKS;

  return (
    <>
      <header className="header">
        <div className="container">
          <Link href="/" className="logo">
            Lend<span>Loop</span>
          </Link>
          <nav className="nav">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={pathname === l.href ? "active" : ""}>
                {l.label}
              </Link>
            ))}
          </nav>
          {me?.trustedLender && <span className="badge trusted">Trusted Lender</span>}
          <UserButton />
        </div>
      </header>
      <main>
        <div className="container">{isLoading ? <p className="empty">Loading…</p> : children}</div>
      </main>
    </>
  );
}
