# SMM – Barracks

Social Media Management – Barracks Clothing. React/Vite frontend, GitHub source/CI, Cloudflare Pages hosting, and Supabase Auth, PostgreSQL, Storage and Edge Functions. Light theme only.

© Copyright by CreativeX Technologies (Pvt) Ltd.

## Local development

```sh
npm ci
# Copy .env.example to .env.local if it does not exist.
npm run dev
npm run check
```

The public Supabase project configuration is included in `.env.example`. Provider secrets must only be configured in Supabase Edge Function secrets. The synthetic demo works without a deployed database; it never sends messages to real people.

## Deployment status

This migration is prepared locally. Supabase MCP registration and OAuth login succeeded, but the new tools were not available in the running chat. **Database migration, Edge Function deployment, Cloudflare Pages publishing and live social-provider tests have not been verified.** Existing remote data has not been moved or deleted.

See [deployment](docs/DEPLOYMENT.md), [provider setup](docs/PROVIDERS.md), [limitations](docs/LIMITATIONS.md), and [verification](docs/VERIFICATION.md).

## Structure

- `src/`: responsive application, Supabase sessions, foreground polling, demo fixtures.
- `supabase/migrations/`: PostgreSQL schema, RPCs, RLS, private media bucket.
- `supabase/functions/`: server-only authorization, provider tokens, OAuth, YouTube synchronization, Meta webhooks, replies.
- `tests/`: PostgreSQL-backed isolation and ingestion tests, media, signatures, reply windows and provider error tests.
- `.github/workflows/ci.yml`: checks and build artifacts. Cloudflare Git integration publishes the frontend; Supabase runs the backend.
