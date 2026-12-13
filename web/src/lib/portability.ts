import type { NoteBlock, NoteRecord } from '@shared/schema';

function makeBlockId() {
  return `b-${Math.random().toString(36).slice(2, 8)}`;
}

export function noteToMarkdown(note: NoteRecord): string {
  const lines: string[] = [`# ${note.title || 'Untitled Note'}`, ''];
  let num = 0;

  for (const block of note.blocks) {
    if (block.type === 'numbered') num += 1;
    else num = 0;

    switch (block.type) {
      case 'h1':
        lines.push(`# ${block.text || ''}`, '');
        break;
      case 'h2':
        lines.push(`## ${block.text || ''}`, '');
        break;
      case 'h3':
        lines.push(`### ${block.text || ''}`, '');
        break;
      case 'checklist':
        lines.push(`- [${block.checked ? 'x' : ' '}] ${block.text || ''}`);
        break;
      case 'bullet':
        lines.push(`- ${block.text || ''}`);
        break;
      case 'numbered':
        lines.push(`${num}. ${block.text || ''}`);
        break;
      case 'callout':
        lines.push(`> ${block.text || ''}`, '');
        break;
      case 'code':
        lines.push(`\`\`\`${block.language && block.language !== 'plain' ? block.language : ''}`, block.text || '', '```', '');
        break;
      case 'toggle':
        lines.push(`<details><summary>${block.title || ''}</summary>`, '', block.content || '', '', '</details>', '');
        break;
      case 'table': {
        const headers = block.headers || [];
        const rows = block.rows || [];
        if (headers.length > 0) {
          lines.push(`| ${headers.join(' | ')} |`);
          lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
          rows.forEach((r) => lines.push(`| ${r.join(' | ')} |`));
          lines.push('');
        }
        break;
      }
      case 'image':
        if (block.url) {
          lines.push(`![${block.caption || 'image'}](${block.url})`, '');
        }
        break;
      default:
        lines.push(block.text || '', '');
        break;
    }
  }

  return lines.join('\n').trim() + '\n';
}

export function parseMarkdownToNote(raw: string, fallbackTitle: string): { title: string; blocks: NoteBlock[] } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let title = fallbackTitle.replace(/\.(md|txt)$/i, '');
  const blocks: NoteBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('# ') && blocks.length === 0) {
      title = trimmed.slice(2).trim() || title;
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'plain';
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ id: makeBlockId(), type: 'code', language, text: codeLines.join('\n') });
      continue;
    } else if (trimmed.startsWith('### ')) {
      blocks.push({ id: makeBlockId(), type: 'h3', text: trimmed.slice(4).trim() });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ id: makeBlockId(), type: 'h2', text: trimmed.slice(3).trim() });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ id: makeBlockId(), type: 'h1', text: trimmed.slice(2).trim() });
    } else if (/^[-*]\s+\[([ xX])\]\s+/.test(trimmed)) {
      const m = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
      blocks.push({
        id: makeBlockId(),
        type: 'checklist',
        checked: m?.[1].toLowerCase() === 'x',
        text: m?.[2] || ''
      });
    } else if (/^[-*]\s+/.test(trimmed)) {
      blocks.push({ id: makeBlockId(), type: 'bullet', text: trimmed.replace(/^[-*]\s+/, '') });
    } else if (/^\d+\.\s+/.test(trimmed)) {
      blocks.push({ id: makeBlockId(), type: 'numbered', text: trimmed.replace(/^\d+\.\s+/, '') });
    } else if (trimmed.startsWith('> ')) {
      blocks.push({ id: makeBlockId(), type: 'callout', text: trimmed.slice(2).trim() });
    } else if (trimmed.startsWith('|') && trimmed.endsWith('|') && i + 1 < lines.length && lines[i + 1].includes('---')) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push({ id: makeBlockId(), type: 'table', headers, rows: rows.length ? rows : [headers.map(() => '')] });
      continue;
    } else {
      blocks.push({ id: makeBlockId(), type: 'paragraph', text: trimmed });
    }
    i += 1;
  }

  return {
    title,
    blocks: blocks.length > 0 ? blocks : [{ id: makeBlockId(), type: 'paragraph', text: '' }]
  };
}

