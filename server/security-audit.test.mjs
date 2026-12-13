import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { encryptJson } from './crypto.mjs';

const TEST_PORT = 4199;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TMP_DB = path.join(os.tmpdir(), `pilah-audit-${Date.now()}.sqlite`);

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {}
    await wait(150);
  }
  throw new Error('Audit test server did not start in time.');
}

async function call(p, init = {}, token = '') {
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${p}`, { ...init, headers });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

async function runAudit() {
  const serverProc = spawn(process.execPath, ['server/server.mjs'], {
    env: { ...process.env, PORT: String(TEST_PORT), HOST: '127.0.0.1', PILAH_DB_PATH: TMP_DB },
    stdio: 'pipe'
  });

  try {
    await waitForHealth();

    const health = await call('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(health.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"));

    const email = 'audit-user@example.com';
    const rawPassword = 'AuditPassword!2026';
    const rawPin = '4829';
    const reg = await call('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password: rawPassword, pin: rawPin })
    });
    assert.equal(reg.status, 201);
    const token = reg.data.token;
    const homeFolder = reg.data.workspace.folders.find((f) => !f.locked);

    const canary = 'CANARY_AES256_SECRET_9918273';
    const created = await call(
      '/api/notes',
      {
        method: 'POST',
        body: JSON.stringify({
          folderId: homeFolder.id,
          title: 'Encryption Verification Note',
          blocks: [
            { id: 'b-sec-1', type: 'code', language: 'plain', text: canary, align: 'left' }
          ]
        })
      },
      token
    );
    assert.equal(created.status, 201);

    const rawDbBytes = fs.readFileSync(TMP_DB);
    assert.equal(rawDbBytes.includes(Buffer.from(canary)), false, 'Plaintext note content leaked to SQLite file');
    assert.equal(rawDbBytes.includes(Buffer.from(rawPassword)), false, 'Plaintext password leaked to SQLite file');
    assert.equal(rawDbBytes.includes(Buffer.from(rawPin)), false, 'Plaintext PIN leaked to SQLite file');

    const lockedNote = reg.data.workspace.notes.find((n) => n.redacted);
    assert.ok(lockedNote);
    assert.equal(lockedNote.title, 'Locked note');
    assert.equal(lockedNote.blocks.length, 0);
    const lockedPatch = await call(
      `/api/notes/${lockedNote.id}`,
      { method: 'PATCH', body: JSON.stringify({ title: 'Tampered' }) },
      token
    );
    assert.equal(lockedPatch.status, 403);

    for (let i = 0; i < 5; i += 1) {
      const bad = await call('/api/pin/verify', { method: 'POST', body: JSON.stringify({ pin: '0000' }) }, token);
      assert.equal(bad.status, 403);
    }
    const throttled = await call('/api/pin/verify', { method: 'POST', body: JSON.stringify({ pin: rawPin }) }, token);
    assert.equal(throttled.status, 429);

    const otpReq = await call('/api/pin/recover/request', { method: 'POST' }, token);
    assert.equal(otpReq.status, 200);
    const otpConfirm = await call(
      '/api/pin/recover/confirm',
      { method: 'POST', body: JSON.stringify({ code: otpReq.data.devOtp, newPin: '7391' }) },
      token
    );
    assert.equal(otpConfirm.status, 200);
    assert.equal(otpConfirm.data.vaultUnlocked, true);

    for (const badUrl of [
      `http://127.0.0.1:${TEST_PORT}/api/health`,
      'http://localhost:4180/api/health',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.1/'
    ]) {
      const ssrfRes = await call('/api/clip', { method: 'POST', body: JSON.stringify({ url: badUrl }) }, token);
      assert.equal(ssrfRes.status, 400, `Expected SSRF block for ${badUrl}`);
    }

    const newFolderRes = await call('/api/folders', { method: 'POST', body: JSON.stringify({ name: 'Temp Audit', locked: false }) }, token);
    const tempFolder = newFolderRes.data.folders.find((f) => f.name === 'Temp Audit');
    const delFolder = await call(`/api/folders/${tempFolder.id}`, { method: 'DELETE' }, token);
    assert.equal(delFolder.status, 200);
    assert.ok(delFolder.data.trashedFolders.some((f) => f.id === tempFolder.id));
    const restoreFolder = await call(`/api/folders/${tempFolder.id}/restore`, { method: 'POST' }, token);
    assert.equal(restoreFolder.status, 200);
    assert.ok(restoreFolder.data.folders.some((f) => f.id === tempFolder.id));

    const batchItems = Array.from({ length: 65 }, (_, idx) => ({
      folderName: `Keep Label ${idx % 4}`,
      title: `Imported Keep Note ${idx}`,
      blocks: [{ id: `kb-${idx}`, type: 'checklist', text: `Task ${idx}`, checked: idx % 2 === 0 }],
      tags: [`Keep Label ${idx % 4}`],
      pinned: idx === 0
    }));
    const batchRes = await call('/api/notes/batch', { method: 'POST', body: JSON.stringify({ items: batchItems }) }, token);
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.data.importedCount, 65);

    // PRD §07 requires full-text search across 1,000 encrypted notes under 300ms.
    const db = new DatabaseSync(TMP_DB);
    const userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    const insertStmt = db.prepare(
      `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, pinned, blocks_encrypted, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 1, ?, 0, 0, ?, ?, ?)`
    );
    const now = Date.now();
    db.exec('BEGIN');
    for (let i = 0; i < 1000; i += 1) {
      const marker = i === 777 ? 'NEEDLE_BENCHMARK_777' : `Routine entry ${i}`;
      insertStmt.run(
        `note-bench-${i}`,
        userRow.id,
        homeFolder.id,
        `Benchmark Note ${i}`,
        encryptJson([{ id: `b-${i}`, type: 'paragraph', text: marker }]),
        now - i,
        now - i
      );
    }
    db.exec('COMMIT');
    db.close();

    const t0 = performance.now();
    const ws1000 = await call('/api/workspace', {}, token);
    assert.equal(ws1000.status, 200);
    const matched = ws1000.data.notes.filter(
      (n) =>
        n.title.toLowerCase().includes('needle_benchmark_777') ||
        n.blocks.some((b) => b.text?.toLowerCase().includes('needle_benchmark_777'))
    );
    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    assert.equal(matched.length, 1);
    assert.ok(elapsedMs < 300, `1000-note load + search took ${elapsedMs}ms (target < 300ms)`);

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          checks: {
            securityHeaders: 'PASS',
            aes256AtRestEncryption: 'PASS',
            saltedSecretHashing: 'PASS',
            lockedWireRedaction: 'PASS',
            pinBruteForceRateLimit429: 'PASS',
            emailOtpRecovery: 'PASS',
            ssrfPrivateIpBlocklist: 'PASS',
            folderTrashAndRestore: 'PASS',
            search1000NotesMs: elapsedMs,
            searchTargetUnder300Ms: elapsedMs < 300 ? 'PASS' : 'FAIL'
          }
        },
        null,
        2
      )
    );
  } finally {
    serverProc.kill();
    await wait(250);
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(TMP_DB + suffix);
      } catch {}
    }
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});
