const GEMINI_KEY_STORAGE = 'pilah_gemini_api_key';
const GEMINI_MODEL_STORAGE = 'pilah_gemini_model';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export const ACTIVE_GEMINI_MODELS: { id: string; label: string }[] = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Default)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Frontier Fast)' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Deep Reasoning)' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' }
];

const VALID_MODEL_IDS = new Set(ACTIVE_GEMINI_MODELS.map((m) => m.id));

export function getGeminiSettings(): { apiKey: string; model: string } {
  try {
    const apiKey = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    const savedModel = (localStorage.getItem(GEMINI_MODEL_STORAGE) || '').trim();
    const model = VALID_MODEL_IDS.has(savedModel) ? savedModel : DEFAULT_GEMINI_MODEL;
    return { apiKey, model };
  } catch {
    return { apiKey: '', model: DEFAULT_GEMINI_MODEL };
  }
}

export function saveGeminiSettings(apiKey: string, model: string): { apiKey: string; model: string } {
  const cleanKey = apiKey.trim();
  const cleanModel = VALID_MODEL_IDS.has(model) ? model : DEFAULT_GEMINI_MODEL;
  try {
    if (cleanKey) localStorage.setItem(GEMINI_KEY_STORAGE, cleanKey);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
    localStorage.setItem(GEMINI_MODEL_STORAGE, cleanModel);
  } catch {}
  return { apiKey: cleanKey, model: cleanModel };
}

export async function callGeminiDirect(
  apiKey: string,
  model: string,
  payload: { action: 'ask' | 'improve' | 'write'; prompt?: string; noteTitle: string; noteText: string }
): Promise<{ provider: 'gemini'; model: string; output: string }> {
  const instruction =
    payload.action === 'improve'
      ? 'Rewrite and improve the clarity, grammar, and structure of this note while preserving the original meaning and facts. Return clean plain lines separated by newlines.'
      : payload.action === 'write'
        ? `Draft concise, practical note content continuing this note (use "- [ ] " for checklists if helpful). Instruction: ${payload.prompt || 'Continue with practical next steps.'}`
        : `Answer the user's question concisely based on this note. Question: ${payload.prompt || 'Summarize the key points and next steps.'}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `${instruction}\n\nNote title: ${payload.noteTitle || 'Untitled Note'}\nNote content:\n${payload.noteText || '(empty)'}`
              }
            ]
          }
        ]
      })
    }
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Gemini API returned HTTP ${res.status}.`;
    throw new Error(msg);
  }

  const output =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text || '')
      .join('\n')
      .trim() || '';

  if (!output) {
    throw new Error('Gemini returned an empty response.');
  }

  return { provider: 'gemini', model, output };
}
