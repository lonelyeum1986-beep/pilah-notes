import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { FolderRecord, NoteBlock, NoteRecord, WorkspacePayload } from '@shared/schema';
import type { BatchImportNote, OfflineEdit } from './api';
import { callGeminiDirect, getGeminiSettings } from './geminiSettings';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let clientInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase environment variables are not configured.');
  }
  if (!clientInstance) {
    clientInstance = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // Avoid navigator.locks deadlocks when mobile Chrome suspends background tabs during token refresh.
        lock: async <R,>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> => fn()
      }
    });
  }
  return clientInstance;
}

const VAULT_EXPIRES_KEY = 'pilah_sb_vault_expires_at';
const PIN_ATTEMPTS_KEY = 'pilah_sb_pin_attempts';
const PIN_RECOVERY_KEY = 'pilah_sb_pin_recovery';
const LOCAL_TAGS_KEY = 'pilah_sb_note_tags';
const LOCAL_ORDER_KEY = 'pilah_sb_note_order';
const VAULT_TTL_MS = 5 * 60 * 1000;

let tagsColumnSupported: boolean | null = null;

function readLocalMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeLocalMap<T>(key: string, map: Record<string, T>): void {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {}
}

function makeId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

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

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const arr = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function hashPin(pin: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${toHex(salt)}$${toHex(derived)}`;
}

async function verifyPinHash(pin: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = fromHex(parts[1]);
  const expected = parts[2];
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const actual = toHex(derived);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function checkPinRateLimit(): void {
  const now = Date.now();
  const raw = sessionStorage.getItem(PIN_ATTEMPTS_KEY);
  const attempts: number[] = raw ? (JSON.parse(raw) as number[]).filter((t) => now - t < VAULT_TTL_MS) : [];
  if (attempts.length >= 5) {
    throw new Error('Too many failed PIN attempts. Wait 5 minutes before trying again.');
  }
}

function recordPinFailure(): void {
  const now = Date.now();
  const raw = sessionStorage.getItem(PIN_ATTEMPTS_KEY);
  const attempts: number[] = raw ? (JSON.parse(raw) as number[]).filter((t) => now - t < VAULT_TTL_MS) : [];
  attempts.push(now);
  sessionStorage.setItem(PIN_ATTEMPTS_KEY, JSON.stringify(attempts));
}

function clearPinFailures(): void {
  sessionStorage.removeItem(PIN_ATTEMPTS_KEY);
}

async function requireUser() {
  const sb = getSupabaseClient();
  // Read cached JWT session first to avoid hitting Supabase /auth/v1/user rate limits during bulk imports.
  const { data: sessionData } = await sb.auth.getSession();
  if (sessionData.session?.user) {
    return sessionData.session.user;
  }
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) {
    throw new Error('Your session has expired. Please sign in again.');
  }
  return data.user;
}

interface ProfileRow {
  id: string;
  email: string;
  display_name: string;
  avatar_data: string | null;
  font_scale: '0.88' | '1' | '1.2';
  pin_hash: string | null;
}

interface FolderRow {
  id: string;
  user_id: string;
  name: string;
  locked: boolean;
  sort_order: number;
  deleted_at: string | null;
  updated_at: string;
}

interface NoteRow {
  id: string;
  user_id: string;
  folder_id: string;
  parent_id: string | null;
  level: 1 | 2 | 3;
  title: string;
  blocks: NoteBlock[];
  locked: boolean;
  pinned: boolean;
  tags?: string[] | null;
  sort_order?: number | null;
  cover_image: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

async function ensureProfileAndSeed(userId: string, email: string, displayName: string): Promise<ProfileRow> {
  const sb = getSupabaseClient();
  const { data: existingProfile } = await sb.from('profiles').select('*').eq('id', userId).maybeSingle();
  let profile = existingProfile as ProfileRow | null;

  if (!profile) {
    const fallbackName = displayName || email.split('@')[0] || 'User';
    const { data: created, error } = await sb
      .from('profiles')
      .upsert({ id: userId, email, display_name: fallbackName, font_scale: '1' })
      .select('*')
      .single();
    if (error || !created) throw new Error(error?.message || 'Could not initialize user profile.');
    profile = created as ProfileRow;
  }

  const { count } = await sb
    .from('folders')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (!count || count === 0) {
    const fQuick = makeId('fld');
    const fHome = makeId('fld');
    const fFinance = makeId('fld');
    const fStudy = makeId('fld');
    await sb.from('folders').insert([
      { id: fQuick, user_id: userId, name: 'Quick Notes', locked: false, sort_order: 0 },
      { id: fHome, user_id: userId, name: 'Home & Kitchen', locked: false, sort_order: 1 },
      { id: fFinance, user_id: userId, name: 'Personal Finance', locked: Boolean(profile.pin_hash), sort_order: 2 },
      { id: fStudy, user_id: userId, name: 'Study & Reading', locked: false, sort_order: 3 }
    ]);

    const nGrocery = makeId('note');
    await sb.from('notes').insert([
      {
        id: nGrocery,
        user_id: userId,
        folder_id: fHome,
        parent_id: null,
        level: 1,
        title: 'Weekend Grocery List',
        locked: false,
        pinned: true,
        blocks: [
          { id: makeId('b'), type: 'callout', text: 'Check pantry shelf before leaving so we do not double-buy spices.' },
          { id: makeId('b'), type: 'h2', text: 'Fresh Produce & Pantry' },
          { id: makeId('b'), type: 'checklist', text: 'Rolled oats and brown rice', checked: true },
          { id: makeId('b'), type: 'checklist', text: 'Fresh ginger, scallions, and firm tofu', checked: false },
          { id: makeId('b'), type: 'checklist', text: 'Refill extra-virgin olive oil bottle', checked: false },
          {
            id: makeId('b'),
            type: 'toggle',
            title: 'Local market opening hours',
            content: 'Saturday and Sunday, 06:30 to 12:30. Bring reusable tote bags.',
            open: false
          }
        ]
      },
      {
        id: makeId('note'),
        user_id: userId,
        folder_id: fFinance,
        parent_id: null,
        level: 1,
        title: 'Monthly Household Budget',
        locked: Boolean(profile.pin_hash),
        pinned: false,
        blocks: [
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
        ]
      },
      {
        id: makeId('note'),
        user_id: userId,
        folder_id: fStudy,
        parent_id: null,
        level: 1,
        title: 'Reading Notes: Calm Systems',
        locked: false,
        pinned: false,
        blocks: [
          { id: makeId('b'), type: 'paragraph', text: 'Clarity comes from fewer knobs and predictable hierarchy.' },
          { id: makeId('b'), type: 'bullet', text: 'Keep nesting shallow (at most 3 levels).' },
          { id: makeId('b'), type: 'bullet', text: 'Separate private financial notes behind a dedicated PIN.' }
        ]
      }
    ]);
  }

  return profile;
}

async function buildWorkspace(): Promise<WorkspacePayload> {
  const user = await requireUser();
  const sb = getSupabaseClient();

  const vaultExpiresAt = getVaultExpiresAt();
  const vaultUnlocked = Boolean(vaultExpiresAt && vaultExpiresAt > Date.now());

  const [
    { data: profileRow, error: pErr },
    { data: folderRows, error: fErr },
    { data: noteRows, error: nErr }
  ] = await Promise.all([
    sb.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    sb.from('folders').select('*').eq('user_id', user.id).order('sort_order', { ascending: true }),
    sb.from('notes').select('*').eq('user_id', user.id).order('updated_at', { ascending: false }).limit(5000)
  ]);

  if (pErr) throw new Error(pErr.message);
  if (fErr) throw new Error(fErr.message);
  if (nErr) throw new Error(nErr.message);

  let profile = profileRow as ProfileRow | null;
  let allFolders = (folderRows || []) as FolderRow[];
  let allNotes = (noteRows || []) as NoteRow[];

  if (!profile || allFolders.length === 0) {
    profile = await ensureProfileAndSeed(
      user.id,
      user.email || '',
      (user.user_metadata?.full_name as string | undefined) || ''
    );
    const [refetchedFolders, refetchedNotes] = await Promise.all([
      sb.from('folders').select('*').eq('user_id', user.id).order('sort_order', { ascending: true }),
      sb.from('notes').select('*').eq('user_id', user.id).order('updated_at', { ascending: false }).limit(5000)
    ]);
    if (refetchedFolders.error) throw new Error(refetchedFolders.error.message);
    if (refetchedNotes.error) throw new Error(refetchedNotes.error.message);
    allFolders = (refetchedFolders.data || []) as FolderRow[];
    allNotes = (refetchedNotes.data || []) as NoteRow[];
  }

  const lockedFolderIds = new Set(allFolders.filter((f) => f.locked).map((f) => f.id));

  const mapFolder = (f: FolderRow): FolderRecord => ({
    id: f.id,
    name: f.name,
    locked: Boolean(f.locked),
    sortOrder: f.sort_order,
    updatedAt: Date.parse(f.updated_at) || Date.now(),
    deletedAt: f.deleted_at ? Date.parse(f.deleted_at) : null,
    noteCount: allNotes.filter((n) => n.folder_id === f.id && !n.deleted_at).length
  });

  const folders = allFolders.filter((f) => !f.deleted_at).map(mapFolder);
  const trashedFolders = allFolders.filter((f) => Boolean(f.deleted_at)).map(mapFolder);
  const trashedFolderIds = new Set(trashedFolders.map((f) => f.id));

  const localTagsMap = readLocalMap<string[]>(LOCAL_TAGS_KEY);
  const localOrderMap = readLocalMap<number>(LOCAL_ORDER_KEY);

  const mapNote = (n: NoteRow): NoteRecord => {
    const isEffectivelyLocked = Boolean(n.locked || lockedFolderIds.has(n.folder_id));
    const redacted = isEffectivelyLocked && !vaultUnlocked;
    const resolvedTags = Array.isArray(n.tags) ? n.tags : localTagsMap[n.id] || [];
    const resolvedOrder = typeof n.sort_order === 'number' && n.sort_order > 0 ? n.sort_order : localOrderMap[n.id] || 0;
    return {
      id: n.id,
      folderId: n.folder_id,
      parentId: n.parent_id,
      level: n.level,
      title: redacted ? 'Locked note' : n.title,
      locked: Boolean(n.locked),
      pinned: Boolean(n.pinned),
      tags: redacted ? [] : resolvedTags,
      sortOrder: resolvedOrder,
      redacted,
      coverImage: redacted ? null : n.cover_image,
      blocks: redacted ? [] : Array.isArray(n.blocks) ? n.blocks : [],
      createdAt: Date.parse(n.created_at) || Date.now(),
      updatedAt: Date.parse(n.updated_at) || Date.now(),
      deletedAt: n.deleted_at ? Date.parse(n.deleted_at) : null
    };
  };

  const notes = allNotes
    .filter((n) => !n.deleted_at && !trashedFolderIds.has(n.folder_id))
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

  const trashedNotes = allNotes
    .filter((n) => Boolean(n.deleted_at) && !trashedFolderIds.has(n.folder_id))
    .map(mapNote);

  return {
    user: {
      id: profile.id,
      email: profile.email,
      displayName: profile.display_name || profile.email.split('@')[0],
      avatarData: profile.avatar_data,
      hasPin: Boolean(profile.pin_hash),
      fontScale: profile.font_scale || '1'
    },
    vaultUnlocked,
    vaultExpiresAt,
    folders,
    trashedFolders,
    notes,
    trashedNotes
  };
}

function localAiFallback(action: 'ask' | 'improve' | 'write', prompt: string, noteTitle: string, noteText: string): string {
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

export async function hasSupabaseSession(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const sb = getSupabaseClient();
  const { data } = await sb.auth.getSession();
  return Boolean(data.session);
}

export const supabaseApi = {
  async getAuthConfig() {
    return { googleClientId: 'supabase-oauth' as string | null };
  },

  async googleAuth(_payload: { idToken?: string; devEmail?: string; devName?: string }) {
    const sb = getSupabaseClient();
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo }
    });
    if (error) throw new Error(error.message);
    // Browser redirects to Google OAuth consent screen.
    return new Promise<{ token: string; workspace: WorkspacePayload }>(() => {});
  },

  async register(email: string, password: string, pin?: string) {
    if (!email.trim() || password.length < 8) {
      throw new Error('Enter a valid email and a password of at least 8 characters.');
    }
    if (pin && !/^\d{4,6}$/.test(pin)) {
      throw new Error('PIN must be 4 to 6 digits.');
    }
    const sb = getSupabaseClient();
    const { data, error } = await sb.auth.signUp({ email: email.trim(), password });
    if (error) throw new Error(error.message);
    if (!data.session) {
      throw new Error('Account created. Check your email inbox to confirm your address, then sign in.');
    }
    if (pin && data.user) {
      const pinHash = await hashPin(pin);
      await sb.from('profiles').upsert({
        id: data.user.id,
        email: email.trim(),
        display_name: email.trim().split('@')[0],
        pin_hash: pinHash
      });
      setVaultUnlocked(true);
    }
    const workspace = await buildWorkspace();
    return { token: data.session.access_token, workspace };
  },

  async login(email: string, password: string) {
    const sb = getSupabaseClient();
    const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error || !data.session) throw new Error(error?.message || 'Invalid email or password.');
    const workspace = await buildWorkspace();
    return { token: data.session.access_token, workspace };
  },

  async logout() {
    const sb = getSupabaseClient();
    setVaultUnlocked(false);
    await sb.auth.signOut();
    return { ok: true };
  },

  async getWorkspace() {
    return buildWorkspace();
  },

  async updatePreferences(patch: { fontScale?: '0.88' | '1' | '1.2'; displayName?: string; avatarData?: string | null }) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.fontScale !== undefined) update.font_scale = patch.fontScale;
    if (patch.displayName !== undefined) update.display_name = patch.displayName.trim();
    if (patch.avatarData !== undefined) update.avatar_data = patch.avatarData;
    const { error } = await sb.from('profiles').update(update).eq('id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async setPin(pin: string) {
    if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 digits.');
    const user = await requireUser();
    const sb = getSupabaseClient();
    const pinHash = await hashPin(pin);
    const { error } = await sb
      .from('profiles')
      .update({ pin_hash: pinHash, updated_at: new Date().toISOString() })
      .eq('id', user.id);
    if (error) throw new Error(error.message);
    clearPinFailures();
    setVaultUnlocked(true);
    return buildWorkspace();
  },

  async verifyPin(pin: string) {
    checkPinRateLimit();
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { data, error } = await sb.from('profiles').select('pin_hash').eq('id', user.id).single();
    if (error || !data?.pin_hash) throw new Error('No PIN is configured for this account.');
    const ok = await verifyPinHash(pin, data.pin_hash as string);
    if (!ok) {
      recordPinFailure();
      throw new Error('Incorrect PIN.');
    }
    clearPinFailures();
    setVaultUnlocked(true);
    return buildWorkspace();
  },

  async lockVault() {
    setVaultUnlocked(false);
    return buildWorkspace();
  },

  async requestPinRecovery() {
    const user = await requireUser();
    const code = String(Math.floor(100000 + Math.random() * 900000));
    sessionStorage.setItem(PIN_RECOVERY_KEY, JSON.stringify({ code, expiresAt: Date.now() + 10 * 60 * 1000 }));
    return { ok: true, email: user.email || '', devOtp: code };
  },

  async confirmPinRecovery(code: string, newPin: string) {
    if (!/^\d{4,6}$/.test(newPin)) throw new Error('New PIN must be 4 to 6 digits.');
    const raw = sessionStorage.getItem(PIN_RECOVERY_KEY);
    if (!raw) throw new Error('Request a recovery code first.');
    const parsed = JSON.parse(raw) as { code: string; expiresAt: number };
    if (Date.now() > parsed.expiresAt || parsed.code !== code.trim()) {
      throw new Error('Invalid or expired recovery code.');
    }
    sessionStorage.removeItem(PIN_RECOVERY_KEY);
    return this.setPin(newPin);
  },

  async createFolder(name: string, locked: boolean) {
    const clean = name.trim();
    if (!clean) throw new Error('Folder name is required.');
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { data: existing } = await sb.from('folders').select('sort_order').eq('user_id', user.id);
    const maxOrder = (existing || []).reduce((acc, r) => Math.max(acc, Number(r.sort_order || 0)), -1);
    const { error } = await sb.from('folders').insert({
      id: makeId('fld'),
      user_id: user.id,
      name: clean,
      locked,
      sort_order: maxOrder + 1
    });
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async reorderFolders(folderIds: string[]) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    await Promise.all(
      folderIds.map((id, idx) =>
        sb.from('folders').update({ sort_order: idx, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id)
      )
    );
    return buildWorkspace();
  },

  async updateFolder(folderId: string, patch: { name?: string; locked?: boolean }) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) update.name = patch.name.trim();
    if (patch.locked !== undefined) update.locked = patch.locked;
    const { error } = await sb.from('folders').update(update).eq('id', folderId).eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async deleteFolder(folderId: string) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const now = new Date().toISOString();
    const { error } = await sb.from('folders').update({ deleted_at: now, updated_at: now }).eq('id', folderId).eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async restoreFolder(folderId: string) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('folders')
      .update({ deleted_at: null, updated_at: new Date().toISOString() })
      .eq('id', folderId)
      .eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async permanentDeleteFolder(folderId: string) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { error } = await sb.from('folders').delete().eq('id', folderId).eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async createNote(payload: {
    folderId: string;
    parentId?: string | null;
    title?: string;
    blocks?: NoteBlock[];
    tags?: string[];
    pinned?: boolean;
  }) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    let level: 1 | 2 | 3 = 1;
    if (payload.parentId) {
      const { data: parent } = await sb
        .from('notes')
        .select('level')
        .eq('id', payload.parentId)
        .eq('user_id', user.id)
        .maybeSingle();
      const parentLevel = Number(parent?.level || 1);
      if (parentLevel >= 3) throw new Error('Maximum nesting depth of 3 levels reached.');
      level = (parentLevel + 1) as 2 | 3;
    }
    const noteId = makeId('note');
    const blocks = payload.blocks && payload.blocks.length > 0 ? payload.blocks : [{ id: makeId('b'), type: 'paragraph', text: '' }];
    const cleanTags = Array.isArray(payload.tags) ? Array.from(new Set(payload.tags.map((t) => t.trim()).filter(Boolean))) : [];
    const baseInsert: Record<string, unknown> = {
      id: noteId,
      user_id: user.id,
      folder_id: payload.folderId,
      parent_id: payload.parentId || null,
      level,
      title: (payload.title || 'Untitled Note').trim() || 'Untitled Note',
      pinned: Boolean(payload.pinned),
      blocks
    };
    if (tagsColumnSupported !== false) {
      const { error } = await sb.from('notes').insert({ ...baseInsert, tags: cleanTags });
      if (!error) {
        tagsColumnSupported = true;
      } else if (error.code === 'PGRST204' || /tags/i.test(error.message)) {
        tagsColumnSupported = false;
        const retry = await sb.from('notes').insert(baseInsert);
        if (retry.error) throw new Error(retry.error.message);
      } else {
        throw new Error(error.message);
      }
    } else {
      const { error } = await sb.from('notes').insert(baseInsert);
      if (error) throw new Error(error.message);
    }
    if (cleanTags.length > 0) {
      const tagsMap = readLocalMap<string[]>(LOCAL_TAGS_KEY);
      tagsMap[noteId] = cleanTags;
      writeLocalMap(LOCAL_TAGS_KEY, tagsMap);
    }
    const workspace = await buildWorkspace();
    return { noteId, workspace };
  },

  async importNotesBatch(items: BatchImportNote[]) {
    if (items.length === 0) {
      const workspace = await buildWorkspace();
      return { importedCount: 0, lastNoteId: null, workspace };
    }
    const user = await requireUser();
    const sb = getSupabaseClient();
    await ensureProfileAndSeed(
      user.id,
      user.email || '',
      (user.user_metadata?.full_name as string | undefined) || ''
    );

    const vaultUnlocked = Boolean(getVaultExpiresAt());
    const { data: existingFolders, error: fErr } = await sb
      .from('folders')
      .select('*')
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .order('sort_order', { ascending: true });
    if (fErr) throw new Error(fErr.message);

    const folderByKey = new Map<string, { id: string; locked: boolean }>();
    let maxSort = -1;
    for (const f of (existingFolders || []) as FolderRow[]) {
      folderByKey.set(f.name.trim().toLowerCase(), { id: f.id, locked: Boolean(f.locked) });
      maxSort = Math.max(maxSort, Number(f.sort_order || 0));
    }

    const neededNames = new Set<string>();
    neededNames.add('Quick Notes');
    for (const item of items) {
      const rawName = (item.folderName || '').trim();
      if (rawName) neededNames.add(rawName);
    }

    const foldersToInsert: Record<string, unknown>[] = [];
    for (const name of neededNames) {
      const key = name.toLowerCase();
      const found = folderByKey.get(key);
      // If a matching folder is PIN-locked while the vault is locked, create an unlocked import folder instead.
      if (!found) {
        maxSort += 1;
        const newId = makeId('fld');
        foldersToInsert.push({ id: newId, user_id: user.id, name, locked: false, sort_order: maxSort });
        folderByKey.set(key, { id: newId, locked: false });
      } else if (found.locked && !vaultUnlocked) {
        const altName = `${name} (Imported)`;
        const altKey = altName.toLowerCase();
        if (!folderByKey.has(altKey)) {
          maxSort += 1;
          const newId = makeId('fld');
          foldersToInsert.push({ id: newId, user_id: user.id, name: altName, locked: false, sort_order: maxSort });
          folderByKey.set(altKey, { id: newId, locked: false });
        }
        folderByKey.set(key, folderByKey.get(altKey)!);
      }
    }

    if (foldersToInsert.length > 0) {
      const { error: insFolderErr } = await sb.from('folders').insert(foldersToInsert);
      if (insFolderErr) throw new Error(insFolderErr.message);
    }

    const fallbackFolderId = folderByKey.get('quick notes')!.id;
    const tagsMap = readLocalMap<string[]>(LOCAL_TAGS_KEY);
    const preparedRows: { base: Record<string, unknown>; tags: string[] }[] = [];

    for (const item of items) {
      const noteId = makeId('note');
      const targetKey = (item.folderName || '').trim().toLowerCase();
      const folderId = (targetKey && folderByKey.get(targetKey)?.id) || fallbackFolderId;
      const cleanTags = Array.isArray(item.tags) ? Array.from(new Set(item.tags.map((t) => t.trim()).filter(Boolean))) : [];
      const blocks = item.blocks && item.blocks.length > 0 ? item.blocks : [{ id: makeId('b'), type: 'paragraph', text: '' }];
      const createdIso = item.createdAt ? new Date(item.createdAt).toISOString() : new Date().toISOString();
      const updatedIso = item.updatedAt ? new Date(item.updatedAt).toISOString() : createdIso;

      if (cleanTags.length > 0) {
        tagsMap[noteId] = cleanTags;
      }

      preparedRows.push({
        tags: cleanTags,
        base: {
          id: noteId,
          user_id: user.id,
          folder_id: folderId,
          parent_id: null,
          level: 1,
          title: (item.title || 'Untitled Note').trim() || 'Untitled Note',
          pinned: Boolean(item.pinned),
          cover_image: item.coverImage || null,
          blocks,
          created_at: createdIso,
          updated_at: updatedIso
        }
      });
    }

    let importedCount = 0;
    let lastNoteId: string | null = null;
    const chunkSize = 50;

    for (let i = 0; i < preparedRows.length; i += chunkSize) {
      const slice = preparedRows.slice(i, i + chunkSize);
      const makePayload = (includeTags: boolean) =>
        slice.map((r) => (includeTags ? { ...r.base, tags: r.tags } : r.base));

      let chunkErr: { code?: string; message: string } | null = null;
      if (tagsColumnSupported !== false) {
        const { error } = await sb.from('notes').insert(makePayload(true));
        if (!error) {
          tagsColumnSupported = true;
        } else if (error.code === 'PGRST204' || /tags/i.test(error.message)) {
          tagsColumnSupported = false;
          const retry = await sb.from('notes').insert(makePayload(false));
          chunkErr = retry.error;
        } else {
          chunkErr = error;
        }
      } else {
        const { error } = await sb.from('notes').insert(makePayload(false));
        chunkErr = error;
      }

      if (!chunkErr) {
        importedCount += slice.length;
        lastNoteId = String(slice[slice.length - 1].base.id);
      } else {
        // Isolate any malformed row so valid notes in the same batch still import.
        for (const r of slice) {
          const payload = tagsColumnSupported === true ? { ...r.base, tags: r.tags } : r.base;
          const single = await sb.from('notes').insert(payload);
          if (!single.error) {
            importedCount += 1;
            lastNoteId = String(r.base.id);
          }
        }
      }
    }

    writeLocalMap(LOCAL_TAGS_KEY, tagsMap);
    const workspace = await buildWorkspace();
    return { importedCount, lastNoteId, workspace };
  },

  async reorderNotes(noteIds: string[]) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const orderMap = readLocalMap<number>(LOCAL_ORDER_KEY);
    noteIds.forEach((id, idx) => {
      orderMap[id] = idx + 1;
    });
    writeLocalMap(LOCAL_ORDER_KEY, orderMap);
    await Promise.all(
      noteIds.map((id, idx) =>
        sb
          .from('notes')
          .update({ sort_order: idx + 1 })
          .eq('id', id)
          .eq('user_id', user.id)
          .then(() => undefined)
      )
    );
    return buildWorkspace();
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
    const user = await requireUser();
    const sb = getSupabaseClient();
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.title !== undefined) update.title = patch.title;
    if (patch.blocks !== undefined) update.blocks = patch.blocks;
    if (patch.folderId !== undefined) update.folder_id = patch.folderId;
    if (patch.locked !== undefined) update.locked = patch.locked;
    if (patch.pinned !== undefined) update.pinned = patch.pinned;
    if (patch.coverImage !== undefined) update.cover_image = patch.coverImage;
    if (patch.tags !== undefined) {
      const cleanTags = Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean)));
      update.tags = cleanTags;
      const tagsMap = readLocalMap<string[]>(LOCAL_TAGS_KEY);
      tagsMap[noteId] = cleanTags;
      writeLocalMap(LOCAL_TAGS_KEY, tagsMap);
    }
    let { error } = await sb.from('notes').update(update).eq('id', noteId).eq('user_id', user.id);
    if (error && (error.code === 'PGRST204' || /tags/i.test(error.message))) {
      const { tags: _ignored, ...fallbackUpdate } = update;
      ({ error } = await sb.from('notes').update(fallbackUpdate).eq('id', noteId).eq('user_id', user.id));
    }
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async deleteNote(noteId: string) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const now = new Date().toISOString();
    const { error } = await sb.from('notes').update({ deleted_at: now, updated_at: now }).eq('id', noteId).eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async restoreNote(noteId: string) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { error } = await sb
      .from('notes')
      .update({ deleted_at: null, updated_at: new Date().toISOString() })
      .eq('id', noteId)
      .eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async permanentDeleteNote(noteId: string) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { error } = await sb.from('notes').delete().eq('id', noteId).eq('user_id', user.id);
    if (error) throw new Error(error.message);
    return buildWorkspace();
  },

  async emptyTrash() {
    const user = await requireUser();
    const sb = getSupabaseClient();
    const { error: nErr } = await sb.from('notes').delete().eq('user_id', user.id).not('deleted_at', 'is', null);
    if (nErr) throw new Error(nErr.message);
    const { error: fErr } = await sb.from('folders').delete().eq('user_id', user.id).not('deleted_at', 'is', null);
    if (fErr) throw new Error(fErr.message);
    return buildWorkspace();
  },

  async syncOfflineEdits(edits: OfflineEdit[]) {
    const user = await requireUser();
    const sb = getSupabaseClient();
    let conflicts = 0;

    for (const edit of edits) {
      const { data: existing } = await sb
        .from('notes')
        .select('id, folder_id, parent_id, level, updated_at')
        .eq('id', edit.noteId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!existing) continue;
      const remoteUpdated = Date.parse(existing.updated_at as string) || 0;
      if (remoteUpdated > edit.baseUpdatedAt + 1000) {
        conflicts += 1;
        await sb.from('notes').insert({
          id: makeId('note'),
          user_id: user.id,
          folder_id: existing.folder_id,
          parent_id: existing.parent_id,
          level: existing.level,
          title: `${edit.title} (Conflict Copy)`,
          blocks: edit.blocks
        });
      } else {
        await sb
          .from('notes')
          .update({ title: edit.title, blocks: edit.blocks, updated_at: new Date().toISOString() })
          .eq('id', edit.noteId)
          .eq('user_id', user.id);
      }
    }

    const workspace = await buildWorkspace();
    return { conflicts, workspace };
  },

  async clipWebPage(url: string, folderId?: string) {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http and https URLs can be clipped.');
    }
    const ws = await buildWorkspace();
    const targetFolder =
      folderId ||
      ws.folders.find((f) => f.name.trim().toLowerCase() === 'quick notes' && (!f.locked || ws.vaultUnlocked))?.id ||
      ws.folders.find((f) => !f.locked || ws.vaultUnlocked)?.id ||
      ws.folders[0]?.id;
    if (!targetFolder) throw new Error('Create a folder first before clipping.');

    let title = `Clip: ${parsed.hostname.replace(/^www\./, '')}${parsed.pathname !== '/' ? ` ${parsed.pathname}` : ''}`;
    let coverImage: string | null = null;
    let blocks: NoteBlock[] = [
      { id: makeId('b'), type: 'callout', text: `Source: ${parsed.toString()}` },
      { id: makeId('b'), type: 'paragraph', text: 'Saved web reference.' }
    ];

    try {
      const resp = await fetch('/api/clip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: parsed.toString() })
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          title?: string;
          coverImage?: string | null;
          blocks?: NoteBlock[];
        };
        if (data.title) title = data.title;
        if (data.coverImage) coverImage = data.coverImage;
        if (Array.isArray(data.blocks) && data.blocks.length > 0) blocks = data.blocks;
      }
    } catch {}

    const created = await this.createNote({ folderId: targetFolder, title, blocks });
    if (coverImage) {
      const updatedWs = await this.updateNote(created.noteId, { coverImage });
      return { noteId: created.noteId, workspace: updatedWs };
    }
    return created;
  },

  async importSocialBookmarks(urls: string[]) {
    const valid = urls
      .map((u) => u.trim())
      .filter((u) => {
        try {
          const p = new URL(u);
          return p.protocol === 'http:' || p.protocol === 'https:';
        } catch {
          return false;
        }
      });
    if (valid.length === 0) throw new Error('Paste at least one valid Threads or X URL.');

    const batchItems: BatchImportNote[] = [];
    for (const rawUrl of valid.slice(0, 15)) {
      let title = `Social Bookmark (${new URL(rawUrl).hostname.replace(/^www\./, '')})`;
      let coverImage: string | null = null;
      let blocks: NoteBlock[] = [{ id: makeId('b'), type: 'callout', text: `Source: ${rawUrl}` }];
      try {
        const resp = await fetch('/api/clip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: rawUrl })
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            title?: string;
            coverImage?: string | null;
            blocks?: NoteBlock[];
          };
          if (data.title) title = data.title;
          if (data.coverImage) coverImage = data.coverImage;
          if (Array.isArray(data.blocks) && data.blocks.length > 0) blocks = data.blocks;
        }
      } catch {}
      batchItems.push({
        folderName: 'Bookmarks (X & Threads)',
        title,
        blocks,
        coverImage,
        tags: ['bookmark']
      });
    }

    const res = await this.importNotesBatch(batchItems);
    return { count: res.importedCount, noteId: res.lastNoteId, workspace: res.workspace };
  },

  async runAi(payload: { action: 'ask' | 'improve' | 'write'; prompt?: string; noteTitle: string; noteText: string }) {
    const { apiKey, model } = getGeminiSettings();
    if (apiKey) {
      return callGeminiDirect(apiKey, model, payload);
    }
    try {
      const sb = getSupabaseClient();
      const { data, error } = await sb.functions.invoke('pilah-ai', { body: { ...payload, model } });
      if (!error && data && typeof data.output === 'string') {
        return {
          provider: (data.provider || 'gemini') as 'gemini' | 'local',
          model: typeof data.model === 'string' ? data.model : model,
          output: data.output
        };
      }
    } catch {}
    return {
      provider: 'local' as const,
      model: undefined,
      output: localAiFallback(payload.action, payload.prompt || '', payload.noteTitle, payload.noteText)
    };
  }
};
