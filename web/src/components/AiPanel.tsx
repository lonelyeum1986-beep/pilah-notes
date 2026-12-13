import { useState, type FormEvent } from 'react';
import type { NoteRecord } from '@shared/schema';
import { api } from '../lib/api';

interface AiPanelProps {
  note: NoteRecord;
  offlineMode: boolean;
  onClose: () => void;
  onAppendText: (text: string) => void;
  onReplaceText: (text: string) => void;
}

export function AiPanel({ note, offlineMode, onClose, onAppendText, onReplaceText }: AiPanelProps) {
  const [tab, setTab] = useState<'ask' | 'improve' | 'write'>('ask');
  const [prompt, setPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [provider, setProvider] = useState<'gemini' | 'local' | null>(null);
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const noteText = note.blocks
    .map((b) => b.text || b.title || (b.rows ? b.rows.map((r) => r.join(' | ')).join('\n') : ''))
    .filter(Boolean)
    .join('\n');

  async function runAction(e?: FormEvent) {
    if (e) e.preventDefault();
    if (offlineMode) {
      setError('AI assistant requires an online connection.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api.runAi({
        action: tab,
        prompt: prompt.trim(),
        noteTitle: note.title || 'Untitled Note',
        noteText
      });
      setOutput(res.output);
      setProvider(res.provider);
      setActiveModel(res.model || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ai-panel" aria-label="AI writing assistant">
      <div className="ai-panel-head">
        <div className="segmented-group" role="tablist" aria-label="AI modes">
          <button
            type="button"
            role="tab"
            className="seg-btn"
            aria-selected={tab === 'ask'}
            aria-pressed={tab === 'ask'}
            onClick={() => { setTab('ask'); setOutput(''); setError(''); }}
          >
            Ask AI
          </button>
          <button
            type="button"
            role="tab"
            className="seg-btn"
            aria-selected={tab === 'improve'}
            aria-pressed={tab === 'improve'}
            onClick={() => { setTab('improve'); setOutput(''); setError(''); }}
          >
            Improve Writing
          </button>
          <button
            type="button"
            role="tab"
            className="seg-btn"
            aria-selected={tab === 'write'}
            aria-pressed={tab === 'write'}
            onClick={() => { setTab('write'); setOutput(''); setError(''); }}
          >
            Autofill / Write
          </button>
        </div>

        <button type="button" className="ws-tiny-btn" aria-label="Close AI panel" onClick={onClose}>
          ×
        </button>
      </div>

      <form onSubmit={(e) => void runAction(e)} className="ai-prompt-row">
        {tab !== 'improve' ? (
          <>
            <label htmlFor="ai-prompt-input" className="sr-only">
              {tab === 'ask' ? 'Ask a question about this note' : 'Describe what to write'}
            </label>
            <input
              id="ai-prompt-input"
              type="text"
              className="ws-search-input"
              placeholder={
                tab === 'ask'
                  ? 'Ask about this note (e.g. Summarize key tasks)...'
                  : 'What should I draft or continue in this note?...'
              }
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </>
        ) : (
          <p style={{ flex: 1, fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
            Polishes grammar, clarity, and structure of the current note. You can Undo after applying.
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || offlineMode}>
          {busy ? 'Working...' : tab === 'ask' ? 'Ask' : tab === 'improve' ? 'Improve Note' : 'Generate'}
        </button>
      </form>

      {error && <p className="field-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}

      {output && (
        <div className="ai-output-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="idx-num">
              {provider === 'gemini'
                ? (activeModel || 'GEMINI-4-HYDROGEN').toUpperCase()
                : 'LOCAL ASSISTANT (ADD GEMINI API KEY IN SETTINGS)'}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              {tab === 'improve' ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onReplaceText(output)}>
                  Replace Note Text
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onAppendText(output)}>
                  Insert into Note
                </button>
              )}
            </div>
          </div>
          <pre className="ai-output-pre">{output}</pre>
        </div>
      )}
    </section>
  );
}
