import { verifySignature } from "../_shared/security.ts";
import {
  completeDuplicate,
  requireMediaResponse,
} from "../_shared/webhook-media.ts";
import {
  db,
  env,
  checked,
  graph,
  provider,
  ingest,
  digest,
  record,
} from "../_shared/core.ts";
const MAX = 30 * 1024 * 1024;
async function attachment(
  wid: string,
  cid: string,
  mid: string,
  item: any,
  token: string,
) {
  let url = item.payload?.url,
    type =
      item.mime_type ||
      ({ image: "image/jpeg", video: "video/mp4", audio: "audio/ogg" } as any)[
        item.type
      ] ||
      "application/octet-stream",
    size = item.file_size;
  if (item.mediaId) {
    const meta = await provider(graph(item.mediaId), token);
    url = meta.url;
    type = meta.mime_type;
    size = meta.file_size;
  }
  if (size > MAX) return { blocked: true, type };
  if (!url) return { type };
  const host = new URL(url).hostname;
  if (
    !["facebook.com", "fbcdn.net", "fbsbx.com", "cdninstagram.com"].some(
      (domain) => host === domain || host.endsWith("." + domain),
    )
  )
    return { type };
  const response = await fetch(url, {
    headers: item.mediaId ? { Authorization: `Bearer ${token}` } : {},
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  requireMediaResponse(response);
  if (Number(response.headers.get("content-length")) > MAX) {
    await response.body!.cancel();
    return { blocked: true, type };
  }
  const reader = response.body!.getReader(),
    chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX) {
      await reader.cancel();
      return { blocked: true, type };
    }
    chunks.push(value);
  }
  const blob = new Blob(chunks as BlobPart[], { type });
  const path = `${wid}/${cid}/inbound-${await digest(mid + url.split("?")[0])}`;
  const result = await db.storage
    .from("message-media")
    .upload(path, blob, { contentType: type, upsert: false });
  if (result.error && !/already exists|Duplicate/i.test(result.error.message))
    throw new Error("Media storage failed; retry webhook delivery");
  return { path, type };
}
async function accept(cred: any, event: any) {
  const wid = cred.workspace_id,
    accountId = cred.account_id,
    account = await record(wid, "accounts", accountId);
  if (account.status !== "connected") return;
  const cid =
      accountId + "_" + (event.kind === "comment" ? event.id : event.sender),
    mid = String(event.id);
  const exists = checked(
    await db
      .from("records")
      .select("data")
      .eq("workspace_id", wid)
      .eq("collection", "messages")
      .eq("parent_id", cid)
      .eq("id", mid)
      .maybeSingle(),
  );
  if (
    completeDuplicate(
      exists?.data,
      event.text || "",
      event.attachments?.length || 0,
    )
  )
    return;
  const attachments = [];
  for (const [i, item] of (event.attachments || []).entries())
    attachments.push(
      await attachment(wid, cid, mid + "_" + i, item, cred.secret.access_token),
    );
  let audienceCount: number | null = null,
    author = event.author || "Customer";
  if (account.platform === "instagram" && event.kind === "message") {
    try {
      const profile = await provider(
        graph(event.sender + "?fields=name,username,follower_count"),
        cred.secret.access_token,
      );
      author = profile.name || profile.username || author;
      if (typeof profile.follower_count === "number")
        audienceCount = profile.follower_count;
    } catch {}
  }
  const conversation = {
    accountId,
    accountName: account.name,
    platform: account.platform,
    kind: event.kind,
    author,
    externalId: event.kind === "comment" ? event.id : event.sender,
    recipientId: event.sender,
    preview: event.text || "Media attachment",
    createdAt: event.time,
    lastActivityAt: event.time,
    lastInboundAt: event.time,
    audienceCount,
    audienceSource:
      audienceCount === null ? "unavailable" : "Instagram profile API",
  };
  const changed = await ingest(wid, cid, mid, conversation, {
    content: event.text || "",
    author,
    direction: "inbound",
    sentAt: event.time,
    ...(attachments.length ? { attachments } : {}),
  });
  if (
    changed &&
    attachments.some((a) => a.blocked) &&
    event.kind === "message"
  ) {
    const text =
      "You cannot upload messages over 30 MB to this service. Please compress the file, split the video, or send a secure sharing link instead.";
    const body =
      account.platform === "whatsapp"
        ? {
            messaging_product: "whatsapp",
            to: event.sender,
            type: "text",
            text: { body: text },
          }
        : {
            recipient: { id: event.sender },
            message: { text },
            ...(account.platform === "facebook"
              ? { messaging_type: "RESPONSE" }
              : {}),
          };
    // One automatic size notice for a newly ingested oversized event; retries do not resend it.
    try {
      const sent = await provider(
        graph(account.externalId + "/messages"),
        cred.secret.access_token,
        { method: "POST", body: JSON.stringify(body) },
      );
      const id = sent.id || sent.message_id || sent.messages?.[0]?.id;
      if (id)
        await ingest(wid, cid, id, conversation, {
          content: text,
          author: "Attachment notice",
          direction: "outbound",
          sentAt: Date.now(),
        });
    } catch {
      /* Preserve the blocked attachment and let staff follow up. */
    }
  }
}
Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    if (req.method === "GET") {
      if (
        url.searchParams.get("hub.mode") === "subscribe" &&
        url.searchParams.get("hub.verify_token") === env("META_VERIFY_TOKEN")
      )
        return new Response(url.searchParams.get("hub.challenge"));
      return new Response("Verification failed", { status: 403 });
    }
    if (req.method !== "POST")
      return new Response("Method not allowed", { status: 405 });
    const raw = await req.text();
    if (raw.length > 2 * 1024 * 1024)
      return new Response("Too large", { status: 413 });
    if (
      !(await verifySignature(
        raw,
        req.headers.get("x-hub-signature-256"),
        env("META_APP_SECRET"),
      ))
    )
      return new Response("Invalid signature", { status: 401 });
    const body = JSON.parse(raw);
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const v = change.value || {};
        if (change.field === "messages" && v.metadata?.phone_number_id) {
          const creds = checked(
            await db
              .from("provider_credentials")
              .select("*")
              .eq("platform", "whatsapp")
              .eq("external_id", v.metadata.phone_number_id),
          );
          for (const message of v.messages || []) {
            const media = message[message.type];
            const event = {
              id: message.id,
              sender: message.from,
              author: v.contacts?.find((x: any) => x.wa_id === message.from)
                ?.profile?.name,
              text: message.text?.body || media?.caption || "",
              kind: "message",
              time: Number(message.timestamp) * 1000,
              attachments: media?.id
                ? [{ ...media, mediaId: media.id, type: message.type }]
                : [],
            };
            for (const cred of creds || []) await accept(cred, event);
          }
        } else if (
          ["feed", "comments"].includes(change.field) &&
          v.item !== "post" &&
          v.verb !== "remove" &&
          v.from?.id !== entry.id
        ) {
          const creds = checked(
            await db
              .from("provider_credentials")
              .select("*")
              .eq("external_id", entry.id),
          );
          for (const cred of creds || []) {
            const id = v.comment_id || v.id;
            if (id)
              await accept(cred, {
                id,
                sender: v.from?.id,
                author: v.from?.name || v.from?.username,
                text: v.message || v.text || "",
                kind: "comment",
                time: (v.created_time || entry.time) * 1000,
              });
          }
        }
      }
      for (const event of entry.messaging || []) {
        if (!event.message?.mid || event.message.is_echo) continue;
        const creds = checked(
          await db
            .from("provider_credentials")
            .select("*")
            .eq("external_id", entry.id),
        );
        for (const cred of creds || [])
          await accept(cred, {
            id: event.message.mid,
            sender: event.sender.id,
            text: event.message.text || "",
            kind: "message",
            time: event.timestamp,
            attachments: event.message.attachments || [],
          });
      }
    }
    return new Response("EVENT_RECEIVED");
  } catch {
    return new Response("Webhook processing failed; retry delivery", {
      status: 500,
    });
  }
});
