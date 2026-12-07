import { t } from "../shared/text";
import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { completionSnoozeSchema, defaultObservatorySettings, defaultViewPreferences, getPreferences, observatorySettingsSchema, savedViewSchema, updatePreferences, viewPreferencesSchema,
  type CompletionSnooze, type ObservatorySettings, type PreferencesSnapshot, type PreferencesUpdate, type PreferencesUpdateResult, type SavedView, type ViewPreferences } from "../shared/preferences";
import type { HabitsSettings } from "../shared/habits";
import { telemetryDirectory } from "./telemetry";
import { ensurePrivateDirectory } from "./paseo-home";

const storedViewSchema = z.object({ key: z.string().min(1).max(256), updatedAt: z.iso.datetime({ offset: true }), view: viewPreferencesSchema, savedViews: z.array(savedViewSchema).max(12) });
// `settings` is optional: files written before 2.13 have none (and 2.12 ignores the key).
// v1 is the pre-scope file (range enum without 90 天); older plugin versions can still read it, so it is
// kept untouched once the v2 file exists (first successful write) and never written again.
const v1FileSchema = z.object({ version: z.literal(1), revision: z.number().int().nonnegative(), views: z.array(storedViewSchema).max(32), snoozes: z.array(completionSnoozeSchema).max(2000),
  settings: observatorySettingsSchema.partial().optional() });
const v2FileSchema = z.object({ version: z.literal(2), revision: z.number().int().nonnegative(), views: z.array(storedViewSchema).max(32), snoozes: z.array(completionSnoozeSchema).max(2000),
  settings: observatorySettingsSchema.partial().optional() });
type StoredView = z.infer<typeof storedViewSchema>;

export class PreferencesStore {
  private readonly directory: string;
  private readonly file: string;
  private readonly legacyFile: string;
  private readonly now: () => number;
  private readonly habits: () => Partial<Pick<HabitsSettings, "defaultRange" | "defaultSort" | "defaultViewMode">>;
  private revision = 0;
  private views = new Map<string, StoredView>();
  private snoozes: CompletionSnooze[] = [];
  private settings: ObservatorySettings = { ...defaultObservatorySettings };
  private error: string | null = null;
  private corrupt: string | null = null;
  private closed = false;
  private mutations: Promise<void>;

  constructor(options: { directory?: string; now?: () => number; habits?: () => Partial<Pick<HabitsSettings, "defaultRange" | "defaultSort" | "defaultViewMode">> } = {}) {
    this.directory = options.directory ?? telemetryDirectory();
    this.file = join(this.directory, "preferences-v2.json");
    this.legacyFile = join(this.directory, "preferences.json");
    this.now = options.now ?? Date.now; this.habits = options.habits ?? (() => ({ defaultRange: undefined, defaultSort: undefined, defaultViewMode: undefined }));
    this.mutations = this.load();
  }

  private async load() {
    // The v2 file wins once it exists; an unreadable v2 falls back to the untouched v1 (its data predates the upgrade).
    for (const [file, schema] of [[this.file, v2FileSchema], [this.legacyFile, v1FileSchema]] as const) {
      try {
        if ((await stat(file)).size > 32_000_000) throw new Error("preferences exceed storage limit");
        const data = schema.parse(JSON.parse(await readFile(file, "utf8")));
        this.revision = data.revision;
        for (const view of data.views) this.views.set(view.key, view);
        this.snoozes = data.snoozes;
        this.settings = { ...defaultObservatorySettings, ...data.settings };
        return;
      } catch (error) {
        if ((error as { code?: string }).code !== "ENOENT" && file === this.legacyFile) {
          this.corrupt = file;
          this.error = t("serverPreferences.m001");
        }
      }
    }
  }

  private current(viewKey: string): PreferencesSnapshot {
    const stored = this.views.get(viewKey);
    // The live view never carries search text (older clients saved it and it followed people to other devices); saved views keep theirs.
    return structuredClone({ revision: this.revision, view: { ...(stored?.view ?? defaultViewPreferences(viewKey, this.habits())), query: "" }, savedViews: stored?.savedViews ?? [],
      snoozes: this.snoozes.filter(snooze => Date.parse(snooze.until) > this.now()), error: this.error, settings: { ...this.settings } });
  }

  /** What the server-side attention summary needs: live snoozes and the host settings. */
  async attentionInputs(): Promise<{ snoozes: CompletionSnooze[]; settings: ObservatorySettings }> {
    await this.mutations;
    return { snoozes: this.snoozes.filter(snooze => Date.parse(snooze.until) > this.now()).map(snooze => ({ ...snooze })), settings: { ...this.settings } };
  }

  async get(viewKey: string): Promise<PreferencesSnapshot> {
    getPreferences.input.parse({ viewKey });
    await this.mutations;
    // 第一票: the global project/time scope (`<host>:<workspace|global>:scope`) is created once, inheriting the
    // stored overview values, else the archived ones, else defaults. Writing it here keeps the migration idempotent —
    // later overview/archives edits never rewrite it.
    if (viewKey.endsWith(":scope") && !this.views.has(viewKey)) await this.migrateScope(viewKey);
    return this.current(viewKey);
  }

