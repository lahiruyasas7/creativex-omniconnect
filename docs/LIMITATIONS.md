# Current limits and remaining work

- Remote Supabase schema/functions and Cloudflare Pages publication are not yet verified. The authenticated MCP server needs to become available in the chat.
- No existing production records/users were migrated. Old remote hosting/data were not deleted.
- Live Google/Meta OAuth, webhook delivery and social sends require developer-app settings and end-to-end tests. These are implemented paths, not verified connections.
- TikTok remains pending approved Business Messaging integration work; it is not falsely marked connected.
- Every foreground collection refresh is read-only at 10-second intervals. Hidden tabs skip refreshes. Identical ingested provider messages do not write records. Authentication/token refreshes and deliberate actions can still write; detecting remote changes still consumes API/database reads.
- YouTube polls the latest 100 threads; it does not perform complete historical backfill or guarantee every new reply appears until a thread's replies are loaded. There is no distributed quota scheduler yet.
- Media policies are checked in the UI, Edge Function and Storage bucket. Provider limits below 30 MB win. Oversized native-platform media cannot be prevented at the sender's app; the backend records a blocked attachment and attempts a one-time explanatory response.
- Audience filters operate on loaded conversations and only supported public counts; missing values are not treated as zero. Count refresh scheduling is not implemented.
- If a send's outcome is unknown or processing is interrupted, sending stays locked. An administrator must reconcile against the source platform and release the operation through an audited support procedure; there is no automatic resend.
- Automatic retention/deletion, media cleanup, distributed rate limits, comprehensive analytics and full historical import need a separate production-readiness pass.
