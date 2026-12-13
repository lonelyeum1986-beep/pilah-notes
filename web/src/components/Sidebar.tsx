import { useRef, useState } from 'react';
import type { FolderRecord, NoteRecord, StarterTemplateKey } from '@shared/schema';
import { BrandLogo } from './BrandLogo';

interface SidebarProps {
  folders: FolderRecord[];
  notes: NoteRecord[];
  trashedCount: number;
  activeView: 'home' | 'note' | 'folder' | 'trash' | 'settings';
  activeFolderId: string | null;
  activeNoteId: string | null;
  vaultUnlocked: boolean;
  searchQuery: string;
  collapsed: boolean;
  mobileOpen: boolean;
  onSearchChange: (q: string) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onSelectNote: (noteId: string) => void;
  onOpenFolder: (folderId: string) => void;
  onOpenTrash: () => void;
  onOpenSettings: () => void;
  onCreateNote: (folderId: string) => void;
  onCreateTemplate: (kind: StarterTemplateKey) => void;
  onOpenNewFolder: () => void;
  onToggleFolderLock: (folder: FolderRecord) => void;
  onRenameFolder: (folder: FolderRecord, nextName: string) => Promise<void>;
  onDeleteFolder: (folder: FolderRecord) => Promise<void>;
  onReorderFolders: (folderIds: string[]) => Promise<void>;
  onReorderNotes: (noteIds: string[]) => Promise<void>;
  onMoveNoteToFolder: (noteId: string, targetFolderId: string) => Promise<void>;
  onDeleteNote: (note: NoteRecord) => void;
  onRequestUnlock: (title: string) => void;
}

