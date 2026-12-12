import { createElement, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { ClientChunkManifest, createClientChunkRpc } from "../shared/client-chunk";
import { addDefaults, onTextChange, t, translator, type TextSource } from "../shared/i18n";
import { kitLazy } from "../shared/locales/kit/zh-CN.json";

addDefaults({ kitLazy });

declare const require: (name: string) => unknown;
const hostRequire = require;
type Surfaces = Record<string, ComponentType<any>>;
/** What a chunk gets besides the client: the resident stub's text, so the chunk speaks the same language. */
export interface ChunkExtras { text?: TextSource }
interface Chunk { api: number; createSurfaces(client: PluginClientContext, extras: ChunkExtras): Surfaces }
interface Options {
  rpc: ReturnType<typeof createClientChunkRpc>;
  manifest: ClientChunkManifest;
  /** The view's name in loading and error messages; a function follows the language. */
  label: string | (() => string);
  fallback?: (id: string, props: any) => ReactNode;
  /** The plugin's text (`createClientI18n`). The chunk waits for it, gets it, and its views redraw when it changes. */
  text?: TextSource;
}

// The host evaluates a fresh stub after reconnect. Only source text survives globally; promises, evaluated modules
// and client contexts belong to that stub instance, so the old query client can never leak into a new connection.
const CACHE_KEY = "__paseoClientChunkTextsV1";
const globalStore = globalThis as unknown as Record<string, Map<string, string> | undefined>;
const texts = globalStore[CACHE_KEY] ?? (globalStore[CACHE_KEY] = new Map<string, string>());
// localStorage keeps the chunk across page loads too: the in-memory map dies with the page, and without this every
// fresh open re-downloaded the whole chunk (≈ 1.3 MB) through 12 serial bridge round trips — the panel's slow start.
// Same trade the language catalog makes (client/i18n-client.tsx): silent no-op where storage is blocked or full.
const CHUNK_STORAGE_PREFIX = "paseo-chunk-v1:";
interface TextStorage { getItem(name: string): string | null; setItem(name: string, value: string): void }
function textStorage(): TextStorage | null {
  try {
    const candidate = (globalThis as { localStorage?: TextStorage }).localStorage;
    return candidate && typeof candidate.getItem === "function" && typeof candidate.setItem === "function" ? candidate : null;
  } catch {
    return null;
  }
}
/** The chunk text for exactly this hash, or null (no entry, another version, unreadable storage). */
function storedChunk(name: string, hash: string): string | null {
  try {
    const saved = JSON.parse(textStorage()?.getItem(CHUNK_STORAGE_PREFIX + name) ?? "null") as { hash?: unknown; code?: unknown } | null;
    return saved && saved.hash === hash && typeof saved.code === "string" ? saved.code : null;
  } catch {
    return null;
  }
}
function storeChunk(name: string, hash: string, code: string): void {
  try {
    textStorage()?.setItem(CHUNK_STORAGE_PREFIX + name, JSON.stringify({ hash, code }));
  } catch {
    // Full or blocked storage only costs the next page load the round trips again, as before.
  }
}

export function createChunkLoader(client: PluginClientContext, options: Options) {
  let pending: Promise<Surfaces> | undefined, loaded: Surfaces | undefined, textHash: string | undefined;
  const label = () => (typeof options.label === "function" ? options.label() : options.label);
  const mismatch = () => new Error(t("kitLazy.mismatch", { label: label() }));
  const fetchText = async () => {
    const cached = texts.get(options.manifest.hash);
    if (cached !== undefined) { textHash = options.manifest.hash; return cached; }
    const stored = storedChunk(options.manifest.name, options.manifest.hash);
    if (stored !== null) { texts.set(options.manifest.hash, stored); textHash = options.manifest.hash; return stored; }
    const first = await client.rpc(options.rpc, { name: options.manifest.name, hash: options.manifest.hash, part: 0 });
    if (first.api !== options.manifest.api) throw mismatch();
    if (first.name !== options.manifest.name || first.part !== 0 || first.parts < 1) throw new Error(t("kitLazy.invalidPart"));
    // The rest in parallel: each part is a bridge round trip; serial they stacked up on a cold page.
    const rest = await Promise.all(Array.from({ length: first.parts - 1 }, (_, index) =>
      client.rpc(options.rpc, { name: first.name, hash: first.hash, part: index + 1 })));
    for (let part = 0; part < rest.length; part++) {
      const reply = rest[part]!;
      if (reply.api !== first.api || reply.hash !== first.hash || reply.name !== first.name || reply.part !== part + 1 || reply.parts !== first.parts) throw new Error(t("kitLazy.updated"));
    }
    const code = first.code + rest.map(reply => reply.code).join("");
    textHash = first.hash;
    texts.set(first.hash, code);
    storeChunk(first.name, first.hash, code);
    return code;
  };
  const load = () => {
    if (loaded) return Promise.resolve(loaded);
    if (pending) return pending;
    pending = Promise.all([fetchText(), options.text?.ready()]).then(([code]) => {
      // The same indirect eval and host module resolver as Paseo uses for catalog bundles.
      const factory = (0, eval)(code) as (resolve: typeof hostRequire) => { default?: () => Chunk };
      const chunk = factory(hostRequire).default?.();
      if (chunk?.api !== options.manifest.api || typeof chunk.createSurfaces !== "function") throw mismatch();
      const surfaces = chunk.createSurfaces(client, { text: options.text });
      if (!surfaces || typeof surfaces !== "object" || Array.isArray(surfaces) || Object.values(surfaces).some((value) => typeof value !== "function")) throw mismatch();
      loaded = surfaces;
      return loaded;
    }).catch((error: unknown) => { if (textHash) texts.delete(textHash); pending = undefined; throw error; });
    return pending;
  };
  return { load, peek: () => loaded, label };
}

/** Which text a view was drawn with; a change of language or catalog redraws lazy views from scratch. */
function useTextVersion(): string {
  const [, setChanges] = useState(0);
  useEffect(() => onTextChange(() => setChanges((value) => value + 1)), []);
  const current = translator();
  return `${current.language}:${current.hash}`;
}

/** Ordinary function components: screens, panels and timeline renderers all accept these without Suspense. */
export function lazySurfaces(client: PluginClientContext, options: Options): (id: string) => ComponentType<any> {
  const loader = createChunkLoader(client, options);
  // Preload from the stub (2.24): the read/eval runs while the host page is still booting, so opening the panel
  // usually finds it ready and shows no spinner. Mount-time load() is the same promise; failures retry there.
  void loader.load().catch(() => { /* retried when a surface actually mounts */ });
  return (id) => function LazySurface(props: any) {
    const [state, setState] = useState<{ Component?: ComponentType<any>; error?: string }>(() => ({ Component: loader.peek()?.[id] }));
    const [attempt, setAttempt] = useState(0);
    const version = useTextVersion();
    useEffect(() => {
      if (state.Component) return;
      let live = true;
      loader.load().then((ready) => {
        if (live) setState(ready[id] ? { Component: ready[id] } : { error: t("kitLazy.versionMismatch") });
      }, (error: unknown) => { if (live) setState({ error: error instanceof Error ? error.message : String(error) }); });
      return () => { live = false; };
    }, [attempt]);
    if (state.Component) return createElement(state.Component, { ...props, key: version });
    const colors = props.theme?.colors ?? {};
    return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 16 }}>
      {state.error ? <><Text style={{ color: colors.foreground }}>{t("kitLazy.failed", { label: loader.label(), error: state.error })}</Text>
        <Pressable accessibilityRole="button" onPress={() => { setState({}); setAttempt((value) => value + 1); }}><Text style={{ color: colors.accent }}>{t("kitLazy.retry")}</Text></Pressable></>
        : options.fallback ? options.fallback(id, props) : <><ActivityIndicator color={colors.foregroundMuted} /><Text style={{ color: colors.foregroundMuted }}>{t("kitLazy.loading", { label: loader.label() })}</Text></>}
    </View>;
  };
}
