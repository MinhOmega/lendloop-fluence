import { query } from "./_generated/server";
import { isAdmin } from "./lib/auth";

export const me = query({
  args: {},
  handler: async (ctx) => {
    const id = await ctx.auth.getUserIdentity();
    if (!id) return null;
    return {
      role: isAdmin(id.tokenIdentifier) ? ("admin" as const) : ("user" as const),
      displayName: id.name ?? id.givenName ?? "Neighbor",
    };
  },
});
