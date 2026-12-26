import { describe, expect, it } from "vitest";
import {
  cleanTool,
  datesOverlap,
  isOverdue,
  isValidDay,
  permissions,
  reminderKey,
  validateDates,
} from "../convex/lib/domain";
import { MAX_BODY_BYTES, signBody, verifySignature } from "../convex/lib/webhook";

describe("domain validation", () => {
  it("validates leap dates, inclusive conflicts, and date ranges", () => {
    expect(isValidDay("2028-02-29")).toBe(true);
    expect(isValidDay("2026-02-29")).toBe(false);
    expect(isValidDay("2026-4-01")).toBe(false);
    expect(validateDates("2026-12-25", "2026-12-28", "2026-12-26")).not.toBeNull();
    expect(validateDates("2026-12-26", "2027-01-26", "2026-12-26")).not.toBeNull();
    expect(validateDates("2026-12-26", "2026-12-28", "2026-12-26")).toBeNull();
    expect(datesOverlap("2026-12-26", "2026-12-28", "2026-12-28", "2026-12-29")).toBe(true);
    expect(datesOverlap("2026-12-26", "2026-12-28", "2026-12-29", "2026-12-31")).toBe(false);
  });
  it("rejects invalid text and preserves trimmed synthetic values", () => {
    expect(
      cleanTool({ name: " Drill ", category: " DIY ", condition: " Good ", description: " Demo " }),
    ).toEqual({ name: "Drill", category: "DIY", condition: "Good", description: "Demo" });
    expect(() => cleanTool({ name: "", category: "DIY", condition: "Good", description: "Demo" })).toThrow();
    expect(() =>
      cleanTool({ name: "x".repeat(101), category: "DIY", condition: "Good", description: "Demo" }),
    ).toThrow();
  });
  it("roles enforce participant-only returns and owner-only approval", () => {
    expect(permissions("pending", "borrower", "owner", "borrower")).toEqual({
      canApprove: false,
      canDecline: false,
      canReturn: false,
    });
    expect(permissions("approved", "owner", "owner", "borrower").canReturn).toBe(true);
    expect(permissions("approved", "stranger", "owner", "borrower").canReturn).toBe(false);
    expect(isOverdue("approved", "2026-12-24", "2026-12-26")).toBe(true);
    expect(isOverdue("returned", "2026-12-24", "2026-12-26")).toBe(false);
    expect(reminderKey("demoId", "2026-12-26")).toBe("overdue:demoId:2026-12-26");
  });
});

describe("HMAC exact bytes", () => {
  it("accepts only exact body and timestamp, valid clock window and hex format", async () => {
    const secret = "synthetic-test-secret-at-least-32-characters";
    const ts = "1798286400";
    const now = Number(ts) * 1000;
    const body = '{"a":1}';
    const sig = await signBody(secret, ts, body);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifySignature(secret, ts, sig, body, now + 300_000)).toBe(true);
    expect(await verifySignature(secret, ts, sig, body, now + 301_000)).toBe(false);
    expect(await verifySignature(secret, ts, sig, body, now - 301_000)).toBe(false);
    expect(await verifySignature(secret, ts, sig, '{ "a": 1 }', now)).toBe(false);
    expect(await verifySignature(secret, String(Number(ts) + 1), sig, body, now)).toBe(false);
    expect(await verifySignature(secret, ts, sig.toUpperCase(), body, now)).toBe(false);
    expect(await verifySignature("short", ts, sig, body, now)).toBe(false);
    expect(await verifySignature(secret, ts, sig, "a".repeat(MAX_BODY_BYTES + 1), now)).toBe(false);
  });
});
