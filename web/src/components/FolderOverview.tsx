import { useRef, useState } from 'react';
import type { FolderRecord, NoteRecord } from '@shared/schema';

interface FolderOverviewProps {
  folder: FolderRecord;
  folders: FolderRecord[];
  notes: NoteRecord[];
  vaultUnlocked: boolean;
  offlineMode: boolean;
  onSelectNote: (noteId: string) => void;
  onCreateNote: (folderId: string) => void;
  onMoveNoteToFolder: (noteId: string, targetFolderId: string) => void;
  onDeleteNote: (note: NoteRecord) => void;
  onRequestUnlock: (title: string) => void;
}

export function FolderOverview({
  folder,
  folders,
  notes,
  vaultUnlocked,
  offlineMode,
  onSelectNote,
  onCreateNote,
  onMoveNoteToFolder,
  onDeleteNote,
  onRequestUnlock
}: FolderOverviewProps) {
  const [viewMode, setViewMode] = useState<'card' | 'list'>('card');
  const [swipedNoteId, setSwipedNoteId] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const folderLocked = folder.locked && !vaultUnlocked;

  function makeSwipeHandlers(note: NoteRecord, locked: boolean) {
    if (locked || offlineMode) return {};
    return {
      onTouchStart: (e: React.TouchEvent) => {
        touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      },
      onTouchEnd: (e: React.TouchEvent) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = Math.abs(e.changedTouches[0].clientY - start.y);
        if (dy > Math.abs(dx)) return;
        if (dx < -130) {
          setSwipedNoteId(null);
          onDeleteNote(note);
        } else if (dx < -38) {
          setSwipedNoteId(note.id);
        } else if (dx > 28 && swipedNoteId === note.id) {
          setSwipedNoteId(null);
        }
      }
    };
  }

  const subCountMap = new Map<string, number>();
  for (const n of notes) {
    if (n.parentId) {
      subCountMap.set(n.parentId, (subCountMap.get(n.parentId) || 0) + 1);
    }
  }

  const formatDate = (ts: number) =>
    new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

  const getExcerpt = (note: NoteRecord) => {
    if (note.redacted || (note.locked && !vaultUnlocked)) {
      return 'Locked note. Enter PIN to read.';
    }
    const first = note.blocks.find((b) => b.text || b.title);
    return (first?.text || first?.title || 'Empty note').slice(0, 110);
  };

  return (
    <div>
      <div className="folder-overview-head">
        <div>
          <span className="idx-num">FOLDER</span>
          <h2 style={{ fontSize: '1.75rem', marginTop: 4 }}>{folder.name}</h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="segmented-group" role="group" aria-label="Folder view layout">
            <button
              type="button"
              className="seg-btn"
              aria-pressed={viewMode === 'card'}
              onClick={() => setViewMode('card')}
            >
              Cards
            </button>
            <button
              type="button"
              className="seg-btn"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
            >
              List
            </button>
          </div>

          {!folderLocked && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={offlineMode}
              onClick={() => onCreateNote(folder.id)}
            >
              + New Note
            </button>
          )}
        </div>
      </div>

      {folderLocked ? (
        <div className="state-panel is-locked">
          <h2>Folder is PIN Locked</h2>
          <p>Notes inside "{folder.name}" are hidden until you unlock your vault.</p>
          <button type="button" className="btn btn-primary" onClick={() => onRequestUnlock(`Unlock "${folder.name}"`)}>
            Enter PIN to Unlock
          </button>
        </div>
      ) : notes.length === 0 ? (
        <div className="state-panel">
          <h2>No notes in this folder yet</h2>
          <p>Create your first note in "{folder.name}" to start organizing.</p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={offlineMode}
            onClick={() => onCreateNote(folder.id)}
          >
            Create Note
          </button>
        </div>
      ) : viewMode === 'card' ? (
        <div className="folder-card-grid">
          {notes.map((note) => {
            const locked = note.redacted || (note.locked && !vaultUnlocked);
            const subCount = subCountMap.get(note.id) || 0;
            const isSwiped = swipedNoteId === note.id;
            return (
              <div key={note.id} className="note-slide-wrap note-slide-card" data-swiped={String(isSwiped)}>
                {!locked && !offlineMode && (
                  <div className="note-slide-actions" aria-hidden={!isSwiped}>
                    <button
                      type="button"
                      className="note-slide-del-btn"
                      aria-label={`Delete "${note.title || 'Untitled note'}"`}
                      onClick={() => {
                        setSwipedNoteId(null);
                        onDeleteNote(note);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                )}
                <div className="folder-card note-slide-front" {...makeSwipeHandlers(note, locked)}>
                  <button
                    type="button"
                    className="folder-card-main-btn"
                    onClick={() => {
                      if (isSwiped) {
                        setSwipedNoteId(null);
                        return;
                      }
                      onSelectNote(note.id);
                    }}
                  >
                    {!locked && note.coverImage && (
                      <img src={note.coverImage} alt="" className="folder-card-cover" width={360} height={110} />
                    )}
                    <div className="folder-card-body">
                      <div className="folder-card-top">
                        <strong>{locked ? 'Locked note' : note.title || 'Untitled note'}</strong>
                        {note.pinned && !locked && <span className="idx-num" style={{ color: 'var(--accent-text)' }}>PINNED</span>}
                      </div>
                      <p className="folder-card-excerpt">{getExcerpt(note)}</p>
                      {!locked && note.tags && note.tags.length > 0 && (
                        <div className="card-tags-row">
                          {note.tags.slice(0, 4).map((t) => (
                            <span key={t} className="note-tag-chip is-compact">#{t}</span>
                          ))}
                        </div>
                      )}
                      <div className="folder-card-meta">
                        <span>{formatDate(note.updatedAt)}</span>
                        {subCount > 0 && <span>{subCount} sub-page(s)</span>}
                      </div>
                    </div>
                  </button>
                  {!locked && !offlineMode && folders.length > 1 && (
                    <div
                      className="folder-card-move-bar"
                      onTouchStart={(e) => e.stopPropagation()}
                      onTouchEnd={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <label htmlFor={`card-move-${note.id}`} className="sr-only">Move note to folder</label>
                      <select
                        id={`card-move-${note.id}`}
                        className="folder-move-select"
                        value={note.folderId}
                        onChange={(e) => {
                          if (e.target.value && e.target.value !== note.folderId) {
                            onMoveNoteToFolder(note.id, e.target.value);
                          }
                        }}
                      >
                        {folders
                          .filter((f) => !f.locked || vaultUnlocked)
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.id === note.folderId ? `In: ${f.name}` : `Move to ${f.name}`}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="trash-list">
          {notes.map((note) => {
            const locked = note.redacted || (note.locked && !vaultUnlocked);
            const subCount = subCountMap.get(note.id) || 0;
            const isSwiped = swipedNoteId === note.id;
            return (
              <div key={note.id} className="note-slide-wrap" data-swiped={String(isSwiped)}>
                {!locked && !offlineMode && (
                  <div className="note-slide-actions" aria-hidden={!isSwiped}>
                    <button
                      type="button"
                      className="note-slide-del-btn"
                      aria-label={`Delete "${note.title || 'Untitled note'}"`}
                      onClick={() => {
                        setSwipedNoteId(null);
                        onDeleteNote(note);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                )}
                <div className="folder-list-row note-slide-front" {...makeSwipeHandlers(note, locked)}>
                  <button
                    type="button"
                    className="folder-list-main-btn"
                    onClick={() => {
                      if (isSwiped) {
                        setSwipedNoteId(null);
                        return;
                      }
                      onSelectNote(note.id);
                    }}
                  >
                    <strong className="folder-list-title">
                      {locked ? 'Locked note' : note.title || 'Untitled note'}
                    </strong>
                    <span className="folder-list-excerpt">{getExcerpt(note)}</span>
                  </button>
                  <div
                    className="folder-list-meta"
                    onTouchStart={(e) => e.stopPropagation()}
                    onTouchEnd={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {!locked && !offlineMode && folders.length > 1 && (
                      <select
                        aria-label={`Move "${note.title}" to folder`}
                        className="folder-list-move-select"
                        value={note.folderId}
                        onChange={(e) => {
                          if (e.target.value && e.target.value !== note.folderId) {
                            onMoveNoteToFolder(note.id, e.target.value);
                          }
                        }}
                      >
                        {folders
                          .filter((f) => !f.locked || vaultUnlocked)
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.id === note.folderId ? `Move: ${f.name}` : `-> ${f.name}`}
                            </option>
                          ))}
                      </select>
                    )}
                    <span className="folder-list-meta-tail">
                      {subCount > 0 && <span>{subCount} sub</span>}
                      {note.pinned && !locked && <span style={{ color: 'var(--accent-text)', fontWeight: 700 }}>Pinned</span>}
                      <span>{formatDate(note.updatedAt)}</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
