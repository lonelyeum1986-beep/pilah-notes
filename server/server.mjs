import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from './db.mjs';
import { clipWebUrl } from './clipper.mjs';
import {
  decryptJson,
  encryptJson,
  hashSecret,
  randomOtp,
  randomToken,
  verifySecret
} from './crypto.mjs';

const PORT = Number(process.env.PORT || 4180);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const VAULT_TTL_MS = 1000 * 60 * 5;
const OTP_TTL_MS = 1000 * 60 * 10;
const WEB_DIST_DIR = path.resolve(process.cwd(), 'dist', 'web');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https: http:; connect-src 'self' https://accounts.google.com; frame-ancestors 'none';"
};

// Sliding-window in-memory rate limiter for auth, PIN, and OTP endpoints.
const rateBuckets = new Map();
function checkRateLimit(key, maxAttempts, windowMs) {
  const now = Date.now();
  const entries = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (entries.length >= maxAttempts) {
    rateBuckets.set(key, entries);
    return false;
  }
  entries.push(now);
  rateBuckets.set(key, entries);
  return true;
}

function isPrivateOrLocalHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^(fc|fd|fe80)/i.test(h)) return true;
  return false;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function tryServeStatic(req, res, pathname) {
  if (req.method !== 'GET' || pathname.startsWith('/api/')) return false;
  if (!fs.existsSync(WEB_DIST_DIR)) return false;

  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let target = path.resolve(WEB_DIST_DIR, rel);
  if (!target.startsWith(WEB_DIST_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(WEB_DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(target)) return false;

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
  });
  fs.createReadStream(target).pipe(res);
  return true;
}

const db = openDatabase();

