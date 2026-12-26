/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { MAX_BODY_BYTES, signBody } from "../convex/lib/webhook";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const now = Date.parse("2026-12-26T12:00:00.000Z");
const SECRET = "test-only-not-a-real-secret-456789abcdef";
const owner = { tokenIdentifier: "test|owner", name: "Owner" };
const borrower = { tokenIdentifier: "test|borrower", name: "Borrower" };
const other = { tokenIdentifier: "test|other", name: "Other" };
const admin = { tokenIdentifier: "test|admin", name: "Admin" };
const toolFields = {
  name: "Cordless drill",
  category: "DIY",
  condition: "Good",
  description: "Synthetic sample",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("LENDLOOP_ADMIN_TOKEN_IDENTIFIERS", admin.tokenIdentifier);
  vi.stubEnv("LENDLOOP_WEBHOOK_SECRET", SECRET);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function testApp() {
  return convexTest(schema, modules);
}

async function fixture() {
  const t = testApp();
  const o = t.withIdentity(owner);
  const b = t.withIdentity(borrower);
  const x = t.withIdentity(other);
  const a = t.withIdentity(admin);
  const toolId = await o.mutation(api.tools.create, toolFields);
  return { t, o, b, x, a, toolId };
}

async function signed(body: object, when = now, rawOverride?: string) {
  const bodyText = JSON.stringify(body);
  const timestamp = String(Math.floor(when / 1000));
  const signature = await signBody(SECRET, timestamp, bodyText);
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lendloop-timestamp": timestamp,
      "x-lendloop-signature": signature,
    },
    body: rawOverride ?? bodyText,
  };
}

describe("Clerk-bound RBAC and tool data minimization", () => {
  it("anonymous users see only an allowlisted public view and cannot mutate", async () => {
    const { t, toolId } = await fixture();
    expect(await t.query(api.tools.publicList, {})).toEqual([{ name: "Cordless drill", category: "DIY" }]);
    expect(await t.query(api.users.me, {})).toBeNull();
    await expect(t.query(api.tools.list, {})).rejects.toThrow();
    await expect(t.mutation(api.tools.create, toolFields)).rejects.toThrow();
    await expect(t.query(api.loans.all, {})).rejects.toThrow();
  });

  it("derives role from server allowlist, prevents cross-user edit/delete/trust", async () => {
    const { t, o, x, a, toolId } = await fixture();
    const spoof = t.withIdentity({ ...other, role: "admin" });
    expect(await spoof.query(api.users.me, {})).toMatchObject({ role: "user" });
    await expect(x.mutation(api.tools.update, { toolId, ...toolFields, name: "stolen" })).rejects.toThrow();
    await expect(x.mutation(api.tools.remove, { toolId })).rejects.toThrow();
    await expect(spoof.mutation(api.tools.setTrusted, { toolId, trusted: true })).rejects.toThrow();
    await expect(a.mutation(api.tools.update, { toolId, ...toolFields })).rejects.toThrow();
    await a.mutation(api.tools.setTrusted, { toolId, trusted: true });
    expect((await x.query(api.tools.list, {}))[0]).toMatchObject({ isOwner: false, isTrustedLender: true });
    const second = await o.mutation(api.tools.create, { ...toolFields, name: "Hammer" });
    expect((await x.query(api.tools.list, {})).find((row) => row._id === second)?.isTrustedLender).toBe(true);
    await a.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.publicList, {})).toEqual([{ name: "Hammer", category: "DIY" }]);
  });

  it("rejects invalid dates, self-borrowing and duplicate overlapping requests", async () => {
    const { o, b, toolId } = await fixture();
    const good = { toolId, startDate: "2026-12-26", endDate: "2026-12-28" };
    await expect(o.mutation(api.loans.request, good)).rejects.toThrow();
    await expect(b.mutation(api.loans.request, { ...good, endDate: "2026-02-30" })).rejects.toThrow();
    await expect(b.mutation(api.loans.request, { ...good, startDate: "2026-12-25" })).rejects.toThrow();
    await b.mutation(api.loans.request, good);
    await expect(b.mutation(api.loans.request, { ...good, startDate: "2026-12-28" })).rejects.toThrow();
  });
});

