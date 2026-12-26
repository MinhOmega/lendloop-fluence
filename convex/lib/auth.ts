import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type Ctx = MutationCtx | QueryCtx;

export function isAdmin(tokenIdentifier: string): boolean {
  // Server-only allowlist of canonical Clerk identities. Never derive from client claims or email.
  return (process.env.LENDLOOP_ADMIN_TOKEN_IDENTIFIERS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(tokenIdentifier);
}

export async function requireIdentity(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Sign in to continue.");
  return {
    token: identity.tokenIdentifier,
    role: isAdmin(identity.tokenIdentifier) ? ("admin" as const) : ("user" as const),
    displayName: identity.name ?? identity.givenName ?? "Neighbor",
  };
}

export async function requireAdmin(ctx: Ctx) {
  const who = await requireIdentity(ctx);
  if (who.role !== "admin") throw new ConvexError("Admin access required.");
  return who;
}
