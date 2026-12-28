# International accounts, reminders, and private messaging

## Product decisions
- Sign-in: international phone numbers in E.164 format, selected country calling code, SMS one-time code.
- A verified phone number is private account data. It is never exposed in public profiles, search results, or message payloads.
- Public identity: unique username, display name, optional avatar and bio.
- User discovery: search by exact or prefix username (with an explicit @username field); phone number is never searchable. Add privacy controls for appearing in username search and accepting message requests.
- Search results show only public profile fields and never reveal phone, email, location, or private activity.
- One-time personal reminders are private to the owning account.
- Messaging supports text, image, and voice attachments. New conversations use message requests; users can block and report accounts.
- Web/PWA and Android use the same authenticated API.
- App sharing: add a permanent «دریافت و معرفی برنامه» menu entry opening the official download page; offer native share-sheet on supported devices with the canonical web link and official APK release page. Never share an unverified or stale APK URL.

## Required backend foundations
1. Durable relational storage (SQLite on a confirmed persistent volume for the first single-instance deployment, or PostgreSQL before horizontal scaling).
2. OTP provider adapter with provider-specific configuration in deployment secrets; no API credentials in source control.
3. Short-lived OTP challenges, hashed where locally stored, resend cooldowns, attempt limits, IP/phone rate limits, and generic responses to prevent account enumeration.
4. Revocable session tokens stored as hashes; secure cookie for web and bearer token for Android.
5. Ownership checks on every profile, reminder, conversation, message, and media endpoint.
6. Private object storage for media with signed, short-lived download URLs, MIME/type and size limits.
7. Abuse controls: message requests, block, report, rate limits, account deletion/export and privacy settings.

## Data model
- users(id, phone_e164, phone_verified_at, username, username_normalized, discoverable, display_name, avatar_key, bio, created_at, updated_at)
- Username rules: unique case-insensitive normalized handle, 3–24 characters, letters/numbers/underscore/dot; reserve system and abusive terms; allow username changes with cooldown and prevent impersonation.
- sessions(id, user_id, token_hash, expires_at, revoked_at, created_at)
- reminders(id, user_id, title, note, due_at, timezone, repeat_rule, completed_at, created_at)
- conversations(id, created_at, updated_at)
- conversation_members(conversation_id, user_id, role, joined_at, last_read_at)
- messages(id, conversation_id, sender_id, kind, body, created_at, deleted_at)
- media(id, message_id, owner_id, object_key, mime_type, byte_size, duration_ms, created_at)
- message_requests(id, conversation_id, requester_id, recipient_id, status, created_at)
- user_blocks(blocker_id, blocked_id, created_at)
- user_reports(id, reporter_id, reported_user_id, message_id, reason, created_at)

## Delivery phases
1. Confirm production persistence and select SMS delivery routes for the countries the app must support (including a separate route if Iran delivery is required).
2. Implement and test international phone verification, sessions, profiles, and private account storage.
3. Implement personal reminders and ownership-protected APIs.
4. Implement username search and public profiles, then message requests, text messaging, blocking/reporting, and image/voice uploads.
5. Add notifications and ship web/PWA + Android builds; run end-to-end tests on real devices.

## Deployment prerequisites
- SMS provider account(s) and verified sender/service configuration for each supported route; confirm country coverage, sender registration, pricing, and delivery from production.
- Persistent database storage; PostgreSQL recommended before multi-instance deployment.
- Private S3-compatible bucket for image and voice attachments.
- HTTPS, secret management, and an operational backup/restore procedure.

Do not expose phone numbers, OTPs, session tokens, SMS credentials, or private media object keys to clients or logs.


## First implementation status (feature/noor-free-completion)

- A SQLite-backed account module now stores verified E.164 phone numbers privately, unique normalized usernames, public display names/bios, discoverability settings, and revocable hashed sessions.
- OTP requests use short-lived one-time codes, hashed at rest with an application secret, a five-attempt ceiling, a 60-second resend cooldown, and per-phone/IP request limits.
- The SMS adapter accepts a configured HTTPS JSON gateway via `SMS_GATEWAY_URL` and `SMS_GATEWAY_TOKEN`. The gateway receives `{to, message}` and must deliver the message. No gateway credentials are present in source control.
- Until a gateway is configured for the destination country, OTP requests deliberately return a clear service-not-configured response; there is no production test-code or phone-verification bypass.
- Account page: `/account.html`. API routes: `/api/auth/otp/request`, `/api/auth/otp/verify`, `/api/auth/register`, `/api/account/me`, `/api/users/search`, and `/api/auth/logout`.
- Phone numbers are not returned by profile or username-search APIs. Username search is authenticated and only returns discoverable profiles.
- The web session is an HttpOnly, SameSite=Lax cookie; bearer tokens are also returned for native clients. SQLite and the generated application secret must live on a persistent mounted data directory.
- This is a backend and UI foundation, not a claim that live SMS delivery is enabled. SMS gateways may charge per message, so no paid account or provider has been activated.

### Required deployment configuration before enabling real sign-in

1. Confirm the deployment's `DATA_DIR` is a persistent volume and back it up.
2. Configure a production-only `AUTH_SECRET` (at least 32 characters) or allow the app to create and persist its own secret file on the mounted volume.
3. Connect an HTTPS SMS gateway that supports the target country routes and configure `SMS_GATEWAY_URL` and `SMS_GATEWAY_TOKEN` as deployment secrets.
4. Verify country coverage, sender registration, delivery and pricing before enabling public registration.


## Shared stories and private messaging implementation (feature branch)

- Added authenticated SQLite-backed story endpoints. Text stories and compressed PNG/JPEG/WebP images are stored with their owner, created time and 24-hour expiry; expired rows are cleaned during reads and new publishes. Each user may keep up to ten active stories. Image MIME and file signatures are checked and the encoded image is size-limited.
- Stories are visible only to signed-in users and only when the author allows username discovery (except the author's own stories). Block relationships hide stories in both directions. Story views are counted without exposing phone numbers.
- Added authenticated message requests by username. New conversations require recipient acceptance; pending requests are limited to ten per sender per day.
- Added private text conversations, message history (latest 50), unread counts, basic polling from the web messenger, and per-minute send limits.
- Added block and report endpoints. Reports are persisted for later moderation review; this branch does not yet include a moderator console or automated enforcement.
- Updated `/messenger.html` to use the account cookie and server APIs for stories, search, message requests, conversations and blocking/reporting. The previous IndexedDB-only social demo is no longer the active path.
- All story, messaging, block and report endpoints require an authenticated session. Phone numbers remain private.
- Conversation and report text is stored in the application database and is access-controlled by account/session checks; it is **not end-to-end encrypted** in this phase. Do not market it as E2EE. Use HTTPS in deployment and restrict/backup the persistent volume.
- Story expiry is enforced by API reads and cleanup; the next phase should add scheduled cleanup and a moderator review process for persisted reports.
- This is text messaging plus text/image stories. Voice messages, video/voice calls, push notifications, follower/friend controls and media object storage are not included in this stage. Images are stored in the SQLite database for the current single-instance phase; move them to private object storage before scale-out.
- Live use still depends on deployment: configure persistent `DATA_DIR`, an SMS gateway for each target country, backups and production HTTPS before merging. The live main branch has not been changed by this feature work.
