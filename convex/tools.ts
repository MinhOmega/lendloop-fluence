import { v, ConvexError } from "convex/values";
import { query, mutation, type QueryCtx, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin, requireIdentity } from "./lib/auth";
import { cleanTool } from "./lib/domain";
import { availabilityDay } from "./clock";

const fields = { name: v.string(), category: v.string(), condition: v.string(), description: v.string() };
const maxResults = 200;

async function occupiedToday(ctx: QueryCtx, toolId: Id<"tools">, today: string): Promise<boolean> {
  // Past-due but unreturned loans remain occupied. A future reservation does not occupy today.
  const next = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .first();
  return next !== null && next.startDate <= today;
}

async function summarize(ctx: QueryCtx, tool: Doc<"tools">, actor: string, today: string) {
  const occupied = await occupiedToday(ctx, tool._id, today);
  const trusted = await ctx.db
    .query("lenders")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", tool.owner))
    .unique();
  return {
    _id: tool._id,
    name: tool.name,
    category: tool.category,
    condition: tool.condition,
    description: tool.description,
    available: !occupied,
    isTrustedLender: trusted?.trusted ?? false,
    isOwner: actor === tool.owner,
  };
}

async function findTool(ctx: MutationCtx, toolId: Id<"tools">) {
  const tool = await ctx.db.get(toolId);
  if (!tool || tool.deletedAt !== undefined) throw new ConvexError("Listing not found.");
  return tool;
}

export const publicList = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .order("desc")
      .take(maxResults);
    // Every public field is deliberately projected. No owner ID, dates, description, or trust info.
    const today = await availabilityDay(ctx);
    const availability = await Promise.all(
      tools.map(async (tool) => ({ tool, occupied: await occupiedToday(ctx, tool._id, today) })),
    );
    return availability
      .filter(({ occupied }) => !occupied)
      .map(({ tool: { name, category } }) => ({ name, category }));
  },
});

export const list = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireIdentity(ctx);
    const category = args.category?.trim();
    const selection = category
      ? ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category))
      : ctx.db.query("tools");
    const tools = await selection
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .order("desc")
      .take(maxResults);
    const today = await availabilityDay(ctx);
    return Promise.all(tools.map((tool) => summarize(ctx, tool, actor.token, today)));
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireIdentity(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("owner", actor.token))
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .order("desc")
      .take(maxResults);
    const today = await availabilityDay(ctx);
    return Promise.all(tools.map((tool) => summarize(ctx, tool, actor.token, today)));
  },
});

export const create = mutation({
  args: fields,
  handler: async (ctx, args) => {
    const actor = await requireIdentity(ctx);
    const details = cleanTool(args);
    const now = Date.now();
    return ctx.db.insert("tools", { ...details, owner: actor.token, createdAt: now, updatedAt: now });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...fields },
  handler: async (ctx, { toolId, ...fields }) => {
    const actor = await requireIdentity(ctx);
    const tool = await findTool(ctx, toolId);
    // Admin may remove any listing but may not impersonate the owner to edit it.
    if (tool.owner !== actor.token) throw new ConvexError("Only the owner may edit this listing.");
    await ctx.db.patch(toolId, { ...cleanTool(fields), updatedAt: Date.now() });
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const actor = await requireIdentity(ctx);
    const tool = await findTool(ctx, toolId);
    if (tool.owner !== actor.token && actor.role !== "admin")
      throw new ConvexError("You cannot remove this listing.");
    // Soft delete: participants retain loan history, approved returns remain possible, and no new request/approval is permitted.
    await ctx.db.patch(toolId, { deletedAt: Date.now(), updatedAt: Date.now() });
  },
});

export const setTrusted = mutation({
  args: { toolId: v.id("tools"), trusted: v.boolean() },
  handler: async (ctx, { toolId, trusted }) => {
    await requireAdmin(ctx);
    const tool = await findTool(ctx, toolId);
    const existing = await ctx.db
      .query("lenders")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", tool.owner))
      .unique();
    if (existing) await ctx.db.patch(existing._id, { trusted });
    else await ctx.db.insert("lenders", { tokenIdentifier: tool.owner, trusted });
  },
});