  /** First read of a scope key: seed it from the普通视图, then the归档视图, then defaults, and persist once. */
  private async migrateScope(viewKey: string) {
    const from = this.views.get(viewKey.replace(/:scope$/, ":overview"))?.view ?? this.views.get(viewKey.replace(/:scope$/, ":archives"))?.view;
    const view: ViewPreferences = { ...defaultViewPreferences(viewKey, this.habits()), query: "", ...(from ? { project: from.project, range: from.range } : {}) };
    if (this.views.size >= 32) this.evictForNewView();
    this.views.set(viewKey, { key: viewKey, updatedAt: new Date(this.now()).toISOString(), view, savedViews: [] });
    this.revision += 1;
    await this.persist();
  }

  /** Make room for one more view: drop the oldest view without saved views. */
  private evictForNewView() {
    const oldest = [...this.views.values()].filter(view => view.savedViews.length === 0).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
    if (!oldest) throw new Error(t("serverPreferences.m009"));
    this.views.delete(oldest.key);
  }

  async update(input: PreferencesUpdate): Promise<PreferencesUpdateResult> {
    if (this.closed) throw new Error(t("serverPreferences.m002"));
    const validated = updatePreferences.input.parse(input);
    const task = this.mutations.then(() => this.apply(validated));
    this.mutations = task.then(() => {}, () => {});
    return task;
  }

  private async apply(input: PreferencesUpdate): Promise<PreferencesUpdateResult> {
    if (input.expectedRevision !== this.revision) return { status: "conflict", ...this.current(input.viewKey) };
    const now = this.now(), at = new Date(now).toISOString();
    const old = this.views.get(input.viewKey);
    const view: ViewPreferences = { ...(old?.view ?? defaultViewPreferences(input.viewKey, this.habits())), ...input.view, query: "" };
    view.expanded = [...new Set(view.expanded)];
    let savedViews: SavedView[] = old ? structuredClone(old.savedViews) : [];
    let snoozes = this.snoozes.filter(snooze => Date.parse(snooze.until) > now);
    if (input.deleteSavedViewId) savedViews = savedViews.filter(saved => saved.id !== input.deleteSavedViewId);
    if (input.saveView) {
      const existing = input.saveView.id ? savedViews.find(saved => saved.id === input.saveView!.id) : undefined;
      if (input.saveView.id && !existing) throw new Error(t("serverPreferences.m003"));
      if (savedViews.some(saved => saved.name === input.saveView!.name && saved.id !== existing?.id)) throw new Error(t("serverPreferences.m004"));
      if (!existing && savedViews.length >= 12) throw new Error(t("serverPreferences.m005"));
      const saved: SavedView = { id: existing?.id ?? randomUUID(), name: input.saveView.name, createdAt: existing?.createdAt ?? at, updatedAt: at,
        view: { ...input.saveView.view, expanded: [...new Set(input.saveView.view.expanded)] } };
      savedViews = [saved, ...savedViews.filter(candidate => candidate.id !== saved.id)];
    }
    // Tokens are opaque strings (completion stamps and perm:/issue: keys) — compared as strings, never parsed.
    if (input.unsnooze) snoozes = snoozes.filter(snooze => snooze.agentId !== input.unsnooze!.agentId || snooze.completionAt !== input.unsnooze!.completionAt);
    if (input.snooze) {
      const until = Date.parse(input.snooze.until);
      if (until <= now || until > now + 30 * 86_400_000) throw new Error(t("serverPreferences.m006"));
      const stamped = Date.parse(input.snooze.completionAt);
      if (Number.isFinite(stamped) && stamped > now) throw new Error(t("serverPreferences.m007"));
      snoozes = snoozes.filter(snooze => snooze.agentId !== input.snooze!.agentId || snooze.completionAt !== input.snooze!.completionAt);
      if (snoozes.length >= 2000) throw new Error(t("serverPreferences.m008"));
      snoozes.unshift({ ...input.snooze });
    }
    const settings: ObservatorySettings = { ...this.settings, ...input.settings };
    const changed = JSON.stringify(old?.view ?? defaultViewPreferences(input.viewKey, this.habits())) !== JSON.stringify(view)
      || JSON.stringify(old?.savedViews ?? []) !== JSON.stringify(savedViews) || JSON.stringify(this.snoozes) !== JSON.stringify(snoozes)
      || JSON.stringify(this.settings) !== JSON.stringify(settings);
    if (!changed) return { status: "updated", ...this.current(input.viewKey) };
    if (!old && this.views.size >= 32) this.evictForNewView();
    this.views.set(input.viewKey, { key: input.viewKey, updatedAt: at, view, savedViews });
    this.snoozes = snoozes; this.settings = settings; this.revision += 1;
    await this.persist();
    return { status: "updated", ...this.current(input.viewKey) };
  }

  private async persist() {
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await ensurePrivateDirectory(this.directory);
      // Only the unreadable original is set aside; the v1 file a rollback needs is never rewritten.
      if (this.corrupt) { try { await rename(this.corrupt, `${this.corrupt}.corrupt`); } catch { /* unreadable/absent original */ } this.corrupt = null; }
      const handle = await open(temporary, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify({ version: 2 as const, revision: this.revision, views: [...this.views.values()], snoozes: this.snoozes, settings: this.settings }), "utf8");
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temporary, this.file); this.error = null;
    } catch { this.error = t("serverPreferences.m010"); }
    finally { await rm(temporary, { force: true }).catch(() => {}); }
  }

  async close() { this.closed = true; await this.mutations; }
}

export function registerPreferences(server: PluginServerContext, options: { habits?: () => HabitsSettings } = {}) {
  const store = new PreferencesStore(options);
  server.handle(getPreferences, ({ viewKey }) => store.get(viewKey));
  server.handle(updatePreferences, input => store.update(input));
  return { store, close: () => store.close() };
}