export function Sidebar({
  folders,
  notes,
  trashedCount,
  activeView,
  activeFolderId,
  activeNoteId,
  vaultUnlocked,
  searchQuery,
  collapsed,
  mobileOpen,
  onSearchChange,
  onToggleCollapse,
  onCloseMobile,
  onSelectNote,
  onOpenFolder,
  onOpenTrash,
  onOpenSettings,
  onCreateNote,
  onCreateTemplate,
  onOpenNewFolder,
  onToggleFolderLock,
  onRenameFolder,
  onDeleteFolder,
  onReorderFolders,
  onReorderNotes,
  onMoveNoteToFolder,
  onDeleteNote,
  onRequestUnlock
}: SidebarProps) {
  // Folders start collapsed so the sidebar shows clean large main folders first.
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [openSubpages, setOpenSubpages] = useState<Record<string, boolean>>({});
  const [swipedFolderId, setSwipedFolderId] = useState<string | null>(null);
  const [swipedNoteId, setSwipedNoteId] = useState<string | null>(null);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [dropFolderId, setDropFolderId] = useState<string | null>(null);
  const [dropNoteId, setDropNoteId] = useState<string | null>(null);
  const touchStartX = useRef<number | null>(null);
  const noteTouchStart = useRef<{ x: number; y: number } | null>(null);
  const q = searchQuery.trim().toLowerCase();

  function toggleFolderOpen(folderId: string) {
    setOpenFolders((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  }

  function toggleSubpageOpen(noteId: string) {
    setOpenSubpages((prev) => ({ ...prev, [noteId]: !prev[noteId] }));
  }

  function renderNoteBranch(folderNotes: NoteRecord[], parentId: string | null, level: number) {
    const kids = folderNotes.filter((n) => (q ? level === 1 : n.parentId === parentId));
    if (kids.length === 0) return null;

    return (
      <div className="note-children">
        {kids.map((note) => {
          const isLocked = note.redacted || (note.locked && !vaultUnlocked);
          const hasChildren = !q && level < 3 && folderNotes.some((child) => child.parentId === note.id);
          const isSubOpen = Boolean(openSubpages[note.id]);

          const isNoteSwiped = swipedNoteId === note.id;

          return (
            <div key={note.id}>
              <div className="note-slide-wrap is-sidebar-note" data-swiped={String(isNoteSwiped)}>
                {!isLocked && (
                  <div className="note-slide-actions" aria-hidden={!isNoteSwiped}>
                    <button
                      type="button"
                      className="slide-act-btn is-danger"
                      aria-label={`Delete "${note.title || 'Untitled note'}"`}
                      title="Move note to Trash"
                      onClick={() => {
                        setSwipedNoteId(null);
                        onDeleteNote(note);
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M3.5 5.5h13M8 3.5h4M5.5 5.5l.8 10.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.5" />
                      </svg>
                    </button>
                  </div>
                )}
              <div
                className={`note-row note-slide-front${dropNoteId === note.id ? ' is-note-drop-target' : ''}`}
                onTouchStart={(e) => {
                  if (isLocked) return;
                  noteTouchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }}
                onTouchEnd={(e) => {
                  const start = noteTouchStart.current;
                  noteTouchStart.current = null;
                  if (!start || isLocked) return;
                  const dx = e.changedTouches[0].clientX - start.x;
                  const dy = Math.abs(e.changedTouches[0].clientY - start.y);
                  if (dy > Math.abs(dx)) return;
                  if (dx < -110) {
                    setSwipedNoteId(null);
                    onDeleteNote(note);
                  } else if (dx < -34) {
                    setSwipedNoteId(note.id);
                  } else if (dx > 24 && swipedNoteId === note.id) {
                    setSwipedNoteId(null);
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropNoteId !== note.id) setDropNoteId(note.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropNoteId((cur) => (cur === note.id ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  const payload = e.dataTransfer.getData('text/plain');
                  if (!payload.startsWith('note:')) return;
                  const sourceId = payload.slice(5);
                  if (!sourceId || sourceId === note.id) return;
                  const sourceNote = notes.find((n) => n.id === sourceId);
                  if (!sourceNote) return;

                  if (sourceNote.folderId === note.folderId && sourceNote.parentId === note.parentId) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropNoteId(null);
                    setDropFolderId(null);
                    const ordered = kids.map((k) => k.id);
                    const fromIdx = ordered.indexOf(sourceId);
                    const toIdx = ordered.indexOf(note.id);
                    if (fromIdx === -1 || toIdx === -1) return;
                    ordered.splice(fromIdx, 1);
                    ordered.splice(toIdx, 0, sourceId);
                    void onReorderNotes(ordered);
                  }
                }}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    className="sub-toggle-btn"
                    aria-expanded={isSubOpen}
                    aria-label={isSubOpen ? `Collapse sub-pages of ${note.title}` : `Expand sub-pages of ${note.title}`}
                    onClick={() => toggleSubpageOpen(note.id)}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 14 14"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      style={{ transform: isSubOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.14s ease' }}
                      aria-hidden="true"
                    >
                      <path d="M5 3.5 9 7l-4 3.5" />
                    </svg>
                  </button>
                ) : (
                  <span className="sub-toggle-spacer" aria-hidden="true" />
                )}

                <button
                  type="button"
                  className="tree-btn note-item-btn"
                  draggable={!isLocked}
                  aria-current={note.id === activeNoteId ? 'page' : undefined}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', `note:${note.id}`);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => {
                    setDropFolderId(null);
                    setDropNoteId(null);
                  }}
                  onClick={() => {
                    if (isNoteSwiped) {
                      setSwipedNoteId(null);
                      return;
                    }
                    onSelectNote(note.id);
                    onCloseMobile();
                  }}
                >
                  {isLocked && (
                    <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="var(--accent-text)" strokeWidth="1.9" aria-hidden="true">
                      <rect x="4" y="9" width="12" height="8" rx="1.5" />
                      <path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9" />
                    </svg>
                  )}
                  <span className="tree-label">{isLocked ? 'Locked note' : note.title || 'Untitled note'}</span>
                  {!isLocked && note.pinned && (
                    <svg width="12" height="12" viewBox="0 0 20 20" fill="var(--accent-ui)" aria-label="Pinned" style={{ flexShrink: 0 }}>
                      <path d="M12.5 3.2 16.8 7.5l-1.4 1.4-1.2-.5-2.7 2.7.8 2.9-1.3 1.3-3.2-3.2-3.5 3.5-1.1-1.1 3.5-3.5-3.2-3.2 1.3-1.3 2.9.8 2.7-2.7-.5-1.2 1.4-1.4Z" />
                    </svg>
                  )}
                </button>
              </div>
              </div>
              {hasChildren && isSubOpen && renderNoteBranch(folderNotes, note.id, level + 1)}
            </div>
          );
        })}
      </div>
    );
  }

  let visibleCount = 0;

  return (
    <aside className="ws-sidebar" data-mobile-open={String(mobileOpen)} aria-label="Folders and templates">
      <div className="ws-sidebar-top">
        <div className="ws-brand-mini hide-when-collapsed">
          <BrandLogo compact />
          <span className="ws-brand-title">Workspace</span>
        </div>
        <button
          type="button"
          className="tree-icon-btn desktop-only"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand folder sidebar' : 'Collapse folder sidebar'}
          onClick={onToggleCollapse}
        >
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <rect x="3" y="3.5" width="14" height="13" rx="1.5" />
            <path d="M8 3.5v13" />
          </svg>
        </button>
        <button type="button" className="ws-tiny-btn mobile-only" onClick={onCloseMobile}>
          Close
        </button>
      </div>

      <div className="ws-search-wrap hide-when-collapsed">
        <label htmlFor="mvp-search" className="sr-only">Search unlocked notes</label>
        <input
          id="mvp-search"
          type="search"
          className="ws-search-input"
          placeholder="Search notes..."
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>

      <div className="ws-nav-group">
        <div className="ws-group-header hide-when-collapsed">
          <span className="ws-group-label">Folders</span>
          <button
            type="button"
            className="tree-icon-btn"
            aria-label="Create new folder"
            title="New folder"
            onClick={onOpenNewFolder}
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h4l1.8 1.8H16a1.5 1.5 0 0 1 1.5 1.5v7.2A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5v-9Z" />
              <path d="M10 8.5v5M7.5 11h5" />
            </svg>
          </button>
        </div>

        <div>
          {folders.map((folder, idx) => {
            const folderLocked = folder.locked && !vaultUnlocked;
            const allFolderNotes = notes.filter((n) => n.folderId === folder.id);
            let matchedNotes = allFolderNotes;

            // Never leak locked folder or locked note text into search results (PRD §07).
            if (q) {
              matchedNotes = folderLocked
                ? []
                : allFolderNotes.filter((n) => {
                    if (n.redacted || (n.locked && !vaultUnlocked)) return false;
                    const inTitle = n.title.toLowerCase().includes(q);
                    const inTags = (n.tags || []).some((t) => t.toLowerCase().includes(q.replace(/^#/, '')));
                    const inBlocks = n.blocks.some(
                      (b) =>
                        b.text?.toLowerCase().includes(q) ||
                        b.title?.toLowerCase().includes(q) ||
                        b.content?.toLowerCase().includes(q)
                    );
                    return inTitle || inTags || inBlocks;
                  });
            }

            if (q && matchedNotes.length === 0) return null;
            visibleCount += matchedNotes.length;

            const isFolderOpen = Boolean(openFolders[folder.id] || q);
            const isSwiped = swipedFolderId === folder.id;
            const isEditing = editingFolderId === folder.id;

            return (
              <div
                key={folder.id}
                className={`folder-block${dropFolderId === folder.id ? ' is-drop-target' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropFolderId !== folder.id) setDropFolderId(folder.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropFolderId((cur) => (cur === folder.id ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropFolderId(null);
                  const payload = e.dataTransfer.getData('text/plain');
                  if (!payload) return;

                  if (payload.startsWith('folder:')) {
                    const sourceId = payload.slice(7);
                    if (!sourceId || sourceId === folder.id) return;
                    const ordered = folders.map((f) => f.id);
                    const fromIdx = ordered.indexOf(sourceId);
                    const toIdx = ordered.indexOf(folder.id);
                    if (fromIdx === -1 || toIdx === -1) return;
                    ordered.splice(fromIdx, 1);
                    ordered.splice(toIdx, 0, sourceId);
                    void onReorderFolders(ordered);
                    return;
                  }

                  const draggedNoteId = payload.startsWith('note:') ? payload.slice(5) : payload;
                  if (!draggedNoteId) return;
                  if (folderLocked) {
                    onRequestUnlock(`Unlock "${folder.name}" to drop notes here`);
                    return;
                  }
                  setOpenFolders((prev) => ({ ...prev, [folder.id]: true }));
                  void onMoveNoteToFolder(draggedNoteId, folder.id);
                }}
              >
                {isEditing ? (
                  <form
                    className="folder-edit-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = editingName.trim();
                      if (trimmed && trimmed !== folder.name) {
                        void onRenameFolder(folder, trimmed);
                      }
                      setEditingFolderId(null);
                      setSwipedFolderId(null);
                    }}
                  >
                    <label htmlFor={`rename-${folder.id}`} className="sr-only">Rename folder</label>
                    <input
                      id={`rename-${folder.id}`}
                      type="text"
                      className="ws-search-input"
                      style={{ minHeight: 38 }}
                      value={editingName}
                      autoFocus
                      onChange={(e) => setEditingName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setEditingFolderId(null);
                          setSwipedFolderId(null);
                        }
                      }}
                    />
                    <button type="submit" className="ws-tiny-btn">Save</button>
                    <button
                      type="button"
                      className="ws-tiny-btn"
                      onClick={() => {
                        setEditingFolderId(null);
                        setSwipedFolderId(null);
                      }}
                    >
                      ×
                    </button>
                  </form>
                ) : (
                  <div
                    className="folder-slide-wrap"
                    data-swiped={String(isSwiped)}
                    onTouchStart={(e) => {
                      touchStartX.current = e.touches[0]?.clientX ?? null;
                    }}
                    onTouchEnd={(e) => {
                      if (touchStartX.current === null) return;
                      const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
                      const delta = endX - touchStartX.current;
                      if (delta < -36) setSwipedFolderId(folder.id);
                      else if (delta > 36 && isSwiped) setSwipedFolderId(null);
                      touchStartX.current = null;
                    }}
                  >
                    <div className="folder-slide-actions hide-when-collapsed" aria-hidden={!isSwiped}>
                      <button
                        type="button"
                        className="slide-act-btn"
                        tabIndex={isSwiped ? 0 : -1}
                        aria-label={`Add note in ${folder.name}`}
                        title="Add note"
                        onClick={() => {
                          setSwipedFolderId(null);
                          if (folderLocked) {
                            onRequestUnlock(`Unlock "${folder.name}" to add a note`);
                          } else {
                            setOpenFolders((prev) => ({ ...prev, [folder.id]: true }));
                            onCreateNote(folder.id);
                          }
                        }}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className={`slide-act-btn${folder.locked ? ' is-accent' : ''}`}
                        tabIndex={isSwiped ? 0 : -1}
                        aria-label={folder.locked ? `Toggle lock on ${folder.name}` : `Lock ${folder.name}`}
                        title={folder.locked ? 'Unlock / Remove lock' : 'Lock with PIN'}
                        onClick={() => {
                          setSwipedFolderId(null);
                          onToggleFolderLock(folder);
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <rect x="4" y="9" width="12" height="8" rx="1.5" />
                          <path d={folderLocked ? 'M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9' : 'M6.8 9V6.6a3.2 3.2 0 0 1 6.2-1'} />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="slide-act-btn"
                        tabIndex={isSwiped ? 0 : -1}
                        aria-label={`Rename ${folder.name}`}
                        title="Edit folder"
                        onClick={() => {
                          setEditingFolderId(folder.id);
                          setEditingName(folder.name);
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                          <path d="M13.8 3.7 16.3 6.2 7.2 15.3 4 16l.7-3.2 9.1-9.1Z" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="slide-act-btn is-danger"
                        tabIndex={isSwiped ? 0 : -1}
                        aria-label={`Delete folder ${folder.name}`}
                        title="Delete folder"
                        onClick={() => {
                          setSwipedFolderId(null);
                          void onDeleteFolder(folder);
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                          <path d="M4 5.5h12M8 3.5h4M5.8 5.5l.7 10.5h7l.7-10.5" />
                        </svg>
                      </button>
                    </div>

                    <div
                      className="folder-slide-front"
                      draggable={!isSwiped}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', `folder:${folder.id}`);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragEnd={() => {
                    setDropFolderId(null);
                    setDropNoteId(null);
                  }}
                    >
                      <button
                        type="button"
                        className="tree-btn folder-main-btn"
                        aria-current={activeView === 'folder' && activeFolderId === folder.id ? 'page' : undefined}
                        aria-expanded={!folderLocked ? isFolderOpen : undefined}
                        aria-label={`${folder.name}${folderLocked ? ', PIN locked' : ''}`}
                        onClick={() => {
                          if (isSwiped) {
                            setSwipedFolderId(null);
                            return;
                          }
                          if (folderLocked) {
                            onRequestUnlock(`Unlock "${folder.name}"`);
                          } else {
                            toggleFolderOpen(folder.id);
                            onOpenFolder(folder.id);
                            onCloseMobile();
                          }
                        }}
                      >
                        <span className="idx-num">{String(idx + 1).padStart(2, '0')}</span>
                        <span className="tree-label hide-when-collapsed">{folder.name}</span>
                        {folderLocked ? (
                          <svg
                            className="hide-when-collapsed"
                            width="13"
                            height="13"
                            viewBox="0 0 20 20"
                            fill="none"
                            stroke="var(--accent-text)"
                            strokeWidth="1.9"
                            aria-hidden="true"
                          >
                            <rect x="4" y="9" width="12" height="8" rx="1.5" />
                            <path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9" />
                          </svg>
                        ) : (
                          <svg
                            className="hide-when-collapsed"
                            width="13"
                            height="13"
                            viewBox="0 0 14 14"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            style={{
                              flexShrink: 0,
                              color: 'var(--ink-muted)',
                              transform: isFolderOpen ? 'rotate(90deg)' : 'none',
                              transition: 'transform 0.14s ease'
                            }}
                            aria-hidden="true"
                          >
                            <path d="M5 3.5 9 7l-4 3.5" />
                          </svg>
                        )}
                      </button>

                      {/* Accessible click fallback for swipe-to-reveal folder actions (WCAG 2.5.7). */}
                      <button
                        type="button"
                        className="folder-more-btn hide-when-collapsed"
                        aria-expanded={isSwiped}
                        aria-label={`Folder actions for ${folder.name}`}
                        title="Slide or click for folder actions"
                        onClick={() => setSwipedFolderId((cur) => (cur === folder.id ? null : folder.id))}
                      >
                        ⋯
                      </button>
                    </div>
                  </div>
                )}

                {!collapsed && !folderLocked && isFolderOpen && renderNoteBranch(matchedNotes, null, 1)}
              </div>
            );
          })}

          {q && visibleCount === 0 && (
            <div style={{ padding: '10px 0', fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
              <p style={{ marginBottom: 8 }}>No unlocked notes match "{searchQuery}".</p>
              <button type="button" className="ws-tiny-btn" onClick={() => onSearchChange('')}>
                Clear search
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="ws-nav-group hide-when-collapsed">
        <div className="ws-group-header">
          <span className="ws-group-label">Starter Templates</span>
        </div>
        <div className="template-grid-mini">
          <button type="button" className="tpl-chip-btn" onClick={() => onCreateTemplate('todo')}>To-Do</button>
          <button type="button" className="tpl-chip-btn" onClick={() => onCreateTemplate('journal')}>Journal</button>
          <button type="button" className="tpl-chip-btn" onClick={() => onCreateTemplate('expenses')}>Expenses</button>
          <button type="button" className="tpl-chip-btn" onClick={() => onCreateTemplate('recipes')}>Recipes</button>
        </div>
      </div>

      <div className="ws-nav-group" style={{ marginTop: 'auto', borderBottom: 'none' }}>
        <button
          type="button"
          className="tree-btn folder-main-btn"
          style={{ width: '100%' }}
          aria-current={activeView === 'trash' ? 'page' : undefined}
          aria-label={`Trash, ${trashedCount} deleted item${trashedCount === 1 ? '' : 's'}`}
          onClick={() => {
            onOpenTrash();
            onCloseMobile();
          }}
        >
          <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M3.5 5.5h13M8 3.5h4M5.5 5.5l.8 10.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.5" />
            <path d="M8.5 9v5M11.5 9v5" />
          </svg>
          <span className="tree-label hide-when-collapsed">Trash</span>
          {trashedCount > 0 && <span className="idx-num hide-when-collapsed">{trashedCount}</span>}
        </button>

        <button
          type="button"
          className="tree-btn folder-main-btn"
          style={{ width: '100%' }}
          aria-current={activeView === 'settings' ? 'page' : undefined}
          aria-label="Settings"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
        >
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
          </svg>
          <span className="tree-label hide-when-collapsed">Settings</span>
        </button>
      </div>
    </aside>
  );
}
