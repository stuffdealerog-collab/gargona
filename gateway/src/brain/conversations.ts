/**
 * ConversationStore of the cloud brain on the gateway's database (cloud/brain/src/conversations.ts:
 * "The gateway implements ConversationStore on its database (SQLite / Postgres, stream 6)").
 * A conversation belongs to one user: another user's id reads as "none". Expired rows read as none
 * and are deleted by `purgeExpired` (the brain sweep calls it).
 */
import { int, type SqlDb } from "../storage/db.ts";

/** cloud/brain StoredConversation (messages are the brain's BetaMessageParam[], opaque here). */
export interface StoredConversation {
  id: string;
  userId: string;
  messages: unknown[];
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  tasks: number;
  /** The kind of task the conversation runs, fixed by its first task (cloud/brain conversations.ts). */
  kind?: "creative" | "routine";
}

interface Row {
  user_id: string;
  id: string;
  messages: string;
  tasks: unknown;
  created_at: unknown;
  updated_at: unknown;
  expires_at: unknown;
  kind?: unknown;
}

export class SqlConversationStore {
  private readonly db: SqlDb;
  private readonly now: () => number;

  constructor(db: SqlDb, opts: { now?: () => number } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
  }

  async get(userId: string, id: string): Promise<StoredConversation | null> {
    const r = await this.db.get<Row>("SELECT * FROM brain_conversations WHERE user_id = ? AND id = ?", [userId, id]);
    if (!r || int(r.expires_at) <= this.now()) return null;
    return {
      id: r.id,
      userId: r.user_id,
      messages: JSON.parse(r.messages) as unknown[],
      createdAt: int(r.created_at),
      updatedAt: int(r.updated_at),
      expiresAt: int(r.expires_at),
      tasks: int(r.tasks),
      ...(r.kind === "creative" || r.kind === "routine" ? { kind: r.kind } : {}),
    };
  }

  async put(c: StoredConversation): Promise<void> {
    await this.db.run(
      // kind is fixed by the first task: a later put never changes a kind already stored.
      `INSERT INTO brain_conversations (user_id, id, messages, tasks, created_at, updated_at, expires_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, id) DO UPDATE SET messages = excluded.messages, tasks = excluded.tasks, updated_at = excluded.updated_at, expires_at = excluded.expires_at, kind = COALESCE(brain_conversations.kind, excluded.kind)`,
      [c.userId, c.id, JSON.stringify(c.messages), c.tasks, c.createdAt, c.updatedAt, c.expiresAt, c.kind === "creative" || c.kind === "routine" ? c.kind : null],
    );
  }

  async delete(userId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM brain_conversations WHERE user_id = ? AND id = ?", [userId, id])).changes > 0;
  }

  async purgeExpired(): Promise<number> {
    return (await this.db.run("DELETE FROM brain_conversations WHERE expires_at <= ?", [this.now()])).changes;
  }
}
