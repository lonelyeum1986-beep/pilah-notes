import type { NoteBlock, WorkspacePayload } from '@shared/schema';
import { hasSupabaseSession, isSupabaseConfigured, supabaseApi } from './supabaseApi';
import { deviceApi, hasDeviceSession } from './deviceApi';
import { callGeminiDirect, getGeminiSettings } from './geminiSettings';

export const isDeviceMode = import.meta.env.VITE_PILAH_MODE === 'device';
export const isSupabaseMode = !isDeviceMode && isSupabaseConfigured;

const TOKEN_KEY = 'pilah_session_token';
const CACHE_KEY = 'pilah_workspace_cache';
const QUEUE_KEY = 'pilah_offline_queue';

export interface OfflineEdit {
  noteId: string;
  title: string;
  blocks: NoteBlock[];
  baseUpdatedAt: number;
}

export interface BatchImportNote {
  folderName?: string;
  title: string;
  blocks: NoteBlock[];
  tags?: string[];
  pinned?: boolean;
  coverImage?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

export async function hasActiveSession(): Promise<boolean> {
  if (isDeviceMode) {
    return hasDeviceSession();
  }
  if (isSupabaseMode) {
    return hasSupabaseSession();
  }
  return Boolean(getStoredToken());
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function saveWorkspaceCache(workspace: WorkspacePayload): void {
  // Cache is refreshed on lock so unlocked blocks are stripped from localStorage.
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(workspace));
  } catch {
    localStorage.removeItem(CACHE_KEY);
  }
}

export function loadWorkspaceCache(): WorkspacePayload | null {
  const raw = localStorage.getItem(CACHE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as WorkspacePayload;
  } catch {
    return null;
  }
}

export function getOfflineQueue(): OfflineEdit[] {
  const raw = localStorage.getItem(QUEUE_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as OfflineEdit[];
  } catch {
    return [];
  }
}

export function enqueueOfflineEdit(edit: OfflineEdit): OfflineEdit[] {
  const queue = getOfflineQueue();
  const idx = queue.findIndex((item) => item.noteId === edit.noteId);
  if (idx >= 0) {
    queue[idx] = { ...edit, baseUpdatedAt: queue[idx].baseUpdatedAt };
  } else {
    queue.push(edit);
  }
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  return queue;
}

