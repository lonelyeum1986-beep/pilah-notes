import { useEffect, useState, type FormEvent } from 'react';
import type { WorkspacePayload } from '@shared/schema';
import { api, isDeviceMode, isSupabaseMode, setStoredToken } from '../lib/api';
import { BrandLogo } from './BrandLogo';

interface AuthScreenProps {
  theme: 'paper' | 'ink';
  onToggleTheme: () => void;
  onAuthenticated: (workspace: WorkspacePayload) => void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (opts: { client_id: string; callback: (res: { credential?: string }) => void }) => void;
          prompt: () => void;
        };
      };
    };
  }
}

export function AuthScreen({ theme, onToggleTheme, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [showDevGoogle, setShowDevGoogle] = useState(false);
  const [devGoogleEmail, setDevGoogleEmail] = useState('');

  useEffect(() => {
    void api
      .getAuthConfig()
      .then((cfg) => setGoogleClientId(cfg.googleClientId))
      .catch(() => setGoogleClientId(null));
  }, []);

  async function handleGoogleClick() {
    setError('');
    if (isSupabaseMode) {
      setSubmitting(true);
      try {
        await api.googleAuth({});
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Google sign-in failed.');
        setSubmitting(false);
      }
      return;
    }
    if (!googleClientId) {
      setShowDevGoogle((v) => !v);
      return;
    }

    const runPrompt = () => {
      window.google?.accounts.id.initialize({
        client_id: googleClientId,
        callback: (res) => {
          if (!res.credential) {
            setError('Google sign-in did not return a credential.');
            return;
          }
          setSubmitting(true);
          void api
            .googleAuth({ idToken: res.credential })
            .then((result) => {
              setStoredToken(result.token);
              onAuthenticated(result.workspace);
            })
            .catch((err) => setError(err instanceof Error ? err.message : 'Google sign-in failed.'))
            .finally(() => setSubmitting(false));
        }
      });
      window.google?.accounts.id.prompt();
    };

    if (window.google?.accounts?.id) {
      runPrompt();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = runPrompt;
    script.onerror = () => setError('Could not load Google Sign-In script.');
    document.head.appendChild(script);
  }

  async function handleDevGoogleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = await api.googleAuth({ devEmail: devGoogleEmail });
      setStoredToken(result.token);
      onAuthenticated(result.workspace);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result =
        mode === 'register'
          ? await api.register(email, password, pin || undefined)
          : await api.login(email, password);
      setStoredToken(result.token);
      onAuthenticated(result.workspace);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <section className="auth-left" aria-label="About pilah">
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <BrandLogo />
            <button
              type="button"
              className="icon-btn"
              aria-pressed={theme === 'ink'}
              aria-label={theme === 'ink' ? 'Switch to Stone Paper theme' : 'Switch to Charcoal theme'}
              title={theme === 'ink' ? 'Switch to Stone Paper theme' : 'Switch to Charcoal theme'}
              onClick={onToggleTheme}
            >
              {theme === 'ink' ? (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <circle cx="10" cy="10" r="3.4" />
                  <path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M15.3 4.7l-1.6 1.6M6.3 13.7l-1.6 1.6" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path d="M15.8 11.9A6.5 6.5 0 0 1 8.1 4.2a6.5 6.5 0 1 0 7.7 7.7Z" />
                </svg>
              )}
            </button>
          </div>
          <h1>Calm personal notes, sorted and PIN locked.</h1>
          <p>
            {isSupabaseMode
              ? 'Cloud-synced with Supabase PostgreSQL Row Level Security, Google OAuth, and 4-to-6 digit PIN vault protection.'
              : 'Backed by local SQLite persistence, AES-256-GCM encrypted note storage, and 4-to-6 digit PIN vault protection.'}
          </p>
        </div>

        <ul className="auth-points">
          <li>
            <span className="idx-num">01</span>
            <span>Visual + block picker for checklists, headings, toggles, callouts, and simple tables.</span>
          </li>
          <li>
            <span className="idx-num">02</span>
            <span>Folder tree with up to 3 nesting levels and private PIN locks that redact hidden titles.</span>
          </li>
          <li>
            <span className="idx-num">03</span>
            <span>Offline local cache with automatic sync and conflict copy preservation.</span>
          </li>
        </ul>
      </section>

      <main id="main-content" className="auth-right" tabIndex={-1}>
        <div className="auth-card">
          <div className="auth-tabs" role="tablist" aria-label="Account access">
            <button
              type="button"
              role="tab"
              className="auth-tab"
              aria-selected={mode === 'register'}
              onClick={() => { setMode('register'); setError(''); }}
            >
              Create Account
            </button>
            <button
              type="button"
              role="tab"
              className="auth-tab"
              aria-selected={mode === 'login'}
              onClick={() => { setMode('login'); setError(''); }}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate>
            <div className="form-field">
              <label htmlFor="auth-email">Email address</label>
              <input
                id="auth-email"
                type="email"
                className="form-input"
                placeholder="you@example.com"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="form-field">
              <label htmlFor="auth-password">Password</label>
              <input
                id="auth-password"
                type="password"
                className="form-input"
                placeholder="At least 8 characters"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {mode === 'register' && (
              <div className="form-field">
                <label htmlFor="auth-pin">Vault PIN (4 to 6 digits, optional now)</label>
                <input
                  id="auth-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  className="form-input"
                  placeholder="e.g. 2468"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                />
              </div>
            )}

            {error && (
              <p className="field-error" role="alert" style={{ marginBottom: 14 }}>
                {error}
              </p>
            )}

            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={submitting}>
              {submitting ? 'Please wait...' : mode === 'register' ? 'Create Account and Open Notes' : 'Sign In to Workspace'}
            </button>
          </form>

          {!isDeviceMode && (
            <div className="auth-divider" aria-hidden="true">
              <span>or</span>
            </div>
          )}

          {!isDeviceMode && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: '100%' }}
            disabled={submitting}
            onClick={() => void handleGoogleClick()}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path fill="currentColor" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.2-1 2.3-2.1 3v2.5h3.4c2-1.8 3-4.5 3-7.4Z" />
              <path fill="currentColor" opacity="0.72" d="M12 22c2.8 0 5.1-.9 6.8-2.5l-3.4-2.5c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.8v2.6A10 10 0 0 0 12 22Z" />
              <path fill="currentColor" opacity="0.55" d="M6.3 13.8a6 6 0 0 1 0-3.6V7.6H2.8a10 10 0 0 0 0 8.8l3.5-2.6Z" />
              <path fill="currentColor" opacity="0.86" d="M12 6c1.5 0 2.9.5 3.9 1.5l2.9-2.9A9.9 9.9 0 0 0 2.8 7.6l3.5 2.6C7.1 7.8 9.4 6 12 6Z" />
            </svg>
            <span>Continue with Google</span>
          </button>

          )}

          {!isDeviceMode && showDevGoogle && !googleClientId && (
            <form onSubmit={(e) => void handleDevGoogleSubmit(e)} className="dev-google-box" noValidate>
              <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginBottom: 10 }}>
                Local dev mode (set <code>GOOGLE_CLIENT_ID</code> on the server for live Google OAuth). Enter a Google email to test:
              </p>
              <div style={{ display: 'flex', gap: 6 }}>
                <label htmlFor="dev-google-email" className="sr-only">Google email</label>
                <input
                  id="dev-google-email"
                  type="email"
                  className="form-input"
                  style={{ minHeight: 38 }}
                  placeholder="you@gmail.com"
                  value={devGoogleEmail}
                  onChange={(e) => setDevGoogleEmail(e.target.value)}
                  required
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                  Continue
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
