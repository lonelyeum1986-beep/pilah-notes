import type {
  FolderRecord,
  NoteBlock,
  NoteRecord,
  WorkspacePayload
} from '@shared/schema';
import type { BatchImportNote, OfflineEdit } from './api';
import { callGeminiDirect, getGeminiSettings } from './geminiSettings';

/**
 * On-device backend for the native Android build.
 *
 * Everything lives in the app's private WebView storage on the phone:
 * no server, no cloud project, no baked-in credentials or endpoints.
 * Passwords and the vault PIN are stored only as salted PBKDF2 hashes.
 * Locked notes/folders are redacted from workspace payloads while the
 * vault is locked, mirroring the cloud backend's behaviour.
 */

const DB_KEY = 'pilah_device_db_v1';
const TOKEN_KEY = 'pilah_session_token';
const VAULT_EXPIRES_KEY = 'pilah_device_vault_expires_at';
const PIN_ATTEMPTS_KEY = 'pilah_device_pin_attempts';
const VAULT_TTL_MS = 5 * 60 * 1000;

interface DeviceUser {
  id: string;
  email: string;
  displayName: string;
  avatarData: string | null;
  fontScale: '0.88' | '1' | '1.2';
  passwordHash: string;
  pinHash: string | null;
  createdAt: number;
}

interface DeviceFolder extends FolderRecord {
  userId: string;
}

interface DeviceNote extends NoteRecord {
  userId: string;
}

interface DeviceDb {
  users: DeviceUser[];
  folders: DeviceFolder[];
  notes: DeviceNote[];
  sessions: Record<string, string>; // token -> userId
}

function loadDb(): DeviceDb {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DeviceDb;
      if (Array.isArray(parsed.users) && Array.isArray(parsed.folders) && Array.isArray(parsed.notes)) {
        parsed.sessions = parsed.sessions || {};
        return parsed;
      }
    }
  } catch {
    // fall through to a fresh database
  }
  return { users: [], folders: [], notes: [], sessions: {} };
}

