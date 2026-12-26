import { v, ConvexError } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { isOverdue, isValidDay, reminderKey, utcDay } from "./lib/domain";
import { signBody } from "./lib/webhook";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 60_000;
type Attempt = { attempt: number; event: Doc<"automationEvents"> };

export const beginAttempt = internalMutation({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }): Promise<Attempt | null> => {
    const event = await ctx.db.get(eventId);
    const now = Date.now();
    if (!event || event.state === "delivered") return null;
    // A lost workflow HTTP reply or a crashed action must not negate the committed receipt.
    if (event.notifiedAt !== undefined) {
      await ctx.db.patch(eventId, {
        state: "delivered",
        leaseUntil: undefined,
        lastError: undefined,
        updatedAt: now,
      });
      return null;
    }
    if (event.state === "failed") return null;
    if (event.state === "sending" && (event.leaseUntil ?? 0) > now) return null;
    if (event.state === "queued" && event.nextAt > now) return null;
    if (event.attempt >= MAX_ATTEMPTS) {
      await ctx.db.patch(eventId, {
        state: "failed",
        lastError: "Retry budget exhausted",
        updatedAt: now,
        leaseUntil: undefined,
      });
      return null;
    }
    const attempt = event.attempt + 1;
    await ctx.db.patch(eventId, {
      state: "sending",
      attempt,
      leaseUntil: now + LEASE_MS,
      nextAt: now + LEASE_MS,
      updatedAt: now,
    });
    // Watchdog is created in this transaction. It covers a crashed or interrupted action.
    await ctx.scheduler.runAfter(LEASE_MS + 1000, internal.automation.deliver, { eventId });
    return { attempt, event };
  },
});

export const finishAttempt = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    attempt: v.number(),
    ok: v.boolean(),
    reason: v.optional(v.string()),
    terminal: v.optional(v.boolean()),
  },
  handler: async (ctx, { eventId, attempt, ok, reason, terminal }) => {
    const event = await ctx.db.get(eventId);
    if (!event || event.state === "delivered") return;
    const now = Date.now();
    // Receipt is authoritative regardless of HTTP outcome, terminal error, attempt or exhausted retry budget.
    if (event.notifiedAt !== undefined) {
      await ctx.db.patch(eventId, {
        state: "delivered",
        leaseUntil: undefined,
        lastError: undefined,
        updatedAt: now,
      });
      return;
    }
    if (event.state !== "sending" || event.attempt !== attempt) return;
    if (ok) reason = "Workflow replied before notification receipt";
    if (terminal || attempt >= MAX_ATTEMPTS) {
      await ctx.db.patch(eventId, {
        state: "failed",
        lastError: reason ?? "Delivery failed",
        leaseUntil: undefined,
        updatedAt: now,
      });
      console.warn("lendloop.automation_failed", { eventId, attempt, reason: reason ?? "Delivery failed" });
      return;
    }
    const delay = Math.min(15_000 * 2 ** (attempt - 1), 300_000);
    await ctx.db.patch(eventId, {
      state: "queued",
      nextAt: now + delay,
      leaseUntil: undefined,
      lastError: reason ?? "Delivery failed",
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(delay, internal.automation.deliver, { eventId });
  },
});

export const deliver = internalAction({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }): Promise<void> => {
    const item: Attempt | null = await ctx.runMutation(internal.automation.beginAttempt, { eventId });
    if (!item) return;
    const url = process.env.LENDLOOP_N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
    if (!url || !secret || secret.length < 32) {
      await ctx.runMutation(internal.automation.finishAttempt, {
        eventId,
        attempt: item.attempt,
        ok: false,
        reason: "Automation not configured",
        terminal: true,
      });
      return;
    }
    const event = item.event;
    const raw = JSON.stringify({
      eventId,
      eventType: event.eventType,
      loanId: event.loanId,
      toolName: event.toolName,
      status: event.status,
      startDate: event.startDate,
      endDate: event.endDate,
      recipient: event.recipient,
    });
    let ok = false;
    let terminal = false;
    let reason: string | undefined;
    try {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = await signBody(secret, timestamp, raw);
      // No real outbound call is made unless an operator deliberately configures the webhook.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45_000);
      try {
        const response = await fetch(url, {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          headers: {
            "content-type": "application/json",
            "x-lendloop-timestamp": timestamp,
            "x-lendloop-signature": signature,
            "idempotency-key": eventId,
          },
          body: raw,
        });
        ok = response.ok;
        if (!ok) {
          reason = `Automation endpoint HTTP ${response.status}`;
          terminal =
            response.status >= 400 &&
            response.status < 500 &&
            response.status !== 408 &&
            response.status !== 429;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      reason = "Automation endpoint network error";
    }
    await ctx.runMutation(internal.automation.finishAttempt, {
      eventId,
      attempt: item.attempt,
      ok,
      reason,
      terminal,
    });
  },
});

export const overdueList = internalQuery({
  args: { day: v.string() },
  handler: async (ctx, { day: today }) => {
    // Internal HTTP caller supplies current UTC day in args, preventing a stale cached query across midnight.
    if (!isValidDay(today)) throw new ConvexError("Invalid UTC day.");
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .filter((q) => q.neq(q.field("reminderDay"), today))
      .take(6);
    return {
      hasMore: loans.length > 5,
      loans: loans.slice(0, 5).map((loan) => ({
        loanId: loan._id,
        toolName: loan.toolName,
        reminderKey: reminderKey(loan._id, today),
        endDate: loan.endDate,
      })),
    };
  },
});

export const recordReminder = internalMutation({
  args: { loanId: v.string(), reminderKey: v.string() },
  handler: async (ctx, args) => {
    const loanId: Id<"loans"> | null = ctx.db.normalizeId("loans", args.loanId);
    if (!loanId) throw new ConvexError("Invalid loan ID.");
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("Loan not found.");
    if (loan.reminderKey === args.reminderKey) return { ok: true as const, duplicate: true };
    const today = utcDay();
    if (!isOverdue(loan.status, loan.endDate, today) || args.reminderKey !== reminderKey(loanId, today)) {
      throw new ConvexError("Loan is not currently eligible for this reminder.");
    }
    await ctx.db.patch(loanId, {
      reminderSentAt: Date.now(),
      reminderDay: today,
      reminderKey: args.reminderKey,
    });
    return { ok: true as const, duplicate: false };
  },
});

export const recordNotification = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const id = ctx.db.normalizeId("automationEvents", eventId);
    if (!id) throw new ConvexError("Invalid event ID.");
    const event = await ctx.db.get(id);
    if (!event) throw new ConvexError("Event not found.");
    if (event.notifiedAt !== undefined) return { ok: true as const, duplicate: true };
    if (event.state !== "sending") throw new ConvexError("Event is not currently being delivered.");
    await ctx.db.patch(id, { notifiedAt: Date.now() });
    return { ok: true as const, duplicate: false };
  },
});
