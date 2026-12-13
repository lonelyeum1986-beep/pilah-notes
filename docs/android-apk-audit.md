# pilah Audit + Native Android APK

Date: 2026-12-13. Scope: repository audit, privacy scrub, and conversion
to a native, offline Android APK.

## Audit summary

Strengths already in place:

- Supabase schema enables row-level security on profiles, folders, and
  notes, with per-user policies and explicit grants.
- Local Node server: AES-256-GCM at-rest note encryption, salted scrypt
  password/PIN hashing, security headers/CSP, login + PIN rate limits,
  SSRF blocklist for the web clipper, locked-note wire redaction, and
  a passing automated security test suite (`npm run test:security`).
- No committed secrets found: no private keys, tokens, JWTs, API keys,
  or real Supabase project URL/anon key in the repository (env-based
  configuration with placeholders only).

Findings (cloud/server modes; none affect the offline APK):

1. **PIN recovery OTP is returned to the client** (`devOtp`) in both
   the Node server and Supabase mode, and shown in the UI. Anyone with
   a live session can reset the vault PIN, so the PIN only protects
   against casual browsing, not a hijacked session. Wire a real email
   provider before treating recovery as a security boundary.
2. **Dev Google sign-in bypass:** when `GOOGLE_CLIENT_ID` is unset,
   the Node server accepts a bare `devEmail` and issues a session for
   that account with no verification. Never deploy the server publicly
   without `GOOGLE_CLIENT_ID` configured (or remove the fallback).
3. **Gemini API key** entered in Settings is stored in `localStorage`
   in plain text (user's own key, on their own device/browser).
4. Commit history contains the author's email address, as with any
   normal Git repository.

## Privacy scrub

- Removed local machine paths from the phase 3/4 docs.
- Removed the deployment domain from the web clipper user-agent.
- Removed Google Fonts requests from the web bundle (system font
  stack; fully offline, no third-party requests).
- The APK contains no Supabase URL/anon key, no Google client ID, no
  personal names/emails/domains (verified by scanning the built APK),
  and no seed data beyond generic sample notes.
- PRD/prototype files stay in the private repository and are not part
  of the APK.

## Native Android build

- New on-device backend (`web/src/lib/deviceApi.ts`) implementing the
  full API surface locally: register/login with salted PBKDF2 password
  hashes, PIN vault with redaction + attempt lockout, folders/notes/
  trash, batch import, offline-edit sync, web clipping, bookmarks,
  and AI (user's own Gemini key, otherwise a local fallback).
- PIN recovery in the app is password-based (no email OTP on-device).
- Google sign-in is hidden in device mode; accounts are local to the
  phone. Existing cloud notes are not migrated automatically — use
  Settings export/import (JSON) to move data.
- Native shell in `android/` (package `app.pilah.notes`, minSdk 26,
  targetSdk 34): dependency-free WebView served from app assets over
  a private https origin, file picker, Downloads export bridge,
  external links in the browser, `allowBackup=false`, cleartext
  traffic disabled, INTERNET permission only.
- Built with `android/tools/build_manual.py` (aapt2 + kotlinc + d8 +
  zipalign + apksigner), debug-signed for sideloading. Verified:
  signature v2/v3, package/version/permissions via aapt2, and the
  device backend exercised end-to-end (register, lock/redact, PIN
  verify/recovery, CRUD, trash/restore, login/logout) in a test
  harness. Not yet verified on a physical device.
