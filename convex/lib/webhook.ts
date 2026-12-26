const MAX_SKEW_SECONDS = 300;
export const MAX_BODY_BYTES = 8192;
const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function key(secret: string) {
  if (secret.length < 32) throw new Error("Webhook secret must be at least 32 characters");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

type RawBody = string | Uint8Array<ArrayBufferLike>;
function rawBytes(rawBody: RawBody): Uint8Array<ArrayBufferLike> {
  return typeof rawBody === "string" ? encoder.encode(rawBody) : rawBody;
}
function signedBytes(timestamp: string, rawBody: RawBody): Uint8Array<ArrayBuffer> {
  const prefix = encoder.encode(timestamp + ".");
  const body = rawBytes(rawBody);
  const bytes = new Uint8Array(prefix.length + body.length);
  bytes.set(prefix, 0);
  bytes.set(body, prefix.length);
  return bytes;
}

export async function signBody(secret: string, timestamp: string, rawBody: RawBody): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await key(secret), signedBytes(timestamp, rawBody));
  return toHex(new Uint8Array(signature));
}

export async function verifySignature(
  secret: string,
  timestamp: string | null,
  signature: string | null,
  rawBody: RawBody,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!timestamp || !/^(0|[1-9]\d{0,11})$/.test(timestamp) || !signature || !/^[0-9a-f]{64}$/.test(signature))
    return false;
  const seconds = Number(timestamp);
  if (
    !Number.isSafeInteger(seconds) ||
    Math.abs(Math.floor(nowMs / 1000) - seconds) > MAX_SKEW_SECONDS ||
    rawBytes(rawBody).length > MAX_BODY_BYTES
  )
    return false;
  if (secret.length < 32) return false;
  // The Web Crypto verify operation compares HMAC bytes without a JS string timing oracle.
  return crypto.subtle.verify("HMAC", await key(secret), fromHex(signature), signedBytes(timestamp, rawBody));
}

export function validObject(value: unknown, fields: string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === fields.length &&
    fields.every((field) => Object.prototype.hasOwnProperty.call(value, field))
  );
}
