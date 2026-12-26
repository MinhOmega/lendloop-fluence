import type { AuthConfig } from "convex/server";

// Configure the Clerk issuer in Convex, not in a client-controlled value.
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
