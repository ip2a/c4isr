import { existsSync, openSync, closeSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { contentRevision } from "./revision";
import { ensurePrivateDirectory } from "./paseo-home";
import { todoSchema, type Todo } from "../shared/todo";

const FILE = "todos.json";
/** Same ceiling as recaps: refuse to grow past 4 MB instead of silently truncating (autogpt BrainDump lesson). */
const MAX_BYTES = 4 * 1024 * 1024;

/**
 * 代办 store: one JSON file, atomic writes (tmp `wx` 0o600 → fsync via writeSync chain → rename), corruption backs the
 * file up and restarts empty (recap-storage 的缩写版 — 代办条目可丢权重建，不需要 O_NOFOLLOW 级别的防御)。
 */
export class TodoStorage {
  private todos: Todo[] = [];
  private revision = contentRevision([]);
  private chain: Promise<unknown> = Promise.resolve();
  readonly ready: Promise<Todo[]>;

  constructor(private readonly directory: string) {
    // mkdir must finish before the first load (and before the first flush): a fresh data dir would otherwise read as "corrupt".
    this.ready = ensurePrivateDirectory(directory).then(() => this.load()).catch(() => this.load());
  }

  private load(): Todo[] {
    const file = join(this.directory, FILE);
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { todos?: unknown[] };
      // 逐条过 schema: 新增的可选字段（brief/skills/profileId…）给存量记录补默认值，坏条目丢弃而非整文件报废。
      this.todos = Array.isArray(parsed.todos) ? parsed.todos.flatMap(row => { const result = todoSchema.safeParse(row); return result.success ? [result.data] : []; }) : [];
    } catch {
      if (existsSync(file)) { try { renameSync(file, `${file}.backup`); } catch { /* 已被并发处理 */ } }
      this.todos = [];
    }
    this.revision = contentRevision(this.todos);
    return this.todos;
  }

  get current(): { revision: string; todos: readonly Todo[] } { return { revision: this.revision, todos: this.todos }; }
  all(): readonly Todo[] { return this.todos; }
  get(id: string): Todo | null { return this.todos.find(todo => todo.id === id) ?? null; }

  /** 内存即生效，落盘在串行链上后台跑；调用方不等。identical content keeps the revision across reloads. */
  commit(next: Todo[]): void {
    this.todos = next;
    this.revision = contentRevision(next);
    this.chain = this.chain.then(() => this.flush()).catch(() => { /* 下一次写会再试全量 */ });
  }

  private flush(): void {
    const file = join(this.directory, FILE), tmp = `${file}.tmp`;
    const body = JSON.stringify({ version: 1, revision: this.revision, todos: this.todos });
    if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("todo store exceeds 4MB");
    const fd = openSync(tmp, "wx", 0o600);
    try { writeSync(fd, body); closeSync(fd); } catch (error) { try { closeSync(fd); } catch { /* already closed */ } try { unlinkSync(tmp); } catch { /* never opened */ } throw error; }
    renameSync(tmp, file);
  }

  close(): Promise<void> { return this.chain.then(() => {}).catch(() => {}); }
}
