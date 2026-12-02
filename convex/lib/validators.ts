import { ConvexError, v, Infer } from "convex/values";

export const TOOL_CATEGORIES = [
  "power_tools",
  "hand_tools",
  "garden",
  "kitchen",
  "camping",
  "cleaning",
  "other",
] as const;

export const TOOL_CONDITIONS = ["new", "good", "fair", "worn"] as const;

export const toolCategory = v.union(...TOOL_CATEGORIES.map((c) => v.literal(c)));
export const toolCondition = v.union(...TOOL_CONDITIONS.map((c) => v.literal(c)));

export const role = v.union(v.literal("admin"), v.literal("user"));

// pending -> approved -> returned
//         -> declined
//         -> cancelled (by borrower, or when a listing is removed)
export const loanStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
  v.literal("cancelled"),
);

export const loanEventType = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.returned"),
  v.literal("loan.cancelled"),
);

export const deliveryStatus = v.union(
  v.literal("pending"),
  v.literal("delivered"),
  v.literal("failed"),
);

export const automationKind = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
);

export const automationStatus = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("failed"),
);

export type ToolCategory = Infer<typeof toolCategory>;
export type LoanStatus = Infer<typeof loanStatus>;
export type LoanEventType = Infer<typeof loanEventType>;

// ---------- input limits ----------
export const LIMITS = {
  nameMax: 80,
  descriptionMax: 500,
  maxLoanDays: 30,
  maxAdvanceDays: 90,
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function todayUtc(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function isValidDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}

/** Inclusive date ranges [aStart, aEnd] and [bStart, bEnd] overlap. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart <= bEnd && bStart <= aEnd;
}

export function cleanText(value: string, max: number, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new ConvexError(`${field} is required`);
  if (trimmed.length > max) throw new ConvexError(`${field} must be at most ${max} characters`);
  return trimmed;
}
