# Noor Al-Quran Messenger — Email + Username + Phone Discovery Design

## Goals
- Keep existing messenger accounts and conversations working.
- Add email-based registration/login with one-time email verification.
- Make username unique and searchable (case-insensitive).
- Allow an optional phone number to be added without SMS verification.
- Let users opt into phone-number discovery without exposing their phone number.
- Keep Kavenegar optional; SMS is not a prerequisite for email registration.

## Account model
- Immutable internal UUID.
- Verified email (unique, normalized lowercase).
- Username (unique, normalized lowercase; 3–30 chars; ASCII letters, digits, underscore, dot; must start with a letter).
- Display name.
- Optional phone number in E.164 format.
- phone_verified_at is NULL for numbers entered without proof.
- Discoverability: username_only (default), contacts_only, members, or nobody.
- created_at and last_login_at.

Existing phone-only accounts must remain valid during rollout. Do not silently convert an unverified phone into a verified email or verified phone. Existing phone accounts can add and verify an email later. New email-first accounts can add an unverified phone at any time.

## Registration and login
1. User enters email.
2. Server sends a short-lived, single-use verification code or signed one-time link using a configured email provider.
3. Server rate-limits by IP and normalized email, stores only a keyed/hash digest of the code, expires it quickly, limits attempts, and consumes it on success.
4. User chooses username and display name. Server enforces uniqueness and validation.
5. Optional phone is saved as unverified. No SMS is sent.
6. Existing verified email login returns the same account and session; duplicate email must never create a second account.

## Discovery
- Username lookup is available to authenticated users and is case-insensitive.
- Phone lookup only matches accounts whose phone discoverability setting permits it.
- Phone numbers are never returned by search results or public profile responses.
- username_only is the default, so an entered phone is not discoverable unless the user opts in.
- contacts_only must use privacy-preserving contact matching; never upload an address book without explicit user action.
- Return minimal profile fields only: user id, username, display name, avatar if present.
- Apply query length limits, pagination, rate limits, and generic not-found responses to reduce enumeration and abuse.
- Blocked users must not be discoverable to the blocker and must not be able to initiate chats with the blocker.

## Privacy and safety
- Never reveal email or phone in search results, conversation lists, stories, call history, or public profile JSON.
- Do not treat an unverified phone as proof of identity, account recovery, or authorization to claim an existing account.
- Account linking requires an authenticated session; email verification is required before attaching an email.
- Phone verification remains optional and may be added later with an SMS provider or another reliable proof method.

## Rollout plan
1. Additive database migrations and indexes; preserve current phone_e164 uniqueness and existing IDs.
2. Add email verification endpoints and an email provider adapter behind environment configuration. If email is not configured, email registration must show a clear unavailable message; never claim an email was sent.
3. Add username setup and profile update endpoints.
4. Add authenticated username search and privacy-filtered phone discovery.
5. Update UI with tabs: Email, Existing phone login; profile setup; Find people.
6. Test legacy phone login, duplicate email/username, expiry/replay, rate limits, phone privacy modes, blocking, and restart persistence before production rollout.

## Email provider configuration decision
Choose a provider before implementation (for example SMTP credentials from an existing domain mailbox, or a transactional email service). Required configuration must be server-side secrets only. Do not add credentials to source control or ask users to paste secrets into chat.
