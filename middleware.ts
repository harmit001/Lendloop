import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// UX-level gate only. Real authorization is enforced inside every Convex
// function (see convex/lib/auth.ts) — never trust the UI or the edge alone.
const isProtectedRoute = createRouteMatcher(["/app(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isProtectedRoute(req)) await auth.protect();
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
