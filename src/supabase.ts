import { createClient } from "@supabase/supabase-js";
const env = import.meta.env;
export const configured = !!(
  env.VITE_SUPABASE_URL && env.VITE_SUPABASE_PUBLISHABLE_KEY
);
export const liveReady = configured;
export const supabase = configured
  ? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce",
      },
    })
  : null;
export async function call<T = any>(name: string, data: unknown): Promise<T> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const local = [
    "createWorkspace",
    "updateWorkspace",
    "updateConversation",
    "saveTemplate",
    "addNote",
    "markNotification",
    "manageMember",
  ];
  if (local.includes(name)) {
    const { data: result, error } = await supabase.rpc("app_action", {
      action: name,
      payload: data,
    });
    if (error) throw error;
    window.dispatchEvent(new Event("smm-refresh"));
    return result as T;
  }
  const { data: result, error } = await supabase.functions.invoke("social", {
    body: { action: name, ...(data as object) },
  });
  if (error) {
    let message = error.message;
    try {
      message = (await error.context.json()).error || message;
    } catch {}
    throw new Error(message);
  }
  if (result?.error) throw new Error(result.error);
  if (!name.startsWith("sync") || result?.changed > 0)
    window.dispatchEvent(new Event("smm-refresh"));
  return result as T;
}
