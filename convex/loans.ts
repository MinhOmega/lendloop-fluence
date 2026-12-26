import { ConvexError, v } from "convex/values";
import { query, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin, requireIdentity } from "./lib/auth";
import { availabilityDay } from "./clock";
import {
  datesOverlap,
  isOverdue,
  permissions,
  validateDates,
  type EventType,
  type Recipient,
} from "./lib/domain";

const maxResults = 200;

async function enqueue(ctx: MutationCtx, loan: Doc<"loans">, eventType: EventType, recipient: Recipient) {
  const now = Date.now();
  const eventId = await ctx.db.insert("automationEvents", {
    loanId: loan._id,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    eventType,
    status: loan.status,
    recipient,
    state: "queued",
    attempt: 0,
    nextAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliver, { eventId });
}

type Booking = Pick<Doc<"loans">, "toolId" | "startDate" | "endDate">;

const approvalErrors = {
  archived: "This listing was removed. Decline the request instead.",
  expired: "The requested start date has passed. Ask the borrower to request a new date.",
  booked: "That date range is already booked.",
};

async function conflictingApproval(ctx: QueryCtx, { toolId, startDate, endDate }: Booking, today: string) {
  // Approved ranges never overlap. In end-date order, only the first range
  // ending on or after our start can conflict. An overdue loan blocks all dates.
  const overdue = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) =>
      q.eq("toolId", toolId).eq("status", "approved").lt("endDate", today),
    )
    .first();
  if (overdue) return true;
  const next = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) =>
      q.eq("toolId", toolId).eq("status", "approved").gte("endDate", startDate),
    )
    .first();
  return next !== null && datesOverlap(next.startDate, next.endDate, startDate, endDate);
}

async function approvalBlocker(
  ctx: QueryCtx,
  booking: Booking,
  today: string,
): Promise<keyof typeof approvalErrors | null> {
  const tool = await ctx.db.get(booking.toolId);
  if (!tool || tool.deletedAt !== undefined) return "archived";
  if (booking.startDate < today) return "expired";
  if (await conflictingApproval(ctx, booking, today)) return "booked";
  return null;
}

async function summarize(ctx: QueryCtx, loans: Doc<"loans">[], actor: string) {
  const today = await availabilityDay(ctx);
  return Promise.all(
    loans.map(async (loan) => {
      const rights = permissions(loan.status, actor, loan.owner, loan.borrower);
      const approvalBlock = loan.status === "pending" ? await approvalBlocker(ctx, loan, today) : null;
      return {
        _id: loan._id,
        toolId: loan.toolId,
        toolName: loan.toolName,
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
        createdAt: loan.createdAt,
        updatedAt: loan.updatedAt,
        reminderSentAt: loan.reminderSentAt,
        overdue: isOverdue(loan.status, loan.endDate, today),
        approvalBlock,
        ...rights,
        canApprove: rights.canApprove && !approvalBlock,
      };
    }),
  );
}

async function getLoan(ctx: MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("Loan not found.");
  return loan;
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const actor = await requireIdentity(ctx);
    const today = await availabilityDay(ctx);
    const error = validateDates(startDate, endDate, today);
    if (error) throw new ConvexError(error);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.deletedAt !== undefined) throw new ConvexError("Listing not found.");
    if (tool.owner === actor.token) throw new ConvexError("You cannot borrow your own listing.");
    if (await conflictingApproval(ctx, { toolId, startDate, endDate }, today))
      throw new ConvexError(approvalErrors.booked);
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status_end", (q) =>
        q.eq("toolId", toolId).eq("status", "pending").gte("endDate", startDate),
      )
      .filter((q) => q.and(q.eq(q.field("borrower"), actor.token), q.lte(q.field("startDate"), endDate)))
      .first();
    if (pending) throw new ConvexError("You already requested this tool for an overlapping range.");
    const now = Date.now();
    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      owner: tool.owner,
      borrower: actor.token,
      startDate,
      endDate,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });
    await enqueue(ctx, await getLoan(ctx, loanId), "requested", "owner");
    return loanId;
  },
});

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireIdentity(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrower", actor.token))
      .order("desc")
      .take(maxResults);
    return summarize(ctx, loans, actor.token);
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireIdentity(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("owner", actor.token))
      .order("desc")
      .take(maxResults);
    return summarize(ctx, loans, actor.token);
  },
});

export const all = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(maxResults);
    return summarize(ctx, loans, actor.token);
  },
});

export const decide = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approve"), v.literal("decline")) },
  handler: async (ctx, { loanId, decision }) => {
    const actor = await requireIdentity(ctx);
    const loan = await getLoan(ctx, loanId);
    const rights = permissions(loan.status, actor.token, loan.owner, loan.borrower);
    const approving = decision === "approve";
    if (!(approving ? rights.canApprove : rights.canDecline)) {
      throw new ConvexError("Only the lender may decide a pending request.");
    }
    const status = approving ? "approved" : "declined";
    if (approving) {
      // Another request may have been approved since the board loaded.
      const block = await approvalBlocker(ctx, loan, await availabilityDay(ctx));
      if (block) throw new ConvexError(approvalErrors[block]);
    }
    const updatedAt = Date.now();
    await ctx.db.patch(loanId, { status, updatedAt });
    await enqueue(ctx, { ...loan, status, updatedAt }, status, "borrower");
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const actor = await requireIdentity(ctx);
    const loan = await getLoan(ctx, loanId);
    if (!permissions(loan.status, actor.token, loan.owner, loan.borrower).canReturn)
      throw new ConvexError("Only the lender or borrower can return an approved loan.");
    const updatedAt = Date.now();
    await ctx.db.patch(loanId, { status: "returned", updatedAt });
    await enqueue(
      ctx,
      { ...loan, status: "returned", updatedAt },
      "returned",
      actor.token === loan.owner ? "borrower" : "owner",
    );
  },
});
