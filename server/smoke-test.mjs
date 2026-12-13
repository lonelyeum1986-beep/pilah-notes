import assert from 'node:assert/strict';

const BASE = process.env.API_BASE || 'http://127.0.0.1:4180';

async function call(path, init = {}, token = '') {
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  const data = await res.json();
  return { status: res.status, data };
}

async function run() {
  const health = await call('/api/health');
  assert.equal(health.status, 200);

  const email = `smoke-${Date.now()}@example.com`;
  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'password123', pin: '2468' })
  });
  assert.equal(reg.status, 201);
  const token = reg.data.token;
  assert.ok(token);

  // Locked folder notes must be redacted before PIN unlock (PRD §07).
  const lockedNote = reg.data.workspace.notes.find((n) => n.redacted);
  assert.ok(lockedNote, 'Expected locked folder note to be redacted');
  assert.equal(lockedNote.title, 'Locked note');
  assert.equal(lockedNote.blocks.length, 0);

  // Wrong PIN must fail with 403.
  const badPin = await call('/api/pin/verify', { method: 'POST', body: JSON.stringify({ pin: '1111' }) }, token);
  assert.equal(badPin.status, 403);

  // Correct PIN unlocks vault and decrypts blocks.
  const goodPin = await call('/api/pin/verify', { method: 'POST', body: JSON.stringify({ pin: '2468' }) }, token);
  assert.equal(goodPin.status, 200);
  assert.equal(goodPin.data.vaultUnlocked, true);
  const budgetNote = goodPin.data.notes.find((n) => n.title === 'Monthly Household Budget');
  assert.ok(budgetNote && budgetNote.blocks.length > 0);

  // Email OTP recovery resets PIN.
  const otpReq = await call('/api/pin/recover/request', { method: 'POST' }, token);
  assert.equal(otpReq.status, 200);
  const otpConfirm = await call(
    '/api/pin/recover/confirm',
    { method: 'POST', body: JSON.stringify({ code: otpReq.data.devOtp, newPin: '5678' }) },
    token
  );
  assert.equal(otpConfirm.status, 200);

  // Offline sync conflict preservation (PRD §10).
  const grocery = goodPin.data.notes.find((n) => n.title === 'Weekend Grocery List');
  const syncRes = await call(
    '/api/sync',
    {
      method: 'POST',
      body: JSON.stringify({
        edits: [
          {
            noteId: grocery.id,
            title: grocery.title,
            blocks: [...grocery.blocks, { id: 'b-sync', type: 'paragraph', text: 'Offline edit' }],
            baseUpdatedAt: grocery.updatedAt - 10000
          }
        ]
      })
    },
    token
  );
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.conflicts, 1);
  assert.ok(syncRes.data.workspace.notes.some((n) => n.title.includes('(Conflict Copy)')));

  console.log('ALL API SMOKE TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
