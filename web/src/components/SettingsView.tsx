import { useState, type ChangeEvent, type FormEvent } from 'react';
import type { UserProfile } from '@shared/schema';
import { ACTIVE_GEMINI_MODELS, getGeminiSettings, saveGeminiSettings } from '../lib/geminiSettings';

interface SettingsViewProps {
  user: UserProfile;
  vaultUnlocked: boolean;
  autoLockLabel: string;
  offlineMode: boolean;
  pendingCount: number;
  onBack: () => void;
  onSaveProfile: (patch: { displayName?: string; avatarData?: string | null }) => Promise<void>;
  onChangeFontScale: (scale: '0.88' | '1' | '1.2') => Promise<void>;
  onToggleOffline: () => Promise<void>;
  onOpenPinSetup: () => void;
  onOpenForgotPin: () => void;
  onLockVault: () => void;
  onOpenGuide: () => void;
  onImportFiles: (files: FileList) => Promise<void>;
  onExportJson: () => void;
  onExportMarkdown: () => void;
  onClipWebUrl: (url: string) => Promise<void>;
  onImportSocialBookmarks: (urls: string[]) => Promise<void>;
}

function compressAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const size = 180;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function SettingsView({
  user,
  vaultUnlocked,
  autoLockLabel,
  offlineMode,
  pendingCount,
  onBack,
  onSaveProfile,
  onChangeFontScale,
  onToggleOffline,
  onOpenPinSetup,
  onOpenForgotPin,
  onLockVault,
  onOpenGuide,
  onImportFiles,
  onExportJson,
  onExportMarkdown,
  onClipWebUrl,
  onImportSocialBookmarks
}: SettingsViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [saving, setSaving] = useState(false);
  const [clipUrl, setClipUrl] = useState('');
  const [clipping, setClipping] = useState(false);
  const [socialUrlsText, setSocialUrlsText] = useState('');
  const [syncingSocial, setSyncingSocial] = useState(false);
  const initialGemini = getGeminiSettings();
  const [geminiApiKey, setGeminiApiKey] = useState(initialGemini.apiKey);
  const [geminiModel, setGeminiModel] = useState(initialGemini.model);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [geminiSavedMsg, setGeminiSavedMsg] = useState('');

  const initials = (user.displayName || user.email || 'U')
    .trim()
    .slice(0, 2)
    .toUpperCase();

  async function handleProfileSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveProfile({ displayName: displayName.trim() });
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressAvatar(file);
      await onSaveProfile({ avatarData: dataUrl });
    } catch {
      // Errors are surfaced via parent toast if save fails.
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 24 }}>
        <div>
          <span className="idx-num">SETTINGS</span>
          <h2 style={{ fontSize: '1.65rem', marginTop: 4 }}>Workspace &amp; Account</h2>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
          Back to Notes
        </button>
      </div>

      <div className="settings-ledger">
        <section className="settings-section" aria-labelledby="set-profile">
          <div className="settings-meta">
            <span className="idx-num">01</span>
            <h3 id="set-profile">User &amp; Avatar</h3>
            <p>Personalize your local profile name and avatar image.</p>
          </div>
          <div className="settings-body">
            <div className="avatar-row">
              <div className="avatar-box" aria-hidden="true">
                {user.avatarData ? (
                  <img src={user.avatarData} alt="" width={56} height={56} />
                ) : (
                  <span>{initials}</span>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <label className="btn btn-secondary btn-sm" style={{ margin: 0 }}>
                  Upload Avatar
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={offlineMode}
                    onChange={(e) => void handleAvatarUpload(e)}
                  />
                </label>
                {user.avatarData && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={offlineMode}
                    onClick={() => void onSaveProfile({ avatarData: null })}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            <form onSubmit={(e) => void handleProfileSubmit(e)} style={{ marginTop: 16 }}>
              <div className="form-field">
                <label htmlFor="settings-display-name">Display name</label>
                <input
                  id="settings-display-name"
                  type="text"
                  className="form-input"
                  placeholder="Your Name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="settings-email">Account email</label>
                <input id="settings-email" type="email" className="form-input" value={user.email} disabled />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving || offlineMode}>
                {saving ? 'Saving...' : 'Save Profile'}
              </button>
            </form>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-size">
          <div className="settings-meta">
            <span className="idx-num">02</span>
            <h3 id="set-size">Text Size</h3>
            <p>Adjust global note typography for comfortable reading.</p>
          </div>
          <div className="settings-body">
            <div className="segmented-group" role="group" aria-label="Global note text size">
              {([['0.88', 'Small'], ['1', 'Medium'], ['1.2', 'Large']] as const).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className="seg-btn"
                  aria-pressed={user.fontScale === val}
                  onClick={() => void onChangeFontScale(val)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-sync">
          <div className="settings-meta">
            <span className="idx-num">03</span>
            <h3 id="set-sync">Sync &amp; Offline</h3>
            <p>Edit offline with local caching and automatic sync on reconnect.</p>
          </div>
          <div className="settings-body">
            <p style={{ fontSize: '0.9rem', color: 'var(--ink-muted)', marginBottom: 12 }}>
              Status: <strong style={{ color: 'var(--ink)' }}>{offlineMode ? `Offline (${pendingCount} queued edit(s))` : 'Online and synced'}</strong>
            </p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void onToggleOffline()}>
              {offlineMode ? 'Reconnect & Sync Now' : 'Switch to Offline Mode'}
            </button>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-pin">
          <div className="settings-meta">
            <span className="idx-num">04</span>
            <h3 id="set-pin">PIN Vault Security</h3>
            <p>Manage your 4-to-6 digit PIN and 5-minute auto-lock session.</p>
          </div>
          <div className="settings-body">
            <p style={{ fontSize: '0.9rem', color: 'var(--ink-muted)', marginBottom: 12 }}>
              Vault state:{' '}
              <strong style={{ color: 'var(--ink)' }}>
                {vaultUnlocked ? `Unlocked (${autoLockLabel} remaining)` : user.hasPin ? 'Locked' : 'PIN not set'}
              </strong>
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenPinSetup}>
                {user.hasPin ? 'Change PIN' : 'Set Account PIN'}
              </button>
              {user.hasPin && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenForgotPin}>
                  Forgot PIN?
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" disabled={!vaultUnlocked} onClick={onLockVault}>
                Lock Vault Now
              </button>
            </div>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-portability">
          <div className="settings-meta">
            <span className="idx-num">05</span>
            <h3 id="set-portability">Import &amp; Export</h3>
            <p>Import Google Keep Takeout (.json), Markdown (.md), text (.txt), or pilah JSON backups.</p>
          </div>
          <div className="settings-body">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <label className="btn btn-primary btn-sm" style={{ margin: 0 }}>
                Import (Keep .json, .md, .txt)
                <input
                  type="file"
                  accept=".md,.markdown,.txt,.json"
                  multiple
                  className="sr-only"
                  disabled={offlineMode}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void onImportFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onExportMarkdown}>
                Export Active Note (.md)
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onExportJson}>
                Export Workspace (.json)
              </button>
            </div>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-gemini">
          <div className="settings-meta">
            <span className="idx-num">06</span>
            <h3 id="set-gemini">Gemini AI API</h3>
            <p>
              Use your own Google AI Studio API key (stored locally in this browser) and choose an active Gemini model.
            </p>
          </div>
          <div className="settings-body">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const saved = saveGeminiSettings(geminiApiKey, geminiModel);
                setGeminiApiKey(saved.apiKey);
                setGeminiModel(saved.model);
                setGeminiSavedMsg(saved.apiKey ? `Saved (${saved.model}).` : 'Cleared custom key; using local fallback.');
              }}
            >
              <div className="form-field">
                <label htmlFor="settings-gemini-key">Gemini API Key</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="settings-gemini-key"
                    type={showGeminiKey ? 'text' : 'password'}
                    className="form-input"
                    placeholder="AIza..."
                    autoComplete="off"
                    value={geminiApiKey}
                    onChange={(e) => {
                      setGeminiApiKey(e.target.value);
                      setGeminiSavedMsg('');
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowGeminiKey((v) => !v)}
                  >
                    {showGeminiKey ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="settings-gemini-model">Default active model</label>
                <select
                  id="settings-gemini-model"
                  className="form-input"
                  value={geminiModel}
                  onChange={(e) => {
                    setGeminiModel(e.target.value);
                    saveGeminiSettings(geminiApiKey, e.target.value);
                    setGeminiSavedMsg(`Model set to ${e.target.value}.`);
                  }}
                >
                  {ACTIVE_GEMINI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-primary btn-sm">
                  Save Gemini Settings
                </button>
                {geminiApiKey && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      saveGeminiSettings('', geminiModel);
                      setGeminiApiKey('');
                      setGeminiSavedMsg('Removed saved API key.');
                    }}
                  >
                    Clear Key
                  </button>
                )}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}
                >
                  Get API key
                </a>
              </div>
              {geminiSavedMsg && (
                <p role="status" style={{ marginTop: 8, fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                  {geminiSavedMsg}
                </p>
              )}
            </form>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-clipper">
          <div className="settings-meta">
            <span className="idx-num">07</span>
            <h3 id="set-clipper">Web Clipper &amp; Social Bookmarks</h3>
            <p>
              Clean-formatting clipper that strips ads and clutter, saving page title, URL, text, and images into an editable pilah note.
            </p>
          </div>
          <div className="settings-body">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!clipUrl.trim()) return;
                setClipping(true);
                void onClipWebUrl(clipUrl.trim()).finally(() => {
                  setClipping(false);
                  setClipUrl('');
                });
              }}
              style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}
            >
              <label htmlFor="clip-web-url" className="sr-only">Web page URL to save</label>
              <input
                id="clip-web-url"
                type="url"
                className="form-input"
                style={{ flex: 1, minWidth: 200 }}
                placeholder="https://example.com/article"
                value={clipUrl}
                onChange={(e) => setClipUrl(e.target.value)}
                disabled={offlineMode}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={clipping || offlineMode}>
                {clipping ? 'Saving...' : 'Save Web Page'}
              </button>
            </form>

            <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginBottom: 16 }}>
              Quick browser bookmarklet: save a bookmark pointing to{' '}
              <code>{`javascript:location.href='${window.location.origin}/?clip='+encodeURIComponent(location.href)`}</code>
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const urls = socialUrlsText
                  .split(/[\n,\s]+/)
                  .map((s) => s.trim())
                  .filter((s) => /^https?:\/\//i.test(s));
                if (urls.length === 0) return;
                setSyncingSocial(true);
                void onImportSocialBookmarks(urls).finally(() => {
                  setSyncingSocial(false);
                  setSocialUrlsText('');
                });
              }}
            >
              <div className="form-field">
                <label htmlFor="social-bm-urls">Sync Threads / X bookmark URLs (one per line)</label>
                <textarea
                  id="social-bm-urls"
                  rows={3}
                  className="form-input"
                  placeholder="https://x.com/username/status/123456&#10;https://www.threads.net/@username/post/abc"
                  value={socialUrlsText}
                  onChange={(e) => setSocialUrlsText(e.target.value)}
                  disabled={offlineMode}
                />
              </div>
              <button type="submit" className="btn btn-secondary btn-sm" disabled={syncingSocial || offlineMode}>
                {syncingSocial ? 'Syncing...' : 'Sync Threads / X Bookmarks'}
              </button>
            </form>
          </div>
        </section>

        <section className="settings-section" aria-labelledby="set-guide">
          <div className="settings-meta">
            <span className="idx-num">08</span>
            <h3 id="set-guide">Onboarding Guide</h3>
            <p>Review the 3-step walkthrough for blocks, folders, and PIN locks.</p>
          </div>
          <div className="settings-body">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenGuide}>
              Open 3-Step Guide
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