function saveDb(db: DeviceDb): void {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

function makeId(prefix: string): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// --- Salted PBKDF2 hashing (passwords + PIN) ---

const PBKDF2_ITERATIONS = 120_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function deriveHash(secret: string, salt: Uint8Array, iterations: number): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

async function hashSecret(secret: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await deriveHash(secret, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hash}`;
}

async function verifySecret(secret: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const candidate = await deriveHash(secret, hexToBytes(parts[2]), iterations);
  const expected = parts[3];
  if (candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) {
    diff |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

// --- Vault session + PIN rate limiting ---

function getVaultExpiresAt(): number | null {
  const raw = sessionStorage.getItem(VAULT_EXPIRES_KEY);
  if (!raw) return null;
  const ts = Number(raw);
  if (!Number.isFinite(ts) || ts <= Date.now()) {
    sessionStorage.removeItem(VAULT_EXPIRES_KEY);
    return null;
  }
  return ts;
}

function setVaultUnlocked(unlocked: boolean): number | null {
  if (!unlocked) {
    sessionStorage.removeItem(VAULT_EXPIRES_KEY);
    return null;
  }
  const expiresAt = Date.now() + VAULT_TTL_MS;
  sessionStorage.setItem(VAULT_EXPIRES_KEY, String(expiresAt));
  return expiresAt;
}

interface PinAttempts {
  count: number;
  lockedUntil: number;
}

function readPinAttempts(): PinAttempts {
  try {
    const raw = sessionStorage.getItem(PIN_ATTEMPTS_KEY);
    if (raw) return JSON.parse(raw) as PinAttempts;
  } catch {
    // ignore
  }
  return { count: 0, lockedUntil: 0 };
}

function checkPinRateLimit(): void {
  const attempts = readPinAttempts();
  if (attempts.lockedUntil > Date.now()) {
    const seconds = Math.ceil((attempts.lockedUntil - Date.now()) / 1000);
    throw new Error(`Too many PIN attempts. Try again in ${seconds} seconds.`);
  }
}

function recordPinFailure(): void {
  const attempts = readPinAttempts();
  attempts.count += 1;
  if (attempts.count >= 5) {
    attempts.lockedUntil = Date.now() + 60_000;
    attempts.count = 0;
  }
  sessionStorage.setItem(PIN_ATTEMPTS_KEY, JSON.stringify(attempts));
}

function clearPinFailures(): void {
  sessionStorage.removeItem(PIN_ATTEMPTS_KEY);
}

// --- Session helpers ---

function currentUser(db: DeviceDb): DeviceUser {
  const token = localStorage.getItem(TOKEN_KEY);
  const userId = token ? db.sessions[token] : undefined;
  const user = userId ? db.users.find((u) => u.id === userId) : undefined;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  return user;
}

export function hasDeviceSession(): boolean {
  const db = loadDb();
  const token = localStorage.getItem(TOKEN_KEY);
  return Boolean(token && db.sessions[token]);
}

function startSession(db: DeviceDb, userId: string): string {
  const token = randomToken();
  db.sessions[token] = userId;
  saveDb(db);
  localStorage.setItem(TOKEN_KEY, token);
  return token;
}

// --- Starter content (generic samples, no personal data) ---

function seedStarterWorkspace(db: DeviceDb, user: DeviceUser): void {
  const now = Date.now();
  const fQuick = makeId('fld');
  const fHome = makeId('fld');
  const fFinance = makeId('fld');
  const fStudy = makeId('fld');
  const folders: Array<[string, string, boolean]> = [
    [fQuick, 'Quick Notes', false],
    [fHome, 'Home & Kitchen', false],
    [fFinance, 'Personal Finance', Boolean(user.pinHash)],
    [fStudy, 'Study & Reading', false]
  ];
  folders.forEach(([id, name, locked], idx) => {
    db.folders.push({
      id,
      userId: user.id,
      name,
      locked,
      sortOrder: idx,
      updatedAt: now,
      deletedAt: null
    });
  });
  const note = (
    folderId: string,
    title: string,
    locked: boolean,
    pinned: boolean,
    blocks: NoteBlock[]
  ): DeviceNote => ({
    id: makeId('note'),
    userId: user.id,
    folderId,
    parentId: null,
    level: 1,
    title,
    locked,
    pinned,
    tags: [],
    sortOrder: 0,
    coverImage: null,
    blocks,
    createdAt: now,
    updatedAt: now,
    deletedAt: null
  });
  db.notes.push(
    note(fHome, 'Weekend Grocery List', false, true, [
      { id: makeId('b'), type: 'callout', text: 'Check pantry shelf before leaving so we do not double-buy spices.' },
      { id: makeId('b'), type: 'h2', text: 'Fresh Produce & Pantry' },
      { id: makeId('b'), type: 'checklist', text: 'Rolled oats and brown rice', checked: true },
      { id: makeId('b'), type: 'checklist', text: 'Fresh ginger, scallions, and firm tofu', checked: false },
      { id: makeId('b'), type: 'checklist', text: 'Refill extra-virgin olive oil bottle', checked: false }
    ]),
    note(fFinance, 'Monthly Household Budget', Boolean(user.pinHash), false, [
      { id: makeId('b'), type: 'paragraph', text: 'Private monthly obligations and savings targets.' },
      {
        id: makeId('b'),
        type: 'table',
        headers: ['Category', 'Due Date', 'Status'],
        rows: [
          ['Rent & Utilities', '1st of month', 'Scheduled'],
          ['Emergency Savings', '5th of month', 'Auto-transfer']
        ]
      }
    ]),
    note(fStudy, 'Reading Notes: Calm Systems', false, false, [
      { id: makeId('b'), type: 'paragraph', text: 'Clarity comes from fewer knobs and predictable hierarchy.' },
      { id: makeId('b'), type: 'bullet', text: 'Keep nesting shallow (at most 3 levels).' },
      { id: makeId('b'), type: 'bullet', text: 'Separate private financial notes behind a dedicated PIN.' }
    ])
  );
}

// --- Workspace payload with vault redaction ---

function buildWorkspace(db: DeviceDb, user: DeviceUser): WorkspacePayload {
  const vaultExpiresAt = getVaultExpiresAt();
  const vaultUnlocked = Boolean(vaultExpiresAt && vaultExpiresAt > Date.now());
  const userFolders = db.folders.filter((f) => f.userId === user.id);
  const userNotes = db.notes.filter((n) => n.userId === user.id);
  const lockedFolderIds = new Set(userFolders.filter((f) => f.locked).map((f) => f.id));

  const mapFolder = (f: DeviceFolder): FolderRecord => ({
    id: f.id,
    name: f.name,
    locked: f.locked,
    sortOrder: f.sortOrder,
    updatedAt: f.updatedAt,
    deletedAt: f.deletedAt ?? null,
    noteCount: userNotes.filter((n) => n.folderId === f.id && !n.deletedAt).length
  });

  const folders = userFolders
    .filter((f) => !f.deletedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(mapFolder);
  const trashedFolders = userFolders.filter((f) => f.deletedAt).map(mapFolder);
  const trashedFolderIds = new Set(trashedFolders.map((f) => f.id));

  const mapNote = (n: DeviceNote): NoteRecord => {
    const effectivelyLocked = Boolean(n.locked || lockedFolderIds.has(n.folderId));
    const redacted = effectivelyLocked && !vaultUnlocked;
    return {
      id: n.id,
      folderId: n.folderId,
      parentId: n.parentId,
      level: n.level,
      title: redacted ? 'Locked note' : n.title,
      locked: n.locked,
      pinned: Boolean(n.pinned),
      tags: redacted ? [] : n.tags || [],
      sortOrder: n.sortOrder || 0,
      redacted,
      coverImage: redacted ? null : n.coverImage ?? null,
      blocks: redacted ? [] : n.blocks,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      deletedAt: n.deletedAt ?? null
    };
  };

  const notes = userNotes
    .filter((n) => !n.deletedAt && !trashedFolderIds.has(n.folderId))
    .map(mapNote)
    .filter((n) => !n.redacted)
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      const ao = a.sortOrder || 0;
      const bo = b.sortOrder || 0;
      if (ao !== bo) {
        if (ao === 0) return 1;
        if (bo === 0) return -1;
        return ao - bo;
      }
      return b.updatedAt - a.updatedAt;
    });
  const trashedNotes = userNotes
    .filter((n) => n.deletedAt && !trashedFolderIds.has(n.folderId))
    .map(mapNote);

  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName || user.email.split('@')[0],
      avatarData: user.avatarData,
      hasPin: Boolean(user.pinHash),
      fontScale: user.fontScale
    },
    vaultUnlocked,
    vaultExpiresAt,
    folders,
    trashedFolders,
    notes,
    trashedNotes
  };
}

function assertNoteWritable(db: DeviceDb, user: DeviceUser, note: DeviceNote): void {
  const folder = db.folders.find((f) => f.id === note.folderId && f.userId === user.id);
  const effectivelyLocked = Boolean(note.locked || folder?.locked);
  if (effectivelyLocked && !getVaultExpiresAt()) {
    throw new Error('This note is locked. Unlock the vault first.');
  }
}

function localAiFallback(
  action: 'ask' | 'improve' | 'write',
  prompt: string,
  noteTitle: string,
  noteText: string
): string {
  const trimmed = noteText.trim();
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (action === 'improve') {
    if (!trimmed) return 'Add a few lines to your note first so pilah can tighten and clarify the wording.';
    return lines
      .map((line) => {
        const clean = line.replace(/\s+/g, ' ').trim();
        return /^[A-Z0-9#\-*]/.test(clean) ? clean : clean.charAt(0).toUpperCase() + clean.slice(1);
      })
      .join('\n\n');
  }
  if (action === 'write') {
    const topic = prompt.trim() || noteTitle || 'Personal Plan';
    return [
      `## ${topic}`,
      `- Clarify the main objective for ${topic.toLowerCase()}.`,
      '- List the 3 most important next actions with realistic timing.',
      '- Note any blockers, references, or follow-ups to revisit next week.'
    ].join('\n');
  }
  const summaryItems = lines.slice(0, 4).map((l) => `- ${l.slice(0, 120)}`);
  return [
    `Key points from "${noteTitle || 'Untitled Note'}":`,
    ...(summaryItems.length ? summaryItems : ['- This note is currently empty.']),
    prompt.trim() ? `\nQuestion noted: "${prompt.trim()}".` : ''
  ]
    .filter(Boolean)
    .join('\n');
}

