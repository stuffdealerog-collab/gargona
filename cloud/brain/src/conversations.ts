// Conversations of the cloud brain: the history of a creator's thread, kept on the gateway.
//
// Why on the gateway and not sent by the app: the history goes to Anthropic on OUR account, so it must
// be what the brain and the editor really said. A client that could send `history` could write
// assistant turns of its own (a prefilled jailbreak on our key). The app only names the conversation.
//
// What is kept: the messages of finished tasks, with every image replaced by a short note (frames of
// the creator's footage are not stored on our server, and they would be paid for again on every later
// request; the brain looks again when it needs to). A conversation is per user and is forgotten
// CLOUD_TASK_LIMITS.conversationTtlMs (7 days) after its last task, or at once on DELETE.
//
// The gateway implements ConversationStore on its database (SQLite / Postgres, stream 6); the memory
// store is for tests and a single-process dev gateway.
import type { Route } from "./config.ts";
import { CLOUD_TASK_LIMITS } from "./contract.ts";
import type { TaskResult } from "./harness.ts";
import { ROUTINE_TOOLSET } from "./policy.ts";
import type { BetaMessageParam } from "./types.ts";

export interface StoredConversation {
  id: string;
  userId: string;
  /** Valid as `history` for the next task (append-only, sealed, images replaced). */
  messages: BetaMessageParam[];
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  /** Tasks run in this conversation. */
  tasks: number;
  /**
   * The kind of task the conversation runs (that of its first task). Fixed: a creative history holds
   * Sonnet / Opus thinking, fallback markers and server-tool blocks a routine request on Haiku
   * cannot take back, so a task of the other kind starts a new conversation. Optional for stores
   * that do not keep it yet: conversationKind() then infers it from the history.
   */
  kind?: Route;
}

export interface ConversationStore {
  /** The conversation, or null when there is none for this user (another user's id is "none"), or it expired. */
  get(userId: string, id: string): Promise<StoredConversation | null>;
  put(conversation: StoredConversation): Promise<void>;
  delete(userId: string, id: string): Promise<boolean>;
}

export class MemoryConversationStore implements ConversationStore {
  private readonly rows = new Map<string, StoredConversation>();
  private readonly now: () => number;

  constructor(opts: { now?: () => number } = {}) {
    this.now = opts.now || (() => Date.now());
  }

  private key(userId: string, id: string): string {
    return `${userId}\u0000${id}`;
  }

  async get(userId: string, id: string): Promise<StoredConversation | null> {
    const row = this.rows.get(this.key(userId, id));
    if (!row) return null;
    if (row.expiresAt <= this.now()) {
      this.rows.delete(this.key(userId, id));
      return null;
    }
    return structuredClone(row);
  }

  async put(c: StoredConversation): Promise<void> {
    this.rows.set(this.key(c.userId, c.id), structuredClone(c));
  }

  async delete(userId: string, id: string): Promise<boolean> {
    return this.rows.delete(this.key(userId, id));
  }

  /** Drop expired conversations; returns how many. */
  purgeExpired(): number {
    let n = 0;
    for (const [k, row] of this.rows) {
      if (row.expiresAt <= this.now()) {
        this.rows.delete(k);
        n++;
      }
    }
    return n;
  }

  get size(): number {
    return this.rows.size;
  }
}

const IMAGE_NOTE = (n: number) => `[${n === 1 ? "an image" : `${n} images`} from an earlier task, not kept: look again if you need it]`;

type Block = Record<string, unknown> & { type: string };

/** Replace runs of image blocks in a content list with one text note each. */
function withoutImages(blocks: Block[]): Block[] {
  const out: Block[] = [];
  let run = 0;
  const flush = () => {
    if (run) out.push({ type: "text", text: IMAGE_NOTE(run) });
    run = 0;
  };
  for (const b of blocks) {
    if (b.type === "image") {
      run++;
      continue;
    }
    flush();
    if (b.type === "tool_result" && Array.isArray(b.content)) out.push({ ...b, content: withoutImages(b.content as Block[]) });
    else out.push(b);
  }
  flush();
  return out;
}

/** The history as stored: a deep copy with the images of user turns (and of tool results in them) replaced by notes. */
export function historyForStorage(messages: readonly BetaMessageParam[]): BetaMessageParam[] {
  return messages.map((m) => {
    const copy = structuredClone(m) as BetaMessageParam;
    if (copy.role !== "user" || typeof copy.content === "string") return copy;
    return { ...copy, content: withoutImages(copy.content as unknown as Block[]) as unknown as BetaMessageParam["content"] };
  });
}

/**
 * Which history a finished task leaves for the next one. Kept as it was before the task: nothing ran
 * (region, the spend-limit pause), the brain declined (the declined request is not carried into later
 * turns; what the task changed is in the project and the next editor context shows it), or no answer
 * of the brain was added at all (an error, a stop or the budget before the first response, a prompt
 * too long for the context window): a prompt that got no answer is not carried either, so the history
 * never holds two creator turns in a row. Otherwise the task's whole conversation.
 */
export function historyAfter(prior: readonly BetaMessageParam[], r: TaskResult): BetaMessageParam[] {
  if (r.status === "region_unavailable" || r.status === "refused") return [...prior];
  const added = r.messages.slice(prior.length);
  if (!added.some((m) => m.role === "assistant")) return [...prior];
  return r.messages;
}

/** A new stored conversation, or the next state of an existing one, after a task of `kind`. */
export function nextConversation(o: { userId: string; id: string; previous: StoredConversation | null; messages: BetaMessageParam[]; now: number; ttlMs?: number; kind?: Route }): StoredConversation {
  const ttl = o.ttlMs ?? CLOUD_TASK_LIMITS.conversationTtlMs;
  const kind = (o.previous && conversationKind(o.previous)) || o.kind;
  return {
    id: o.id,
    userId: o.userId,
    messages: historyForStorage(o.messages),
    createdAt: o.previous?.createdAt ?? o.now,
    updatedAt: o.now,
    expiresAt: o.now + ttl,
    tasks: (o.previous?.tasks ?? 0) + 1,
    ...(kind ? { kind } : {}),
  };
}

/**
 * The kind of task a stored conversation runs: its `kind`, or, from a store that does not keep it, what
 * its history shows (a fallback marker, a server tool, routine_delegate or a tool outside the routine
 * toolset only happen in creative tasks), or null when nothing tells.
 */
export function conversationKind(c: Pick<StoredConversation, "kind" | "messages">): Route | null {
  if (c.kind === "creative" || c.kind === "routine") return c.kind;
  for (const m of c.messages) {
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    for (const b of m.content as unknown as Block[]) {
      if (b.type === "fallback" || b.type === "server_tool_use") return "creative";
      if (b.type === "tool_use" && !ROUTINE_TOOLSET.includes(String(b.name))) return "creative";
    }
  }
  return null;
}
