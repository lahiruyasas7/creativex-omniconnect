# Provider setup and capabilities

## YouTube

Enable YouTube Data API v3, configure the Google consent screen and add test users while the app is in testing. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Supabase secrets, and register the callback URL in deployment instructions. Users connect their own channels through Connected Accounts; the demo channel is not hardcoded.

The backend uses channel-scoped OAuth, refresh tokens, `commentThreads.list`, `comments.list` and `comments.insert`. It checks the latest 100 threads every 10 seconds while an authorized manager has the app visible. A one-unit list request every ten seconds can consume 8,640 quota units per channel per day of continuous use, before replies and profile lookups; additional tabs/channels can consume more. The in-memory short debounce is not a distributed quota budget. Quota failures are surfaced. Historical backfill, scheduled hidden-tab sync and a project-wide quota scheduler remain follow-up work.

Public subscriber counts come from `channels.list` for comment authors and may be rounded or unavailable. They are snapshots at ingestion, not continuously refreshed analytics. YouTube has no supported general-purpose customer DM inbox.

Sources: https://developers.google.com/youtube/v3/docs/commentThreads/list and https://developers.google.com/youtube/v3/docs/channels

## Meta: Facebook, Instagram, WhatsApp

Use Facebook Login for Business with `META_LOGIN_CONFIG_ID`; use a separate WhatsApp Business Login configuration in `META_WHATSAPP_CONFIG_ID`. Supply the app ID, app secret, currently supported Graph API version and your own random webhook verification token. Complete business verification and App Review/advanced access as required by the accounts and permissions.

Facebook Page Messenger/comments and linked professional Instagram DMs/comments have OAuth and signed-webhook implementations. Configure subscriptions for Page messages/feed and the applicable Instagram messages/comments events in Meta's dashboard. WhatsApp uses business asset discovery and Cloud API phone numbers; configure `whatsapp_business_management`, `whatsapp_business_messaging` and business asset access. Business configurations must return a user token with the required accessible assets; configurations that return a system-user token may require the corresponding assigned-assets discovery flow. The current discovery reads the first 100 assets per response. Agency/client shared-WABA discovery and full Embedded Signup onboarding are not yet implemented.

Free-form messages use the 24-hour service window. Outside-window approved WhatsApp templates are not implemented. Text, emoji and supported image/audio/video replies are implemented; native API format/size limits still apply. WebM recorded by some browsers cannot be sent to WhatsApp without conversion; the app asks for a supported recording instead. The media store is private and capped at 30 MB. Incoming media is downloaded only from permitted Meta CDN hosts with bounded streaming; unavailable/expired/redirected media is shown as unavailable rather than fetched from arbitrary hosts.

Instagram follower counts are attempted only where the profile API permits them. Facebook and WhatsApp customer counts remain unknown. Do not confuse your business account's follower count with the customer's count.

Sources: https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/ and https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media/

## TikTok

The UI exposes TikTok as a requested integration, but connection and sending remain explicitly blocked. Business Messaging requires approved API access, data security/privacy review and an eligible business account. TikTok's official endpoint is `/open_api/v1.3/business/message/send/`; it enforces product-specific messaging limits. A generic TikTok Login Kit token does not grant business inbox access.

To finish: obtain the approved app's Accounts API authorization URL/scopes, Business Messaging entitlements, webhook specification and test account. Then implement and validate its OAuth refresh, conversations/messages pagination, signed webhooks, text/media sending and comment-product permissions. No scraping or fabricated live conversations are used.

Source: https://business-api.tiktok.com/portal/docs/send-a-message-to-a-conversation/v1.3