describe("Loan isolation and atomic reservation", () => {
  it("two overlapping approvals cannot both commit; unrelated users cannot decide/read/return", async () => {
    const { t, o, b, x, a, toolId } = await fixture();
    const dates = { toolId, startDate: "2026-12-26", endDate: "2026-12-28" };
    const first = await b.mutation(api.loans.request, dates);
    const second = await x.mutation(api.loans.request, {
      ...dates,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
    });
    expect((await b.query(api.loans.myRequests, {})).map((row) => row._id)).toEqual([first]);
    expect(await b.query(api.loans.incoming, {})).toEqual([]);
    expect((await o.query(api.loans.incoming, {})).map((row) => row._id)).toEqual(
      expect.arrayContaining([first, second]),
    );
    expect(await a.query(api.loans.all, {})).toHaveLength(2);
    await expect(b.mutation(api.loans.decide, { loanId: first, decision: "approve" })).rejects.toThrow();
    await expect(a.mutation(api.loans.decide, { loanId: first, decision: "approve" })).rejects.toThrow();
    const outcomes = await Promise.allSettled([
      o.mutation(api.loans.decide, { loanId: first, decision: "approve" }),
      o.mutation(api.loans.decide, { loanId: second, decision: "approve" }),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rows = await a.query(api.loans.all, {});
    const active = rows.find((row) => row.status === "approved")!;
    const stranger = active._id === first ? x : b;
    await expect(stranger.mutation(api.loans.markReturned, { loanId: active._id })).rejects.toThrow();
    if (active.startDate === "2026-12-26") expect(await t.query(api.tools.publicList, {})).toEqual([]);
    await o.mutation(api.loans.markReturned, { loanId: active._id });
    expect(await t.query(api.tools.publicList, {})).toHaveLength(1);
    expect(await o.query(api.loans.incoming, {})).toHaveLength(2);
  });

  it("allows the gap between reservations and treats both endpoints as booked", async () => {
    const { t, o, b, x, toolId } = await fixture();
    const reserve = async (startDate: string, endDate: string) => {
      const loanId = await b.mutation(api.loans.request, { toolId, startDate, endDate });
      await o.mutation(api.loans.decide, { loanId, decision: "approve" });
    };
    await reserve("2027-01-03", "2027-01-06");
    await reserve("2026-12-26", "2026-12-30");
    expect(await t.query(api.tools.publicList, {})).toEqual([]);
    const gap = { toolId, startDate: "2026-12-31", endDate: "2027-01-02" };
    await expect(x.mutation(api.loans.request, { ...gap, startDate: "2026-12-30" })).rejects.toThrow(
      /booked/,
    );
    await expect(x.mutation(api.loans.request, { ...gap, endDate: "2027-01-03" })).rejects.toThrow(/booked/);
    await reserve(gap.startDate, gap.endDate);
    expect(await o.query(api.loans.incoming, {})).toHaveLength(3);
  });

  it("updates the other request when dates become booked and then free again", async () => {
    const { o, b, x, toolId } = await fixture();
    const dates = { toolId, startDate: "2026-12-27", endDate: "2026-12-28" };
    const first = await b.mutation(api.loans.request, dates);
    const second = await x.mutation(api.loans.request, { ...dates, startDate: dates.endDate });
    const competing = async () => (await o.query(api.loans.incoming, {})).find((row) => row._id === second);

    expect(await competing()).toMatchObject({ canApprove: true, approvalBlock: null });
    await o.mutation(api.loans.decide, { loanId: first, decision: "approve" });
    expect(await competing()).toMatchObject({ canApprove: false, canDecline: true, approvalBlock: "booked" });
    await expect(o.mutation(api.loans.decide, { loanId: second, decision: "approve" })).rejects.toThrow(
      /booked/,
    );
    await o.mutation(api.loans.markReturned, { loanId: first });
    expect(await competing()).toMatchObject({ canApprove: true, approvalBlock: null });
    await o.mutation(api.loans.decide, { loanId: second, decision: "approve" });
  });

  it("blocks late approvals at midnight UTC but still lets the lender decline", async () => {
    const { t, o, b, toolId } = await fixture();
    const loanId = await b.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-26",
      endDate: "2026-12-28",
    });
    expect((await o.query(api.loans.incoming, {}))[0].canApprove).toBe(true);
    vi.setSystemTime(Date.parse("2026-12-27T00:00:00Z"));
    await t.mutation(internal.clock.tick, {});
    expect((await o.query(api.loans.incoming, {}))[0]).toMatchObject({
      canApprove: false,
      canDecline: true,
      approvalBlock: "expired",
    });
    expect((await b.query(api.loans.myRequests, {}))[0].approvalBlock).toBe("expired");
    await expect(o.mutation(api.loans.decide, { loanId, decision: "approve" })).rejects.toThrow(/passed/);
    await o.mutation(api.loans.decide, { loanId, decision: "decline" });
    expect((await b.query(api.loans.myRequests, {}))[0].approvalBlock).toBeNull();
  });

  it("soft removal preserves approved loan history and prevents pending approval", async () => {
    const { t, o, b, a, toolId } = await fixture();
    const loanId = await b.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-26",
      endDate: "2026-12-28",
    });
    await a.mutation(api.tools.remove, { toolId });
    expect((await o.query(api.loans.incoming, {}))[0]).toMatchObject({
      canApprove: false,
      canDecline: true,
      approvalBlock: "archived",
    });
    expect((await b.query(api.loans.myRequests, {}))[0].approvalBlock).toBe("archived");
    await expect(o.mutation(api.loans.decide, { loanId, decision: "approve" })).rejects.toThrow();
    await o.mutation(api.loans.decide, { loanId, decision: "decline" });
    expect((await b.query(api.loans.myRequests, {}))[0].status).toBe("declined");
    expect(await t.query(api.tools.publicList, {})).toEqual([]);
  });

  it("owner can archive a listing during an active loan, and borrower can still return it", async () => {
    const { t, o, b, x, toolId } = await fixture();
    const loanId = await b.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-26",
      endDate: "2026-12-28",
    });
    await o.mutation(api.loans.decide, { loanId, decision: "approve" });
    await o.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.publicList, {})).toEqual([]);
    expect(await o.query(api.tools.mine, {})).toEqual([]);
    await expect(
      x.mutation(api.loans.request, { toolId, startDate: "2026-12-29", endDate: "2026-12-30" }),
    ).rejects.toThrow();
    expect((await b.query(api.loans.myRequests, {}))[0]).toMatchObject({
      status: "approved",
      canReturn: true,
    });
    await b.mutation(api.loans.markReturned, { loanId });
    expect((await o.query(api.loans.incoming, {}))[0]).toMatchObject({
      status: "returned",
      canReturn: false,
    });
  });

  it("an overdue unreturned tool is hidden and remains blocked until return", async () => {
    const { t, o, x, toolId } = await fixture();
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("loans", {
        toolId,
        toolName: toolFields.name,
        borrower: borrower.tokenIdentifier,
        owner: owner.tokenIdentifier,
        startDate: "2026-12-23",
        endDate: "2026-12-24",
        status: "approved",
        createdAt: now,
        updatedAt: now,
      }),
    );
    expect(await t.query(api.tools.publicList, {})).toEqual([]);
    await expect(
      x.mutation(api.loans.request, { toolId, startDate: "2026-12-27", endDate: "2026-12-29" }),
    ).rejects.toThrow();
    expect((await o.query(api.loans.incoming, {}))[0]).toMatchObject({ overdue: true, canReturn: true });
    await o.mutation(api.loans.markReturned, { loanId });
    expect((await o.query(api.loans.incoming, {}))[0].overdue).toBe(false);
    expect(await t.query(api.tools.publicList, {})).toHaveLength(1);
    await x.mutation(api.loans.request, { toolId, startDate: "2026-12-27", endDate: "2026-12-29" });
  });
  it("UTC clock cron refreshes future-reservation availability across midnight", async () => {
    const { t, o, b, toolId } = await fixture();
    await t.mutation(internal.clock.tick, {});
    const loanId = await b.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-27",
      endDate: "2026-12-28",
    });
    await o.mutation(api.loans.decide, { loanId, decision: "approve" });
    expect(await t.query(api.tools.publicList, {})).toHaveLength(1);
    vi.setSystemTime(Date.parse("2026-12-27T00:00:01Z"));
    await t.mutation(internal.clock.tick, {});
    expect(await t.run(async (ctx) => ctx.db.query("clock").first())).toMatchObject({ day: "2026-12-27" });
    expect(await t.query(api.tools.publicList, {})).toEqual([]);
    expect((await b.query(api.tools.list, {}))[0].available).toBe(false);
  });
});

