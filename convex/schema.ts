import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  automationKind,
  automationStatus,
  deliveryStatus,
  loanEventType,
  loanStatus,
  role,
  toolCategory,
  toolCondition,
} from "./lib/validators";

export default defineSchema({
  // One row per Clerk user. Role lives here (server-side), never in the client.
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategory,
    condition: toolCondition,
    description: v.string(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  // A borrow request and, once approved, the loan itself.
  loans: defineTable({
    toolId: v.id("tools"),
    toolName: v.string(), // snapshot so history survives listing removal
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD (UTC)
    endDate: v.string(), // YYYY-MM-DD (UTC), inclusive due date
    status: loanStatus,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_status_endDate", ["status", "endDate"]),

  // Transactional outbox for Convex -> n8n webhooks. Written in the same
  // mutation as the state change, delivered asynchronously with retries.
  webhookDeliveries: defineTable({
    eventId: v.string(),
    eventType: loanEventType,
    loanId: v.id("loans"),
    recipient: v.union(v.literal("owner"), v.literal("borrower")),
    status: deliveryStatus,
    attempts: v.number(),
    lastError: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
  })
    .index("by_eventId", ["eventId"])
    .index("by_status", ["status"]),

  // Write-backs from n8n. idempotencyKey is unique per logical action
  // (e.g. "overdue:<loanId>:<runDate>"), so retries never duplicate rows.
  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    kind: automationKind,
    status: automationStatus,
    attempts: v.number(),
    claimedAt: v.number(),
    completedAt: v.optional(v.number()),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),
});
