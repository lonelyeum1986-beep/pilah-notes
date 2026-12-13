# pilah — Personal Notes Workspace

A calm, offline-first notes app for Android: structured block editor,
folders with nesting, and a PIN vault for private notes. Everything
lives on your phone — no account server, no analytics, no tracking.

![pilah screenshot](docs/screenshot.png?v=2)

## Download

Get the latest APK from
[Releases](https://github.com/lonelyeum1986-beep/pilah-notes/releases).
Requires Android 8.0+.

The APK is signed with a debug keystore and distributed outside the
Play Store, so Android will ask you to allow "install from unknown
sources" once. Verify the download with the SHA-256 checksum in the
release notes if you like.

## Features

- **Block editor** — headings, checklists, bullets, numbered lists,
  toggles, callouts, code, tables, and images
- **Folders** with 3-level note nesting, pinning, tags, and search
- **PIN vault** — lock private folders/notes behind a 4–6 digit PIN
  with attempt lockout; notes stay redacted while the vault is locked
- **On-device account** — email + password stored only as a salted
  PBKDF2 hash; PIN recovery via account password
- **Trash & restore**, soft-delete folders and notes
- **Import/export** — Markdown and JSON backup, saved to Downloads
- **Web clipper & bookmark import** — save readable page text as notes
- **Optional AI assistant** — bring your own Gemini API key, or use
  the local on-device fallback
- Light/dark themes, adjustable font size

## Privacy

See [PRIVACY.md](PRIVACY.md). Short version: the Android app collects
nothing. Internet is used only when you clip a page or use the AI
assistant with your own key.

## Modes in this repository

- **Android (offline):** `VITE_PILAH_MODE=device` — the published APK.
- **Cloud (Supabase):** set `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_ANON_KEY` (see `.env.example`); schema with row-level
  security in `supabase/schema.sql`.
- **Local server:** bundled Node/SQLite API for development
  (`npm run dev:server` + `npm run dev:web`).

## Build the APK

```bash
npm install
npm run build:device
rm -rf android/app/src/main/assets/www
cp -r dist/web android/app/src/main/assets/www
rm -f android/app/src/main/assets/www/sw.js \
      android/app/src/main/assets/www/manifest.webmanifest
python3 android/tools/build_manual.py
```

Requires JDK 17 and the Android SDK (platform 34, build-tools 34).
The native shell in `android/` (package `app.pilah.notes`) has zero
external dependencies.

## License

[MIT](LICENSE)
