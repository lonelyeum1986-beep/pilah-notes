# Privacy Policy — pilah

Last updated: 2026-12-13

pilah is a personal notes app. The Android app published in this
repository's Releases is **offline-first and on-device**:

- **No data collection.** The app has no analytics, no tracking, no
  advertising, and no developer-operated server. Your account,
  password hash, PIN hash, folders, and notes are stored only in the
  app's private storage on your phone.
- **Passwords and PINs** are stored only as salted PBKDF2 hashes,
  never in plain text, and never leave the device.
- **Internet use is user-triggered only:**
  - Web clipping / bookmark import fetches the page you paste a link
    to, directly from your phone.
  - The optional AI assistant uses a Gemini API key **you** enter in
    Settings; requests go directly from your phone to Google with
    your key. Without a key, a local on-device fallback is used.
- **Exports** (Markdown / JSON backup) are written to your Downloads
  folder only when you tap export.
- **Deleting your data:** uninstalling the app removes its private
  storage. Export a JSON backup first if you want to keep your notes.

The optional cloud mode (Supabase) and local Node server in this
repository are self-hosted options for developers; they are not used
by the published Android app and no cloud endpoint is baked into it.
