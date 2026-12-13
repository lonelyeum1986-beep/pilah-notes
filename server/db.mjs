import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const DB_PATH = process.env.PILAH_DB_PATH || path.join(DATA_DIR, 'pilah.sqlite');

export function openDatabase() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      pin_hash TEXT,
      font_scale TEXT NOT NULL DEFAULT '1',
      display_name TEXT,
      avatar_data TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      vault_unlocked_until INTEGER
    );

    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      locked INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES notes(id) ON DELETE CASCADE,
      level INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      locked INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      tags_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      cover_image TEXT,
      blocks_encrypted TEXT NOT NULL,
      created_at INTEGER,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  // Migrate existing SQLite databases created before Trash, cover image, and profile columns.
  const noteCols = db.prepare('PRAGMA table_info(notes)').all();
  if (!noteCols.some((c) => c.name === 'deleted_at')) {
    db.exec('ALTER TABLE notes ADD COLUMN deleted_at INTEGER;');
  }
  if (!noteCols.some((c) => c.name === 'cover_image')) {
    db.exec('ALTER TABLE notes ADD COLUMN cover_image TEXT;');
  }
  if (!noteCols.some((c) => c.name === 'pinned')) {
    db.exec('ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;');
  }
  if (!noteCols.some((c) => c.name === 'tags_json')) {
    db.exec("ALTER TABLE notes ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!noteCols.some((c) => c.name === 'sort_order')) {
    db.exec('ALTER TABLE notes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;');
  }
  if (!noteCols.some((c) => c.name === 'created_at')) {
    db.exec('ALTER TABLE notes ADD COLUMN created_at INTEGER;');
    db.exec('UPDATE notes SET created_at = updated_at WHERE created_at IS NULL;');
  }
  const folderCols = db.prepare('PRAGMA table_info(folders)').all();
  if (!folderCols.some((c) => c.name === 'deleted_at')) {
    db.exec('ALTER TABLE folders ADD COLUMN deleted_at INTEGER;');
  }
  const userCols = db.prepare('PRAGMA table_info(users)').all();
  if (!userCols.some((c) => c.name === 'display_name')) {
    db.exec('ALTER TABLE users ADD COLUMN display_name TEXT;');
  }
  if (!userCols.some((c) => c.name === 'avatar_data')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_data TEXT;');
  }

  return db;
}
