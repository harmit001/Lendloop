// Convex verifies Clerk-issued JWTs (template name: "convex").
// Set CLERK_JWT_ISSUER_DOMAIN on the Convex deployment, not in code.
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
};