export function clearOfflineQueue(): void {
  localStorage.removeItem(QUEUE_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined)
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

const localApi = {
  getAuthConfig() {
    return request<{ googleClientId: string | null }>('/api/auth/config');
  },
  googleAuth(payload: { idToken?: string; devEmail?: string; devName?: string }) {
    return request<{ token: string; workspace: WorkspacePayload }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  register(email: string, password: string, pin?: string) {
    return request<{ token: string; workspace: WorkspacePayload }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, pin })
    });
  },
  login(email: string, password: string) {
    return request<{ token: string; workspace: WorkspacePayload }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
  },
  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  getWorkspace() {
    return request<WorkspacePayload>('/api/workspace');
  },
  updatePreferences(patch: { fontScale?: '0.88' | '1' | '1.2'; displayName?: string; avatarData?: string | null }) {
    return request<WorkspacePayload>('/api/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  },
  setPin(pin: string) {
    return request<WorkspacePayload>('/api/pin/set', {
      method: 'POST',
      body: JSON.stringify({ pin })
    });
  },
  verifyPin(pin: string) {
    return request<WorkspacePayload>('/api/pin/verify', {
      method: 'POST',
      body: JSON.stringify({ pin })
    });
  },
  lockVault() {
    return request<WorkspacePayload>('/api/pin/lock', { method: 'POST' });
  },
  requestPinRecovery() {
    return request<{ ok: boolean; email: string; devOtp: string }>('/api/pin/recover/request', {
      method: 'POST'
    });
  },
  confirmPinRecovery(code: string, newPin: string) {
    return request<WorkspacePayload>('/api/pin/recover/confirm', {
      method: 'POST',
      body: JSON.stringify({ code, newPin })
    });
  },
  createFolder(name: string, locked: boolean) {
    return request<WorkspacePayload>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name, locked })
    });
  },
  reorderFolders(folderIds: string[]) {
    return request<WorkspacePayload>('/api/folders/reorder', {
      method: 'POST',
      body: JSON.stringify({ folderIds })
    });
  },
  updateFolder(folderId: string, patch: { name?: string; locked?: boolean }) {
    return request<WorkspacePayload>(`/api/folders/${encodeURIComponent(folderId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  },
  deleteFolder(folderId: string) {
    return request<WorkspacePayload>(`/api/folders/${encodeURIComponent(folderId)}`, {
      method: 'DELETE'
    });
  },
  restoreFolder(folderId: string) {
    return request<WorkspacePayload>(`/api/folders/${encodeURIComponent(folderId)}/restore`, {
      method: 'POST'
    });
  },
  permanentDeleteFolder(folderId: string) {
    return request<WorkspacePayload>(`/api/folders/${encodeURIComponent(folderId)}/permanent`, {
      method: 'DELETE'
    });
  },
  createNote(payload: {
    folderId: string;
    parentId?: string | null;
    title?: string;
    blocks?: NoteBlock[];
    tags?: string[];
    pinned?: boolean;
  }) {
    return request<{ noteId: string; workspace: WorkspacePayload }>('/api/notes', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  importNotesBatch(items: BatchImportNote[]) {
    return request<{ importedCount: number; lastNoteId: string | null; workspace: WorkspacePayload }>('/api/notes/batch', {
      method: 'POST',
      body: JSON.stringify({ items })
    });
  },
  reorderNotes(noteIds: string[]) {
    return request<WorkspacePayload>('/api/notes/reorder', {
      method: 'POST',
      body: JSON.stringify({ noteIds })
    });
  },
  updateNote(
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
    return request<WorkspacePayload>(`/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
  },
  deleteNote(noteId: string) {
    return request<WorkspacePayload>(`/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'DELETE'
    });
  },
  restoreNote(noteId: string) {
    return request<WorkspacePayload>(`/api/notes/${encodeURIComponent(noteId)}/restore`, {
      method: 'POST'
    });
  },
  permanentDeleteNote(noteId: string) {
    return request<WorkspacePayload>(`/api/notes/${encodeURIComponent(noteId)}/permanent`, {
      method: 'DELETE'
    });
  },
  emptyTrash() {
    return request<WorkspacePayload>('/api/trash', {
      method: 'DELETE'
    });
  },
  syncOfflineEdits(edits: OfflineEdit[]) {
    return request<{ conflicts: number; workspace: WorkspacePayload }>('/api/sync', {
      method: 'POST',
      body: JSON.stringify({ edits })
    });
  },
  clipWebPage(url: string, folderId?: string) {
    return request<{ noteId: string; workspace: WorkspacePayload }>('/api/clip', {
      method: 'POST',
      body: JSON.stringify({ url, folderId })
    });
  },
  importSocialBookmarks(urls: string[]) {
    return request<{ count: number; noteId: string | null; workspace: WorkspacePayload }>('/api/bookmarks/import', {
      method: 'POST',
      body: JSON.stringify({ urls })
    });
  },
  async runAi(payload: { action: 'ask' | 'improve' | 'write'; prompt?: string; noteTitle: string; noteText: string }) {
    const { apiKey, model } = getGeminiSettings();
    if (apiKey) {
      return callGeminiDirect(apiKey, model, payload);
    }
    return request<{ provider: 'gemini' | 'local'; model?: string; output: string }>('/api/ai', {
      method: 'POST',
      body: JSON.stringify({ ...payload, model })
    });
  }
};

export const api = isDeviceMode ? deviceApi : isSupabaseMode ? supabaseApi : localApi;
