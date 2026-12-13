import { useEffect, useRef, useState, type FormEvent } from 'react';

interface NewFolderDialogProps {
  open: boolean;
  hasPin: boolean;
  onClose: () => void;
  onCreate: (name: string, locked: boolean) => Promise<void>;
}

export function NewFolderDialog({ open, hasPin, onClose, onCreate }: NewFolderDialogProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [name, setName] = useState('');
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setName('');
      setLocked(false);
      setError('');
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter a folder name.');
      return;
    }
    try {
      await onCreate(name.trim(), locked);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder.');
    }
  }

  return (
    <dialog ref={ref} className="pilah-dialog" aria-labelledby="new-folder-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="dialog-inner">
        <div className="dialog-head">
          <h3 id="new-folder-title">Create New Folder</h3>
          <button type="button" className="ws-tiny-btn" aria-label="Close dialog" onClick={onClose}>×</button>
        </div>
        <form onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="folder-name-input">Folder name</label>
            <input
              id="folder-name-input"
              type="text"
              className="form-input"
              placeholder="e.g. Health Records"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(''); }}
              required
            />
            {error && <span className="field-error" role="alert">{error}</span>}
          </div>
          <div className="form-field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={locked}
                disabled={!hasPin}
                style={{ width: 18, height: 18, accentColor: 'var(--accent-ui)' }}
                onChange={(e) => setLocked(e.target.checked)}
              />
              <span>{hasPin ? 'Lock this folder with my account PIN' : 'Set an account PIN first to lock folders'}</span>
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Folder</button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
