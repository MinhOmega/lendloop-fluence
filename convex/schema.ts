import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const loanStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
);
export const eventType = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
);

export default defineSchema({
  clock: defineTable({ key: v.literal("availability"), day: v.string() }).index("by_key", ["key"]),
  tools: defineTable({
    owner: v.string(),
    name: v.string(),
    category: v.string(),
    condition: v.string(),
    description: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_owner", ["owner"])
    .index("by_category", ["category"]),
  lenders: defineTable({ tokenIdentifier: v.string(), trusted: v.boolean() }).index("by_token", [
    "tokenIdentifier",
  ]),
  loans: defineTable({
    toolId: v.id("tools"),
    toolName: v.string(),
    owner: v.string(),
    borrower: v.string(),
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
    createdAt: v.number(),
    updatedAt: v.number(),
    reminderSentAt: v.optional(v.number()),
    reminderDay: v.optional(v.string()),
    reminderKey: v.optional(v.string()),
  })
    .index("by_owner", ["owner"])
    .index("by_borrower", ["borrower"])
    .index("by_tool_status_end", ["toolId", "status", "endDate"])
    .index("by_status_endDate", ["status", "endDate"]),
  automationEvents: defineTable({
    loanId: v.id("loans"),
    toolName: v.string(),
    eventType,
    status: loanStatus,
    startDate: v.string(),
    endDate: v.string(),
    recipient: v.union(v.literal("owner"), v.literal("borrower")),
    state: v.union(v.literal("queued"), v.literal("sending"), v.literal("delivered"), v.literal("failed")),
    attempt: v.number(),
    nextAt: v.number(),
    leaseUntil: v.optional(v.number()),
    notifiedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_state_next", ["state", "nextAt"]),
});
