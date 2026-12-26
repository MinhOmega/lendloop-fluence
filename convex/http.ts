import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { MAX_BODY_BYTES, validObject, verifySignature } from "./lib/webhook";
import { utcDay } from "./lib/domain";

const http = httpRouter();
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function readCappedBody(req: Request): Promise<Uint8Array<ArrayBuffer> | Response> {
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  if (!req.body) return buffer.slice(0, 0);
  const reader = req.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || size + value.byteLength > MAX_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          /* stream may already be closed */
        }
        return json({ error: "Request too large" }, 413);
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
    return buffer.slice(0, size);
  } catch {
    return json({ error: "Invalid request body" }, 400);
  } finally {
    reader.releaseLock();
  }
}

async function parseVerified(req: Request): Promise<{ value: unknown } | Response> {
  const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
  if (!secret || secret.length < 32) return json({ error: "Automation not configured" }, 503);
  const mime = req.headers.get("content-type") ?? "";
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/i.test(mime))
    return json({ error: "Expected UTF-8 application/json" }, 415);
  const length = req.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES))
    return json({ error: "Request too large" }, 413);
  // Never reconstruct bytes from decoded text. Stream and cap regardless of Content-Length.
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const accepted = await verifySignature(
    secret,
    req.headers.get("x-lendloop-timestamp"),
    req.headers.get("x-lendloop-signature"),
    raw,
  );
  if (!accepted) return json({ error: "Invalid or expired signature" }, 401);
  // Reject BOM and malformed UTF-8 explicitly, only after authenticating exact raw bytes.
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf)
    return json({ error: "JSON must not include a UTF-8 BOM" }, 400);
  try {
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw)) };
  } catch {
    return json({ error: "Invalid UTF-8 JSON" }, 400);
  }
}

http.route({
  path: "/automation/overdue",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const parsed = await parseVerified(req);
    if (parsed instanceof Response) return parsed;
    if (!validObject(parsed.value, [])) return json({ error: "Expected an empty object" }, 400);
    return json(await ctx.runQuery(internal.automation.overdueList, { day: utcDay() }));
  }),
});

http.route({
  path: "/automation/reminders",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const parsed = await parseVerified(req);
    if (parsed instanceof Response) return parsed;
    const value = parsed.value;
    if (
      !validObject(value, ["loanId", "reminderKey"]) ||
      typeof value.loanId !== "string" ||
      typeof value.reminderKey !== "string" ||
      value.loanId.length > 128 ||
      value.reminderKey.length > 200
    )
      return json({ error: "Invalid request" }, 400);
    try {
      return json(
        await ctx.runMutation(internal.automation.recordReminder, {
          loanId: value.loanId,
          reminderKey: value.reminderKey,
        }),
      );
    } catch {
      return json({ error: "Reminder rejected" }, 409);
    }
  }),
});

http.route({
  path: "/automation/notifications",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const parsed = await parseVerified(req);
    if (parsed instanceof Response) return parsed;
    const value = parsed.value;
    if (!validObject(value, ["eventId"]) || typeof value.eventId !== "string" || value.eventId.length > 128)
      return json({ error: "Invalid request" }, 400);
    try {
      return json(await ctx.runMutation(internal.automation.recordNotification, { eventId: value.eventId }));
    } catch {
      return json({ error: "Notification rejected" }, 409);
    }
  }),
});

export default http;