export interface ParsedKeepNote {
  title: string;
  blocks: NoteBlock[];
  labels: string[];
  pinned: boolean;
  trashed: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export function isGoogleKeepNote(item: unknown): item is Record<string, unknown> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const obj = item as Record<string, unknown>;
  return (
    'textContent' in obj ||
    'textContentHtml' in obj ||
    'listContent' in obj ||
    'userEditedTimestampUsec' in obj ||
    'createdTimestampUsec' in obj ||
    'annotations' in obj ||
    'attachments' in obj ||
    ('color' in obj && ('isPinned' in obj || 'isArchived' in obj || 'isTrashed' in obj))
  );
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

function parseUsecTimestamp(val: unknown): number | undefined {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  // Keep exports timestamps in microseconds; convert to milliseconds.
  const ms = num > 1e13 ? Math.floor(num / 1000) : Math.floor(num);
  return ms > 946684800000 ? ms : undefined;
}

export function parseGoogleKeepNote(item: Record<string, unknown>, fallbackTitle: string): ParsedKeepNote {
  const rawTitle = String(item.title || '').trim();
  const cleanFallback = fallbackTitle.replace(/\.(json|md|txt)$/i, '').trim();
  const blocks: NoteBlock[] = [];

  if (Array.isArray(item.listContent)) {
    for (const entry of item.listContent) {
      if (!entry || typeof entry !== 'object') continue;
      const row = entry as Record<string, unknown>;
      const text = String(row.text ?? '').trim();
      if (!text && !row.isChecked) continue;
      blocks.push({
        id: makeBlockId(),
        type: 'checklist',
        text: text || 'Checklist item',
        checked: Boolean(row.isChecked)
      });
    }
  }

  const rawBody =
    typeof item.textContent === 'string' && item.textContent.trim()
      ? item.textContent
      : typeof item.textContentHtml === 'string' && item.textContentHtml.trim()
        ? htmlToPlainText(item.textContentHtml)
        : '';

  if (rawBody) {
    // Prefix a blank heading guard if line 1 starts with "# " so parseMarkdownToNote keeps it as a body block.
    const safeBody = rawBody.trimStart().startsWith('# ') ? `## ${rawBody.trimStart().slice(2)}` : rawBody;
    const parsed = parseMarkdownToNote(safeBody, rawTitle || cleanFallback);
    blocks.push(...parsed.blocks.filter((b) => b.type !== 'paragraph' || Boolean(b.text?.trim())));
  }

  if (Array.isArray(item.annotations)) {
    for (const ann of item.annotations) {
      if (!ann || typeof ann !== 'object') continue;
      const a = ann as Record<string, unknown>;
      const url = String(a.url || '').trim();
      const annTitle = String(a.title || '').trim();
      if (!url) continue;
      blocks.push({
        id: makeBlockId(),
        type: 'bullet',
        text: annTitle ? `${annTitle}: ${url}` : url
      });
    }
  }

  if (Array.isArray(item.attachments)) {
    for (const att of item.attachments) {
      if (!att || typeof att !== 'object') continue;
      const a = att as Record<string, unknown>;
      const filePath = String(a.filePath || '').trim();
      if (!filePath) continue;
      blocks.push({
        id: makeBlockId(),
        type: 'callout',
        text: `Keep attachment: ${filePath}`
      });
    }
  }

  const labels = Array.isArray(item.labels)
    ? item.labels
        .map((l) => {
          if (typeof l === 'string') return l.trim();
          if (l && typeof l === 'object') return String((l as Record<string, unknown>).name || '').trim();
          return '';
        })
        .filter(Boolean)
    : [];

  const firstTextLine = blocks.find((b) => b.text?.trim())?.text?.trim().slice(0, 64);
  const title = rawTitle || cleanFallback || firstTextLine || 'Imported Keep Note';
  const updatedAt = parseUsecTimestamp(item.userEditedTimestampUsec);
  const createdAt = parseUsecTimestamp(item.createdTimestampUsec) ?? updatedAt;

  return {
    title,
    blocks: blocks.length > 0 ? blocks : [{ id: makeBlockId(), type: 'paragraph', text: '' }],
    labels,
    pinned: Boolean(item.isPinned),
    trashed: Boolean(item.isTrashed),
    createdAt,
    updatedAt
  };
}

declare global {
  interface Window {
    PilahNative?: {
      saveTextFile: (filename: string, mime: string, content: string) => void;
      setDarkTheme?: (dark: boolean) => void;
    };
  }
}

export function downloadTextFile(filename: string, content: string, mime: string): void {
  if (window.PilahNative?.saveTextFile) {
    window.PilahNative.saveTextFile(filename, mime, content);
    return;
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
