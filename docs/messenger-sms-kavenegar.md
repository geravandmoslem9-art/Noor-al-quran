# Kavenegar OTP setup

The messenger OTP provider uses Kavenegar Verify Lookup for Iranian mobile numbers (+98).

Set these environment variables on the Noor Al-Quran server:

- `KAVENEGAR_API_KEY`: the private API key from the Kavenegar panel.
- `KAVENEGAR_OTP_TEMPLATE`: the exact verification template name approved/configured in Kavenegar.
- `MESSENGER_TOKEN_SECRET`: a random secret of at least 32 characters used to sign messenger sessions.

Do not commit these values or send them in chat. Add them only in the hosting provider's secret/environment-variable settings, then redeploy the Noor Al-Quran service.

The template must contain the `%token%` placeholder expected by Kavenegar Verify Lookup. The server generates a six-digit code, sends it through Kavenegar, stores only a SHA-256 digest in memory for five minutes, and checks the submitted code using a timing-safe comparison. A process restart invalidates pending OTP challenges.

Current scope: Iranian numbers (+98) only. International numbers require a separate provider and routing configuration. The application does not fall back to Twilio.
