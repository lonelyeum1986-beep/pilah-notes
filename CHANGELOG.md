# Changelog

## v1.0.3 — 2026-12-13

- Android status bar and navigation bar now follow the app theme
  (paper/ink) instead of staying light in dark mode.

## v1.0.2 — 2026-12-13

- Ship static per-weight font instances (Inter 400–700, Plus Jakarta
  Sans 500–800): Android WebView rendered the variable font at its
  default weight, so headings looked less bold than the cloud version.

## v1.0.1 — 2026-12-13

- Bundle Plus Jakarta Sans + Inter fonts locally (SIL OFL) so the
  Android app matches the cloud version typography, fully offline.

## v1.0.0 — 2026-12-13

First public Android release.

- Native offline Android app (package `app.pilah.notes`, Android 8+):
  structured block editor (headings, checklists, tables, toggles,
  callouts, code, images), folders with 3-level nesting, pinning,
  tags, search, trash/restore, import/export (Markdown/JSON).
- On-device accounts: email + password stored as salted PBKDF2 hash,
  PIN vault for private folders/notes with lockout and
  password-based recovery.
- Web clipper and bookmark import, optional AI assistant with your
  own Gemini API key (local fallback without one).
- No cloud endpoint, analytics, or tracking baked into the APK;
  exports saved to the Downloads folder.