function uid(prefix) {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 4 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthSession(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT s.token, s.user_id, s.expires_at, s.vault_unlocked_until,
              u.email, u.pin_hash, u.font_scale, u.display_name, u.avatar_data
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  const vaultUnlocked = Boolean(row.vault_unlocked_until && row.vault_unlocked_until > Date.now());
  return {
    token: row.token,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name || '',
    avatarData: row.avatar_data || null,
    hasPin: Boolean(row.pin_hash),
    pinHash: row.pin_hash,
    fontScale: row.font_scale,
    vaultUnlocked,
    vaultExpiresAt: vaultUnlocked ? row.vault_unlocked_until : null
  };
}

// Refresh the 5-minute auto-lock window whenever the user actively edits while unlocked.
function touchVaultActivity(session) {
  if (!session.vaultUnlocked) return;
  const nextExpiry = Date.now() + VAULT_TTL_MS;
  db.prepare('UPDATE sessions SET vault_unlocked_until = ? WHERE token = ?').run(nextExpiry, session.token);
  session.vaultExpiresAt = nextExpiry;
}

function seedStarterWorkspace(userId) {
  const now = Date.now();
  const fQuick = uid('folder');
  const fHome = uid('folder');
  const fFinance = uid('folder');
  const fStudy = uid('folder');

  const insertFolder = db.prepare(
    'INSERT INTO folders (id, user_id, name, locked, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertFolder.run(fQuick, userId, 'Quick Notes', 0, 0, now);
  insertFolder.run(fHome, userId, 'Home & Kitchen', 0, 1, now);
  insertFolder.run(fFinance, userId, 'Personal Finance', 1, 2, now);
  insertFolder.run(fStudy, userId, 'Study & Reading', 0, 3, now);

  const insertNote = db.prepare(
    `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, blocks_encrypted, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const nGrocery = uid('note');
  const nSourdough = uid('note');
  const nSpices = uid('note');

  insertNote.run(
    nGrocery,
    userId,
    fHome,
    null,
    1,
    'Weekend Grocery List',
    0,
    encryptJson([
      { id: uid('b'), type: 'callout', text: 'Check pantry shelf before leaving so we do not double-buy spices.' },
      { id: uid('b'), type: 'h2', text: 'Fresh Produce & Pantry' },
      { id: uid('b'), type: 'checklist', text: 'Rolled oats and brown rice', checked: true },
      { id: uid('b'), type: 'checklist', text: 'Fresh ginger, scallions, and firm tofu', checked: false },
      { id: uid('b'), type: 'checklist', text: 'Refill extra-virgin olive oil bottle', checked: false },
      {
        id: uid('b'),
        type: 'toggle',
        title: 'Local market opening hours',
        content: 'Eastside Farmers Market opens Saturday 07:00 to 13:00.',
        open: false
      }
    ]),
    now
  );

  insertNote.run(
    nSourdough,
    userId,
    fHome,
    nGrocery,
    2,
    'Sunday Sourdough Ratios',
    0,
    encryptJson([
      { id: uid('b'), type: 'paragraph', text: 'Standard 75% hydration country loaf baked in a preheated Dutch oven.' },
      {
        id: uid('b'),
        type: 'table',
        headers: ['Ingredient', 'Weight (g)', 'Baker %'],
        rows: [
          ['Bread flour', '400 g', '80%'],
          ['Whole wheat flour', '100 g', '20%'],
          ['Warm water', '375 g', '75%']
        ]
      }
    ]),
    now - 1000
  );

  insertNote.run(
    nSpices,
    userId,
    fHome,
    nSourdough,
    3,
    'Spice Pantry Refills',
    0,
    encryptJson([
      { id: uid('b'), type: 'bullet', text: 'Whole black peppercorns' },
      { id: uid('b'), type: 'bullet', text: 'Toasted cumin seeds' }
    ]),
    now - 2000
  );

  insertNote.run(
    uid('note'),
    userId,
    fFinance,
    null,
    1,
    'Monthly Household Budget',
    0,
    encryptJson([
      { id: uid('b'), type: 'callout', text: 'Stored encrypted at rest via AES-256-GCM inside your PIN-protected folder.' },
      {
        id: uid('b'),
        type: 'table',
        headers: ['Category', 'Planned', 'Status'],
        rows: [
          ['Groceries & Market', '[REAL DATA]', 'On track'],
          ['Utilities & Internet', '[REAL DATA]', 'Paid']
        ]
      }
    ]),
    now - 3000
  );

  insertNote.run(
    uid('note'),
    userId,
    fStudy,
    null,
    1,
    'Cell Biology Chapter 4',
    0,
    encryptJson([
      { id: uid('b'), type: 'h2', text: 'Key Membrane Transport Mechanisms' },
      { id: uid('b'), type: 'numbered', text: 'Passive diffusion across concentration gradients requires no ATP.' },
      { id: uid('b'), type: 'numbered', text: 'Facilitated transport uses channel or carrier proteins.' }
    ]),
    now - 4000
  );
}

function buildWorkspaceResponse(session) {
  const folders = db
    .prepare(
      'SELECT id, name, locked, sort_order, updated_at, deleted_at FROM folders WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, updated_at ASC'
    )
    .all(session.userId)
    .map((f) => ({
      id: f.id,
      name: f.name,
      locked: Boolean(f.locked),
      sortOrder: f.sort_order,
      updatedAt: f.updated_at,
      deletedAt: null
    }));

  const trashedFolders = db
    .prepare(
      `SELECT f.id, f.name, f.locked, f.sort_order, f.updated_at, f.deleted_at,
              (SELECT COUNT(*) FROM notes n WHERE n.folder_id = f.id AND n.user_id = f.user_id) AS note_count
       FROM folders f
       WHERE f.user_id = ? AND f.deleted_at IS NOT NULL
       ORDER BY f.deleted_at DESC`
    )
    .all(session.userId)
    .map((f) => ({
      id: f.id,
      name: f.name,
      locked: Boolean(f.locked),
      sortOrder: f.sort_order,
      updatedAt: f.updated_at,
      deletedAt: f.deleted_at,
      noteCount: f.note_count
    }));

  const activeFolderIds = new Set(folders.map((f) => f.id));
  const lockedFolderIds = new Set(folders.filter((f) => f.locked).map((f) => f.id));

  const parseTags = (raw) => {
    try {
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed.map((t) => String(t).trim()).filter(Boolean) : [];
    } catch {
      return [];
    }
  };

  const mapNote = (n) => {
    const isProtected = Boolean(n.locked) || lockedFolderIds.has(n.folder_id);
    if (isProtected && !session.vaultUnlocked) {
      return {
        id: n.id,
        folderId: n.folder_id,
        parentId: n.parent_id,
        level: n.level,
        title: 'Locked note',
        locked: Boolean(n.locked),
        pinned: Boolean(n.pinned),
        tags: [],
        sortOrder: n.sort_order ?? 0,
        redacted: true,
        coverImage: null,
        blocks: [],
        createdAt: n.created_at ?? n.updated_at,
        updatedAt: n.updated_at,
        deletedAt: n.deleted_at ?? null
      };
    }
    return {
      id: n.id,
      folderId: n.folder_id,
      parentId: n.parent_id,
      level: n.level,
      title: n.title,
      locked: Boolean(n.locked),
      pinned: Boolean(n.pinned),
      tags: parseTags(n.tags_json),
      sortOrder: n.sort_order ?? 0,
      redacted: false,
      coverImage: n.cover_image || null,
      blocks: decryptJson(n.blocks_encrypted),
      createdAt: n.created_at ?? n.updated_at,
      updatedAt: n.updated_at,
      deletedAt: n.deleted_at ?? null
    };
  };

  // Redact locked folder and note titles/blocks on the wire when vault is locked (PRD §07).
  const notes = db
    .prepare(
      'SELECT id, folder_id, parent_id, level, title, locked, pinned, tags_json, sort_order, cover_image, blocks_encrypted, created_at, updated_at, deleted_at FROM notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY pinned DESC, sort_order ASC, updated_at DESC'
    )
    .all(session.userId)
    .filter((n) => activeFolderIds.has(n.folder_id))
    .map(mapNote);

  // Only list individually trashed notes whose parent folder is still active; folder-deleted notes restore with their folder.
  const trashedNotes = db
    .prepare(
      'SELECT id, folder_id, parent_id, level, title, locked, pinned, tags_json, sort_order, cover_image, blocks_encrypted, created_at, updated_at, deleted_at FROM notes WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC'
    )
    .all(session.userId)
    .filter((n) => activeFolderIds.has(n.folder_id))
    .map(mapNote);

  return {
    user: {
      id: session.userId,
      email: session.email,
      displayName: session.displayName,
      avatarData: session.avatarData,
      hasPin: session.hasPin,
      fontScale: session.fontScale
    },
    vaultUnlocked: session.vaultUnlocked,
    vaultExpiresAt: session.vaultExpiresAt,
    folders,
    trashedFolders,
    notes,
    trashedNotes
  };
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  if (tryServeStatic(req, res, pathname)) return;

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'pilah-api', version: '0.2.0' });
  }

  if (req.method === 'GET' && pathname === '/api/auth/config') {
    return sendJson(res, 200, { googleClientId: process.env.GOOGLE_CLIENT_ID || null });
  }

  if (req.method === 'POST' && pathname === '/api/auth/google') {
    const body = await readBody(req);
    const configuredClientId = process.env.GOOGLE_CLIENT_ID || '';
    let email = '';
    let displayName = '';
    let avatarData = null;

    if (configuredClientId && body.idToken) {
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(String(body.idToken))}`
      );
      const info = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok || info.aud !== configuredClientId || !info.email) {
        return sendJson(res, 401, { error: 'Google token verification failed.' });
      }
      email = String(info.email).trim().toLowerCase();
      displayName = String(info.name || '').trim();
      avatarData = info.picture ? String(info.picture) : null;
    } else if (!configuredClientId && body.devEmail) {
      // Local dev fallback when GOOGLE_CLIENT_ID is not configured on this machine.
      email = String(body.devEmail).trim().toLowerCase();
      if (!email.includes('@')) return sendJson(res, 400, { error: 'Enter a valid Google email address.' });
      displayName = String(body.devName || email.split('@')[0]).trim();
    } else {
      return sendJson(res, 400, { error: 'Missing Google sign-in credentials.' });
    }

    let user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!user) {
      const userId = uid('usr');
      db.prepare(
        'INSERT INTO users (id, email, password_hash, pin_hash, font_scale, display_name, avatar_data, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)'
      ).run(userId, email, hashSecret(randomToken()), '1', displayName, avatarData, Date.now());
      seedStarterWorkspace(userId);
      user = { id: userId };
    }

    const token = randomToken();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at, vault_unlocked_until) VALUES (?, ?, ?, ?)').run(
      token,
      user.id,
      Date.now() + SESSION_TTL_MS,
      null
    );
    const authSession = getAuthSession({ headers: { authorization: `Bearer ${token}` } });
    return sendJson(res, 200, { token, workspace: buildWorkspaceResponse(authSession) });
  }

  if (req.method === 'POST' && pathname === '/api/auth/register') {
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const pin = body.pin ? String(body.pin).trim() : '';

    if (!email || !email.includes('@')) {
      return sendJson(res, 400, { error: 'Enter a valid email address.' });
    }
    if (password.length < 8) {
      return sendJson(res, 400, { error: 'Password must be at least 8 characters.' });
    }
    if (pin && !/^\d{4,6}$/.test(pin)) {
      return sendJson(res, 400, { error: 'PIN must be 4 to 6 numeric digits.' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return sendJson(res, 409, { error: 'An account with that email already exists.' });
    }

    const userId = uid('usr');
    const pinHash = pin ? hashSecret(pin) : null;
    db.prepare(
      'INSERT INTO users (id, email, password_hash, pin_hash, font_scale, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, email, hashSecret(password), pinHash, '1', Date.now());

    seedStarterWorkspace(userId);

    const token = randomToken();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at, vault_unlocked_until) VALUES (?, ?, ?, ?)').run(
      token,
      userId,
      Date.now() + SESSION_TTL_MS,
      null
    );

    const session = getAuthSession({ headers: { authorization: `Bearer ${token}` } });
    return sendJson(res, 201, { token, workspace: buildWorkspaceResponse(session) });
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!checkRateLimit(`login:${email}`, 10, 15 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' });
    }

    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
    if (!user || !verifySecret(password, user.password_hash)) {
      return sendJson(res, 401, { error: 'Invalid email or password.' });
    }

    const token = randomToken();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at, vault_unlocked_until) VALUES (?, ?, ?, ?)').run(
      token,
      user.id,
      Date.now() + SESSION_TTL_MS,
      null
    );

    const session = getAuthSession({ headers: { authorization: `Bearer ${token}` } });
    return sendJson(res, 200, { token, workspace: buildWorkspaceResponse(session) });
  }

  const session = getAuthSession(req);
  if (!session) {
    return sendJson(res, 401, { error: 'Sign in required.' });
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(session.token);
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/workspace') {
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'PATCH' && pathname === '/api/preferences') {
    const body = await readBody(req);
    const nextScale =
      body.fontScale !== undefined
        ? (['0.88', '1', '1.2'].includes(String(body.fontScale)) ? String(body.fontScale) : null)
        : session.fontScale;
    if (!nextScale) return sendJson(res, 400, { error: 'Unsupported font scale.' });

    const nextName =
      typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 60) : session.displayName;
    const nextAvatar =
      body.avatarData === null
        ? null
        : typeof body.avatarData === 'string'
          ? body.avatarData
          : session.avatarData;

    db.prepare('UPDATE users SET font_scale = ?, display_name = ?, avatar_data = ? WHERE id = ?').run(
      nextScale,
      nextName,
      nextAvatar,
      session.userId
    );
    session.fontScale = nextScale;
    session.displayName = nextName;
    session.avatarData = nextAvatar;
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/pin/set') {
    const body = await readBody(req);
    const pin = String(body.pin || '').trim();
    if (!/^\d{4,6}$/.test(pin)) {
      return sendJson(res, 400, { error: 'PIN must be 4 to 6 numeric digits.' });
    }
    const nextExpiry = Date.now() + VAULT_TTL_MS;
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashSecret(pin), session.userId);
    db.prepare('UPDATE sessions SET vault_unlocked_until = ? WHERE token = ?').run(nextExpiry, session.token);
    session.hasPin = true;
    session.vaultUnlocked = true;
    session.vaultExpiresAt = nextExpiry;
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/pin/verify') {
    if (!checkRateLimit(`pin:${session.userId}`, 5, 5 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many PIN attempts. Wait 5 minutes or use email OTP recovery.' });
    }
    const body = await readBody(req);
    const pin = String(body.pin || '').trim();
    if (!session.hasPin) {
      return sendJson(res, 400, { error: 'Set an account PIN before unlocking.' });
    }
    if (!verifySecret(pin, session.pinHash)) {
      return sendJson(res, 403, { error: 'Incorrect PIN.' });
    }
    rateBuckets.delete(`pin:${session.userId}`);
    const nextExpiry = Date.now() + VAULT_TTL_MS;
    db.prepare('UPDATE sessions SET vault_unlocked_until = ? WHERE token = ?').run(nextExpiry, session.token);
    session.vaultUnlocked = true;
    session.vaultExpiresAt = nextExpiry;
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/pin/lock') {
    db.prepare('UPDATE sessions SET vault_unlocked_until = NULL WHERE token = ?').run(session.token);
    session.vaultUnlocked = false;
    session.vaultExpiresAt = null;
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/pin/recover/request') {
    const otp = randomOtp();
    db.prepare('DELETE FROM otp_codes WHERE user_id = ?').run(session.userId);
    db.prepare('INSERT INTO otp_codes (id, user_id, code_hash, expires_at) VALUES (?, ?, ?, ?)').run(
      uid('otp'),
      session.userId,
      hashSecret(otp),
      Date.now() + OTP_TTL_MS
    );
    return sendJson(res, 200, {
      ok: true,
      email: session.email,
      devOtp: otp
    });
  }

  if (req.method === 'POST' && pathname === '/api/pin/recover/confirm') {
    if (!checkRateLimit(`otp:${session.userId}`, 5, 10 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many verification attempts. Request a new code.' });
    }
    const body = await readBody(req);
    const code = String(body.code || '').trim();
    const newPin = String(body.newPin || '').trim();

    if (!/^\d{4,6}$/.test(newPin)) {
      return sendJson(res, 400, { error: 'New PIN must be 4 to 6 numeric digits.' });
    }
    const record = db
      .prepare('SELECT id, code_hash, expires_at FROM otp_codes WHERE user_id = ? ORDER BY expires_at DESC LIMIT 1')
      .get(session.userId);

    if (!record || record.expires_at < Date.now() || !verifySecret(code, record.code_hash)) {
      return sendJson(res, 403, { error: 'Invalid or expired verification code.' });
    }

    const nextExpiry = Date.now() + VAULT_TTL_MS;
    db.prepare('DELETE FROM otp_codes WHERE user_id = ?').run(session.userId);
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashSecret(newPin), session.userId);
    db.prepare('UPDATE sessions SET vault_unlocked_until = ? WHERE token = ?').run(nextExpiry, session.token);
    session.hasPin = true;
    session.vaultUnlocked = true;
    session.vaultExpiresAt = nextExpiry;
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/folders') {
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    const locked = Boolean(body.locked);
    if (!name) return sendJson(res, 400, { error: 'Folder name is required.' });
    if (locked && !session.hasPin) {
      return sendJson(res, 400, { error: 'Set an account PIN before creating a locked folder.' });
    }

    const id = uid('folder');
    const now = Date.now();
    const countRow = db.prepare('SELECT COUNT(*) as c FROM folders WHERE user_id = ?').get(session.userId);
    db.prepare(
      'INSERT INTO folders (id, user_id, name, locked, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, session.userId, name, locked ? 1 : 0, (countRow?.c || 0) + 1, now);
    touchVaultActivity(session);
    return sendJson(res, 201, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/folders/reorder') {
    const body = await readBody(req);
    const folderIds = Array.isArray(body.folderIds) ? body.folderIds.map(String) : [];
    const stmt = db.prepare('UPDATE folders SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?');
    const now = Date.now();
    folderIds.forEach((id, index) => {
      stmt.run(index + 1, now, id, session.userId);
    });
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  const folderMatch = pathname.match(/^\/api\/folders\/([^/]+)$/);
  if (folderMatch && req.method === 'PATCH') {
    const folderId = decodeURIComponent(folderMatch[1]);
    const existing = db.prepare('SELECT id, locked FROM folders WHERE id = ? AND user_id = ?').get(folderId, session.userId);
    if (!existing) return sendJson(res, 404, { error: 'Folder not found.' });

    const body = await readBody(req);
    const nextLocked = typeof body.locked === 'boolean' ? body.locked : Boolean(existing.locked);
    if (nextLocked && !session.hasPin) {
      return sendJson(res, 400, { error: 'Set an account PIN first.' });
    }
    if (existing.locked && !nextLocked && !session.vaultUnlocked) {
      return sendJson(res, 403, { error: 'Unlock vault with PIN first.' });
    }

    db.prepare('UPDATE folders SET name = COALESCE(?, name), locked = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      body.name ? String(body.name).trim() : null,
      nextLocked ? 1 : 0,
      Date.now(),
      folderId,
      session.userId
    );
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  const folderRestoreMatch = pathname.match(/^\/api\/folders\/([^/]+)\/restore$/);
  if (folderRestoreMatch && req.method === 'POST') {
    const folderId = decodeURIComponent(folderRestoreMatch[1]);
    const now = Date.now();
    db.prepare('UPDATE folders SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?').run(now, folderId, session.userId);
    db.prepare('UPDATE notes SET deleted_at = NULL, updated_at = ? WHERE folder_id = ? AND user_id = ?').run(now, folderId, session.userId);
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  const folderPermDeleteMatch = pathname.match(/^\/api\/folders\/([^/]+)\/permanent$/);
  if (folderPermDeleteMatch && req.method === 'DELETE') {
    const folderId = decodeURIComponent(folderPermDeleteMatch[1]);
    db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL').run(folderId, session.userId);
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (folderMatch && req.method === 'DELETE') {
    const folderId = decodeURIComponent(folderMatch[1]);
    const existing = db.prepare('SELECT id, locked FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(folderId, session.userId);
    if (!existing) return sendJson(res, 404, { error: 'Folder not found.' });
    if (existing.locked && !session.vaultUnlocked) {
      return sendJson(res, 403, { error: 'Unlock vault with PIN before deleting a locked folder.' });
    }
    const now = Date.now();
    // Soft-delete moves the folder and its notes to Trash so they can be restored together.
    db.prepare('UPDATE folders SET deleted_at = ? WHERE id = ? AND user_id = ?').run(now, folderId, session.userId);
    db.prepare('UPDATE notes SET deleted_at = ? WHERE folder_id = ? AND user_id = ? AND deleted_at IS NULL').run(now, folderId, session.userId);
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/notes') {
    const body = await readBody(req);
    const folderId = String(body.folderId || '');
    const parentId = body.parentId ? String(body.parentId) : null;
    const title = String(body.title || 'Untitled Note');
    const blocks = Array.isArray(body.blocks) ? body.blocks : [{ id: uid('b'), type: 'paragraph', text: '' }];

    const folder = db.prepare('SELECT id, locked FROM folders WHERE id = ? AND user_id = ?').get(folderId, session.userId);
    if (!folder) return sendJson(res, 404, { error: 'Target folder not found.' });
    if (folder.locked && !session.vaultUnlocked) {
      return sendJson(res, 403, { error: 'Unlock folder with PIN before adding notes.' });
    }

    let level = 1;
    if (parentId) {
      const parent = db.prepare('SELECT level FROM notes WHERE id = ? AND user_id = ?').get(parentId, session.userId);
      if (!parent) return sendJson(res, 404, { error: 'Parent note not found.' });
      if (parent.level >= 3) {
        return sendJson(res, 400, { error: 'Notes can nest up to 3 levels deep.' });
      }
      level = parent.level + 1;
    }

    const id = uid('note');
    const now = Date.now();
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean) : [];
    const pinned = body.pinned ? 1 : 0;
    db.prepare(
      `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, pinned, tags_json, sort_order, blocks_encrypted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?)`
    ).run(id, session.userId, folderId, parentId, level, title, pinned, JSON.stringify(tags), encryptJson(blocks), now, now);
    touchVaultActivity(session);
    return sendJson(res, 201, { noteId: id, workspace: buildWorkspaceResponse(session) });
  }

  if (req.method === 'POST' && pathname === '/api/notes/batch') {
    const body = await readBody(req);
    const items = Array.isArray(body.items) ? body.items : [];
    const existingFolders = db
      .prepare('SELECT id, name, locked, sort_order FROM folders WHERE user_id = ? AND deleted_at IS NULL')
      .all(session.userId);

    const folderByKey = new Map();
    let maxSort = 0;
    for (const f of existingFolders) {
      folderByKey.set(String(f.name).trim().toLowerCase(), { id: f.id, locked: Boolean(f.locked) });
      maxSort = Math.max(maxSort, Number(f.sort_order || 0));
    }

    const ensureFolder = (rawName) => {
      const clean = String(rawName || 'Quick Notes').trim() || 'Quick Notes';
      const key = clean.toLowerCase();
      const found = folderByKey.get(key);
      if (found && (!found.locked || session.vaultUnlocked)) return found.id;
      const finalName = found ? `${clean} (Imported)` : clean;
      const finalKey = finalName.toLowerCase();
      if (folderByKey.has(finalKey)) return folderByKey.get(finalKey).id;
      maxSort += 1;
      const newId = uid('folder');
      db.prepare('INSERT INTO folders (id, user_id, name, locked, sort_order, updated_at) VALUES (?, ?, ?, 0, ?, ?)').run(
        newId,
        session.userId,
        finalName,
        maxSort,
        Date.now()
      );
      folderByKey.set(finalKey, { id: newId, locked: false });
      return newId;
    };

    const insertStmt = db.prepare(
      `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, pinned, tags_json, sort_order, blocks_encrypted, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 1, ?, 0, ?, ?, 0, ?, ?, ?)`
    );

    let importedCount = 0;
    let lastNoteId = null;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const folderId = ensureFolder(item.folderName || 'Quick Notes');
        const noteId = uid('note');
        const title = String(item.title || 'Untitled Note').trim() || 'Untitled Note';
        const blocks = Array.isArray(item.blocks) && item.blocks.length > 0 ? item.blocks : [{ id: uid('b'), type: 'paragraph', text: '' }];
        const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t).trim()).filter(Boolean) : [];
        const createdAt = Number(item.createdAt) > 0 ? Number(item.createdAt) : Date.now();
        const updatedAt = Number(item.updatedAt) > 0 ? Number(item.updatedAt) : createdAt;
        insertStmt.run(noteId, session.userId, folderId, title, item.pinned ? 1 : 0, JSON.stringify(tags), encryptJson(blocks), createdAt, updatedAt);
        importedCount += 1;
        lastNoteId = noteId;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    touchVaultActivity(session);
    return sendJson(res, 201, { importedCount, lastNoteId, workspace: buildWorkspaceResponse(session) });
  }

  if (req.method === 'POST' && pathname === '/api/notes/reorder') {
    const body = await readBody(req);
    const noteIds = Array.isArray(body.noteIds) ? body.noteIds.map(String) : [];
    const stmt = db.prepare('UPDATE notes SET sort_order = ? WHERE id = ? AND user_id = ?');
    noteIds.forEach((id, index) => {
      stmt.run(index + 1, id, session.userId);
    });
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  const noteMatch = pathname.match(/^\/api\/notes\/([^/]+)$/);
  if (noteMatch && req.method === 'PATCH') {
    const noteId = decodeURIComponent(noteMatch[1]);
    const existing = db
      .prepare('SELECT id, folder_id, parent_id, level, title, locked, pinned, tags_json, cover_image, blocks_encrypted, updated_at FROM notes WHERE id = ? AND user_id = ?')
      .get(noteId, session.userId);
    if (!existing) return sendJson(res, 404, { error: 'Note not found.' });

    const folder = db.prepare('SELECT locked FROM folders WHERE id = ?').get(existing.folder_id);
    if ((existing.locked || folder?.locked) && !session.vaultUnlocked) {
      return sendJson(res, 403, { error: 'Unlock vault with PIN before modifying locked notes.' });
    }

    const body = await readBody(req);
    const nextLocked = typeof body.locked === 'boolean' ? body.locked : Boolean(existing.locked);
    if (nextLocked && !session.hasPin) {
      return sendJson(res, 400, { error: 'Set an account PIN before locking a note.' });
    }

    const nextPinned = typeof body.pinned === 'boolean' ? body.pinned : Boolean(existing.pinned);
    const nextTagsJson = Array.isArray(body.tags)
      ? JSON.stringify(Array.from(new Set(body.tags.map((t) => String(t).trim()).filter(Boolean))))
      : existing.tags_json || '[]';
    const nextFolderId = body.folderId ? String(body.folderId) : existing.folder_id;
    const movingFolder = nextFolderId !== existing.folder_id;
    const nextTitle = typeof body.title === 'string' ? body.title : existing.title;
    const nextCover =
      body.coverImage === null
        ? null
        : typeof body.coverImage === 'string'
          ? body.coverImage
          : existing.cover_image;
    const nextBlocks = Array.isArray(body.blocks) ? encryptJson(body.blocks) : existing.blocks_encrypted;

    db.prepare(
      `UPDATE notes
       SET folder_id = ?, parent_id = ?, level = ?, title = ?, locked = ?, pinned = ?, tags_json = ?, cover_image = ?, blocks_encrypted = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      nextFolderId,
      movingFolder ? null : existing.parent_id,
      movingFolder ? 1 : existing.level,
      nextTitle,
      nextLocked ? 1 : 0,
      nextPinned ? 1 : 0,
      nextTagsJson,
      nextCover,
      nextBlocks,
      Date.now(),
      noteId,
      session.userId
    );
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  const restoreMatch = pathname.match(/^\/api\/notes\/([^/]+)\/restore$/);
  if (restoreMatch && req.method === 'POST') {
    const noteId = decodeURIComponent(restoreMatch[1]);
    db.prepare('UPDATE notes SET deleted_at = NULL, updated_at = ? WHERE (id = ? OR parent_id = ?) AND user_id = ?').run(
      Date.now(),
      noteId,
      noteId,
      session.userId
    );
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'DELETE' && pathname === '/api/trash') {
    db.prepare('DELETE FROM notes WHERE user_id = ? AND deleted_at IS NOT NULL').run(session.userId);
    db.prepare('DELETE FROM folders WHERE user_id = ? AND deleted_at IS NOT NULL').run(session.userId);
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  const permDeleteMatch = pathname.match(/^\/api\/notes\/([^/]+)\/permanent$/);
  if (permDeleteMatch && req.method === 'DELETE') {
    const noteId = decodeURIComponent(permDeleteMatch[1]);
    db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL').run(noteId, session.userId);
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (noteMatch && req.method === 'DELETE') {
    const noteId = decodeURIComponent(noteMatch[1]);
    const now = Date.now();
    // Soft-delete moves the note and direct children to Trash so accidental deletes can be restored.
    db.prepare('UPDATE notes SET deleted_at = ? WHERE (id = ? OR parent_id = ?) AND user_id = ?').run(
      now,
      noteId,
      noteId,
      session.userId
    );
    touchVaultActivity(session);
    return sendJson(res, 200, buildWorkspaceResponse(session));
  }

  if (req.method === 'POST' && pathname === '/api/clip') {
    const body = await readBody(req);
    let clipped;
    try {
      clipped = await clipWebUrl(body.url);
    } catch (err) {
      return sendJson(res, typeof err?.status === 'number' ? err.status : 400, {
        error: err instanceof Error ? err.message : 'Could not clip URL.'
      });
    }

    let folderId = String(body.folderId || '');
    if (!folderId) {
      const firstFolder = db
        .prepare('SELECT id FROM folders WHERE user_id = ? AND deleted_at IS NULL AND locked = 0 ORDER BY sort_order ASC LIMIT 1')
        .get(session.userId);
      folderId = firstFolder?.id || '';
    }
    if (!folderId) return sendJson(res, 400, { error: 'No unlocked folder available for clipping.' });

    const id = uid('note');
    const now = Date.now();
    db.prepare(
      `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, pinned, cover_image, blocks_encrypted, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 1, ?, 0, 0, ?, ?, ?, ?)`
    ).run(id, session.userId, folderId, clipped.title, clipped.coverImage, encryptJson(clipped.blocks), now, now);

    touchVaultActivity(session);
    return sendJson(res, 201, { noteId: id, workspace: buildWorkspaceResponse(session) });
  }

  if (req.method === 'POST' && pathname === '/api/bookmarks/import') {
    const body = await readBody(req);
    const urls = Array.isArray(body.urls) ? body.urls.map((u) => String(u).trim()).filter(Boolean) : [];
    if (urls.length === 0) return sendJson(res, 400, { error: 'Provide at least one Threads or X URL.' });

    let bmFolder = db
      .prepare("SELECT id FROM folders WHERE user_id = ? AND name = 'Bookmarks (X & Threads)' AND deleted_at IS NULL")
      .get(session.userId);
    if (!bmFolder) {
      const fId = uid('folder');
      const countRow = db.prepare('SELECT COUNT(*) as c FROM folders WHERE user_id = ?').get(session.userId);
      db.prepare(
        'INSERT INTO folders (id, user_id, name, locked, sort_order, updated_at) VALUES (?, ?, ?, 0, ?, ?)'
      ).run(fId, session.userId, 'Bookmarks (X & Threads)', (countRow?.c || 0) + 1, Date.now());
      bmFolder = { id: fId };
    }

    let created = 0;
    let lastNoteId = null;

    for (const raw of urls.slice(0, 25)) {
      let clipped;
      try {
        clipped = await clipWebUrl(raw);
      } catch {
        continue;
      }

      const noteId = uid('note');
      const now = Date.now();
      db.prepare(
        `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, pinned, tags_json, sort_order, cover_image, blocks_encrypted, created_at, updated_at)
         VALUES (?, ?, ?, NULL, 1, ?, 0, 0, '["bookmark"]', 0, ?, ?, ?, ?)`
      ).run(noteId, session.userId, bmFolder.id, clipped.title, clipped.coverImage, encryptJson(clipped.blocks), now, now);
      created += 1;
      lastNoteId = noteId;
    }

    touchVaultActivity(session);
    return sendJson(res, 201, { count: created, noteId: lastNoteId, workspace: buildWorkspaceResponse(session) });
  }

  if (req.method === 'POST' && pathname === '/api/ai') {
    const body = await readBody(req);
    const action = String(body.action || 'ask');
    const prompt = String(body.prompt || '').trim();
    const noteTitle = String(body.noteTitle || 'Untitled Note');
    const noteText = String(body.noteText || '').trim();

    const apiKey = process.env.GEMINI_API_KEY || '';
    const instructions = {
      ask: `Answer the user's question concisely based on this note.\nNote title: ${noteTitle}\nNote content:\n${noteText}\n\nQuestion: ${prompt || 'Summarize the key points and next steps.'}`,
      improve: `Rewrite and improve the clarity, grammar, and structure of this note while keeping the original meaning and facts. Return clean plain lines separated by newlines.\nNote title: ${noteTitle}\nOriginal content:\n${noteText}`,
      write: `Draft helpful, concise note content continuing this note. Return plain lines separated by newlines (use "- [ ] " for checklists if helpful).\nNote title: ${noteTitle}\nExisting content:\n${noteText}\n\nInstruction: ${prompt || 'Continue this note with practical next items.'}`
    };

    if (apiKey) {
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'gemini-4-hydrogen';
      try {
        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: instructions[action] || instructions.ask }] }]
            })
          }
        );
        const data = await geminiRes.json();
        const output = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim();
        if (output) {
          return sendJson(res, 200, { provider: 'gemini', model, output });
        }
      } catch {
        // Fall through to local deterministic assistant if upstream API is unreachable.
      }
    }

    const lines = noteText.split('\n').map((l) => l.trim()).filter(Boolean);
    let fallbackOutput = '';
    if (action === 'improve') {
      fallbackOutput = lines
        .map((line) => {
          const cleaned = line.replace(/\s+/g, ' ').trim();
          const cap = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
          return /[.!?:]$/.test(cap) ? cap : `${cap}.`;
        })
        .join('\n');
    } else if (action === 'write') {
      const topic = prompt || noteTitle;
      fallbackOutput = [
        `Key points for ${topic}:`,
        `- [ ] Outline the main goal for ${topic}`,
        `- [ ] Gather required notes or references`,
        `- [ ] Review and finalize next steps`
      ].join('\n');
    } else {
      const wordCount = noteText ? noteText.split(/\s+/).length : 0;
      fallbackOutput = `Summary of "${noteTitle}" (${lines.length} line(s), ${wordCount} words):\n${
        lines.slice(0, 4).map((l) => `- ${l}`).join('\n') || '- Note is currently empty.'
      }\n\n(Running in local mode. Set GEMINI_API_KEY on the server for live Gemini responses.)`;
    }

    return sendJson(res, 200, { provider: 'local', output: fallbackOutput });
  }

  // Offline queue sync with conflict copy preservation (FR-05 & PRD §10).
  if (req.method === 'POST' && pathname === '/api/sync') {
    const body = await readBody(req);
    const edits = Array.isArray(body.edits) ? body.edits : [];
    let conflicts = 0;

    for (const edit of edits) {
      const existing = db
        .prepare('SELECT id, folder_id, parent_id, level, title, locked, updated_at FROM notes WHERE id = ? AND user_id = ?')
        .get(edit.noteId, session.userId);
      if (!existing) continue;

      if (edit.baseUpdatedAt && existing.updated_at > edit.baseUpdatedAt) {
        conflicts += 1;
        db.prepare(
          `INSERT INTO notes (id, user_id, folder_id, parent_id, level, title, locked, blocks_encrypted, updated_at)
           VALUES (?, ?, ?, NULL, 1, ?, ?, ?, ?)`
        ).run(
          uid('note'),
          session.userId,
          existing.folder_id,
          `${edit.title || existing.title} (Conflict Copy)`,
          existing.locked,
          encryptJson(edit.blocks || []),
          Date.now()
        );
      } else {
        db.prepare('UPDATE notes SET title = ?, blocks_encrypted = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
          typeof edit.title === 'string' ? edit.title : existing.title,
          encryptJson(edit.blocks || []),
          Date.now(),
          existing.id,
          session.userId
        );
      }
    }

    touchVaultActivity(session);
    return sendJson(res, 200, { conflicts, workspace: buildWorkspaceResponse(session) });
  }

  return sendJson(res, 404, { error: 'Not found.' });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    sendJson(res, 500, { error: err.message || 'Internal server error.' });
  });
});

const HOST = process.env.HOST || '0.0.0.0';

server.listen(PORT, HOST, () => {
  console.log(`pilah local:   http://127.0.0.1:${PORT}`);
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const addr of entries || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        console.log(`pilah network: http://${addr.address}:${PORT}`);
      }
    }
  }
});
