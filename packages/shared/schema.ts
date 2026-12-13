export type BlockType =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'checklist'
  | 'bullet'
  | 'numbered'
  | 'toggle'
  | 'callout'
  | 'code'
  | 'table'
  | 'image';

export interface NoteBlock {
  id: string;
  type: BlockType;
  text?: string;
  language?: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  checked?: boolean;
  title?: string;
  content?: string;
  open?: boolean;
  headers?: string[];
  rows?: string[][];
  colWidths?: number[];
  url?: string;
  caption?: string;
}

export interface FolderRecord {
  id: string;
  name: string;
  locked: boolean;
  sortOrder: number;
  updatedAt: number;
  deletedAt?: number | null;
  noteCount?: number;
}

export interface NoteRecord {
  id: string;
  folderId: string;
  parentId: string | null;
  level: 1 | 2 | 3;
  title: string;
  locked: boolean;
  pinned?: boolean;
  tags?: string[];
  sortOrder?: number;
  redacted?: boolean;
  coverImage?: string | null;
  blocks: NoteBlock[];
  createdAt?: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName?: string;
  avatarData?: string | null;
  hasPin: boolean;
  fontScale: '0.88' | '1' | '1.2';
}

export interface WorkspacePayload {
  user: UserProfile;
  vaultUnlocked: boolean;
  vaultExpiresAt: number | null;
  folders: FolderRecord[];
  trashedFolders: FolderRecord[];
  notes: NoteRecord[];
  trashedNotes: NoteRecord[];
}

export const MAX_NESTING_LEVEL = 3;

export function createBlock(type: BlockType, id: string): NoteBlock {
  switch (type) {
    case 'h1':
      return { id, type, text: 'New Heading' };
    case 'h2':
      return { id, type, text: 'New Section' };
    case 'h3':
      return { id, type, text: 'Sub-heading' };
    case 'checklist':
      return { id, type, text: 'New checklist item', checked: false };
    case 'bullet':
      return { id, type, text: 'List point' };
    case 'numbered':
      return { id, type, text: 'Step item' };
    case 'toggle':
      return {
        id,
        type,
        title: 'Tap to expand details',
        content: 'Write details inside this toggle.',
        open: true
      };
    case 'callout':
      return { id, type, text: 'Important note or reminder.' };
    case 'code':
      return { id, type, language: 'plain', text: '' };
    case 'table':
      return {
        id,
        type,
        headers: ['Item', 'Notes', 'Status'],
        rows: [['Row 1', 'Details', 'Ready']]
      };
    case 'image':
      return { id, type, caption: 'Offline-cached diagram placeholder.' };
    default:
      return { id, type: 'paragraph', text: '' };
  }
}

export type StarterTemplateKey = 'todo' | 'journal' | 'expenses' | 'recipes';

export function buildStarterTemplate(
  kind: StarterTemplateKey,
  makeId: (prefix: string) => string
): { title: string; blocks: NoteBlock[] } {
  switch (kind) {
    case 'journal':
      return {
        title: 'Daily Journal Entry',
        blocks: [
          { id: makeId('b'), type: 'h2', text: 'What went well today' },
          { id: makeId('b'), type: 'paragraph', text: 'Write one calm moment or small win from today.' },
          { id: makeId('b'), type: 'h2', text: 'On my mind for tomorrow' },
          { id: makeId('b'), type: 'bullet', text: 'First priority for tomorrow morning' }
        ]
      };
    case 'expenses':
      return {
        title: 'Weekly Expense Tracker',
        blocks: [
          { id: makeId('b'), type: 'paragraph', text: 'Simple household expense ledger without spreadsheet formulas.' },
          {
            id: makeId('b'),
            type: 'table',
            headers: ['Day', 'Item', 'Amount'],
            rows: [
              ['Monday', 'Groceries', '[REAL DATA]'],
              ['Wednesday', 'Transit pass', '[REAL DATA]']
            ]
          }
        ]
      };
    case 'recipes':
      return {
        title: 'Ginger Chicken Soup Recipe',
        blocks: [
          { id: makeId('b'), type: 'h2', text: 'Ingredients' },
          { id: makeId('b'), type: 'checklist', text: '500g bone-in chicken thighs', checked: false },
          { id: makeId('b'), type: 'checklist', text: '4cm fresh ginger, sliced', checked: false },
          {
            id: makeId('b'),
            type: 'toggle',
            title: 'Cooking steps (35 minutes)',
            content: 'Simmer chicken with ginger and garlic for 25 minutes, then season with salt and scallions.',
            open: true
          }
        ]
      };
    default:
      return {
        title: 'Daily To-Do List',
        blocks: [
          { id: makeId('b'), type: 'h2', text: 'Morning Priorities' },
          { id: makeId('b'), type: 'checklist', text: 'Pick up prescription from pharmacy', checked: false },
          { id: makeId('b'), type: 'checklist', text: 'Water balcony plants', checked: false },
          { id: makeId('b'), type: 'callout', text: 'Keep the list short so every task feels reachable today.' }
        ]
      };
  }
}