async function fetchPageText(url: string): Promise<{ title: string; paragraphs: string[] }> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http(s) links can be clipped.');
  }
  const res = await fetch(parsed.toString(), { headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error(`Could not fetch that page (${res.status}).`);
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, nav, footer, header, aside, noscript').forEach((el) => el.remove());
  const title = (doc.querySelector('title')?.textContent || parsed.hostname).trim().slice(0, 200);
  const paragraphs = Array.from(doc.querySelectorAll('article p, main p, p'))
    .map((p) => (p.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length > 40)
    .slice(0, 30);
  return { title, paragraphs };
}

export const deviceApi = {
  async getAuthConfig() {
    return { googleClientId: null as string | null };
  },

  async googleAuth(_payload: { idToken?: string; devEmail?: string; devName?: string }) {
    throw new Error('Google sign-in is not available in the offline app. Use email and password stored on this device.');
  },

  async register(email: string, password: string, pin?: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes('@') || password.length < 8) {
      throw new Error('Enter a valid email and a password of at least 8 characters.');
    }
    if (pin && !/^\d{4,6}$/.test(pin)) {
      throw new Error('PIN must be 4 to 6 digits.');
    }
    const db = loadDb();
    if (db.users.some((u) => u.email === cleanEmail)) {
      throw new Error('An account with that email already exists on this device.');
    }
    const user: DeviceUser = {
      id: makeId('usr'),
      email: cleanEmail,
      displayName: cleanEmail.split('@')[0],
      avatarData: null,
      fontScale: '1',
      passwordHash: await hashSecret(password),
      pinHash: pin ? await hashSecret(pin) : null,
      createdAt: Date.now()
    };
    db.users.push(user);
    seedStarterWorkspace(db, user);
    const token = startSession(db, user.id);
    if (pin) setVaultUnlocked(true);
    return { token, workspace: buildWorkspace(db, user) };
  },

  async login(email: string, password: string) {
    const db = loadDb();
    const user = db.users.find((u) => u.email === email.trim().toLowerCase());
    if (!user || !(await verifySecret(password, user.passwordHash))) {
      throw new Error('Invalid email or password.');
    }
    const token = startSession(db, user.id);
    return { token, workspace: buildWorkspace(db, user) };
  },

  async logout() {
    const db = loadDb();
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) delete db.sessions[token];
    saveDb(db);
    localStorage.removeItem(TOKEN_KEY);
    setVaultUnlocked(false);
    return { ok: true };
  },

  async getWorkspace() {
    const db = loadDb();
    return buildWorkspace(db, currentUser(db));
  },

  async updatePreferences(patch: {
    fontScale?: '0.88' | '1' | '1.2';
    displayName?: string;
    avatarData?: string | null;
  }) {
    const db = loadDb();
    const user = currentUser(db);
    if (patch.fontScale !== undefined) user.fontScale = patch.fontScale;
    if (patch.displayName !== undefined) user.displayName = patch.displayName.trim();
    if (patch.avatarData !== undefined) user.avatarData = patch.avatarData;
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async setPin(pin: string) {
    if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 digits.');
    const db = loadDb();
    const user = currentUser(db);
    user.pinHash = await hashSecret(pin);
    saveDb(db);
    clearPinFailures();
    setVaultUnlocked(true);
    return buildWorkspace(db, user);
  },

  async verifyPin(pin: string) {
    checkPinRateLimit();
    const db = loadDb();
    const user = currentUser(db);
    if (!user.pinHash) throw new Error('No PIN is configured for this account.');
    const ok = await verifySecret(pin, user.pinHash);
    if (!ok) {
      recordPinFailure();
      throw new Error('Incorrect PIN.');
    }
    clearPinFailures();
    setVaultUnlocked(true);
    return buildWorkspace(db, user);
  },

  async lockVault() {
    const db = loadDb();
    const user = currentUser(db);
    setVaultUnlocked(false);
    return buildWorkspace(db, user);
  },

  async requestPinRecovery() {
    // No email service exists on-device; recovery is password-based.
    const db = loadDb();
    const user = currentUser(db);
    return { ok: true, email: user.email, devOtp: '' };
  },

  async confirmPinRecovery(password: string, newPin: string) {
    if (!/^\d{4,6}$/.test(newPin)) throw new Error('New PIN must be 4 to 6 digits.');
    checkPinRateLimit();
    const db = loadDb();
    const user = currentUser(db);
    const ok = await verifySecret(password, user.passwordHash);
    if (!ok) {
      recordPinFailure();
      throw new Error('Account password is incorrect.');
    }
    user.pinHash = await hashSecret(newPin);
    saveDb(db);
    clearPinFailures();
    setVaultUnlocked(true);
    return buildWorkspace(db, user);
  },

  async createFolder(name: string, locked: boolean) {
    const clean = name.trim();
    if (!clean) throw new Error('Folder name is required.');
    const db = loadDb();
    const user = currentUser(db);
    const maxOrder = db.folders
      .filter((f) => f.userId === user.id)
      .reduce((acc, f) => Math.max(acc, f.sortOrder), -1);
    db.folders.push({
      id: makeId('fld'),
      userId: user.id,
      name: clean,
      locked,
      sortOrder: maxOrder + 1,
      updatedAt: Date.now(),
      deletedAt: null
    });
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async reorderFolders(folderIds: string[]) {
    const db = loadDb();
    const user = currentUser(db);
    folderIds.forEach((id, idx) => {
      const folder = db.folders.find((f) => f.id === id && f.userId === user.id);
      if (folder) {
        folder.sortOrder = idx;
        folder.updatedAt = Date.now();
      }
    });
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async updateFolder(folderId: string, patch: { name?: string; locked?: boolean }) {
    const db = loadDb();
    const user = currentUser(db);
    const folder = db.folders.find((f) => f.id === folderId && f.userId === user.id);
    if (!folder) throw new Error('Folder not found.');
    if (patch.name !== undefined) folder.name = patch.name.trim();
    if (patch.locked !== undefined) folder.locked = patch.locked;
    folder.updatedAt = Date.now();
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async deleteFolder(folderId: string) {
    const db = loadDb();
    const user = currentUser(db);
    const folder = db.folders.find((f) => f.id === folderId && f.userId === user.id);
    if (folder) {
      folder.deletedAt = Date.now();
      folder.updatedAt = Date.now();
    }
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async restoreFolder(folderId: string) {
    const db = loadDb();
    const user = currentUser(db);
    const folder = db.folders.find((f) => f.id === folderId && f.userId === user.id);
    if (folder) {
      folder.deletedAt = null;
      folder.updatedAt = Date.now();
    }
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async permanentDeleteFolder(folderId: string) {
    const db = loadDb();
    const user = currentUser(db);
    db.folders = db.folders.filter((f) => !(f.id === folderId && f.userId === user.id));
    db.notes = db.notes.filter((n) => !(n.folderId === folderId && n.userId === user.id));
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async createNote(payload: {
    folderId: string;
    parentId?: string | null;
    title?: string;
    blocks?: NoteBlock[];
    tags?: string[];
    pinned?: boolean;
  }) {
    const db = loadDb();
    const user = currentUser(db);
    let level: 1 | 2 | 3 = 1;
    if (payload.parentId) {
      const parent = db.notes.find((n) => n.id === payload.parentId && n.userId === user.id);
      const parentLevel = parent?.level || 1;
      if (parentLevel >= 3) throw new Error('Maximum nesting depth of 3 levels reached.');
      level = (parentLevel + 1) as 2 | 3;
    }
    const now = Date.now();
    const note: DeviceNote = {
      id: makeId('note'),
      userId: user.id,
      folderId: payload.folderId,
      parentId: payload.parentId || null,
      level,
      title: (payload.title || 'Untitled Note').trim() || 'Untitled Note',
      locked: false,
      pinned: Boolean(payload.pinned),
      tags: Array.from(new Set((payload.tags || []).map((t) => t.trim()).filter(Boolean))),
      sortOrder: 0,
      coverImage: null,
      blocks:
        payload.blocks && payload.blocks.length > 0
          ? payload.blocks
          : [{ id: makeId('b'), type: 'paragraph', text: '' }],
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    };
    db.notes.push(note);
    saveDb(db);
    return { noteId: note.id, workspace: buildWorkspace(db, user) };
  },

  async importNotesBatch(items: BatchImportNote[]) {
    const db = loadDb();
    const user = currentUser(db);
    let lastNoteId: string | null = null;
    const folderByName = new Map(
      db.folders.filter((f) => f.userId === user.id && !f.deletedAt).map((f) => [f.name, f.id])
    );
    let maxOrder = db.folders
      .filter((f) => f.userId === user.id)
      .reduce((acc, f) => Math.max(acc, f.sortOrder), -1);
    for (const item of items) {
      const folderName = (item.folderName || 'Imported').trim() || 'Imported';
      let folderId = folderByName.get(folderName);
      if (!folderId) {
        folderId = makeId('fld');
        maxOrder += 1;
        db.folders.push({
          id: folderId,
          userId: user.id,
          name: folderName,
          locked: false,
          sortOrder: maxOrder,
          updatedAt: Date.now(),
          deletedAt: null
        });
        folderByName.set(folderName, folderId);
      }
      const now = Date.now();
      const note: DeviceNote = {
        id: makeId('note'),
        userId: user.id,
        folderId,
        parentId: null,
        level: 1,
        title: item.title || 'Untitled Note',
        locked: false,
        pinned: Boolean(item.pinned),
        tags: item.tags || [],
        sortOrder: 0,
        coverImage: item.coverImage ?? null,
        blocks: item.blocks?.length ? item.blocks : [{ id: makeId('b'), type: 'paragraph', text: '' }],
        createdAt: item.createdAt || now,
        updatedAt: item.updatedAt || now,
        deletedAt: null
      };
      db.notes.push(note);
      lastNoteId = note.id;
    }
    saveDb(db);
    return { importedCount: items.length, lastNoteId, workspace: buildWorkspace(db, user) };
  },

  async reorderNotes(noteIds: string[]) {
    const db = loadDb();
    const user = currentUser(db);
    noteIds.forEach((id, idx) => {
      const note = db.notes.find((n) => n.id === id && n.userId === user.id);
      if (note) note.sortOrder = idx + 1;
    });
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async updateNote(
    noteId: string,
    patch: {
      title?: string;
      blocks?: NoteBlock[];
      folderId?: string;
      locked?: boolean;
      pinned?: boolean;
      tags?: string[];
      coverImage?: string | null;
    }
  ) {
    const db = loadDb();
    const user = currentUser(db);
    const note = db.notes.find((n) => n.id === noteId && n.userId === user.id);
    if (!note) throw new Error('Note not found.');
    assertNoteWritable(db, user, note);
    if (patch.title !== undefined) note.title = patch.title;
    if (patch.blocks !== undefined) note.blocks = patch.blocks;
    if (patch.folderId !== undefined) note.folderId = patch.folderId;
    if (patch.locked !== undefined) note.locked = patch.locked;
    if (patch.pinned !== undefined) note.pinned = patch.pinned;
    if (patch.tags !== undefined) note.tags = patch.tags;
    if (patch.coverImage !== undefined) note.coverImage = patch.coverImage;
    note.updatedAt = Date.now();
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async deleteNote(noteId: string) {
    const db = loadDb();
    const user = currentUser(db);
    const note = db.notes.find((n) => n.id === noteId && n.userId === user.id);
    if (note) {
      note.deletedAt = Date.now();
      note.updatedAt = Date.now();
    }
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async restoreNote(noteId: string) {
    const db = loadDb();
    const user = currentUser(db);
    const note = db.notes.find((n) => n.id === noteId && n.userId === user.id);
    if (note) {
      note.deletedAt = null;
      note.updatedAt = Date.now();
    }
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async permanentDeleteNote(noteId: string) {
    const db = loadDb();
    const user = currentUser(db);
    db.notes = db.notes.filter((n) => !(n.id === noteId && n.userId === user.id));
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async emptyTrash() {
    const db = loadDb();
    const user = currentUser(db);
    const trashedFolderIds = new Set(
      db.folders.filter((f) => f.userId === user.id && f.deletedAt).map((f) => f.id)
    );
    db.notes = db.notes.filter(
      (n) => !(n.userId === user.id && (n.deletedAt || trashedFolderIds.has(n.folderId)))
    );
    db.folders = db.folders.filter((f) => !(f.userId === user.id && f.deletedAt));
    saveDb(db);
    return buildWorkspace(db, user);
  },

  async syncOfflineEdits(edits: OfflineEdit[]) {
    const db = loadDb();
    const user = currentUser(db);
    let conflicts = 0;
    for (const edit of edits) {
      const note = db.notes.find((n) => n.id === edit.noteId && n.userId === user.id);
      if (!note) continue;
      if (note.updatedAt > edit.baseUpdatedAt) conflicts += 1;
      note.title = edit.title;
      note.blocks = edit.blocks;
      note.updatedAt = Date.now();
    }
    saveDb(db);
    return { conflicts, workspace: buildWorkspace(db, user) };
  },

  async clipWebPage(url: string, folderId?: string) {
    const db = loadDb();
    const user = currentUser(db);
    const { title, paragraphs } = await fetchPageText(url);
    const targetFolder =
      folderId ||
      db.folders.find((f) => f.userId === user.id && !f.deletedAt)?.id;
    if (!targetFolder) throw new Error('Create a folder first.');
    const now = Date.now();
    const note: DeviceNote = {
      id: makeId('note'),
      userId: user.id,
      folderId: targetFolder,
      parentId: null,
      level: 1,
      title,
      locked: false,
      pinned: false,
      tags: ['clipped'],
      sortOrder: 0,
      coverImage: null,
      blocks: [
        { id: makeId('b'), type: 'callout', text: `Source: ${url}` },
        ...(paragraphs.length
          ? paragraphs.map((text) => ({ id: makeId('b'), type: 'paragraph' as const, text }))
          : [{ id: makeId('b'), type: 'paragraph' as const, text: 'No readable text found on that page.' }])
      ],
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    };
    db.notes.push(note);
    saveDb(db);
    return { noteId: note.id, workspace: buildWorkspace(db, user) };
  },

  async importSocialBookmarks(urls: string[]) {
    const db = loadDb();
    const user = currentUser(db);
    let folder = db.folders.find(
      (f) => f.userId === user.id && f.name === 'Bookmarks' && !f.deletedAt
    );
    if (!folder) {
      const maxOrder = db.folders
        .filter((f) => f.userId === user.id)
        .reduce((acc, f) => Math.max(acc, f.sortOrder), -1);
      folder = {
        id: makeId('fld'),
        userId: user.id,
        name: 'Bookmarks',
        locked: false,
        sortOrder: maxOrder + 1,
        updatedAt: Date.now(),
        deletedAt: null
      };
      db.folders.push(folder);
    }
    let lastNoteId: string | null = null;
    let count = 0;
    for (const url of urls) {
      try {
        const { title, paragraphs } = await fetchPageText(url);
        const now = Date.now();
        const note: DeviceNote = {
          id: makeId('note'),
          userId: user.id,
          folderId: folder.id,
          parentId: null,
          level: 1,
          title,
          locked: false,
          pinned: false,
          tags: ['bookmark'],
          sortOrder: 0,
          coverImage: null,
          blocks: [
            { id: makeId('b'), type: 'callout', text: `Source: ${url}` },
            ...paragraphs.slice(0, 10).map((text) => ({
              id: makeId('b'),
              type: 'paragraph' as const,
              text
            }))
          ],
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        };
        db.notes.push(note);
        lastNoteId = note.id;
        count += 1;
      } catch {
        // Skip links that cannot be fetched from the device (CORS/offline).
      }
    }
    saveDb(db);
    return { count, noteId: lastNoteId, workspace: buildWorkspace(db, user) };
  },

  async runAi(payload: {
    action: 'ask' | 'improve' | 'write';
    prompt?: string;
    noteTitle: string;
    noteText: string;
  }) {
    const { apiKey, model } = getGeminiSettings();
    if (apiKey) {
      return callGeminiDirect(apiKey, model, payload);
    }
    return {
      provider: 'local' as const,
      model: undefined as string | undefined,
      output: localAiFallback(payload.action, payload.prompt || '', payload.noteTitle, payload.noteText)
    };
  }
};
