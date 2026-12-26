import { internalMutation, type QueryCtx } from "./_generated/server";
import { utcDay } from "./lib/domain";

// A query's Date.now() may be cached until its subscriptions are invalidated.
// Read the daily server clock row to make reactive availability change at UTC midnight.
export async function availabilityDay(ctx: QueryCtx): Promise<string> {
  const row = await ctx.db
    .query("clock")
    .withIndex("by_key", (q) => q.eq("key", "availability"))
    .unique();
  const current = utcDay();
  return row && row.day > current ? row.day : current;
}

export const tick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const day = utcDay();
    const row = await ctx.db
      .query("clock")
      .withIndex("by_key", (q) => q.eq("key", "availability"))
      .unique();
    if (row) {
      if (row.day !== day) await ctx.db.patch(row._id, { day });
    } else await ctx.db.insert("clock", { key: "availability", day });
  },
});
