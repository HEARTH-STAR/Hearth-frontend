import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Accounts, DotRow } from './accounts.js';

/**
 * AccountStore kept in one SQLite file instead of Postgres, for a host that gives the app a disk but
 * no database server (Launchpad). Same tables and rules as drizzle/; WAL, because the old release may
 * still have the file open while a new one starts.
 */
export class FileAccountStore implements Accounts {
  private db: DatabaseSync;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS dots (dot_id TEXT PRIMARY KEY, dot_name TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(user_id));
      CREATE TABLE IF NOT EXISTS sign_ins (sign_in_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, signed_in_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS dots_user_id_idx ON dots(user_id);
      CREATE INDEX IF NOT EXISTS sign_ins_user_id_signed_in_at_idx ON sign_ins(user_id, signed_in_at);`);
  }
  close() {
    this.db.close();
  }
  private run(sql: string, ...values: string[]) {
    return Number(this.db.prepare(sql).run(...values).changes);
  }
  async saveUser(userId: string, username: string) {
    this.run(
      'INSERT INTO users VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username',
      userId,
      username,
    );
  }
  async hasUser(userId: string) {
    return !!this.db.prepare('SELECT 1 FROM users WHERE user_id=?').get(userId);
  }
  async ensureUser(
    userId: string,
    username: (userId: string) => Promise<string | null>,
  ) {
    if (await this.hasUser(userId)) return;
    this.run(
      'INSERT INTO users VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING',
      userId,
      (await username(userId)) || userId,
    );
  }
  async recordSignIn(signInId: string, userId: string, signedInAt: Date) {
    return (
      this.run(
        'INSERT INTO sign_ins VALUES (?, ?, ?) ON CONFLICT(sign_in_id) DO NOTHING',
        signInId,
        userId,
        signedInAt.toISOString(),
      ) > 0
    );
  }
  async addDot(dotId: string, dotName: string, userId: string) {
    this.run('INSERT INTO dots VALUES (?, ?, ?)', dotId, dotName, userId);
  }
  async renameDot(dotId: string, dotName: string) {
    this.run('UPDATE dots SET dot_name=? WHERE dot_id=?', dotName, dotId);
  }
  async removeDot(dotId: string) {
    this.run('DELETE FROM dots WHERE dot_id=?', dotId);
  }
  async dots(userId: string) {
    return this.db
      .prepare(
        'SELECT dot_id AS dotId, dot_name AS dotName, user_id AS userId FROM dots WHERE user_id=?',
      )
      .all(userId) as unknown as DotRow[];
  }
  async ownedDotIds(userId: string) {
    return new Set((await this.dots(userId)).map((dot) => dot.dotId));
  }
  async owns(userId: string, dotId: string) {
    return (await this.ownerOf(dotId)) === userId;
  }
  async ownerOf(dotId: string) {
    const row = this.db
      .prepare('SELECT user_id AS userId FROM dots WHERE dot_id=?')
      .get(dotId) as { userId: string } | undefined;
    return row?.userId;
  }
  async deleteUser(userId: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.run('DELETE FROM dots WHERE user_id=?', userId);
      this.run('DELETE FROM users WHERE user_id=?', userId);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
