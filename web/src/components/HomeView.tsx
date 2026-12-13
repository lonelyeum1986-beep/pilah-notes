import { useRef, useState } from 'react';
import type { FolderRecord, NoteRecord, UserProfile } from '@shared/schema';

interface HomeViewProps {
  user: UserProfile;
  folders: FolderRecord[];
  notes: NoteRecord[];
  vaultUnlocked: boolean;
  offlineMode: boolean;
  onSelectNote: (noteId: string) => void;
  onOpenFolder: (folderId: string) => void;
  onQuickNewNote: () => void;
  onDeleteNote: (note: NoteRecord) => void;
  onOpenGuide: () => void;
}

export function HomeView({
  user,
  folders,
  notes,
  vaultUnlocked,
  offlineMode,
  onSelectNote,
  onOpenFolder,
  onQuickNewNote,
  onDeleteNote,
  onOpenGuide
}: HomeViewProps) {
  const [swipedNoteId, setSwipedNoteId] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = user.displayName || user.email.split('@')[0];
  const todayLabel = new Date().toLocaleDateString([], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });

  const visibleNotes = notes.filter((n) => !n.redacted && (!n.locked || vaultUnlocked));
  const pinnedNotes = visibleNotes.filter((n) => n.pinned);
  const recentNotes = [...visibleNotes].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);

  const folderNameById = new Map(folders.map((f) => [f.id, f.name]));

  return (
    <div className="home-view">
      <div className="home-hero">
        <span className="idx-num">{todayLabel.toUpperCase()}</span>
        <h1 className="home-title">
          {greeting}, {name}.
        </h1>
        <p className="home-subtitle">
          Pick up a recent note, jump into a folder, or start a fresh page.
        </p>
        <div className="home-actions">
          <button type="button" className="btn btn-primary btn-sm" disabled={offlineMode} onClick={onQuickNewNote}>
            + New Note
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenGuide}>
            3-Step Guide
          </button>
        </div>
      </div>

      {pinnedNotes.length > 0 && (
        <section className="home-section" aria-labelledby="home-pinned-heading">
          <div className="home-section-head">
            <span className="idx-num">01</span>
            <h2 id="home-pinned-heading">Pinned Notes</h2>
          </div>
          <div className="folder-card-grid">
            {pinnedNotes.map((note) => (
              <button key={note.id} type="button" className="folder-card" onClick={() => onSelectNote(note.id)}>
                <div className="folder-card-body">
                  <div className="folder-card-top">
                    <strong>{note.title || 'Untitled note'}</strong>
                    <span className="idx-num" style={{ color: 'var(--accent-text)' }}>PINNED</span>
                  </div>
                  <div className="folder-card-meta">
                    <span>{folderNameById.get(note.folderId) || 'Folder'}</span>
                    <span>
                      {new Date(note.updatedAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="home-section" aria-labelledby="home-recent-heading">
        <div className="home-section-head">
          <span className="idx-num">{pinnedNotes.length > 0 ? '02' : '01'}</span>
          <h2 id="home-recent-heading">Recent Notes</h2>
        </div>
        {recentNotes.length === 0 ? (
          <p style={{ color: 'var(--ink-muted)', fontSize: '0.92rem' }}>
            No unlocked notes yet. Click + New Note above to start writing.
          </p>
        ) : (
          <div className="trash-list">
            {recentNotes.map((note) => {
              const isSwiped = swipedNoteId === note.id;
              return (
                <div key={note.id} className="note-slide-wrap" data-swiped={String(isSwiped)}>
                  {!offlineMode && (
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
                  <button
                    type="button"
                    className="folder-list-row note-slide-front"
                    onTouchStart={(e) => {
                      if (offlineMode) return;
                      touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                    }}
                    onTouchEnd={(e) => {
                      const start = touchStartRef.current;
                      touchStartRef.current = null;
                      if (!start || offlineMode) return;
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
                    }}
                    onClick={() => {
                      if (isSwiped) {
                        setSwipedNoteId(null);
                        return;
                      }
                      onSelectNote(note.id);
                    }}
                  >
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <strong style={{ display: 'block', fontFamily: 'var(--font-display)', fontSize: '0.98rem' }}>
                        {note.title || 'Untitled note'}
                      </strong>
                      <span style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                        {folderNameById.get(note.folderId) || 'Folder'}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', flexShrink: 0 }}>
                      {new Date(note.updatedAt).toLocaleDateString([], {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short'
                      })}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="home-section" aria-labelledby="home-folders-heading">
        <div className="home-section-head">
          <span className="idx-num">{pinnedNotes.length > 0 ? '03' : '02'}</span>
          <h2 id="home-folders-heading">Folders</h2>
        </div>
        <div className="folder-card-grid">
          {folders.map((folder, idx) => {
            const count = notes.filter((n) => n.folderId === folder.id).length;
            const locked = folder.locked && !vaultUnlocked;
            return (
              <button key={folder.id} type="button" className="folder-card" onClick={() => onOpenFolder(folder.id)}>
                <div className="folder-card-body">
                  <div className="folder-card-top">
                    <strong>
                      <span className="idx-num" style={{ marginRight: 8 }}>{String(idx + 1).padStart(2, '0')}</span>
                      {folder.name}
                    </strong>
                    {locked && <span className="idx-num" style={{ color: 'var(--accent-text)' }}>LOCKED</span>}
                  </div>
                  <div className="folder-card-meta">
                    <span>{locked ? 'PIN protected' : `${count} note(s)`}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
