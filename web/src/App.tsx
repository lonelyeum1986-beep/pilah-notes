import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildStarterTemplate,
  MAX_NESTING_LEVEL,
  type FolderRecord,
  type NoteBlock,
  type StarterTemplateKey,
  type WorkspacePayload
} from '@shared/schema';
import {
  api,
  type BatchImportNote,
  clearOfflineQueue,
  enqueueOfflineEdit,
  getOfflineQueue,
  hasActiveSession,
  loadWorkspaceCache,
  saveWorkspaceCache,
  setStoredToken
} from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { BrandLogo } from './components/BrandLogo';
import { Sidebar } from './components/Sidebar';
import { BlockEditor } from './components/BlockEditor';
import { PinDialog } from './components/PinDialog';
import { NewFolderDialog } from './components/NewFolderDialog';
import { WalkthroughDialog } from './components/WalkthroughDialog';
import { SettingsView } from './components/SettingsView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { FolderOverview } from './components/FolderOverview';
import { AiPanel } from './components/AiPanel';
import { HomeView } from './components/HomeView';
import {
  downloadTextFile,
  isGoogleKeepNote,
  noteToMarkdown,
  parseGoogleKeepNote,
  parseMarkdownToNote
} from './lib/portability';

export function App() {
  const [theme, setTheme] = useState<'paper' | 'ink'>(() => {
    try {
      const saved = localStorage.getItem('pilah_theme');
      if (saved === 'ink' || saved === 'paper') return saved;
    } catch {}
    return 'paper';
  });
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [pendingCount, setPendingCount] = useState(() => getOfflineQueue().length);
  const [toast, setToast] = useState('');
  const [autoLockLabel, setAutoLockLabel] = useState('5:00');
  const [pinDialog, setPinDialog] = useState<{ open: boolean; mode: 'verify' | 'setup' | 'change'; title: string; startInRecovery?: boolean }>({
    open: false,
    mode: 'verify',
    title: 'Enter your PIN',
    startInRecovery: false
  });
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [activeView, setActiveView] = useState<'home' | 'note' | 'folder' | 'trash' | 'settings'>('home');
  const [activeFolderViewId, setActiveFolderViewId] = useState<string | null>(null);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);
  const [undoHistory, setUndoHistory] = useState<Record<string, { title: string; blocks: NoteBlock[] }[]>>({});

  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastSnapshotAtRef = useRef<number>(0);
  const noteRevisionRef = useRef<Record<string, number>>({});
  const navInitializedRef = useRef(false);
  const navFromPopRef = useRef(false);
  const edgeSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const navUiRef = useRef({
    mobileDrawerOpen: false,
    hasModal: false,
    activeView: 'home' as 'home' | 'note' | 'folder' | 'trash' | 'settings',
    activeFolderViewId: null as string | null,
    activeNoteId: null as string | null
  });

  navUiRef.current = {
    mobileDrawerOpen,
    hasModal: Boolean(confirmState?.open || pinDialog.open || newFolderOpen || walkthroughOpen),
    activeView,
    activeFolderViewId,
    activeNoteId
  };

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.PilahNative?.setDarkTheme?.(theme === 'ink');
    try {
      localStorage.setItem('pilah_theme', theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMobileDrawerOpen(false);
      }
    }
    const desktopMq = window.matchMedia('(min-width: 961px)');
    function onMediaChange(e: MediaQueryListEvent) {
      if (e.matches) setMobileDrawerOpen(false);
    }
    if (desktopMq.matches) {
      setMobileDrawerOpen(false);
      return;
    }
    window.addEventListener('keydown', onKeyDown);
    desktopMq.addEventListener('change', onMediaChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      desktopMq.removeEventListener('change', onMediaChange);
    };
  }, [mobileDrawerOpen]);

  // Keep browser history in sync with in-app views so mobile Back swipe and Backspace navigate back instead of exiting the PWA.
  useEffect(() => {
    if (!workspace) return;
    const payload = {
      pilahNav: true,
      view: activeView,
      folderId: activeFolderViewId,
      noteId: activeNoteId
    };
    if (!navInitializedRef.current) {
      navInitializedRef.current = true;
      window.history.replaceState(payload, '');
      return;
    }
    if (navFromPopRef.current) {
      navFromPopRef.current = false;
      return;
    }
    const cur = window.history.state as typeof payload | null;
    if (
      cur?.pilahNav &&
      cur.view === payload.view &&
      cur.folderId === payload.folderId &&
      cur.noteId === payload.noteId
    ) {
      return;
    }
    window.history.pushState(payload, '');
  }, [workspace, activeView, activeFolderViewId, activeNoteId]);

  useEffect(() => {
    function onPopState(e: PopStateEvent) {
      const ui = navUiRef.current;
      const currentPayload = {
        pilahNav: true,
        view: ui.activeView,
        folderId: ui.activeFolderViewId,
        noteId: ui.activeNoteId
      };
      if (ui.mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        window.history.pushState(currentPayload, '');
        return;
      }
      if (ui.hasModal) {
        setConfirmState(null);
        setPinDialog((p) => ({ ...p, open: false, startInRecovery: false }));
        setNewFolderOpen(false);
        setWalkthroughOpen(false);
        window.history.pushState(currentPayload, '');
        return;
      }
      const state = e.state as {
        pilahNav?: boolean;
        view?: 'home' | 'note' | 'folder' | 'trash' | 'settings';
        folderId?: string | null;
        noteId?: string | null;
      } | null;
      if (state?.pilahNav && state.view) {
        navFromPopRef.current = true;
        setActiveView(state.view);
        setActiveFolderViewId(state.folderId ?? null);
        if (state.noteId) setActiveNoteId(state.noteId);
        return;
      }
      if (ui.activeView !== 'home') {
        navFromPopRef.current = true;
        setActiveView('home');
        window.history.pushState({ pilahNav: true, view: 'home', folderId: null, noteId: null }, '');
      }
    }

    function onBackspaceNav(e: KeyboardEvent) {
      if (e.key !== 'Backspace' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const ui = navUiRef.current;
      if (ui.mobileDrawerOpen || ui.hasModal || ui.activeView !== 'home') {
        e.preventDefault();
        window.history.back();
      }
    }

    function onEdgeTouchStart(e: TouchEvent) {
      const t = e.touches[0];
      if (!t || t.clientX > 28) {
        edgeSwipeStartRef.current = null;
        return;
      }
      edgeSwipeStartRef.current = { x: t.clientX, y: t.clientY };
    }

    function onEdgeTouchEnd(e: TouchEvent) {
      const start = edgeSwipeStartRef.current;
      edgeSwipeStartRef.current = null;
      if (!start) return;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - start.x;
      const dy = Math.abs(t.clientY - start.y);
      const ui = navUiRef.current;
      if (dx > 72 && dy < 48 && !ui.mobileDrawerOpen && !ui.hasModal && ui.activeView !== 'home') {
        window.history.back();
      }
    }

    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onBackspaceNav);
    window.addEventListener('touchstart', onEdgeTouchStart, { passive: true });
    window.addEventListener('touchend', onEdgeTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onBackspaceNav);
      window.removeEventListener('touchstart', onEdgeTouchStart);
      window.removeEventListener('touchend', onEdgeTouchEnd);
    };
  }, []);

  useEffect(() => {
    if (workspace?.user.fontScale) {
      document.documentElement.style.setProperty('--editor-scale', workspace.user.fontScale);
    }
  }, [workspace?.user.fontScale]);

  const applyWorkspace = useCallback((ws: WorkspacePayload, preferredNoteId?: string) => {
    setWorkspace(ws);
    saveWorkspaceCache(ws);
    setActiveNoteId((prev) => {
      if (preferredNoteId && ws.notes.some((n) => n.id === preferredNoteId)) return preferredNoteId;
      if (prev && ws.notes.some((n) => n.id === prev)) return prev;
      return ws.notes[0]?.id ?? null;
    });
  }, []);

  const bootstrap = useCallback(async () => {
    const withTimeout = <T,>(promise: Promise<T>, ms: number, msg: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(msg)), ms);
        promise.then(
          (val) => {
            window.clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          }
        );
      });

    const cached = loadWorkspaceCache();
    let showedCache = false;
    setLoadError('');

    try {
      const active = await withTimeout(hasActiveSession(), 6000, 'Session check timed out.');
      if (!active) {
        setLoading(false);
        return;
      }

      // Render cached workspace immediately while syncing fresh notes in the background.
      if (cached) {
        setWorkspace(cached);
        setActiveNoteId((prev) => prev || cached.notes[0]?.id || null);
        setLoading(false);
        showedCache = true;
      } else {
        setLoading(true);
      }

      const ws = await withTimeout(api.getWorkspace(), 12000, 'Workspace request timed out.');
      applyWorkspace(ws);
      setOfflineMode(false);
    } catch (err) {
      if (cached) {
        if (!showedCache) {
          setWorkspace(cached);
          setActiveNoteId(cached.notes[0]?.id ?? null);
        }
        setOfflineMode(true);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Unable to reach pilah API.');
      }
    } finally {
      setLoading(false);
    }
  }, [applyWorkspace]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Support browser bookmarklet clipping via /?clip=<url>.
  useEffect(() => {
    if (!workspace || offlineMode) return;
    const params = new URLSearchParams(window.location.search);
    const clipParam = params.get('clip');
    if (!clipParam) return;
    window.history.replaceState({}, '', window.location.pathname);
    void api
      .clipWebPage(clipParam)
      .then((res) => {
        applyWorkspace(res.workspace, res.noteId);
        setActiveView('note');
        showToast('Saved web page to pilah.');
      })
      .catch((err) => showToast(err instanceof Error ? err.message : 'Could not clip web page.'));
  }, [workspace, offlineMode, applyWorkspace, showToast]);

  // Reflect the server's 5-minute auto-lock expiration in the sidebar footer.
  useEffect(() => {
    if (!workspace?.vaultUnlocked || !workspace.vaultExpiresAt) return;
    const id = window.setInterval(() => {
      const remaining = Math.max(0, Math.floor((workspace.vaultExpiresAt! - Date.now()) / 1000));
      const m = Math.floor(remaining / 60);
      const s = String(remaining % 60).padStart(2, '0');
      setAutoLockLabel(`${m}:${s}`);
      if (remaining === 0) {
        void api.lockVault().then((ws) => {
          applyWorkspace(ws);
          showToast('Vault auto-locked after 5 minutes of inactivity.');
        });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [workspace?.vaultUnlocked, workspace?.vaultExpiresAt, applyWorkspace, showToast]);

  async function handleToggleOffline() {
    if (!offlineMode) {
      setOfflineMode(true);
      showToast('Offline mode enabled. Edits are saved to local cache.');
      return;
    }
    const queued = getOfflineQueue();
    try {
      if (queued.length > 0) {
        const res = await api.syncOfflineEdits(queued);
        clearOfflineQueue();
        setPendingCount(0);
        applyWorkspace(res.workspace);
        showToast(
          res.conflicts > 0
            ? `Synced with ${res.conflicts} conflict copy preserved.`
            : `Synced ${queued.length} offline edit(s).`
        );
      } else {
        const ws = await api.getWorkspace();
        applyWorkspace(ws);
        showToast('Back online and synced.');
      }
      setOfflineMode(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync failed; staying offline.');
    }
  }

  function persistNoteChange(
    noteId: string,
    title: string,
    blocks: NoteBlock[],
    baseUpdatedAt: number,
    recordUndo: boolean
  ) {
    if (!workspace) return;
    const current = workspace.notes.find((n) => n.id === noteId);

    if (recordUndo && current) {
      const now = Date.now();
      const structuralChange = current.blocks.length !== blocks.length ||
        current.blocks.some((b, i) => b.id !== blocks[i]?.id || b.checked !== blocks[i]?.checked);
      // Group rapid typing into ~1s undo checkpoints while recording structural edits immediately.
      if (structuralChange || now - lastSnapshotAtRef.current > 1000) {
        lastSnapshotAtRef.current = now;
        const snapshot = {
          title: current.title,
          blocks: structuredClone(current.blocks)
        };
        setUndoHistory((prev) => {
          const stack = prev[noteId] || [];
          return { ...prev, [noteId]: [...stack.slice(-39), snapshot] };
        });
      }
    }

    const nextRev = (noteRevisionRef.current[noteId] || 0) + 1;
    noteRevisionRef.current[noteId] = nextRev;

    const optimistic: WorkspacePayload = {
      ...workspace,
      notes: workspace.notes.map((n) => (n.id === noteId ? { ...n, title, blocks, updatedAt: Date.now() } : n))
    };
    setWorkspace(optimistic);
    saveWorkspaceCache(optimistic);

    if (offlineMode) {
      const q = enqueueOfflineEdit({ noteId, title, blocks, baseUpdatedAt });
      setPendingCount(q.length);
      return;
    }

    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void api
        .updateNote(noteId, { title, blocks })
        .then((ws) => {
          // Ignore stale server payloads if the user typed more characters while the request was in flight.
          if (noteRevisionRef.current[noteId] !== nextRev) {
            return;
          }
          setWorkspace((prev) => {
            if (!prev || noteRevisionRef.current[noteId] !== nextRev) return prev;
            const localNote = prev.notes.find((n) => n.id === noteId);
            const merged: WorkspacePayload = {
              ...ws,
              notes: ws.notes.map((n) =>
                n.id === noteId && localNote ? { ...n, title: localNote.title, blocks: localNote.blocks } : n
              )
            };
            saveWorkspaceCache(merged);
            return merged;
          });
        })
        .catch(() => {
          const q = enqueueOfflineEdit({ noteId, title, blocks, baseUpdatedAt });
          setPendingCount(q.length);
          setOfflineMode(true);
          showToast('Connection lost. Saved edit to offline queue.');
        });
    }, 600);
  }

  function handleUndoNote() {
    if (!workspace || !activeNoteId) return;
    const stack = undoHistory[activeNoteId];
    if (!stack || stack.length === 0) return;
    const previous = stack[stack.length - 1];
    const current = workspace.notes.find((n) => n.id === activeNoteId);
    if (!current) return;

    setUndoHistory((prev) => ({ ...prev, [activeNoteId]: stack.slice(0, -1) }));
    lastSnapshotAtRef.current = 0;
    persistNoteChange(activeNoteId, previous.title, previous.blocks, current.updatedAt, false);
    showToast('Undid last change.');
  }

  async function handleCreateNote(folderId: string, parentId: string | null = null) {
    try {
      const res = await api.createNote({
        folderId,
        parentId,
        title: parentId ? 'New Sub-page' : 'Untitled Note'
      });
      applyWorkspace(res.workspace, res.noteId);
      showToast(parentId ? 'Created nested sub-page.' : 'Created new note.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create note.');
    }
  }

  async function handleCreateTemplate(kind: StarterTemplateKey) {
    if (!workspace) return;
    const openFolder = workspace.folders.find((f) => !f.locked || workspace.vaultUnlocked) || workspace.folders[0];
    if (!openFolder) return;
    const tpl = buildStarterTemplate(kind, (p) => `${p}-${Math.random().toString(36).slice(2, 8)}`);
    try {
      const res = await api.createNote({
        folderId: openFolder.id,
        title: tpl.title,
        blocks: tpl.blocks
      });
      applyWorkspace(res.workspace, res.noteId);
      setMobileDrawerOpen(false);
      showToast(`Created "${tpl.title}" in ${openFolder.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create template note.');
    }
  }

  async function handleToggleFolderLock(folder: FolderRecord) {
    if (!workspace) return;
    if (!workspace.user.hasPin) {
      setPinDialog({ open: true, mode: 'setup', title: 'Set a 4-to-6 Digit PIN' });
      return;
    }
    if (folder.locked && !workspace.vaultUnlocked) {
      setPinDialog({ open: true, mode: 'verify', title: `Unlock "${folder.name}"` });
      return;
    }
    try {
      const ws = await api.updateFolder(folder.id, { locked: !folder.locked });
      applyWorkspace(ws);
      showToast(folder.locked ? `Removed PIN lock on "${folder.name}".` : `Locked "${folder.name}" with PIN.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update folder lock.');
    }
  }

  async function handleRenameFolder(folder: FolderRecord, nextName: string) {
    try {
      const ws = await api.updateFolder(folder.id, { name: nextName });
      applyWorkspace(ws);
      showToast(`Renamed folder to "${nextName}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not rename folder.');
    }
  }

  async function handleDeleteFolder(folder: FolderRecord) {
    if (!workspace) return;
    if (workspace.folders.length <= 1) {
      showToast('Keep at least one folder in your workspace.');
      return;
    }
    if (folder.locked && !workspace.vaultUnlocked) {
      setPinDialog({ open: true, mode: 'verify', title: `Unlock "${folder.name}" to delete` });
      return;
    }
    setConfirmState({
      open: true,
      title: `Delete folder "${folder.name}"?`,
      message: 'This folder and its notes will move to Trash. You can restore them later from Trash.',
      confirmLabel: 'Move to Trash',
      danger: true,
      onConfirm: () => {
        setConfirmState(null);
        void api
          .deleteFolder(folder.id)
          .then((ws) => {
            applyWorkspace(ws);
            showToast(`Moved folder "${folder.name}" to Trash.`);
          })
          .catch((err) => showToast(err instanceof Error ? err.message : 'Could not delete folder.'));
      }
    });
  }

  async function handleQuickNewNote() {
    if (!workspace) return;

    if (activeView === 'folder' && activeFolderViewId) {
      const openedFolder = workspace.folders.find((f) => f.id === activeFolderViewId);
      if (openedFolder) {
        if (openedFolder.locked && !workspace.vaultUnlocked) {
          setPinDialog({ open: true, mode: 'verify', title: `Unlock "${openedFolder.name}"` });
          return;
        }
        setActiveView('note');
        await handleCreateNote(openedFolder.id, null);
        return;
      }
    }

    let quickFolder = workspace.folders.find((f) => f.name.trim().toLowerCase() === 'quick notes');
    if (!quickFolder) {
      try {
        const wsWithQuick = await api.createFolder('Quick Notes', false);
        applyWorkspace(wsWithQuick);
        quickFolder = wsWithQuick.folders.find((f) => f.name.trim().toLowerCase() === 'quick notes');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not create Quick Notes folder.');
        return;
      }
    }
    if (!quickFolder) return;
    if (quickFolder.locked && !workspace.vaultUnlocked) {
      setPinDialog({ open: true, mode: 'verify', title: `Unlock "${quickFolder.name}"` });
      return;
    }

    setActiveView('note');
    await handleCreateNote(quickFolder.id, null);
  }

  async function handleFontScale(scale: '0.88' | '1' | '1.2') {
    if (!workspace) return;
    setWorkspace({ ...workspace, user: { ...workspace.user, fontScale: scale } });
    try {
      const ws = await api.updatePreferences({ fontScale: scale });
      applyWorkspace(ws);
    } catch {
      // Keep local preference active even while offline.
    }
  }

  async function handleSaveProfile(patch: { displayName?: string; avatarData?: string | null }) {
    try {
      const ws = await api.updatePreferences(patch);
      applyWorkspace(ws);
      showToast('Profile updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update profile.');
    }
  }

  async function handleChangeCover(noteId: string, coverImage: string | null) {
    try {
      const ws = await api.updateNote(noteId, { coverImage });
      applyWorkspace(ws, noteId);
      showToast(coverImage ? 'Cover image updated.' : 'Cover image removed.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update cover.');
    }
  }

  async function handleChangeTags(noteId: string, tags: string[]) {
    if (!workspace) return;
    setWorkspace({
      ...workspace,
      notes: workspace.notes.map((n) => (n.id === noteId ? { ...n, tags } : n))
    });
    try {
      const ws = await api.updateNote(noteId, { tags });
      applyWorkspace(ws, noteId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update tags.');
    }
  }

  async function handleReorderNotes(noteIds: string[]) {
    if (!workspace) return;
    const rank = new Map(noteIds.map((id, i) => [id, i + 1]));
    setWorkspace({
      ...workspace,
      notes: [...workspace.notes]
        .map((n) => (rank.has(n.id) ? { ...n, sortOrder: rank.get(n.id)! } : n))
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
        })
    });
    try {
      const ws = await api.reorderNotes(noteIds);
      applyWorkspace(ws);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reorder notes.');
    }
  }

  async function handleReorderFolders(folderIds: string[]) {
    if (!workspace) return;
    const byId = new Map(workspace.folders.map((f) => [f.id, f]));
    const reordered = folderIds.map((id, i) => ({ ...byId.get(id)!, sortOrder: i + 1 })).filter(Boolean);
    setWorkspace({ ...workspace, folders: reordered });
    try {
      const ws = await api.reorderFolders(folderIds);
      applyWorkspace(ws);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reorder folders.');
    }
  }

  function handleRequestDeleteNote(note: WorkspacePayload['notes'][number]) {
    if (!workspace || offlineMode) return;
    const noteFolder = workspace.folders.find((f) => f.id === note.folderId);
    const isProtected = Boolean(note.redacted || ((note.locked || noteFolder?.locked) && !workspace.vaultUnlocked));
    if (isProtected) {
      setPinDialog({
        open: true,
        mode: workspace.user.hasPin ? 'verify' : 'setup',
        title: `Unlock "${note.redacted ? 'Locked note' : note.title || 'Untitled note'}" to delete`
      });
      return;
    }
    setConfirmState({
      open: true,
      title: `Delete "${note.title || 'Untitled note'}"?`,
      message: 'This note will move to Trash so you can restore it later if needed.',
      confirmLabel: 'Move to Trash',
      danger: true,
      onConfirm: () => {
        const parentFolderId = note.folderId;
        const deletingActiveNote = activeView === 'note' && activeNoteId === note.id;
        setConfirmState(null);
        void api.deleteNote(note.id).then((ws) => {
          applyWorkspace(ws);
          if (deletingActiveNote) {
            setActiveFolderViewId(parentFolderId);
            setActiveView('folder');
          }
          showToast('Moved note to Trash.');
        });
      }
    });
  }

  async function handleMoveNoteToFolder(noteId: string, targetFolderId: string) {
    if (!workspace) return;
    const note = workspace.notes.find((n) => n.id === noteId);
    if (!note || note.folderId === targetFolderId) return;
    const targetFolder = workspace.folders.find((f) => f.id === targetFolderId);
    if (targetFolder?.locked && !workspace.vaultUnlocked) {
      setPinDialog({ open: true, mode: 'verify', title: `Unlock "${targetFolder.name}"` });
      return;
    }

    const previous = workspace;
    const optimistic: WorkspacePayload = {
      ...workspace,
      notes: workspace.notes.map((n) =>
        n.id === noteId ? { ...n, folderId: targetFolderId, parentId: null, level: 1 } : n
      )
    };
    setWorkspace(optimistic);
    saveWorkspaceCache(optimistic);

    try {
      const ws = await api.updateNote(noteId, { folderId: targetFolderId });
      applyWorkspace(ws, noteId);
      const folder = ws.folders.find((f) => f.id === targetFolderId);
      showToast(`Moved note to "${folder?.name || 'folder'}".`);
    } catch (err) {
      setWorkspace(previous);
      saveWorkspaceCache(previous);
      showToast(err instanceof Error ? err.message : 'Could not move note.');
    }
  }

  async function handleImportFiles(files: FileList) {
    if (!workspace) return;

    const batch: BatchImportNote[] = [];
    let skippedTrashed = 0;
    let skippedInvalid = 0;

    for (const file of Array.from(files)) {
      let text = '';
      try {
        text = (await file.text()).replace(/^\uFEFF/, '');
      } catch {
        skippedInvalid += 1;
        continue;
      }

      if (file.name.toLowerCase().endsWith('.json')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          skippedInvalid += 1;
          continue;
        }

        const obj = parsed as Record<string, unknown>;
        const list = Array.isArray(parsed) ? parsed : Array.isArray(obj?.notes) ? obj.notes : [parsed];
        for (const item of list) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;

          if (isGoogleKeepNote(item)) {
            const keep = parseGoogleKeepNote(item, file.name);
            if (keep.trashed) {
              skippedTrashed += 1;
              continue;
            }
            batch.push({
              folderName: keep.labels[0] || 'Quick Notes',
              title: keep.title,
              blocks: keep.blocks,
              tags: keep.labels,
              pinned: keep.pinned,
              createdAt: keep.createdAt,
              updatedAt: keep.updatedAt
            });
            continue;
          }

          const rec = item as Record<string, unknown>;
          if (!('title' in rec || 'blocks' in rec || 'content' in rec || 'body' in rec)) {
            skippedInvalid += 1;
            continue;
          }
          const title = String(rec.title || file.name.replace(/\.json$/i, '')).trim() || 'Imported Note';
          const blocks = Array.isArray(rec.blocks)
            ? (rec.blocks as NoteBlock[])
            : parseMarkdownToNote(String(rec.content || rec.body || ''), title).blocks;
          const tags = Array.isArray(rec.tags) ? rec.tags.map(String) : [];
          batch.push({
            folderName: typeof rec.folderName === 'string' ? rec.folderName : 'Quick Notes',
            title,
            blocks,
            tags,
            pinned: Boolean(rec.pinned)
          });
        }
      } else {
        const parsed = parseMarkdownToNote(text, file.name);
        batch.push({
          folderName: 'Quick Notes',
          title: parsed.title,
          blocks: parsed.blocks
        });
      }
    }

    if (batch.length === 0) {
      if (skippedTrashed > 0) {
        showToast(`Skipped ${skippedTrashed} trashed Google Keep note(s).`);
      } else {
        showToast('No valid notes found in the selected file(s).');
      }
      return;
    }

    showToast(`Importing ${batch.length} note(s)...`);
    try {
      const res = await api.importNotesBatch(batch);
      applyWorkspace(res.workspace, res.lastNoteId || undefined);
      if (res.lastNoteId) setActiveNoteId(res.lastNoteId);
      setActiveView('note');

      const extras: string[] = [];
      if (skippedTrashed > 0) extras.push(`${skippedTrashed} trashed skipped`);
      if (skippedInvalid > 0) extras.push(`${skippedInvalid} non-note file(s) ignored`);
      showToast(
        extras.length > 0
          ? `Imported ${res.importedCount} note(s) (${extras.join(', ')}).`
          : `Imported ${res.importedCount} note(s).`
      );
    } catch (err) {
      showToast(err instanceof Error ? `Import failed: ${err.message}` : 'Import failed.');
    }
  }

  function handleExportActiveMarkdown() {
    if (!workspace || !activeNote || activeNote.redacted) {
      showToast('Select an unlocked note first to export as Markdown.');
      return;
    }
    const slug = (activeNote.title || 'pilah-note').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    downloadTextFile(`${slug || 'pilah-note'}.md`, noteToMarkdown(activeNote), 'text/markdown;charset=utf-8');
    showToast('Exported active note as Markdown.');
  }

  function handleExportWorkspaceJson() {
    if (!workspace) return;
    const exportable = workspace.notes.filter((n) => !n.redacted);
    const payload = {
      exportedAt: new Date().toISOString(),
      source: 'pilah',
      folders: workspace.folders,
      notes: exportable
    };
    downloadTextFile('pilah-notes-backup.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    showToast(`Exported ${exportable.length} unlocked note(s) as JSON.`);
  }

  async function handleClipWebUrl(url: string) {
    try {
      const res = await api.clipWebPage(url);
      applyWorkspace(res.workspace, res.noteId);
      setActiveView('note');
      showToast('Saved web page as a note.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save web page.');
    }
  }

  async function handleImportSocialBookmarks(urls: string[]) {
    try {
      const res = await api.importSocialBookmarks(urls);
      applyWorkspace(res.workspace, res.noteId || undefined);
      setActiveView('note');
      showToast(`Synced ${res.count} bookmark(s) into Bookmarks (X & Threads).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not sync bookmarks.');
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Clear local session regardless of server reachability.
    }
    setStoredToken(null);
    clearOfflineQueue();
    setWorkspace(null);
  }

  if (loading) {
    return (
      <main id="main-content" style={{ padding: 40 }} role="status" aria-live="polite">
        <div className="state-panel">
          <h2>Loading your pilah workspace</h2>
          <p>Checking session and syncing your notes.</p>
        </div>
      </main>
    );
  }

  if (loadError && !workspace) {
    return (
      <main id="main-content" style={{ padding: 40 }} role="alert">
        <div className="state-panel is-error">
          <h2>Could not open your workspace</h2>
          <p>{loadError}</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            <button type="button" className="btn btn-primary" onClick={() => void bootstrap()}>
              Retry Connection
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void handleLogout()}>
              Sign In Again
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!workspace) {
    return (
      <AuthScreen
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'ink' ? 'paper' : 'ink'))}
        onAuthenticated={(ws) => {
          applyWorkspace(ws);
          showToast(`Signed in as ${ws.user.email}.`);
        }}
      />
    );
  }

  const activeNote = workspace.notes.find((n) => n.id === activeNoteId) || null;
  const activeFolder = activeNote ? workspace.folders.find((f) => f.id === activeNote.folderId) : null;
  const isLockedView = Boolean(
    activeNote && (activeNote.redacted || ((activeNote.locked || activeFolder?.locked) && !workspace.vaultUnlocked))
  );

  return (
    <div className="app-frame">
      <a href="#main-content" className="skip-link">Skip to main content</a>

      <header className="app-header">
        <div className="app-header-left">
          <button
            type="button"
            className="icon-btn mobile-only"
            aria-expanded={mobileDrawerOpen}
            aria-label="Open folders"
            title="Folders"
            onClick={() => setMobileDrawerOpen(true)}
          >
            <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M3.5 7.5h13M3.5 12.5h9" />
            </svg>
          </button>
          <button
            type="button"
            className="logo-home-btn"
            aria-label="Go to Home"
            title="Home"
            onClick={() => setActiveView('home')}
          >
            <BrandLogo />
          </button>
        </div>

        <div className="app-header-right">
          {offlineMode && (
            <button
              type="button"
              className="icon-btn"
              data-offline="true"
              aria-label={`Offline mode, ${pendingCount} queued edits. Click to reconnect.`}
              title={`Offline (${pendingCount} queued)`}
              onClick={() => void handleToggleOffline()}
            >
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M3 3l14 14M6.5 14.5h8.2a3.3 3.3 0 0 0 .5-6.5M5.2 8.2A4.5 4.5 0 0 0 6.5 14.5" />
              </svg>
              {pendingCount > 0 && <span>{pendingCount}</span>}
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            aria-pressed={theme === 'ink'}
            aria-label={theme === 'ink' ? 'Switch to Stone Paper theme' : 'Switch to Charcoal theme'}
            title={theme === 'ink' ? 'Switch to Stone Paper theme' : 'Switch to Charcoal theme'}
            onClick={() => setTheme((t) => (t === 'ink' ? 'paper' : 'ink'))}
          >
            {theme === 'ink' ? (
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <circle cx="10" cy="10" r="3.4" />
                <path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M15.3 4.7l-1.6 1.6M6.3 13.7l-1.6 1.6" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M15.8 11.9A6.5 6.5 0 0 1 8.1 4.2a6.5 6.5 0 1 0 7.7 7.7Z" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="icon-btn"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => void handleLogout()}
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M8 4H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 16h3" />
              <path d="M12.5 6.5 16 10l-3.5 3.5M16 10H8" />
            </svg>
          </button>

          <button
            type="button"
            className="header-avatar-btn"
            aria-label="Open profile and settings"
            title={workspace.user.displayName || workspace.user.email}
            onClick={() => setActiveView('settings')}
          >
            {workspace.user.avatarData ? (
              <img src={workspace.user.avatarData} alt="" width={36} height={36} />
            ) : (
              <span>
                {(workspace.user.displayName || workspace.user.email || 'U')
                  .trim()
                  .slice(0, 2)
                  .toUpperCase()}
              </span>
            )}
          </button>
        </div>
      </header>

      <div className="drawer-backdrop" data-open={String(mobileDrawerOpen)} onClick={() => setMobileDrawerOpen(false)} />

      <div className="workspace-body" data-collapsed={String(collapsed)}>
        <Sidebar
          folders={workspace.folders}
          notes={workspace.notes}
          trashedCount={(workspace.trashedFolders?.length ?? 0) + (workspace.trashedNotes?.length ?? 0)}
          activeView={activeView}
          activeFolderId={activeFolderViewId}
          activeNoteId={activeView === 'note' ? activeNote?.id ?? null : null}
          vaultUnlocked={workspace.vaultUnlocked}
          searchQuery={searchQuery}
          collapsed={collapsed}
          mobileOpen={mobileDrawerOpen}
          onSearchChange={setSearchQuery}
          onToggleCollapse={() => setCollapsed((c) => !c)}
          onCloseMobile={() => setMobileDrawerOpen(false)}
          onSelectNote={(id) => {
            setActiveView('note');
            setActiveNoteId(id);
          }}
          onOpenFolder={(fId) => {
            setActiveFolderViewId(fId);
            setActiveView('folder');
          }}
          onOpenTrash={() => setActiveView('trash')}
          onOpenSettings={() => setActiveView('settings')}
          onCreateNote={(fId) => {
            setActiveView('note');
            void handleCreateNote(fId, null);
          }}
          onCreateTemplate={(k) => {
            setActiveView('note');
            void handleCreateTemplate(k);
          }}
          onOpenNewFolder={() => setNewFolderOpen(true)}
          onToggleFolderLock={(f) => void handleToggleFolderLock(f)}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onReorderFolders={handleReorderFolders}
          onReorderNotes={handleReorderNotes}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onDeleteNote={handleRequestDeleteNote}
          onRequestUnlock={(title) =>
            setPinDialog({
              open: true,
              mode: workspace.user.hasPin ? 'verify' : 'setup',
              title: workspace.user.hasPin ? title : 'Set a 4-to-6 Digit PIN'
            })
          }
        />

        <main id="main-content" className="ws-main" tabIndex={-1}>
          {activeView === 'note' && activeNote && (
            <div className="ws-topbar">
              <div className="ws-breadcrumb">
                <span>{activeFolder?.name || 'Workspace'}</span>
                <span aria-hidden="true">/</span>
                <strong>{isLockedView ? 'PIN-Locked Entry' : activeNote.title || 'Untitled'}</strong>
              </div>

              <div className="ws-topbar-actions">
                <button
                  type="button"
                  className="icon-btn"
                  disabled={isLockedView || !(undoHistory[activeNote.id]?.length)}
                  aria-label="Undo last note edit"
                  title="Undo last note edit"
                  onClick={handleUndoNote}
                >
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <path d="M6.5 7.5H13a4 4 0 1 1 0 8H9" />
                    <path d="M8.5 4.8 5.8 7.5l2.7 2.7" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="icon-btn pin-btn"
                  disabled={isLockedView || offlineMode}
                  aria-pressed={Boolean(activeNote.pinned)}
                  aria-label={activeNote.pinned ? 'Unpin note' : 'Pin note to top'}
                  title={activeNote.pinned ? 'Unpin note' : 'Pin note to top'}
                  onClick={() =>
                    void api
                      .updateNote(activeNote.id, { pinned: !activeNote.pinned })
                      .then((ws) => {
                        applyWorkspace(ws, activeNote.id);
                        showToast(activeNote.pinned ? 'Unpinned note.' : 'Pinned note to top.');
                      })
                      .catch((err) => showToast(err instanceof Error ? err.message : 'Could not update pin.'))
                  }
                >
                  <svg width="15" height="15" viewBox="0 0 20 20" fill={activeNote.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <path d="M12.5 3.2 16.8 7.5l-1.4 1.4-1.2-.5-2.7 2.7.8 2.9-1.3 1.3-3.2-3.2-3.5 3.5-1.1-1.1 3.5-3.5-3.2-3.2 1.3-1.3 2.9.8 2.7-2.7-.5-1.2 1.4-1.4Z" />
                  </svg>
                </button>

                <label htmlFor="move-folder-select" className="sr-only">Move note to folder</label>
                <select
                  id="move-folder-select"
                  className="ws-select"
                  title="Move note to another folder"
                  value={activeNote.folderId}
                  disabled={isLockedView || offlineMode}
                  onChange={(e) => void handleMoveNoteToFolder(activeNote.id, e.target.value)}
                >
                  {workspace.folders.map((f) => (
                    <option key={f.id} value={f.id}>Move to: {f.name}</option>
                  ))}
                </select>

                <button
                  type="button"
                  className="icon-btn"
                  disabled={isLockedView || activeNote.level >= MAX_NESTING_LEVEL || offlineMode}
                  aria-label="Add sub-page"
                  title={activeNote.level >= MAX_NESTING_LEVEL ? 'Maximum 3 nesting levels reached' : 'Add sub-page'}
                  onClick={() => void handleCreateNote(activeNote.folderId, activeNote.id)}
                >
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <path d="M5 3.5h6.5L15 7v8.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z" />
                    <path d="M9.5 8.5v5M7 11h5" />
                  </svg>
                </button>

                <button
                  type="button"
                  className={`icon-btn${activeNote.locked || isLockedView ? ' pin-btn' : ''}`}
                  aria-pressed={Boolean(activeNote.locked || isLockedView)}
                  disabled={offlineMode}
                  aria-label={isLockedView ? 'Unlock note' : activeNote.locked ? 'Remove note PIN lock' : 'Lock note with PIN'}
                  title={isLockedView ? 'Unlock note' : activeNote.locked ? 'Remove note lock' : 'Lock note with PIN'}
                  onClick={() => {
                    if (!workspace.user.hasPin) {
                      setPinDialog({ open: true, mode: 'setup', title: 'Set Account PIN' });
                      return;
                    }
                    if (isLockedView) {
                      setPinDialog({ open: true, mode: 'verify', title: 'Unlock Private Note' });
                      return;
                    }
                    void api
                      .updateNote(activeNote.id, { locked: !activeNote.locked })
                      .then((ws) => {
                        applyWorkspace(ws, activeNote.id);
                        showToast(activeNote.locked ? 'Removed note lock.' : 'Locked note with PIN.');
                      });
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <rect x="4" y="9" width="12" height="8" rx="1.5" />
                    <path d={activeNote.locked || isLockedView ? 'M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9' : 'M6.8 9V6.6a3.2 3.2 0 0 1 6.2-1'} />
                  </svg>
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  disabled={isLockedView || offlineMode}
                  aria-pressed={aiPanelOpen}
                  aria-label="Open AI writing assistant"
                  title="AI Assistant (Ask, Improve, Write)"
                  onClick={() => setAiPanelOpen((v) => !v)}
                >
                  AI
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  disabled={isLockedView}
                  aria-label="Export note as Markdown (.md)"
                  title="Export to .md"
                  onClick={handleExportActiveMarkdown}
                >
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.72rem', fontWeight: 700 }}>.MD</span>
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  disabled={isLockedView}
                  aria-label="Print or export note as PDF"
                  title="Print / Export PDF"
                  onClick={() => window.print()}
                >
                  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <path d="M6 7V3.5h8V7M6 13.5H4.5A1.5 1.5 0 0 1 3 12V8.5A1.5 1.5 0 0 1 4.5 7h11A1.5 1.5 0 0 1 17 8.5V12a1.5 1.5 0 0 1-1.5 1.5H14" />
                    <rect x="6" y="11" width="8" height="5.5" rx="0.5" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  disabled={offlineMode}
                  aria-label="Move note to Trash"
                  title="Move note to Trash"
                  onClick={() => handleRequestDeleteNote(activeNote)}
                >
                  <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <path d="M3.5 5.5h13M8 3.5h4M5.5 5.5l.8 10.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.5" />
                    <path d="M8.5 9v5M11.5 9v5" />
                  </svg>
                </button>
              </div>
            </div>
          )}

          {offlineMode && (
            <div className="ws-sync-banner" role="status">
              <span>
                <strong>Offline mode active.</strong> {pendingCount} edit(s) queued in local storage.
              </span>
              <button type="button" className="ws-tiny-btn" onClick={() => void handleToggleOffline()}>
                Reconnect &amp; Sync
              </button>
            </div>
          )}

          {activeView === 'note' && activeNote && !isLockedView ? (
            <>
              {aiPanelOpen && (
                <AiPanel
                  note={activeNote}
                  offlineMode={offlineMode}
                  onClose={() => setAiPanelOpen(false)}
                  onAppendText={(text) => {
                    const parsed = parseMarkdownToNote(text, activeNote.title);
                    persistNoteChange(
                      activeNote.id,
                      activeNote.title,
                      [...activeNote.blocks, ...parsed.blocks],
                      activeNote.updatedAt,
                      true
                    );
                    showToast('Inserted AI draft into note.');
                  }}
                  onReplaceText={(text) => {
                    const parsed = parseMarkdownToNote(text, activeNote.title);
                    persistNoteChange(activeNote.id, activeNote.title, parsed.blocks, activeNote.updatedAt, true);
                    showToast('Applied improved writing (use Undo to revert).');
                  }}
                />
              )}
              <BlockEditor
                note={activeNote}
                isProtected={Boolean(activeNote.locked || activeFolder?.locked)}
                offlineMode={offlineMode}
                onChangeTitle={(title) => persistNoteChange(activeNote.id, title, activeNote.blocks, activeNote.updatedAt, true)}
                onChangeBlocks={(blocks) => persistNoteChange(activeNote.id, activeNote.title, blocks, activeNote.updatedAt, true)}
                onChangeCover={(cover) => void handleChangeCover(activeNote.id, cover)}
                onChangeTags={(tags) => void handleChangeTags(activeNote.id, tags)}
              />
            </>
          ) : (
            <div className="ws-canvas">
              {activeView === 'home' ? (
                <HomeView
                  user={workspace.user}
                  folders={workspace.folders}
                  notes={workspace.notes}
                  vaultUnlocked={workspace.vaultUnlocked}
                  offlineMode={offlineMode}
                  onSelectNote={(id) => {
                    setActiveNoteId(id);
                    setActiveView('note');
                  }}
                  onOpenFolder={(fId) => {
                    setActiveFolderViewId(fId);
                    setActiveView('folder');
                  }}
                  onQuickNewNote={handleQuickNewNote}
                  onDeleteNote={handleRequestDeleteNote}
                  onOpenGuide={() => setWalkthroughOpen(true)}
                />
              ) : activeView === 'folder' && activeFolderViewId && workspace.folders.some((f) => f.id === activeFolderViewId) ? (
                <FolderOverview
                  folder={workspace.folders.find((f) => f.id === activeFolderViewId)!}
                  folders={workspace.folders}
                  notes={workspace.notes.filter((n) => n.folderId === activeFolderViewId)}
                  vaultUnlocked={workspace.vaultUnlocked}
                  offlineMode={offlineMode}
                  onSelectNote={(id) => {
                    setActiveNoteId(id);
                    setActiveView('note');
                  }}
                  onCreateNote={(fId) => {
                    setActiveView('note');
                    void handleCreateNote(fId, null);
                  }}
                  onMoveNoteToFolder={(noteId, targetFolderId) => void handleMoveNoteToFolder(noteId, targetFolderId)}
                  onDeleteNote={handleRequestDeleteNote}
                  onRequestUnlock={(title) =>
                    setPinDialog({
                      open: true,
                      mode: workspace.user.hasPin ? 'verify' : 'setup',
                      title: workspace.user.hasPin ? title : 'Set a 4-to-6 Digit PIN'
                    })
                  }
                />
              ) : activeView === 'settings' ? (
              <SettingsView
                user={workspace.user}
                vaultUnlocked={workspace.vaultUnlocked}
                autoLockLabel={autoLockLabel}
                offlineMode={offlineMode}
                pendingCount={pendingCount}
                onBack={() => setActiveView('note')}
                onSaveProfile={handleSaveProfile}
                onChangeFontScale={handleFontScale}
                onToggleOffline={handleToggleOffline}
                onOpenPinSetup={() =>
                  setPinDialog({
                    open: true,
                    mode: workspace.user.hasPin ? 'change' : 'setup',
                    title: workspace.user.hasPin ? 'Change Vault PIN' : 'Set Account PIN',
                    startInRecovery: false
                  })
                }
                onOpenForgotPin={() =>
                  setPinDialog({
                    open: true,
                    mode: 'verify',
                    title: 'Reset Forgotten PIN',
                    startInRecovery: true
                  })
                }
                onLockVault={() =>
                  void api.lockVault().then((ws) => {
                    applyWorkspace(ws);
                    showToast('Vault locked.');
                  })
                }
                onOpenGuide={() => setWalkthroughOpen(true)}
                onImportFiles={handleImportFiles}
                onExportJson={handleExportWorkspaceJson}
                onExportMarkdown={handleExportActiveMarkdown}
                onClipWebUrl={handleClipWebUrl}
                onImportSocialBookmarks={handleImportSocialBookmarks}
              />
            ) : activeView === 'trash' ? (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
                  <div>
                    <span className="idx-num">TRASH</span>
                    <h2 style={{ fontSize: '1.6rem', marginTop: 4 }}>Deleted Notes</h2>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {((workspace.trashedFolders || []).length > 0 || (workspace.trashedNotes || []).length > 0) && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={offlineMode}
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            title: 'Empty Trash?',
                            message:
                              'All deleted folders and notes in Trash will be permanently erased and cannot be recovered.',
                            confirmLabel: 'Empty Trash',
                            danger: true,
                            onConfirm: () => {
                              setConfirmState(null);
                              void api
                                .emptyTrash()
                                .then((ws) => {
                                  applyWorkspace(ws);
                                  showToast('Emptied Trash.');
                                })
                                .catch((err) => showToast(err instanceof Error ? err.message : 'Could not empty Trash.'));
                            }
                          })
                        }
                      >
                        Empty Trash
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveView('home')}>
                      Back to Home
                    </button>
                  </div>
                </div>

                {(workspace.trashedFolders || []).length === 0 && (workspace.trashedNotes || []).length === 0 ? (
                  <div className="state-panel">
                    <h2>Trash is empty</h2>
                    <p>Deleted folders and notes appear here so you can restore them if removed by mistake.</p>
                  </div>
                ) : (
                  <div className="trash-list">
                    {(workspace.trashedFolders || []).map((folder) => (
                      <div key={folder.id} className="trash-row">
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ display: 'block', fontFamily: 'var(--font-display)', fontSize: '1rem' }}>
                            Folder: {folder.name}
                          </strong>
                          <span style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                            {folder.noteCount ?? 0} note(s) inside · Deleted{' '}
                            {folder.deletedAt
                              ? new Date(folder.deletedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                              : 'recently'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={offlineMode}
                            onClick={() =>
                              void api.restoreFolder(folder.id).then((ws) => {
                                applyWorkspace(ws);
                                setActiveView('note');
                                showToast(`Restored folder "${folder.name}".`);
                              })
                            }
                          >
                            Restore
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={offlineMode}
                            onClick={() =>
                              setConfirmState({
                                open: true,
                                title: `Permanently delete folder "${folder.name}"?`,
                                message: 'This folder and all notes inside will be permanently erased and cannot be recovered.',
                                confirmLabel: 'Delete Forever',
                                danger: true,
                                onConfirm: () => {
                                  setConfirmState(null);
                                  void api.permanentDeleteFolder(folder.id).then((ws) => {
                                    applyWorkspace(ws);
                                    showToast(`Permanently deleted folder "${folder.name}".`);
                                  });
                                }
                              })
                            }
                          >
                            Delete Forever
                          </button>
                        </div>
                      </div>
                    ))}

                    {(workspace.trashedNotes || []).map((item) => {
                      const folderName = workspace.folders.find((f) => f.id === item.folderId)?.name || 'Folder';
                      return (
                        <div key={item.id} className="trash-row">
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ display: 'block', fontFamily: 'var(--font-display)', fontSize: '1rem' }}>
                              {item.redacted ? 'Locked note' : item.title || 'Untitled note'}
                            </strong>
                            <span style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                              {folderName} · Deleted{' '}
                              {item.deletedAt ? new Date(item.deletedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'recently'}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={offlineMode}
                              onClick={() =>
                                void api.restoreNote(item.id).then((ws) => {
                                  applyWorkspace(ws, item.id);
                                  setActiveView('note');
                                  showToast('Restored note.');
                                })
                              }
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={offlineMode}
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: `Permanently delete "${item.redacted ? 'Locked note' : item.title || 'Untitled note'}"?`,
                                  message: 'This note will be permanently erased and cannot be recovered.',
                                  confirmLabel: 'Delete Forever',
                                  danger: true,
                                  onConfirm: () => {
                                    setConfirmState(null);
                                    void api.permanentDeleteNote(item.id).then((ws) => {
                                      applyWorkspace(ws);
                                      showToast('Permanently deleted note.');
                                    });
                                  }
                                })
                              }
                            >
                              Delete Forever
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : !activeNote ? (
              <div className="state-panel">
                <h2>Your workspace has no notes yet</h2>
                <p>Create a blank note or start with a personal template.</p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {workspace.folders[0] && (
                    <button type="button" className="btn btn-primary" onClick={() => void handleCreateNote(workspace.folders[0].id)}>
                      Create First Note
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary" onClick={() => void handleCreateTemplate('todo')}>
                    Start with To-Do Template
                  </button>
                </div>
              </div>
              ) : isLockedView ? (
                <div className="state-panel is-locked">
                  <h2>PIN Required to Open</h2>
                  <p>
                    This entry is encrypted at rest and redacted on the server until you unlock your vault with your 4-to-6 digit PIN.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      setPinDialog({
                        open: true,
                        mode: workspace.user.hasPin ? 'verify' : 'setup',
                        title: workspace.user.hasPin ? 'Enter Vault PIN' : 'Set a 4-to-6 Digit PIN'
                      })
                    }
                  >
                    {workspace.user.hasPin ? 'Enter PIN to Unlock' : 'Set Account PIN'}
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </main>
      </div>

      <PinDialog
        open={pinDialog.open}
        mode={pinDialog.mode}
        title={pinDialog.title}
        startInRecovery={pinDialog.startInRecovery}
        onClose={() => setPinDialog((p) => ({ ...p, open: false, startInRecovery: false }))}
        onSuccess={(ws, msg) => {
          applyWorkspace(ws);
          showToast(msg);
        }}
      />

      <NewFolderDialog
        open={newFolderOpen}
        hasPin={workspace.user.hasPin}
        onClose={() => setNewFolderOpen(false)}
        onCreate={async (name, locked) => {
          const ws = await api.createFolder(name, locked);
          applyWorkspace(ws);
          showToast(`Created folder "${name}".`);
        }}
      />

      <WalkthroughDialog open={walkthroughOpen} onClose={() => setWalkthroughOpen(false)} />

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        danger={confirmState?.danger}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => confirmState?.onConfirm()}
      />

      <button
        type="button"
        className="quick-note-fab"
        disabled={offlineMode}
        aria-label="Write a quick note"
        title="Quick note"
        onClick={handleQuickNewNote}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M13.8 3.6 16.4 6.2 7.3 15.3 4 16l.7-3.3 9.1-9.1Z" />
          <path d="M11.6 5.8 14.2 8.4" />
        </svg>
      </button>

      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {toast && <div className="toast-msg">{toast}</div>}
      </div>
    </div>
  );
}
