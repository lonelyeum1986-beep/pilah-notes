import { useEffect, useRef, useState } from 'react';

const STEPS = [
  {
    title: 'Add blocks with one + button',
    body: 'Insert checklists, headings, toggles, callouts, and simple tables from the visual block picker without memorizing markdown.'
  },
  {
    title: 'Sort into folders and 3-level sub-pages',
    body: 'Keep daily life structured in numbered folders and nest related pages up to three levels deep.'
  },
  {
    title: 'Lock private entries with a 4-to-6 digit PIN',
    body: 'Locked folders and notes are encrypted at rest, hidden from search, and auto-lock after 5 minutes of inactivity.'
  }
];

export function WalkthroughDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setStep(0);
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  return (
    <dialog ref={ref} className="pilah-dialog" aria-labelledby="wt-dlg-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            <span className="idx-num">0{step + 1} / 03</span>
            <h3 id="wt-dlg-title" style={{ marginTop: 4 }}>{STEPS[step].title}</h3>
          </div>
          <button type="button" className="ws-tiny-btn" aria-label="Close walkthrough" onClick={onClose}>×</button>
        </div>
        <p style={{ color: 'var(--ink-muted)', marginBottom: 20 }}>{STEPS[step].body}</p>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
            Previous
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Skip</button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => (step < 2 ? setStep((s) => s + 1) : onClose())}
            >
              {step < 2 ? 'Next Step' : 'Start Writing'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