describe("Signed n8n boundaries and idempotency", () => {
  it("rejects unsigned, stale, future, tampered and invalid-shaped body", async () => {
    const t = testApp();
    const post = async (init: RequestInit) => (await t.fetch("/automation/overdue", init)).status;
    expect(await post({ method: "POST", body: "{}", headers: { "content-type": "application/json" } })).toBe(
      401,
    );
    expect(await post(await signed({}, now - 301_000))).toBe(401);
    expect(await post(await signed({}, now + 301_000))).toBe(401);
    expect(await post(await signed({}, now, '{"different":true}'))).toBe(401);
    expect(await post(await signed({ extra: "field" }))).toBe(400);
    expect(await post(await signed({}))).toBe(200);
  });

  it("rejects MIME lookalikes, BOM, malformed UTF-8, noncanonical timestamp and streamed overflow", async () => {
    const t = testApp();
    const ts = String(Math.floor(now / 1000));
    const endpoint = "/automation/overdue";
    const enc = new TextEncoder();
    const raw = enc.encode("{}");
    const canonical = await signBody(SECRET, ts, raw);
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]);
    const bad = new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]);
    const init = (
      body: BodyInit,
      timestamp: string,
      signature: string,
      contentType = "application/json",
    ) => ({
      method: "POST",
      headers: {
        "content-type": contentType,
        "x-lendloop-timestamp": timestamp,
        "x-lendloop-signature": signature,
      },
      body,
    });
    expect((await t.fetch(endpoint, init(raw, ts, canonical, "application/jsonx"))).status).toBe(415);
    expect(
      (await t.fetch(endpoint, init(raw, ts, canonical, "application/json; charset=UTF-8"))).status,
    ).toBe(200);
    expect((await t.fetch(endpoint, init(bom, ts, canonical))).status).toBe(401);
    expect((await t.fetch(endpoint, init(bom, ts, await signBody(SECRET, ts, bom)))).status).toBe(400);
    expect((await t.fetch(endpoint, init(bad, ts, await signBody(SECRET, ts, bad)))).status).toBe(400);
    const leading = "0" + ts;
    expect((await t.fetch(endpoint, init(raw, leading, await signBody(SECRET, leading, raw)))).status).toBe(
      401,
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_BODY_BYTES - 2));
        controller.enqueue(new Uint8Array(3));
        controller.close();
      },
    });
    const streamInit = { ...init(stream, ts, canonical), duplex: "half" } as RequestInit;
    expect((await t.fetch(endpoint, streamInit)).status).toBe(413);
  });

  it("overdue response hides private identities and writeback is replay safe", async () => {
    const { t, b, toolId } = await fixture();
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("loans", {
        toolId,
        toolName: toolFields.name,
        borrower: borrower.tokenIdentifier,
        owner: owner.tokenIdentifier,
        startDate: "2026-12-23",
        endDate: "2026-12-24",
        status: "approved",
        createdAt: now,
        updatedAt: now,
      }),
    );
    const first = await t.fetch("/automation/overdue", await signed({}));
    expect(await first.json()).toEqual({
      hasMore: false,
      loans: [
        {
          loanId,
          toolName: toolFields.name,
          endDate: "2026-12-24",
          reminderKey: `overdue:${loanId}:2026-12-26`,
        },
      ],
    });
    const bad = await t.fetch("/automation/reminders", await signed({ loanId, reminderKey: "wrong" }));
    expect(bad.status).toBe(409);
    const request = await signed({ loanId, reminderKey: `overdue:${loanId}:2026-12-26` });
    const [r1, r2] = await Promise.all([
      t.fetch("/automation/reminders", request),
      t.fetch("/automation/reminders", request),
    ]);
    const result = [await r1.json(), await r2.json()];
    expect(result).toEqual(
      expect.arrayContaining([
        { ok: true, duplicate: true },
        { ok: true, duplicate: false },
      ]),
    );
    expect(await (await t.fetch("/automation/overdue", await signed({}))).json()).toEqual({
      loans: [],
      hasMore: false,
    });
    const savedAt = (await b.query(api.loans.myRequests, {}))[0].reminderSentAt!;
    expect(savedAt).toBeGreaterThanOrEqual(now);
    expect(savedAt).toBeLessThan(now + 1000);
    expect(await (await t.fetch("/automation/reminders", request)).json()).toEqual({
      ok: true,
      duplicate: true,
    });
    expect((await b.query(api.loans.myRequests, {}))[0].reminderSentAt).toBe(savedAt);
  });

  it("signals overdue backlog after five records, permitting same-day continuation", async () => {
    const { t, toolId } = await fixture();
    await t.run(async (ctx) => {
      for (let i = 0; i < 6; i++)
        await ctx.db.insert("loans", {
          toolId,
          toolName: toolFields.name,
          borrower: `test|borrower${i}`,
          owner: owner.tokenIdentifier,
          startDate: "2026-12-23",
          endDate: "2026-12-24",
          status: "approved",
          createdAt: now,
          updatedAt: now,
        });
    });
    const page = await (await t.fetch("/automation/overdue", await signed({}))).json();
    expect(page.hasMore).toBe(true);
    expect(page.loans).toHaveLength(5);
    const item = page.loans[0];
    expect(
      await (
        await t.fetch(
          "/automation/reminders",
          await signed({ loanId: item.loanId, reminderKey: item.reminderKey }),
        )
      ).json(),
    ).toEqual({ ok: true, duplicate: false });
    const next = await (await t.fetch("/automation/overdue", await signed({}))).json();
    expect(next.hasMore).toBe(false);
    expect(next.loans).toHaveLength(5);
    expect(next.loans.some((row: { loanId: string }) => row.loanId === item.loanId)).toBe(false);
  });

  it("event notification is durably deduplicated and retries cannot double-claim", async () => {
    const { t, b, toolId } = await fixture();
    await b.mutation(api.loans.request, { toolId, startDate: "2026-12-26", endDate: "2026-12-28" });
    const event = (await t.run(async (ctx) => ctx.db.query("automationEvents").first()))!;
    const attempt = await t.mutation(internal.automation.beginAttempt, { eventId: event._id });
    expect(attempt?.attempt).toBe(1);
    expect(await t.mutation(internal.automation.beginAttempt, { eventId: event._id })).toBeNull();
    const request = await signed({ eventId: event._id });
    const [r1, r2] = await Promise.all([
      t.fetch("/automation/notifications", request),
      t.fetch("/automation/notifications", request),
    ]);
    expect([await r1.json(), await r2.json()]).toEqual(
      expect.arrayContaining([
        { ok: true, duplicate: false },
        { ok: true, duplicate: true },
      ]),
    );
    await t.mutation(internal.automation.finishAttempt, { eventId: event._id, attempt: 1, ok: true });
    expect(await t.run(async (ctx) => ctx.db.get(event._id))).toMatchObject({
      state: "delivered",
      attempt: 1,
    });
  });

  it("committed notification receipt wins over a lost or terminal HTTP reply", async () => {
    const { t, b, toolId } = await fixture();
    await b.mutation(api.loans.request, { toolId, startDate: "2026-12-26", endDate: "2026-12-28" });
    const event = (await t.run(async (ctx) => ctx.db.query("automationEvents").first()))!;
    expect((await t.mutation(internal.automation.beginAttempt, { eventId: event._id }))?.attempt).toBe(1);
    await t.mutation(internal.automation.recordNotification, { eventId: event._id });
    await t.mutation(internal.automation.finishAttempt, {
      eventId: event._id,
      attempt: 1,
      ok: false,
      terminal: true,
      reason: "HTTP reply lost after commit",
    });
    expect(await t.run(async (ctx) => ctx.db.get(event._id))).toMatchObject({
      state: "delivered",
      attempt: 1,
    });
    expect(await t.mutation(internal.automation.beginAttempt, { eventId: event._id })).toBeNull();
  });

  it("final-budget watchdog reconciles a durable receipt before marking failure", async () => {
    const { t, b, toolId } = await fixture();
    await b.mutation(api.loans.request, { toolId, startDate: "2026-12-26", endDate: "2026-12-28" });
    const event = (await t.run(async (ctx) => ctx.db.query("automationEvents").first()))!;
    await t.run(async (ctx) => ctx.db.patch(event._id, { attempt: 4 }));
    expect((await t.mutation(internal.automation.beginAttempt, { eventId: event._id }))?.attempt).toBe(5);
    await t.mutation(internal.automation.recordNotification, { eventId: event._id });
    const current = (await t.run(async (ctx) => ctx.db.get(event._id)))!;
    vi.setSystemTime(current.leaseUntil! + 1000);
    expect(await t.mutation(internal.automation.beginAttempt, { eventId: event._id })).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get(event._id))).toMatchObject({
      state: "delivered",
      attempt: 5,
    });
  });

  it("an expired delivery lease can recover without accepting a stale attempt result", async () => {
    const { t, b, toolId } = await fixture();
    await b.mutation(api.loans.request, { toolId, startDate: "2026-12-26", endDate: "2026-12-28" });
    const event = (await t.run(async (ctx) => ctx.db.query("automationEvents").first()))!;
    expect((await t.mutation(internal.automation.beginAttempt, { eventId: event._id }))?.attempt).toBe(1);
    const pending = (await t.run(async (ctx) => ctx.db.get(event._id)))!;
    vi.setSystemTime(pending.leaseUntil! + 1);
    expect((await t.mutation(internal.automation.beginAttempt, { eventId: event._id }))?.attempt).toBe(2);
    await t.mutation(internal.automation.finishAttempt, {
      eventId: event._id,
      attempt: 1,
      ok: false,
      terminal: true,
      reason: "late callback",
    });
    expect(await t.run(async (ctx) => ctx.db.get(event._id))).toMatchObject({ state: "sending", attempt: 2 });
    expect(await t.mutation(internal.automation.recordNotification, { eventId: event._id })).toEqual({
      ok: true,
      duplicate: false,
    });
    await t.mutation(internal.automation.finishAttempt, { eventId: event._id, attempt: 2, ok: true });
    expect(await t.run(async (ctx) => ctx.db.get(event._id))).toMatchObject({
      state: "delivered",
      attempt: 2,
    });
  });

  it("HTTP success without a receipt retries, and failed attempts stop after budget", async () => {
    const { t, b, toolId } = await fixture();
    await b.mutation(api.loans.request, { toolId, startDate: "2026-12-26", endDate: "2026-12-28" });
    const event = (await t.run(async (ctx) => ctx.db.query("automationEvents").first()))!;
    for (let n = 1; n <= 5; n++) {
      const attempt = await t.mutation(internal.automation.beginAttempt, { eventId: event._id });
      expect(attempt?.attempt).toBe(n);
      await t.mutation(internal.automation.finishAttempt, { eventId: event._id, attempt: n, ok: true });
      const latest = await t.run(async (ctx) => ctx.db.get(event._id));
      if (n < 5) {
        expect(latest?.state).toBe("queued");
        vi.setSystemTime(latest!.nextAt);
      } else expect(latest?.state).toBe("failed");
    }
    expect(await t.mutation(internal.automation.beginAttempt, { eventId: event._id })).toBeNull();
  });
});
