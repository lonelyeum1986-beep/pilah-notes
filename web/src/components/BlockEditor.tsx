import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createBlock, type BlockType, type NoteBlock, type NoteRecord } from '@shared/schema';

interface BlockEditorProps {
  note: NoteRecord;
  isProtected: boolean;
  offlineMode: boolean;
  onChangeTitle: (title: string) => void;
  onChangeBlocks: (blocks: NoteBlock[]) => void;
  onChangeCover: (coverImage: string | null) => void;
  onChangeTags: (tags: string[]) => void;
}

const COVER_PRESETS: { label: string; value: string }[] = [
  {
    label: 'Index Cut',
    value:
      "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 320'%3E%3Crect width='1200' height='320' fill='%23E2E0DA'/%3E%3Cpath d='M0 175 H430 L515 245 H1200 V320 H0 Z' fill='%23181B1A'/%3E%3Cpath d='M0 155 H442 L527 225 H1200' fill='none' stroke='%23525755' stroke-width='2'/%3E%3C/svg%3E"
  },
  {
    label: 'Stone Paper',
    value:
      "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 320'%3E%3Crect width='1200' height='320' fill='%23D8D5CD'/%3E%3Cline x1='0' y1='160' x2='1200' y2='160' stroke='%23525755' stroke-width='1.5'/%3E%3Ccircle cx='980' cy='160' r='54' fill='%23181B1A'/%3E%3C/svg%3E"
  },
  {
    label: 'Charcoal Folio',
    value:
      "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 320'%3E%3Crect width='1200' height='320' fill='%231D201F'/%3E%3Cpath d='M0 210 H360 L440 130 H1200' fill='none' stroke='%23A7ABA8' stroke-width='1.5'/%3E%3Crect x='940' y='88' width='120' height='120' fill='none' stroke='%23ECEBE7' stroke-width='1.5'/%3E%3C/svg%3E"
  },
  {
    label: 'Warm Amber Cut',
    value:
      "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 320'%3E%3Crect width='1200' height='320' fill='%23252826'/%3E%3Cpath d='M0 220 H520 L600 150 H1200' fill='none' stroke='%23B86430' stroke-width='3'/%3E%3C/svg%3E"
  }
];

function compressCoverFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxW = 1200;
        const scale = Math.min(1, maxW / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

const BLOCK_OPTIONS: { type: BlockType; label: string; desc: string }[] = [
  { type: 'paragraph', label: 'Text', desc: 'Plain readable line' },
  { type: 'h1', label: 'Heading 1', desc: 'Major section title' },
  { type: 'h2', label: 'Heading 2', desc: 'Subsection title' },
  { type: 'h3', label: 'Heading 3', desc: 'Small heading' },
  { type: 'checklist', label: 'Checklist', desc: 'Tappable task item' },
  { type: 'bullet', label: 'Bulleted List', desc: 'Simple dot list' },
  { type: 'numbered', label: 'Numbered List', desc: 'Ordered steps' },
  { type: 'toggle', label: 'Toggle', desc: 'Foldable detail block' },
  { type: 'callout', label: 'Callout', desc: 'Ruled reminder' },
  { type: 'code', label: 'Code', desc: 'Monospace code snippet' },
  { type: 'table', label: 'Simple Table', desc: 'Editable rows & columns' },
  { type: 'image', label: 'Image Embed', desc: 'Offline-cached diagram' }
];

function AutoTextarea({
  value,
  className,
  placeholder,
  ariaLabel,
  style,
  autoFocus,
  onChange,
  onKeyDown,
  onFocus
}: {
  value: string;
  className: string;
  placeholder: string;
  ariaLabel: string;
  style?: React.CSSProperties;
  autoFocus?: boolean;
  onChange: (next: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const sync = () => {
      if (!ref.current) return;
      ref.current.style.height = 'auto';
      ref.current.style.height = `${ref.current.scrollHeight}px`;
    };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [value]);

  useEffect(() => {
    if (autoFocus && ref.current) {
      ref.current.focus();
      const len = ref.current.value.length;
      ref.current.setSelectionRange(len, len);
    }
  }, [autoFocus]);

  return (
    <textarea
      ref={ref}
      rows={1}
      className={className}
      style={style}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={onFocus}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

export function BlockEditor({
  note,
  isProtected,
  offlineMode,
  onChangeTitle,
  onChangeBlocks,
  onChangeCover,
  onChangeTags
}: BlockEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [openMenuBlockId, setOpenMenuBlockId] = useState<string | null>(null);
  const [turnIntoOpen, setTurnIntoOpen] = useState(false);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [focusBlockId, setFocusBlockId] = useState<string | null>(null);
  const [mobileTypeOpen, setMobileTypeOpen] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [slashDismissedId, setSlashDismissedId] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [dragBlockIdx, setDragBlockIdx] = useState<number | null>(null);
  const [dropBlockIdx, setDropBlockIdx] = useState<number | null>(null);

  useEffect(() => {
    setActiveBlockId(null);
    setOpenMenuBlockId(null);
    setMobileTypeOpen(false);
  }, [note.id]);

  useEffect(() => {
    document.body.setAttribute('data-mobile-bar', activeBlockId ? 'true' : 'false');
    return () => {
      document.body.removeAttribute('data-mobile-bar');
    };
  }, [activeBlockId]);

  useEffect(() => {
    if (!activeBlockId) {
      setKeyboardOffset(0);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    // Keep the mobile formatting bar docked above the on-screen keyboard on iOS Safari and Android WebViews.
    const syncOffset = () => {
      const offset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardOffset(offset);
    };
    syncOffset();
    vv.addEventListener('resize', syncOffset);
    vv.addEventListener('scroll', syncOffset);
    window.addEventListener('resize', syncOffset);
    return () => {
      vv.removeEventListener('resize', syncOffset);
      vv.removeEventListener('scroll', syncOffset);
      window.removeEventListener('resize', syncOffset);
    };
  }, [activeBlockId]);

  useEffect(() => {
    if (!openMenuBlockId) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.block-menu-wrap')) {
        setOpenMenuBlockId(null);
        setTurnIntoOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuBlockId(null);
        setTurnIntoOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenuBlockId]);

  async function handleCoverUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressCoverFile(file);
      onChangeCover(dataUrl);
      setCoverPickerOpen(false);
    } finally {
      e.target.value = '';
    }
  }

  function handleCoverUrlSubmit(e: FormEvent) {
    e.preventDefault();
    const url = coverUrlInput.trim();
    if (!url) return;
    onChangeCover(url);
    setCoverUrlInput('');
    setCoverPickerOpen(false);
  }

  function updateBlock(idx: number, patch: Partial<NoteBlock>) {
    const next = note.blocks.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    onChangeBlocks(next);
  }

  function moveBlock(idx: number, delta: -1 | 1) {
    const target = idx + delta;
    if (target < 0 || target >= note.blocks.length) return;
    const next = [...note.blocks];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChangeBlocks(next);
  }

  function reorderBlock(fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= note.blocks.length || toIdx >= note.blocks.length) {
      return;
    }
    const next = [...note.blocks];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onChangeBlocks(next);
  }

  function handleAddTag(raw: string) {
    const clean = raw.replace(/^#/, '').trim();
    if (!clean) return;
    const current = note.tags || [];
    if (!current.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      onChangeTags([...current, clean]);
    }
    setTagInput('');
    setAddingTag(false);
  }

  function handleRemoveTag(tag: string) {
    onChangeTags((note.tags || []).filter((t) => t !== tag));
  }

  function deleteBlock(idx: number) {
    onChangeBlocks(note.blocks.filter((_, i) => i !== idx));
  }

  const TEXT_MERGE_TYPES = new Set<BlockType>([
    'paragraph',
    'h1',
    'h2',
    'h3',
    'checklist',
    'bullet',
    'numbered',
    'callout',
    'code'
  ]);

  function canMergeAdjacent(top: NoteBlock | undefined, bottom: NoteBlock | undefined): boolean {
    if (!top || !bottom) return false;
    if (top.type === 'image' || bottom.type === 'image') return false;
    if (top.type === 'table' || bottom.type === 'table') return top.type === 'table' && bottom.type === 'table';
    if (top.type === 'toggle' || bottom.type === 'toggle') return top.type === 'toggle' && bottom.type === 'toggle';
    return TEXT_MERGE_TYPES.has(top.type) && TEXT_MERGE_TYPES.has(bottom.type);
  }

  function mergeBlocks(topIdx: number, bottomIdx: number) {
    const top = note.blocks[topIdx];
    const bottom = note.blocks[bottomIdx];
    if (!canMergeAdjacent(top, bottom)) return;

    let merged: NoteBlock;
    if (top.type === 'table' && bottom.type === 'table') {
      const colCount = Math.max((top.headers || []).length, (bottom.headers || []).length, 1);
      const pad = (row: string[]) => Array.from({ length: colCount }, (_, i) => row[i] || '');
      const headers = pad(top.headers || []);
      const rows = [
        ...(top.rows || []).map(pad),
        ...(bottom.rows || []).map(pad)
      ];
      merged = { ...top, headers, rows };
    } else if (top.type === 'toggle' && bottom.type === 'toggle') {
      const extra = [bottom.title, bottom.content].filter((s) => Boolean(s?.trim())).join('\n');
      const content = [top.content, extra].filter((s) => Boolean(s?.trim())).join('\n');
      merged = { ...top, content, open: true };
    } else {
      const topText = top.text || '';
      const bottomText = bottom.text || '';
      const text = topText && bottomText ? `${topText}\n${bottomText}` : topText || bottomText;
      merged = { ...top, text };
    }

    const next = note.blocks
      .map((b, i) => (i === topIdx ? merged : b))
      .filter((_, i) => i !== bottomIdx);
    onChangeBlocks(next);
  }

  function handleBackspaceMerge(idx: number, e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Backspace' || idx === 0) return;
    const el = e.currentTarget;
    if (el.selectionStart !== 0 || el.selectionEnd !== 0) return;
    const prev = note.blocks[idx - 1];
    const cur = note.blocks[idx];
    if (!canMergeAdjacent(prev, cur)) return;
    e.preventDefault();
    mergeBlocks(idx - 1, idx);
  }

  function changeBlockType(idx: number, nextType: BlockType) {
    const current = note.blocks[idx];
    if (!current || current.type === nextType) return;
    const base = createBlock(nextType, current.id);
    const carriedText = current.text ?? current.title ?? '';

    if (nextType === 'toggle') {
      base.title = carriedText || base.title;
      base.content = current.content || base.content;
    } else if (nextType === 'table' || nextType === 'image') {
      // Structured blocks use their default template when converted from plain text.
    } else {
      base.text = carriedText;
      if (nextType === 'checklist') {
        base.checked = Boolean(current.checked);
      }
    }

    onChangeBlocks(note.blocks.map((b, i) => (i === idx ? base : b)));
  }

  function insertBlock(type: BlockType) {
    const id = `b-${Math.random().toString(36).slice(2, 8)}`;
    onChangeBlocks([...note.blocks, createBlock(type, id)]);
    setPickerOpen(false);
    setFocusBlockId(id);
    setActiveBlockId(id);
  }

  function insertBlockAfter(idx: number, type: BlockType = 'paragraph') {
    const id = `b-${Math.random().toString(36).slice(2, 8)}`;
    const next = [...note.blocks];
    const fresh = createBlock(type, id);
    if (type === 'checklist' || type === 'bullet' || type === 'numbered') {
      fresh.text = '';
    }
    next.splice(idx + 1, 0, fresh);
    onChangeBlocks(next);
    setFocusBlockId(id);
    setActiveBlockId(id);
  }

  function applySlashType(idx: number, nextType: BlockType) {
    const current = note.blocks[idx];
    if (!current) return;
    const base = createBlock(nextType, current.id);
    if (nextType !== 'toggle' && nextType !== 'table' && nextType !== 'image') {
      base.text = '';
    }
    onChangeBlocks(note.blocks.map((b, i) => (i === idx ? base : b)));
    setSlashDismissedId(null);
    setFocusBlockId(current.id);
  }

  function getSlashMatches(block: NoteBlock) {
    if (block.type !== 'paragraph' || slashDismissedId === block.id) return null;
    const text = block.text || '';
    if (!text.startsWith('/') || text.includes('\n')) return null;
    const query = text.slice(1).trim().toLowerCase();
    return BLOCK_OPTIONS.filter(
      (opt) =>
        !query ||
        opt.label.toLowerCase().includes(query) ||
        opt.type.toLowerCase().includes(query) ||
        opt.desc.toLowerCase().includes(query)
    );
  }

  function handleBlockKeyDown(idx: number, e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const block = note.blocks[idx];
    if (!block) return;

    const slashMatches = getSlashMatches(block);
    if (slashMatches) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissedId(block.id);
        return;
      }
      if (e.key === 'Enter' && slashMatches.length > 0) {
        e.preventDefault();
        applySlashType(idx, slashMatches[0].type);
        return;
      }
    }

    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      (block.type === 'checklist' || block.type === 'bullet' || block.type === 'numbered')
    ) {
      e.preventDefault();
      if (!(block.text || '').trim()) {
        changeBlockType(idx, 'paragraph');
      } else {
        insertBlockAfter(idx, block.type);
      }
      return;
    }

    handleBackspaceMerge(idx, e);
  }

  function cycleAlign(idx: number) {
    const block = note.blocks[idx];
    if (!block) return;
    const order: ('left' | 'center' | 'right' | 'justify')[] = ['left', 'center', 'right', 'justify'];
    const cur = order.indexOf(block.align || 'left');
    updateBlock(idx, { align: order[(cur + 1) % order.length] });
  }

  const totalChecks = note.blocks.filter((b) => b.type === 'checklist').length;
  const doneChecks = note.blocks.filter((b) => b.type === 'checklist' && b.checked).length;
  let numberedCounter = 0;

  const formatDateDay = (ts: number, withTime = false) =>
    new Date(ts).toLocaleString([], {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {})
    });

  return (
    <div className="editor-shell">
      {note.coverImage && (
        <div className="note-cover-wrap" tabIndex={0} aria-label="Note cover image">
          <img
            src={note.coverImage}
            alt=""
            className="note-cover-img"
            width={1440}
            height={320}
          />
          <div className="note-cover-actions">
            <button
              type="button"
              className="ws-tiny-btn cover-pill-btn"
              disabled={offlineMode}
              onClick={() => setCoverPickerOpen((v) => !v)}
            >
              Change Cover
            </button>
            <button
              type="button"
              className="ws-tiny-btn cover-pill-btn"
              disabled={offlineMode}
              onClick={() => {
                onChangeCover(null);
                setCoverPickerOpen(false);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      <div className="ws-canvas">
        {!note.coverImage && (
          <div className="add-cover-trigger-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ paddingInline: 6 }}
              disabled={offlineMode}
              onClick={() => setCoverPickerOpen((v) => !v)}
            >
              + Add Cover
            </button>
          </div>
        )}

        {coverPickerOpen && (
          <div className="cover-picker-panel" role="region" aria-label="Choose note cover image">
            <div className="cover-preset-grid">
              {COVER_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="cover-preset-btn"
                  onClick={() => {
                    onChangeCover(preset.value);
                    setCoverPickerOpen(false);
                  }}
                >
                  <img src={preset.value} alt="" width={160} height={48} />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            <div className="cover-upload-row">
              <label className="btn btn-secondary btn-sm" style={{ margin: 0 }}>
                Upload Image
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => void handleCoverUpload(e)} />
              </label>
              <form onSubmit={handleCoverUrlSubmit} className="cover-url-form">
                <label htmlFor="cover-url-field" className="sr-only">Cover image URL</label>
                <input
                  id="cover-url-field"
                  type="url"
                  className="ws-search-input"
                  style={{ minHeight: 36 }}
                  placeholder="Or paste image URL (https://...)"
                  value={coverUrlInput}
                  onChange={(e) => setCoverUrlInput(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm">Apply</button>
              </form>
            </div>
          </div>
        )}

        <AutoTextarea
          value={note.title}
        className="note-title-input"
        placeholder="Untitled note"
        ariaLabel="Note title"
        onChange={(val) => onChangeTitle(val.replace(/\n/g, ' '))}
      />

      <div className="note-meta-line">
        <span>Created {formatDateDay(note.createdAt ?? note.updatedAt)}</span>
        <span>Edited {formatDateDay(note.updatedAt, true)}</span>
        {totalChecks > 0 && <span>Checklist: {doneChecks}/{totalChecks} done</span>}
        {isProtected && <span className="lock-pill">PIN-protected (unlocked)</span>}
      </div>

      <div className="note-tags-row" aria-label="Note tags">
        {(note.tags || []).map((tag) => (
          <span key={tag} className="note-tag-chip">
            <span>#{tag}</span>
            {!offlineMode && (
              <button
                type="button"
                className="note-tag-remove"
                aria-label={`Remove tag ${tag}`}
                onClick={() => handleRemoveTag(tag)}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {addingTag ? (
          <input
            type="text"
            className="note-tag-add-input"
            placeholder="Add tag..."
            aria-label="New tag name"
            autoFocus
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                handleAddTag(tagInput);
              } else if (e.key === 'Escape') {
                setTagInput('');
                setAddingTag(false);
              }
            }}
            onBlur={() => {
              if (tagInput.trim()) handleAddTag(tagInput);
              else setAddingTag(false);
            }}
          />
        ) : (
          !offlineMode && (
            <button type="button" className="note-tag-add-btn" onClick={() => setAddingTag(true)}>
              + Tag
            </button>
          )
        )}
      </div>

      <div className="block-list">
        {note.blocks.map((block, idx) => {
          if (block.type === 'numbered') numberedCounter += 1;
          else numberedCounter = 0;
          const menuOpen = openMenuBlockId === block.id;
          const alignStyle = block.align ? { textAlign: block.align } : undefined;
          const isDropTarget = dropBlockIdx === idx && dragBlockIdx !== null && dragBlockIdx !== idx;
          const slashMatches = getSlashMatches(block);
          const shouldFocus = focusBlockId === block.id;

          return (
            <div
              key={block.id}
              className={`block-row${isDropTarget ? ' is-block-drop-target' : ''}`}
              data-menu-open={String(menuOpen)}
              data-active={String(activeBlockId === block.id)}
              onFocus={() => setActiveBlockId(block.id)}
              onDragOver={(e) => {
                if (dragBlockIdx === null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropBlockIdx !== idx) setDropBlockIdx(idx);
              }}
              onDrop={(e) => {
                if (dragBlockIdx === null) return;
                e.preventDefault();
                reorderBlock(dragBlockIdx, idx);
                setDragBlockIdx(null);
                setDropBlockIdx(null);
              }}
            >
              <div className="block-controls block-menu-wrap">
                <button
                  type="button"
                  className="block-ctrl-btn block-drag-handle"
                  draggable
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="Drag to reorder or click for block options"
                  title="Drag to move · Click for options"
                  onDragStart={(e) => {
                    setOpenMenuBlockId(null);
                    setDragBlockIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `block:${idx}`);
                  }}
                  onDragEnd={() => {
                    setDragBlockIdx(null);
                    setDropBlockIdx(null);
                  }}
                  onClick={() => {
                    setTurnIntoOpen(false);
                    setOpenMenuBlockId((cur) => (cur === block.id ? null : block.id));
                  }}
                >
                  <svg width="12" height="14" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
                    <circle cx="3.5" cy="3.5" r="1.2" />
                    <circle cx="8.5" cy="3.5" r="1.2" />
                    <circle cx="3.5" cy="8" r="1.2" />
                    <circle cx="8.5" cy="8" r="1.2" />
                    <circle cx="3.5" cy="12.5" r="1.2" />
                    <circle cx="8.5" cy="12.5" r="1.2" />
                  </svg>
                </button>

                {menuOpen && (
                  <div className="block-menu-popover" role="menu" aria-label="Block settings">
                    {block.type !== 'table' && block.type !== 'image' && (
                      <div className="block-menu-section">
                        <div className="block-align-group" role="group" aria-label="Text alignment">
                          {(['left', 'center', 'right', 'justify'] as const).map((al) => (
                            <button
                              key={al}
                              type="button"
                              className="block-align-btn"
                              aria-pressed={(block.align || 'left') === al}
                              aria-label={`Align ${al}`}
                              title={`Align ${al}`}
                              onClick={() => updateBlock(idx, { align: al })}
                            >
                              {al === 'left' && (
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                                  <path d="M2.5 4h11M2.5 8h7.5M2.5 12h9.5" />
                                </svg>
                              )}
                              {al === 'center' && (
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                                  <path d="M2.5 4h11M4.2 8h7.6M3.2 12h9.6" />
                                </svg>
                              )}
                              {al === 'right' && (
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                                  <path d="M2.5 4h11M6 8h7.5M4 12h9.5" />
                                </svg>
                              )}
                              {al === 'justify' && (
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                                  <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
                                </svg>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="block-menu-section">
                      <button
                        type="button"
                        className="block-menu-item"
                        aria-expanded={turnIntoOpen}
                        onClick={() => setTurnIntoOpen((v) => !v)}
                      >
                        <span>Turn into</span>
                        <span className="idx-num">{turnIntoOpen ? '▾' : '▸'}</span>
                      </button>
                      {turnIntoOpen && (
                        <div className="block-menu-type-list">
                          {BLOCK_OPTIONS.map((opt) => (
                            <button
                              key={opt.type}
                              type="button"
                              role="menuitem"
                              className={`block-menu-item${block.type === opt.type ? ' is-active' : ''}`}
                              onClick={() => {
                                changeBlockType(idx, opt.type);
                                setOpenMenuBlockId(null);
                                setTurnIntoOpen(false);
                              }}
                            >
                              <span>{opt.label}</span>
                              {block.type === opt.type && <span className="idx-num">•</span>}
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className="block-menu-item"
                        onClick={() => {
                          insertBlockAfter(idx, 'paragraph');
                          setOpenMenuBlockId(null);
                        }}
                      >
                        <span>Insert below</span>
                        <span className="idx-num">+</span>
                      </button>
                    </div>

                    <div className="block-menu-section">
                      <div className="block-align-group" role="group" aria-label="Reorder and merge">
                        <button
                          type="button"
                          className="block-align-btn"
                          disabled={idx === 0}
                          aria-label="Move up"
                          title="Move up"
                          onClick={() => {
                            moveBlock(idx, -1);
                            setOpenMenuBlockId(null);
                          }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="block-align-btn"
                          disabled={idx === note.blocks.length - 1}
                          aria-label="Move down"
                          title="Move down"
                          onClick={() => {
                            moveBlock(idx, 1);
                            setOpenMenuBlockId(null);
                          }}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="block-align-btn"
                          disabled={!canMergeAdjacent(note.blocks[idx - 1], block)}
                          aria-label="Merge with above"
                          title="Merge with above"
                          onClick={() => {
                            mergeBlocks(idx - 1, idx);
                            setOpenMenuBlockId(null);
                          }}
                        >
                          ⤴
                        </button>
                        <button
                          type="button"
                          className="block-align-btn"
                          disabled={!canMergeAdjacent(block, note.blocks[idx + 1])}
                          aria-label="Merge with below"
                          title="Merge with below"
                          onClick={() => {
                            mergeBlocks(idx, idx + 1);
                            setOpenMenuBlockId(null);
                          }}
                        >
                          ⤵
                        </button>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        className="block-menu-item is-danger"
                        onClick={() => {
                          setOpenMenuBlockId(null);
                          deleteBlock(idx);
                        }}
                      >
                        <span>Delete</span>
                        <span>×</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div style={{ minWidth: 0, position: 'relative' }}>
                {(block.type === 'paragraph' || block.type === 'h1' || block.type === 'h2' || block.type === 'h3') && (
                  <AutoTextarea
                    value={block.text || ''}
                    autoFocus={shouldFocus}
                    className={`block-input${block.type !== 'paragraph' ? ` block-${block.type}` : ''}`}
                    style={alignStyle}
                    placeholder={block.type === 'paragraph' ? 'Write a line, or type / for blocks...' : 'Section heading'}
                    ariaLabel={`${block.type} block`}
                    onFocus={() => {
                      if (shouldFocus) setFocusBlockId(null);
                    }}
                    onChange={(text) => {
                      if (slashDismissedId === block.id && !text.startsWith('/')) {
                        setSlashDismissedId(null);
                      }
                      updateBlock(idx, { text });
                    }}
                    onKeyDown={(e) => handleBlockKeyDown(idx, e)}
                  />
                )}

                {slashMatches && slashMatches.length > 0 && (
                  <div className="slash-menu-popover" role="listbox" aria-label="Choose block type">
                    {slashMatches.slice(0, 8).map((opt) => (
                      <button
                        key={opt.type}
                        type="button"
                        className="block-menu-item"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySlashType(idx, opt.type)}
                      >
                        <span>{opt.label}</span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                )}

                {block.type === 'checklist' && (
                  <div className={`block-checklist${block.checked ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      className="block-checkbox"
                      checked={Boolean(block.checked)}
                      aria-label={`Mark "${block.text || 'task'}" complete`}
                      onChange={(e) => updateBlock(idx, { checked: e.target.checked })}
                    />
                    <AutoTextarea
                      value={block.text || ''}
                      autoFocus={shouldFocus}
                      className="block-input"
                      style={alignStyle}
                      placeholder="Checklist item"
                      ariaLabel="Checklist text"
                      onFocus={() => {
                        if (shouldFocus) setFocusBlockId(null);
                      }}
                      onChange={(text) => updateBlock(idx, { text })}
                      onKeyDown={(e) => handleBlockKeyDown(idx, e)}
                    />
                  </div>
                )}

                {(block.type === 'bullet' || block.type === 'numbered') && (
                  <div className="block-list-item">
                    <span className="list-marker">
                      {block.type === 'bullet' ? '•' : String(numberedCounter).padStart(2, '0')}
                    </span>
                    <AutoTextarea
                      value={block.text || ''}
                      autoFocus={shouldFocus}
                      className="block-input"
                      style={alignStyle}
                      placeholder="List item"
                      ariaLabel={`${block.type} list item`}
                      onFocus={() => {
                        if (shouldFocus) setFocusBlockId(null);
                      }}
                      onChange={(text) => updateBlock(idx, { text })}
                      onKeyDown={(e) => handleBlockKeyDown(idx, e)}
                    />
                  </div>
                )}

                {block.type === 'callout' && (
                  <div className="block-callout">
                    <AutoTextarea
                      value={block.text || ''}
                      autoFocus={shouldFocus}
                      className="block-input"
                      style={alignStyle}
                      placeholder="Callout note"
                      ariaLabel="Callout text"
                      onFocus={() => {
                        if (shouldFocus) setFocusBlockId(null);
                      }}
                      onChange={(text) => updateBlock(idx, { text })}
                      onKeyDown={(e) => handleBlockKeyDown(idx, e)}
                    />
                  </div>
                )}

                {block.type === 'code' && (
                  <div className="block-code-wrap">
                    <div className="block-code-head">
                      <select
                        className="block-code-lang"
                        value={block.language || 'plain'}
                        aria-label="Code language"
                        onChange={(e) => updateBlock(idx, { language: e.target.value })}
                      >
                        {['plain', 'javascript', 'typescript', 'python', 'html', 'css', 'sql', 'bash', 'json'].map((lang) => (
                          <option key={lang} value={lang}>{lang}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="ws-tiny-btn"
                        style={{ minHeight: 26, padding: '2px 8px' }}
                        onClick={() => void navigator.clipboard?.writeText(block.text || '')}
                      >
                        Copy
                      </button>
                    </div>
                    <textarea
                      rows={Math.max(3, (block.text || '').split('\n').length)}
                      className="block-code-input"
                      spellCheck={false}
                      value={block.text || ''}
                      placeholder="Write or paste code..."
                      aria-label="Code block"
                      onChange={(e) => updateBlock(idx, { text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Tab') {
                          e.preventDefault();
                          const el = e.currentTarget;
                          const start = el.selectionStart;
                          const end = el.selectionEnd;
                          const val = block.text || '';
                          const next = `${val.slice(0, start)}  ${val.slice(end)}`;
                          updateBlock(idx, { text: next });
                          requestAnimationFrame(() => {
                            el.selectionStart = el.selectionEnd = start + 2;
                          });
                        }
                      }}
                    />
                  </div>
                )}

                {block.type === 'toggle' && (
                  <div className="block-toggle">
                    <div className="toggle-head">
                      <button
                        type="button"
                        className="toggle-btn"
                        aria-expanded={Boolean(block.open)}
                        aria-label={block.open ? 'Collapse toggle block' : 'Expand toggle block'}
                        onClick={() => updateBlock(idx, { open: !block.open })}
                      >
                        {block.open ? '▾' : '▸'}
                      </button>
                      <AutoTextarea
                        value={block.title || ''}
                        className="block-input"
                        style={{ fontWeight: 600, ...(alignStyle || {}) }}
                        placeholder="Toggle summary"
                        ariaLabel="Toggle heading"
                        onChange={(title) => updateBlock(idx, { title })}
                      />
                    </div>
                    {block.open && (
                      <div className="toggle-body">
                        <AutoTextarea
                          value={block.content || ''}
                          className="block-input"
                          style={alignStyle}
                          placeholder="Details inside toggle..."
                          ariaLabel="Toggle details"
                          onChange={(content) => updateBlock(idx, { content })}
                        />
                      </div>
                    )}
                  </div>
                )}

                {block.type === 'table' && (
                  <div className="block-table-wrap">
                    <table className="block-table" style={{ tableLayout: block.colWidths?.length ? 'fixed' : 'auto' }}>
                      {block.colWidths && block.colWidths.length > 0 && (
                        <colgroup>
                          {(block.headers || []).map((_, cIdx) => (
                            <col key={cIdx} style={{ width: `${block.colWidths?.[cIdx] || 180}px` }} />
                          ))}
                        </colgroup>
                      )}
                      <thead>
                        <tr>
                          {(block.headers || []).map((h, cIdx) => (
                            <th key={cIdx} style={{ position: 'relative' }}>
                              <div className="table-head-cell">
                                <input
                                  type="text"
                                  value={h}
                                  aria-label={`Column ${cIdx + 1} header`}
                                  onChange={(e) => {
                                    const headers = [...(block.headers || [])];
                                    headers[cIdx] = e.target.value;
                                    updateBlock(idx, { headers });
                                  }}
                                />
                                <button
                                  type="button"
                                  className="table-del-btn"
                                  disabled={(block.headers || []).length <= 1}
                                  aria-label={`Delete column ${cIdx + 1}`}
                                  title="Delete column"
                                  onClick={() => {
                                    const headers = (block.headers || []).filter((_, i) => i !== cIdx);
                                    const rows = (block.rows || []).map((r) => r.filter((_, i) => i !== cIdx));
                                    const colWidths = block.colWidths
                                      ? block.colWidths.filter((_, i) => i !== cIdx)
                                      : undefined;
                                    updateBlock(idx, { headers, rows, colWidths });
                                  }}
                                >
                                  ×
                                </button>
                              </div>
                              <div
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={`Resize column ${cIdx + 1} (drag or use Left/Right arrows)`}
                                tabIndex={0}
                                className="col-resize-handle"
                                onKeyDown={(e) => {
                                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                                  e.preventDefault();
                                  const cols = (block.headers || []).length;
                                  const widths = Array.from({ length: cols }, (_, i) => block.colWidths?.[i] || 180);
                                  widths[cIdx] = Math.max(84, widths[cIdx] + (e.key === 'ArrowRight' ? 16 : -16));
                                  updateBlock(idx, { colWidths: widths });
                                }}
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  const th = e.currentTarget.parentElement;
                                  if (!th) return;
                                  const table = th.closest('table');
                                  const headerCells = table ? Array.from(table.querySelectorAll('thead th')) : [];
                                  const startWidths = headerCells.map((el) => Math.max(84, Math.round(el.getBoundingClientRect().width)));
                                  const startX = e.clientX;

                                  const onMove = (ev: PointerEvent) => {
                                    const next = [...startWidths];
                                    next[cIdx] = Math.max(84, Math.round(startWidths[cIdx] + (ev.clientX - startX)));
                                    updateBlock(idx, { colWidths: next });
                                  };
                                  const onUp = () => {
                                    window.removeEventListener('pointermove', onMove);
                                    window.removeEventListener('pointerup', onUp);
                                  };
                                  window.addEventListener('pointermove', onMove);
                                  window.addEventListener('pointerup', onUp);
                                }}
                              />
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(block.rows || []).map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cell, cIdx) => {
                              const isLastCol = cIdx === row.length - 1;
                              return (
                                <td key={cIdx} style={isLastCol ? { position: 'relative', paddingRight: 30 } : undefined}>
                                  <input
                                    type="text"
                                    value={cell}
                                    aria-label={`Row ${rIdx + 1} column ${cIdx + 1}`}
                                    onChange={(e) => {
                                      const rows = (block.rows || []).map((r, i) =>
                                        i === rIdx ? r.map((v, j) => (j === cIdx ? e.target.value : v)) : r
                                      );
                                      updateBlock(idx, { rows });
                                    }}
                                  />
                                  {isLastCol && (
                                    <button
                                      type="button"
                                      className="table-del-btn table-row-del-float"
                                      disabled={(block.rows || []).length <= 1}
                                      aria-label={`Delete row ${rIdx + 1}`}
                                      title="Delete row"
                                      onClick={() => {
                                        updateBlock(idx, {
                                          rows: (block.rows || []).filter((_, i) => i !== rIdx)
                                        });
                                      }}
                                    >
                                      ×
                                    </button>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="table-footer-bar">
                      <button
                        type="button"
                        className="ws-tiny-btn"
                        onClick={() => {
                          const cols = (block.headers || []).length || 3;
                          updateBlock(idx, {
                            rows: [...(block.rows || []), Array.from({ length: cols }, () => '')]
                          });
                        }}
                      >
                        + Row
                      </button>
                      <button
                        type="button"
                        className="ws-tiny-btn"
                        onClick={() => {
                          const nextIndex = (block.headers || []).length + 1;
                          const headers = [...(block.headers || []), `Column ${nextIndex}`];
                          const rows = (block.rows || []).map((r) => [...r, '']);
                          const colWidths = block.colWidths ? [...block.colWidths, 180] : undefined;
                          updateBlock(idx, { headers, rows, colWidths });
                        }}
                      >
                        + Column
                      </button>
                    </div>
                  </div>
                )}

                {block.type === 'image' && (
                  <figure className="block-image-figure">
                    {block.url ? (
                      <img
                        src={block.url}
                        alt={block.caption || 'Note image'}
                        className="block-image-el"
                        loading="lazy"
                      />
                    ) : (
                      <div className="block-image-empty">
                        <input
                          type="url"
                          className="ws-search-input"
                          style={{ minHeight: 36, flex: 1 }}
                          placeholder="Paste image URL (https://...) and press Enter"
                          aria-label="Image URL"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const val = e.currentTarget.value.trim();
                              if (val) updateBlock(idx, { url: val });
                            }
                          }}
                        />
                        <label className="btn btn-secondary btn-sm" style={{ margin: 0 }}>
                          Upload
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              void compressCoverFile(file).then((dataUrl) => updateBlock(idx, { url: dataUrl }));
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    )}
                    <figcaption className="block-image-caption">
                      <input
                        type="text"
                        className="block-input"
                        style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}
                        placeholder="Add image caption..."
                        aria-label="Image caption"
                        value={block.caption || ''}
                        onChange={(e) => updateBlock(idx, { caption: e.target.value })}
                      />
                    </figcaption>
                  </figure>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {(() => {
        const activeIdx = activeBlockId ? note.blocks.findIndex((b) => b.id === activeBlockId) : -1;
        const activeBlk = activeIdx >= 0 ? note.blocks[activeIdx] : null;
        if (!activeBlk) return null;
        return (
          <div
            className="mobile-block-bar"
            role="toolbar"
            aria-label="Active block formatting"
            style={keyboardOffset > 0 ? { bottom: `${keyboardOffset}px` } : undefined}
          >
            {mobileTypeOpen && (
              <div className="mobile-type-sheet" role="menu" aria-label="Choose block type">
                {BLOCK_OPTIONS.map((opt) => (
                  <button
                    key={opt.type}
                    type="button"
                    className={`mobile-type-chip${activeBlk.type === opt.type ? ' is-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      changeBlockType(activeIdx, opt.type);
                      setMobileTypeOpen(false);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            <div className="mobile-block-bar-row">
              <button
                type="button"
                className="mobile-bar-btn"
                aria-expanded={mobileTypeOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setMobileTypeOpen((v) => !v)}
              >
                {BLOCK_OPTIONS.find((o) => o.type === activeBlk.type)?.label || 'Type'} ▾
              </button>
              <button
                type="button"
                className="mobile-bar-btn"
                aria-label="Insert block below"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setMobileTypeOpen(false);
                  insertBlockAfter(activeIdx, 'paragraph');
                }}
              >
                +
              </button>
              {activeBlk.type !== 'table' && activeBlk.type !== 'image' && (
                <button
                  type="button"
                  className="mobile-bar-btn"
                  aria-label="Cycle text alignment"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => cycleAlign(activeIdx)}
                >
                  {(activeBlk.align || 'left').slice(0, 1).toUpperCase()}
                </button>
              )}
              <button
                type="button"
                className="mobile-bar-btn"
                disabled={activeIdx === 0}
                aria-label="Move block up"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => moveBlock(activeIdx, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="mobile-bar-btn"
                disabled={activeIdx === note.blocks.length - 1}
                aria-label="Move block down"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => moveBlock(activeIdx, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="mobile-bar-btn"
                disabled={!canMergeAdjacent(note.blocks[activeIdx - 1], activeBlk)}
                aria-label="Merge with block above"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const prevId = note.blocks[activeIdx - 1]?.id || null;
                  mergeBlocks(activeIdx - 1, activeIdx);
                  setActiveBlockId(prevId);
                }}
              >
                ⤴
              </button>
              <button
                type="button"
                className="mobile-bar-btn is-danger"
                aria-label="Delete block"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setMobileTypeOpen(false);
                  deleteBlock(activeIdx);
                  setActiveBlockId(null);
                }}
              >
                ×
              </button>
              <button
                type="button"
                className="mobile-bar-btn"
                style={{ marginLeft: 'auto' }}
                onClick={() => {
                  setMobileTypeOpen(false);
                  setActiveBlockId(null);
                  (document.activeElement as HTMLElement | null)?.blur?.();
                }}
              >
                Done
              </button>
            </div>
          </div>
        );
      })()}

      <div className="insert-bar" data-open={String(pickerOpen)} tabIndex={0}>
        <button
          type="button"
          className="btn btn-primary btn-sm insert-trigger-btn"
          aria-expanded={pickerOpen}
          onClick={() => setPickerOpen((v) => !v)}
        >
          + Add block
        </button>

        {pickerOpen && (
          <div className="block-picker-popover" role="region" aria-label="Choose a block type to insert">
            {BLOCK_OPTIONS.map((opt) => (
              <button key={opt.type} type="button" className="picker-option" onClick={() => insertBlock(opt.type)}>
                <strong>{opt.label}</strong>
                <small>{opt.desc}</small>
              </button>
            ))}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
