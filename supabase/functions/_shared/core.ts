import { provider } from "./provider.ts";
import { canReply } from "./security.ts";
export { provider, ProviderError } from "./provider.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
export const env = (key: string) => {
  const value = Deno.env.get(key);
  if (!value) throw new Error(`Server setup required: ${key}`);
  return value;
};
export const db = createClient(
  env("SUPABASE_URL"),
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
    JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
export const cors = {
  "Access-Control-Allow-Origin":
    Deno.env.get("APP_ORIGIN") || "http://localhost:5173",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
export function checked<T extends { error: any; data: any }>(
  result: T,
): T["data"] {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
export async function member(request: Request, wid: string, roles?: string[]) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer /i, "");
  if (!token) throw new Error("Sign in first");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Session expired. Sign in again.");
  const m = checked(
    await db
      .from("workspace_members")
      .select("*")
      .eq("workspace_id", wid)
      .eq("user_id", data.user.id)
      .single(),
  );
  if (!m || (roles && !roles.includes(m.role)))
    throw new Error("Your role does not permit this action");
  return m;
}
export async function record(wid: string, collection: string, id: string) {
  return checked(
    await db
      .from("records")
      .select("data")
      .eq("workspace_id", wid)
      .eq("collection", collection)
      .eq("parent_id", "")
      .eq("id", id)
      .single(),
  )!.data;
}
export async function put(
  wid: string,
  collection: string,
  id: string,
  data: any,
  parent_id = "",
) {
  checked(
    await db
      .from("records")
      .upsert({ workspace_id: wid, collection, parent_id, id, data }),
  );
}
export async function credential(wid: string, id: string) {
  return checked(
    await db
      .from("provider_credentials")
      .select("*")
      .eq("workspace_id", wid)
      .eq("account_id", id)
      .single(),
  );
}
export async function saveAccount(
  wid: string,
  platform: string,
  externalId: string,
  name: string,
  secret: any,
) {
  const id = platform + "_" + externalId;
  checked(
    await db
      .from("provider_credentials")
      .upsert({
        workspace_id: wid,
        account_id: id,
        platform,
        external_id: externalId,
        secret,
      }),
  );
  await put(wid, "accounts", id, {
    platform,
    externalId,
    name,
    status: "connected",
    capabilities: {
      comments: ["youtube", "facebook", "instagram"].includes(platform),
      messages: platform !== "youtube",
      reply: true,
    },
  });
  return id;
}
export async function ingest(
  wid: string,
  cid: string,
  mid: string,
  conversation: any,
  message: any,
) {
  return checked(
    await db.rpc("ingest_message", { wid, cid, mid, conversation, message }),
  );
}
export const graph = (path: string) =>
  `https://graph.facebook.com/${env("META_GRAPH_VERSION")}/${path}`;
export async function googleToken(c: any) {
  if (c.secret.access_token && c.secret.expires_at > Date.now() + 60000)
    return c.secret.access_token;
  const result = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      grant_type: "refresh_token",
      refresh_token: c.secret.refresh_token,
    }),
  });
  const token = await result.json();
  if (!result.ok || !token.access_token)
    throw new Error("YouTube authorization expired. Reconnect the channel.");
  const secret = {
    ...c.secret,
    access_token: token.access_token,
    expires_at: Date.now() + token.expires_in * 1000,
  };
  checked(
    await db
      .from("provider_credentials")
      .update({ secret })
      .eq("workspace_id", c.workspace_id)
      .eq("account_id", c.account_id),
  );
  return token.access_token;
}
export async function digest(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export function canAccess(m: any, c: any) {
  if (!canReply(m.role, m.user_id, c.assignedTo))
    throw new Error("Conversation access denied");
}
export const callbackUrl = () =>
  env("SUPABASE_URL") + "/functions/v1/oauth-callback";
