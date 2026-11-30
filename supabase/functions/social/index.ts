import { replyWindow } from "../_shared/security.ts";
import {
  db,
  env,
  json,
  cors,
  checked,
  member,
  record,
  put,
  credential,
  saveAccount,
  ingest,
  graph,
  provider,
  ProviderError,
  googleToken,
  digest,
  canAccess,
  callbackUrl,
} from "../_shared/core.ts";
import { syncYouTube, loadReplies } from "../_shared/youtube.ts";
import { validateMedia } from "../_shared/media.ts";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const p = await req.json(),
      wid = p.workspaceId;
    if (typeof wid !== "string") throw new Error("Select a workspace");
    const m = await member(req, wid);
    const action = p.action;
    if (
      ["startOAuth", "disconnectAccount"].includes(action) &&
      m.role !== "admin"
    )
      throw new Error("Administrator access required");
    if (action === "startOAuth") {
      const platform = p.platform;
      if (
        !["youtube", "facebook", "instagram", "whatsapp", "tiktok"].includes(
          platform,
        )
      )
        throw new Error("Unsupported platform");
      if (platform === "tiktok")
        throw new Error(
          "TikTok Business Messaging approval is required. Configure the approved Business API credentials and webhook before connecting.",
        );
      const state = crypto.randomUUID() + crypto.randomUUID(),
        verifier = crypto.randomUUID() + crypto.randomUUID();
      let url: URL;
      if (platform === "youtube") {
        url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        const challenge = btoa(
          String.fromCharCode(
            ...new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(verifier),
              ),
            ),
          ),
        )
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replaceAll("=", "");
        url.search = new URLSearchParams({
          client_id: env("GOOGLE_CLIENT_ID"),
          redirect_uri: callbackUrl(),
          response_type: "code",
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
          access_type: "offline",
          prompt: "consent",
          state,
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString();
      } else {
        url = new URL(
          `https://www.facebook.com/${env("META_GRAPH_VERSION")}/dialog/oauth`,
        );
        url.search = new URLSearchParams({
          client_id: env("META_APP_ID"),
          config_id: env(
            platform === "whatsapp"
              ? "META_WHATSAPP_CONFIG_ID"
              : "META_LOGIN_CONFIG_ID",
          ),
          redirect_uri: callbackUrl(),
          response_type: "code",
          state,
        }).toString();
      }
      checked(
        await db
          .from("oauth_states")
          .insert({
            id: await digest(state),
            workspace_id: wid,
            user_id: m.user_id,
            platform,
            verifier,
            expires_at: new Date(Date.now() + 600000).toISOString(),
          }),
      );
      return json({ url: url.href });
    }
    if (action === "disconnectAccount") {
      const account = await record(wid, "accounts", p.accountId);
      checked(
        await db
          .from("provider_credentials")
          .delete()
          .eq("workspace_id", wid)
          .eq("account_id", p.accountId),
      );
      await put(wid, "accounts", p.accountId, {
        ...account,
        status: "disconnected",
      });
      return json({ ok: true });
    }
    if (action === "syncYouTube") {
      if (!["admin", "marketing"].includes(m.role))
        throw new Error("Manager access required");
      return json(await syncYouTube(wid, p.accountId));
    }
    if (action === "loadYouTubeReplies") {
      const c = await record(wid, "conversations", p.conversationId);
      canAccess(m, c);
      return json(await loadReplies(wid, p.conversationId, c, p.restart));
    }
    if (action === "prepareUpload" || action === "sendReply") {
      const c = await record(wid, "conversations", p.conversationId);
      canAccess(m, c);
      const account = await record(wid, "accounts", c.accountId);
      if (account.status !== "connected" || !account.capabilities.reply)
        throw new Error("Reconnect this account before replying");
      if (c.uncertainReply)
        throw new Error(
          "Check the previous reply on the source platform before sending again",
        );
      if (c.kind === "message" && !replyWindow(c.lastInboundAt))
        throw new Error(
          "The 24-hour customer service window is closed. Use the source platform or an approved template.",
        );
      if (action === "prepareUpload") {
        const error = validateMedia(
          { size: p.size, type: p.type },
          account.platform,
          c.kind,
        );
        if (error) throw new Error(error);
        const path = `${wid}/${p.conversationId}/${crypto.randomUUID()}`;
        return json({
          data: checked(
            await db.storage.from("message-media").createSignedUploadUrl(path),
          ),
        });
      }
      const text = String(p.text || "").trim();
      if (text.length > 4000 || (!text && !p.mediaPath))
        throw new Error("Enter a reply or attach a file");
      if (!/^[a-f0-9-]{36}$/.test(p.operationId || ""))
        throw new Error("Invalid operation ID");
      let attachment: any, mediaUrl: string | undefined;
      if (p.mediaPath) {
        if (!p.mediaPath.startsWith(`${wid}/${p.conversationId}/`))
          throw new Error("Attachment access denied");
        const blob = checked(
          await db.storage.from("message-media").download(p.mediaPath),
        );
        if (!blob) throw new Error("Attachment was not found");
        const error = validateMedia(blob, account.platform, c.kind);
        if (error) throw new Error(error);
        attachment = { path: p.mediaPath, type: blob.type };
        mediaUrl = checked(
          await db.storage
            .from("message-media")
            .createSignedUrl(p.mediaPath, 900),
        )!.signedUrl;
      }
      const claim = await db
        .from("send_operations")
        .insert({
          workspace_id: wid,
          id: p.operationId,
          conversation_id: p.conversationId,
        });
      if (claim.error)
        throw new Error(
          "A reply is already in progress or needs reconciliation. Check the source platform before retrying.",
        );
      let dispatched = false;
      try {
        const cred = await credential(wid, c.accountId),
          token =
            account.platform === "youtube"
              ? await googleToken(cred)
              : cred.secret.access_token;
        let result: any;
        if (account.platform === "youtube") {
          dispatched = true;
          result = await provider(
            "https://www.googleapis.com/youtube/v3/comments?part=snippet",
            token,
            {
              method: "POST",
              body: JSON.stringify({
                snippet: { parentId: c.externalId, textOriginal: text },
              }),
            },
          );
        } else if (account.platform === "whatsapp") {
          const type = attachment ? attachment.type.split("/")[0] : "text";
          if (type === "audio" && text)
            throw new Error("Send an audio note and text as separate replies.");
          const media = attachment
            ? {
                link: mediaUrl,
                ...(text && type !== "audio" ? { caption: text } : {}),
              }
            : null;
          dispatched = true;
          result = await provider(
            graph(account.externalId + "/messages"),
            token,
            {
              method: "POST",
              body: JSON.stringify({
                messaging_product: "whatsapp",
                to: c.recipientId,
                type,
                ...(media ? { [type]: media } : { text: { body: text } }),
              }),
            },
          );
        } else if (
          account.platform === "facebook" ||
          account.platform === "instagram"
        ) {
          if (attachment && text)
            throw new Error("Send this media and text as separate replies.");
          const path =
            c.kind === "comment"
              ? `${c.externalId}/${account.platform === "instagram" ? "replies" : "comments"}`
              : `${account.externalId}/messages`;
          const message = attachment
            ? {
                attachment: {
                  type: attachment.type.split("/")[0],
                  payload: { url: mediaUrl },
                },
              }
            : { text };
          dispatched = true;
          result = await provider(graph(path), token, {
            method: "POST",
            body: JSON.stringify(
              c.kind === "comment"
                ? { message: text }
                : {
                    recipient: { id: c.recipientId },
                    message,
                    ...(account.platform === "facebook"
                      ? { messaging_type: "RESPONSE" }
                      : {}),
                  },
            ),
          });
        } else
          throw new Error(
            "TikTok requires an approved, validated Business Messaging integration",
          );
        const id = result.id || result.message_id || result.messages?.[0]?.id;
        if (!id)
          throw new ProviderError(
            "Provider returned no message confirmation.",
            true,
          );
        const message = {
          content: text,
          author: m.name,
          direction: "outbound",
          sentAt: Date.now(),
          deliveryStatus: "sent",
          ...(attachment ? { attachments: [attachment] } : {}),
        };
        await ingest(
          wid,
          p.conversationId,
          id,
          { ...c, preview: text, lastActivityAt: message.sentAt },
          message,
        );
        const latest = await record(wid, "conversations", p.conversationId);
        await put(wid, "conversations", p.conversationId, {
          ...latest,
          answered: true,
          firstResponseAt: c.firstResponseAt || Date.now(),
        });
        checked(
          await db
            .from("send_operations")
            .update({ status: "sent", result: { id } })
            .eq("workspace_id", wid)
            .eq("id", p.operationId),
        );
        return json({ id });
      } catch (e) {
        const uncertain =
          dispatched && (!(e instanceof ProviderError) || e.ambiguous);
        checked(
          await db
            .from("send_operations")
            .update({ status: uncertain ? "unknown" : "failed" })
            .eq("workspace_id", wid)
            .eq("id", p.operationId),
        );
        if (uncertain) {
          const latest = await record(wid, "conversations", p.conversationId);
          await put(wid, "conversations", p.conversationId, {
            ...latest,
            uncertainReply: true,
          });
        }
        throw e;
      }
    }
    throw new Error("This action is not supported");
  } catch (e) {
    return json(
      { error: e instanceof Error ? e.message : "Request failed" },
      400,
    );
  }
});
