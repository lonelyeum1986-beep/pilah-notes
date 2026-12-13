import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { WorkspacePayload } from '@shared/schema';
import { api, isDeviceMode } from '../lib/api';

interface PinDialogProps {
  open: boolean;
  mode: 'verify' | 'setup' | 'change';
  title: string;
  startInRecovery?: boolean;
  onClose: () => void;
  onSuccess: (workspace: WorkspacePayload, message: string) => void;
}

export function PinDialog({ open, mode, title, startInRecovery = false, onClose, onSuccess }: PinDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [digits, setDigits] = useState('');
  const [error, setError] = useState('');
  const [changeStep, setChangeStep] = useState<'verify-old' | 'enter-new'>('verify-old');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [devOtp, setDevOtp] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [newPin, setNewPin] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setDigits('');
      setError('');
      setChangeStep('verify-old');
      setRecoveryMode(false);
      setDevOtp('');
      setOtpInput('');
      setNewPin('');
      dlg.showModal();
      if (startInRecovery) {
        void handleStartRecovery();
      }
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, startInRecovery]);

  const isEnteringNewPin = mode === 'setup' || (mode === 'change' && changeStep === 'enter-new');

  async function handleConfirmPin() {
    setError('');
    if (digits.length < 4 || digits.length > 6) {
      setError('PIN must be 4 to 6 numeric digits.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'change' && changeStep === 'verify-old') {
        await api.verifyPin(digits);
        setDigits('');
        setChangeStep('enter-new');
        return;
      }
      const ws = isEnteringNewPin ? await api.setPin(digits) : await api.verifyPin(digits);
      onSuccess(
        ws,
        mode === 'change'
          ? 'Vault PIN updated and unlocked.'
          : mode === 'setup'
            ? 'Account PIN saved and vault unlocked.'
            : 'Vault unlocked for 5 minutes.'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN verification failed.');
      setDigits('');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartRecovery() {
    setError('');
    setBusy(true);
    try {
      const res = await api.requestPinRecovery();
      setDevOtp(res.devOtp);
      setRecoveryMode(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request recovery code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRecovery(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const ws = await api.confirmPinRecovery(otpInput.trim(), newPin.trim());
      onSuccess(
        ws,
        isDeviceMode
          ? 'PIN reset with your account password and vault unlocked.'
          : 'PIN reset via email verification code and vault unlocked.'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="pilah-dialog"
      aria-labelledby="pin-dlg-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        if (recoveryMode) return;
        if (/^[0-9]$/.test(e.key) && digits.length < 6) {
          setDigits((d) => d + e.key);
          setError('');
        } else if (e.key === 'Backspace') {
          setDigits((d) => d.slice(0, -1));
        } else if (e.key === 'Enter') {
          e.preventDefault();
          void handleConfirmPin();
        }
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <h3 id="pin-dlg-title">
            {recoveryMode
              ? isDeviceMode
                ? 'Reset PIN with Account Password'
                : 'Email OTP PIN Recovery'
              : mode === 'change'
                ? changeStep === 'verify-old'
                  ? 'Verify Current PIN'
                  : 'Enter New Vault PIN'
                : title}
          </h3>
          <button type="button" className="ws-tiny-btn" aria-label="Close PIN dialog" onClick={onClose}>
            ×
          </button>
        </div>

        {!recoveryMode ? (
          <>
            <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
              {mode === 'change' && changeStep === 'verify-old'
                ? 'Enter your current PIN first to set a new one, or use Forgot PIN below.'
                : isEnteringNewPin
                  ? 'Choose a 4-to-6 digit PIN to lock private folders and notes.'
                  : 'Enter your 4-to-6 digit vault PIN using the keypad or keyboard.'}
            </p>

            <div className="pin-dots" aria-live="polite" aria-label={`${digits.length} digits entered`}>
              {Array.from({ length: Math.max(4, digits.length) }).map((_, i) => (
                <span key={i} className={`pin-dot${i < digits.length ? ' filled' : ''}`} />
              ))}
            </div>

            {error && <p className="field-error" role="alert" style={{ textAlign: 'center' }}>{error}</p>}

            <div className="pin-keypad" role="group" aria-label="Numeric PIN keypad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  className="pin-key"
                  onClick={() => { if (digits.length < 6) { setDigits((v) => v + d); setError(''); } }}
                >
                  {d}
                </button>
              ))}
              <button type="button" className="pin-key" style={{ fontSize: '0.8rem' }} onClick={() => setDigits('')}>
                Clear
              </button>
              <button
                type="button"
                className="pin-key"
                onClick={() => { if (digits.length < 6) { setDigits((v) => v + '0'); setError(''); } }}
              >
                0
              </button>
              <button type="button" className="pin-key" style={{ fontSize: '0.8rem' }} onClick={() => setDigits((v) => v.slice(0, -1))}>
                Del
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {!isEnteringNewPin ? (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={handleStartRecovery}>
                  Forgot PIN?
                </button>
              ) : (
                <span />
              )}
              <button type="button" className="btn btn-primary" disabled={busy} onClick={handleConfirmPin}>
                {busy ? 'Checking...' : isEnteringNewPin ? 'Save New PIN' : mode === 'change' ? 'Verify Old PIN' : 'Confirm PIN'}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleConfirmRecovery} noValidate>
            {isDeviceMode ? (
              <div className="helper-banner">
                Offline app: confirm your account password to set a new PIN.
              </div>
            ) : (
              <div className="helper-banner">
                Local dev OTP generated for your account: <strong>{devOtp}</strong>
              </div>
            )}
            <div className="form-field">
              <label htmlFor="otp-code">
                {isDeviceMode ? 'Account password' : '6-digit verification code'}
              </label>
              <input
                id="otp-code"
                type={isDeviceMode ? 'password' : 'text'}
                inputMode={isDeviceMode ? undefined : 'numeric'}
                maxLength={isDeviceMode ? undefined : 6}
                className="form-input"
                placeholder={isDeviceMode ? 'Your account password' : '6-digit code'}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="otp-new-pin">New 4-to-6 digit PIN</label>
              <input
                id="otp-new-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                className="form-input"
                placeholder="4 to 6 digits"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                required
              />
            </div>
            {error && <p className="field-error" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRecoveryMode(false)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Reset PIN and Unlock
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
