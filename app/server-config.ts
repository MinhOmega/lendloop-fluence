// Use the same setup check for the route, its providers and the Clerk proxy.
const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

export const appConfig =
  clerkKey && convexUrl && process.env.CLERK_SECRET_KEY ? { clerkKey, convexUrl } : null;
