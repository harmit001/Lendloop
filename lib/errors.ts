import { ConvexError } from "convex/values";

/** Show server-side validation messages; hide anything unexpected. */
export function errorMessage(err: unknown): string {
  if (err instanceof ConvexError) return String(err.data);
  return "Something went wrong. Please try again.";
}
