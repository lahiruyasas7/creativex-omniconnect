# Google OAuth

Google sign-in to the application is configured in Supabase Auth. Connecting a YouTube channel is a separate OAuth grant handled by the `oauth-callback` Edge Function.

See [provider setup](PROVIDERS.md#youtube) and [deployment](DEPLOYMENT.md). Never place Google client secrets in the frontend environment.
