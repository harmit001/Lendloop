import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type Ctx = QueryCtx | MutationCtx;

/**
 * Resolve the caller from the Clerk JWT verified by Convex.
 * The users row is the single source of truth for the role — the client
 * never sends a role, and Clerk metadata is not trusted for authorization.
 */
export async function getCurrentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const user = await getCurrentUser(ctx);
  if (!user) throw new ConvexError("Not authenticated");
  return user;
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") throw new ConvexError("Forbidden: admin only");
  return user;
}

/** Owner-or-admin check used for listing removal. */
export function canManageTool(user: Doc<"users">, tool: Doc<"tools">): boolean {
  return user.role === "admin" || tool.ownerId === user._id;
}

/** Admin bootstrap: comma-separated emails in the Convex env var ADMIN_EMAILS. */
export function isBootstrapAdmin(email: string | undefined): boolean {
  if (!email) return false;
  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(email.toLowerCase());
}
