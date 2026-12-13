// Optional Supabase Edge Function: pilah-ai
// Deploy with: supabase functions deploy pilah-ai
// Set secret:  supabase secrets set GEMINI_API_KEY=your-key

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { action, prompt, noteTitle, noteText, model } = await req.json();
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: 'GEMINI_API_KEY secret is not configured in Supabase.' }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const activeModel = typeof model === 'string' && model.trim() ? model.trim() : 'gemini-4-hydrogen';
    const instruction =
      action === 'improve'
        ? 'Rewrite the note clearly and concisely in plain Markdown without changing the meaning.'
        : action === 'write'
          ? `Draft a structured, calm personal note section based on this request: ${prompt || noteTitle}`
          : `Answer the user's question concisely using the note context. Question: ${prompt || 'Summarize key points.'}`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `${instruction}\n\nNote Title: ${noteTitle || 'Untitled'}\nNote Content:\n${noteText || '(empty)'}`
                }
              ]
            }
          ]
        })
      }
    );

    const data = await res.json();
    const output =
      data?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text || '')
        .join('\n')
        .trim() || 'No response returned by Gemini.';

    return new Response(JSON.stringify({ provider: 'gemini', model: activeModel, output }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'AI request failed.' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
