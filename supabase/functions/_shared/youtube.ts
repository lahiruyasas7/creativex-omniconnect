import {
  db,
  checked,
  record,
  credential,
  googleToken,
  provider,
  ingest,
  put,
} from "./core.ts";
const inFlight = new Map<string, number>();
async function message(
  wid: string,
  accountId: string,
  account: any,
  comment: any,
  cid: string,
  context: any,
) {
  const s = comment.snippet;
  const sentAt = Date.parse(s.publishedAt);
  const id = comment.id;
  const old = checked(
    await db
      .from("records")
      .select("data")
      .eq("workspace_id", wid)
      .eq("collection", "messages")
      .eq("parent_id", cid)
      .eq("id", id)
      .maybeSingle(),
  );
  const content = s.textOriginal || s.textDisplay || "";
  const editedAt = Date.parse(s.updatedAt || s.publishedAt);
  if (old?.data.content === content && old?.data.editedAt === editedAt)
    return false;
  let audienceCount: number | null = null;
  const channelId = s.authorChannelId?.value;
  if (channelId) {
    try {
      const token = await googleToken(await credential(wid, accountId));
      const channels = await provider(
        "https://www.googleapis.com/youtube/v3/channels?part=statistics&id=" +
          encodeURIComponent(channelId),
        token,
      );
      const stats = channels.items?.[0]?.statistics;
      if (
        stats &&
        !stats.hiddenSubscriberCount &&
        stats.subscriberCount !== undefined
      )
        audienceCount = Number(stats.subscriberCount);
    } catch {
      /* A hidden or unavailable count remains unknown. */
    }
  }
  const direction = channelId === account.externalId ? "outbound" : "inbound";
  const root = s.parentId ? await record(wid, "conversations", cid) : null;
  return await ingest(
    wid,
    cid,
    id,
    root || {
      accountId,
      accountName: account.name,
      platform: "youtube",
      kind: "comment",
      author: s.authorDisplayName || "YouTube customer",
      externalId: s.parentId || id,
      recipientId: channelId,
      preview: content,
      createdAt: sentAt,
      lastActivityAt: sentAt,
      lastInboundAt: direction === "inbound" ? sentAt : 0,
      originalUrl:
        "https://www.youtube.com/watch?v=" +
        context.videoId +
        "&lc=" +
        encodeURIComponent(s.parentId || id),
      context,
      audienceCount,
      audienceSource: "YouTube public subscriber statistics",
    },
    {
      content,
      author: s.authorDisplayName || "YouTube customer",
      direction,
      sentAt,
      editedAt,
    },
  );
}
export async function syncYouTube(wid: string, id: string) {
  const key = wid + id;
  if ((inFlight.get(key) || 0) > Date.now())
    return { changed: 0, throttled: true };
  inFlight.set(key, Date.now() + 9500);
  const account = await record(wid, "accounts", id);
  if (account.platform !== "youtube" || account.status !== "connected")
    throw new Error("Connect a YouTube channel first");
  const token = await googleToken(await credential(wid, id));
  const result = await provider(
    "https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId=" +
      encodeURIComponent(account.externalId) +
      "&order=time&maxResults=100&textFormat=plainText",
    token,
  );
  let changed = 0;
  for (const thread of result.items || []) {
    const top = thread.snippet.topLevelComment,
      cid = "youtube_" + top.id;
    const context = {
      title: "YouTube video",
      videoId: thread.snippet.videoId,
      replyCount: thread.snippet.totalReplyCount,
      history: "Latest synchronized comments. Load replies for this thread.",
    };
    if (await message(wid, id, account, top, cid, context)) changed++;
  }
  return { changed, hasMore: !!result.nextPageToken };
}
export async function loadReplies(
  wid: string,
  cid: string,
  c: any,
  restart: boolean,
) {
  if (c.platform !== "youtube") throw new Error("Not a YouTube thread");
  const account = await record(wid, "accounts", c.accountId),
    token = await googleToken(await credential(wid, c.accountId));
  const url = new URL("https://www.googleapis.com/youtube/v3/comments");
  url.search = new URLSearchParams({
    part: "snippet",
    parentId: c.externalId,
    maxResults: "100",
    textFormat: "plainText",
    ...(!restart && c.replyPageToken ? { pageToken: c.replyPageToken } : {}),
  }).toString();
  const result = await provider(url.href, token);
  for (const item of result.items || [])
    await message(wid, c.accountId, account, item, cid, c.context);
  const latest = await record(wid, "conversations", cid),
    patch = {
      replyPageToken: result.nextPageToken || null,
      repliesComplete: !result.nextPageToken,
    };
  if (
    latest.replyPageToken !== patch.replyPageToken ||
    latest.repliesComplete !== patch.repliesComplete
  )
    await put(wid, "conversations", cid, { ...latest, ...patch });
  return { loaded: result.items?.length || 0, hasMore: !!result.nextPageToken };
}
