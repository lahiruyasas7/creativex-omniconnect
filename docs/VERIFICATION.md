# Verification — 27 November 2026

Local verification targets the Supabase implementation, not the retired backend.

- React/Vite production build.
- PostgreSQL migration executed in PGlite (real PostgreSQL engine) with representative Auth/Storage schemas.
- RLS tests: cross-workspace isolation, assigned-agent visibility, analyst mutation denial, blocked direct writes and credential reads.
- Transaction tests: identical-message ingestion returns unchanged and preserves unread/workflow fields; one active send per conversation.
- Policy tests: exact raw-body webhook signatures, reply-window boundary, ambiguous provider timeouts, denied permissions and quota failures.
- Media tests: 30 MB cap, smaller provider limits, unsupported types/recordings, invalid sizes, text-only comments.
- Audience sorting: unknown counts sort below a known zero.
- Deno type checks for every deployed function entrypoint.
- Browser preview at 390 × 844 and 1440 × 1000: inbox navigation, mobile detail/back controls, visible semantic labels, reply confirmation and synthetic reply insertion. Temporary viewport overrides were reset.
- Production dependencies: `npm audit --omit=dev` reported zero vulnerabilities at verification time.

Not yet verified: remote database deployment, Cloudflare Pages deployment, real user signup/recovery, Google/Meta OAuth, webhook subscriptions, provider media delivery, microphone device behavior, or TikTok integration. These require the configured cloud environment and authorized test accounts. The local tests do not certify those external behaviors.

## CI repair and review regressions

The dependency lockfile includes PGlite and Deno, including Deno's platform packages, so a clean npm install can reproduce the declared development dependencies. CI verifies the build and uploads a frontend artifact; Cloudflare Git integration handles hosting.

Additional regression coverage checks imported outbound replies and historical reply ordering, incomplete media retries, completed-media deduplication and transient download failures. Apply the follow-up SQL migration and redeploy meta-webhook for these fixes to affect a live backend.
