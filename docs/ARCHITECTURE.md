# Architecture

GitHub stores the source and publishes the static Vite app. Supabase provides authentication, PostgreSQL, private media storage and Deno Edge Functions.

`workspaces` and `workspace_members` define tenancy. `records` stores typed application documents keyed by workspace, collection, parent and ID. Authenticated clients have SELECT access only through RLS; intentional workspace edits use `app_action`, which validates roles and allowed fields. Agents can read/reply only to assigned conversations; analysts cannot edit.

`provider_credentials`, `oauth_states` and `send_operations` have RLS enabled and no anonymous/authenticated grants. Only server functions access them. Provider tokens never appear in public account records. OAuth states are hashed, expire after ten minutes and are consumed atomically before exchange.

`ingest_message` serializes per conversation, deduplicates provider messages and preserves assignment/priority/status. Repeated identical events produce no insert/update. Explicit user mutations generate audit events. Replies use a unique operation ID and one active send per conversation; ambiguous provider results are locked against accidental duplicates.

UI reads run every ten seconds while visible. Meta delivers signed webhooks independently of browser visibility; YouTube polling runs only in an authorized manager's foreground session. Media paths include workspace/conversation and signed read URLs expire. Supabase sessions refresh through its browser SDK; no Next.js SSR middleware is used.
