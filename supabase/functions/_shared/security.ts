export function replyWindow(lastInboundAt: number, now = Date.now()) {
  return (
    Number.isFinite(lastInboundAt) &&
    lastInboundAt > 0 &&
    lastInboundAt <= now &&
    now - lastInboundAt < 24 * 3600000
  );
}
export function canReply(role: string, uid: string, assignedTo: string | null) {
  return (
    ["admin", "marketing"].includes(role) ||
    (role === "agent" && assignedTo === uid)
  );
}
export async function verifySignature(
  raw: string,
  header: string | null,
  secret: string,
) {
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  return await crypto.subtle.verify(
    "HMAC",
    key,
    new Uint8Array(hex.match(/../g)!.map((x) => parseInt(x, 16))),
    new TextEncoder().encode(raw),
  );
}
