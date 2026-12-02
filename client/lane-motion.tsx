/**
 * 泳道变化不带跳动（better-paseo lane-motion 移植）：板在新列渲染时量一次屏幕上的旧布局，
 * 提交后的 layout effect 里再量一次新布局，`planLaneMotion` 把两帧变成 slide / fly / fade
 * （见 `lane-motion-plan.ts`）。
 *
 * 两次测量的时序是关键：第一次在新列 render 期间（屏幕还画着旧布局），第二次在板的 layout
 * effect（所有卡自己的 layout effect 之后）。web 用 getBoundingClientRect、Fabric 用
 * measureInWindow（影子树立即应答），都同步；拿不到矩形的卡不做动画，板照常显示正确的列。
 * 量的是卡的槽位（slot），槽位自己不动。
 *
 * 两个平台的播放方式（各平台能和新列一起上屏的东西不同）：
 * - Web：浏览器在 layout effect 之后才 paint，所以 effect 里还能直接给卡设偏移（滑回旧位）、
 *   藏起换列的卡让副本飞过去。只有换列的卡复制。
 * - Native（COVER）：iOS 会把新布局先画出一帧，layout effect 设什么都追不上（Animated 和
 *   state 一样）——卡会跳过去又跳回来。只有「和新列同一渲染」的东西安全：内容变化的列在同一
 *   渲染里把自己的列表藏成透明，覆盖层按旧位置画出这些列所有卡的副本；effect 再把副本移到
 *   量好的新位置；副本全部到位后列表再显示（副本正好压在列表上，无缝）。
 */
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import { anchorDrift, appended, inView, laneChurn, laneNeighbours, listScroll, movedCards, LANE_ORDER, planLaneMotion, sameCards, sameOrder, type LaneId, type LaneMove, type MotionFrame, type Neighbours, type Rect } from "./lane-motion-plan";

/** 全板动效定值（better-paseo MOTION）：同一缓动 cubic-bezier(0.2,0,0,1)，无过冲。 */
const MOTION = {
  ease: Easing.bezier(0.2, 0, 0, 1),
  /** 新卡入场：等 60ms（周边卡先让位），从下方 10px、scale 0.985 升入淡入。 */
  enterMs: 260,
  enterDelayMs: 60,
  enterShift: 10,
  enterScale: 0.985,
  /** 列内位移的卡（上方的卡走了/来了）滑到新位。 */
  slideMs: 240,
  /** 换列的卡从旧位飞到新位。 */
  flyMs: 300,
  /** 离开板面的卡原地淡出。 */
  leaveMs: 160,
} as const;

const COVER = Platform.OS !== "web";
/** JS 驱动：web 的偏移要在属于它的那一帧里由 JS 设置。 */
const nativeDriver = false;
/**
 * 副本从静止出发（render 画在哪就在哪），不要求在特定帧落地：native 副本走 UI 线程，
 * 列表在遮盖下挂载新卡也不会拖住它。
 */
const ghostDriver = COVER;
/** 一张遮盖最多活这么久，回调出任何岔子都兜底。 */
const COVER_LIMIT_MS = 1200;

type Measurable = {
  getBoundingClientRect?(): { left: number; top: number; width: number; height: number };
  measureInWindow?(callback: (x: number, y: number, width: number, height: number) => void): void;
};

/** 节点此刻的矩形，或 null：没布局、藏着、或没立即应答。 */
export function measureNow(node: unknown): Rect | null {
  const target = node as Measurable | null;
  if (!target) return null;
  let rect: Rect | null = null;
  if (Platform.OS === "web" && typeof target.getBoundingClientRect === "function") {
    const box = target.getBoundingClientRect();
    rect = { x: box.left, y: box.top, width: box.width, height: box.height };
  } else {
    target.measureInWindow?.((x, y, width, height) => {
      rect = { x, y, width, height };
    });
  }
  const out = rect as Rect | null;
  return out && (out.width > 0 || out.height > 0) ? out : null;
}

/** 列表的滚动节点：web 是元素，其它平台是原生滚动视图实例。 */
export function scrollNode(list: unknown): unknown {
  const scroller = list as { getScrollableNode?(): unknown; getNativeScrollRef?(): unknown } | null;
  return Platform.OS === "web" ? scroller?.getScrollableNode?.() : scroller?.getNativeScrollRef?.();
}

/** web 卡片自己的偏移与可见性。 */
interface CellValues {
  x: Animated.Value;
  y: Animated.Value;
  opacity: Animated.Value;
}

interface Cell {
  node: unknown;
  values: CellValues | null;
  onArrive?: () => void;
}

/** 一次 web slide 的进行时：列变化发生在中途时，从卡当前位置起滑。 */
interface Slide {
  dx: number;
  dy: number;
  start: number;
  animation: Animated.CompositeAnimation;
}

export interface Ghost<C> {
  /** 一卡一副本。 */
  key: string;
  card: C;
  from: Rect;
  to: Rect;
  /** "out"：途中淡出（离开的卡/去向不可见）；"in"：在落点淡入。 */
  fade: "none" | "out" | "in";
  /** Web：真卡藏到副本落在它上面为止。 */
  reveal: boolean;
  /** 出发时刻；`Infinity` = 遮盖副本，还在等新位置。 */
  start: number;
  duration: number;
  /** 覆盖层左上角：矩形是窗口坐标，副本画在层内。 */
  origin: { x: number; y: number };
}

interface Snapshot<C> {
  frame: MotionFrame;
  cards: ReadonlyMap<string, C>;
  /** Web：真卡藏着、副本在飞的卡，下一次从中途续飞。 */
  flying: ReadonlySet<string>;
  /** 每张卡在列里的邻居，区分「自己动了」和「让位的」。 */
  neighbours: Neighbours;
}

/** 列的可测量节点；native 上附带列表滚到某偏移的能力。 */
interface LaneTarget {
  node(): unknown;
  scrollTo?(offset: number): void;
}

const now = () => Date.now();

function progress(start: number, duration: number, at: number): number {
  if (!Number.isFinite(start)) return 0;
  if (duration <= 0) return 1;
  return MOTION.ease(Math.min(1, Math.max(0, (at - start) / duration)));
}

/** 副本此刻画在哪。 */
function ghostRect(ghost: Ghost<unknown>, at: number): Rect {
  const t = progress(ghost.start, ghost.duration, at);
  return { x: ghost.from.x + (ghost.to.x - ghost.from.x) * t, y: ghost.from.y + (ghost.to.y - ghost.from.y) * t, width: ghost.to.width, height: ghost.to.height };
}

export interface LaneModel<C> {
  cards: readonly { id: string; card: C }[];
}

export interface LaneMotionStore<C> {
  /** 副本覆盖层：它的矩形是副本的原点，也是列区视口。 */
  layer: unknown;
  attach(id: string, node: unknown, values: CellValues | null, onArrive?: () => void): () => void;
  /** 列的可测量节点：展开列的列表、折叠列的竖条；`scrollTo` 无动画滚列表。 */
  setLane(id: LaneId, node: (() => unknown) | null, scrollTo?: (offset: number) => void): void;
  ghosts(): readonly Ghost<C>[];
  /** Native：列表藏在副本下面的列。 */
  covered(): ReadonlySet<LaneId>;
  subscribe(listener: () => void): () => void;
  /** 此刻画着的卡，与其所在列。 */
  snapshot(lanes: Record<LaneId, LaneModel<C>>): Snapshot<C>;
  /** Native，新列渲染期间：用旧位置的副本遮住要变的列。 */
  freeze(before: Snapshot<C>, last: Record<LaneId, LaneModel<C>>, next: Record<LaneId, LaneModel<C>>): void;
  /** 播放 before 与刚提交的列之间的变化。 */
  play(before: Snapshot<C>, lanes: Record<LaneId, LaneModel<C>>): void;
  /** 一张副本到位。 */
  finish(key: string): void;
  /** 一切归位（板不再显示动画：隐藏、减少动效、卸载）。 */
  settle(): void;
}

const NO_LANES: ReadonlySet<LaneId> = new Set();

// 闭包不是类：Hermes 编译不了 class 语法。
export function createLaneMotionStore<C>(flights: boolean): LaneMotionStore<C> {
  const cells = new Map<string, Cell>();
  const lanes = new Map<LaneId, LaneTarget>();
  const slides = new Map<string, Slide>();
  const arrivals = new Set<string>();
  const listeners = new Set<() => void>();
  let ghostList: readonly Ghost<C>[] = [];
  let coveredLanes: ReadonlySet<LaneId> = NO_LANES;
  let coverTimer: ReturnType<typeof setTimeout> | null = null;

  function notify(): void {
    listeners.forEach((listener) => listener());
  }

  function arrive(id: string): void {
    if (!arrivals.delete(id)) return;
    cells.get(id)?.onArrive?.();
  }

  function setGhosts(next: readonly Ghost<C>[]): void {
    if (next === ghostList) return;
    ghostList = next;
    notify();
  }

  /** 列表重新显示、副本退场，一次更新完成：副本坐在卡所在的位置上。 */
  function uncover(): void {
    if (coverTimer) clearTimeout(coverTimer);
    coverTimer = null;
    if (coveredLanes.size === 0 && ghostList.length === 0) return;
    coveredLanes = NO_LANES;
    ghostList = [];
    notify();
    for (const id of arrivals) arrive(id);
  }

  function holdCover(ms: number): void {
    if (coverTimer) clearTimeout(coverTimer);
    coverTimer = setTimeout(uncover, ms);
  }

  /** web 的卡此刻离自己的位置还有多远。 */
  function offset(id: string, at: number): { x: number; y: number } {
    const slide = slides.get(id);
    if (!slide) return { x: 0, y: 0 };
    const left = 1 - progress(slide.start, MOTION.slideMs, at);
    return { x: slide.dx * left, y: slide.dy * left };
  }

  /** 副本正顶替着出现的卡：真卡藏着（或盖着），位置以副本为准。 */
  function standing(): Set<string> {
    const out = new Set<string>();
    for (const ghost of ghostList) if (ghost.reveal || (COVER && ghost.fade !== "out")) out.add(ghost.key);
    return out;
  }

  function laneRects(): Map<LaneId, Rect> {
    const out = new Map<LaneId, Rect>();
    for (const [id, lane] of lanes) {
      const rect = measureNow(lane.node());
      if (rect) out.set(id, rect);
    }
    return out;
  }

  /**
   * Native：每条列的列表要滚多远——按里面的卡从刚布局好的位置向下移动多少来算：
   * 内容变短自己回落，上方有卡来去时跟着屏幕顶卡走（锚定漂移）。
   */
  function scrollLists(before: MotionFrame, after: MotionFrame, moved: ReadonlySet<string>): Map<LaneId, number> {
    const out = new Map<LaneId, number>();
    for (const [id, lane] of lanes) {
      const viewport = after.lanes.get(id);
      const scroller = lane.node() as { getInnerViewRef?(): unknown } | null;
      const content = viewport ? measureNow(scroller?.getInnerViewRef?.()) : null;
      if (!viewport || !content) continue;
      const offset = viewport.y - content.y;
      // 只滚藏着的列表：看得见的列表会跳。
      const drift = lane.scrollTo && coveredLanes.has(id) ? anchorDrift(id, offset, before, after, moved) : 0;
      const scroll = listScroll(viewport, content, drift);
      if (drift !== 0 && scroll.shift !== 0) lane.scrollTo?.(scroll.target);
      if (scroll.shift !== 0) out.set(id, scroll.shift);
    }
    return out;
  }

  function slide(id: string, values: CellValues, dx: number, dy: number, at: number): void {
    slides.get(id)?.animation.stop();
    values.x.setValue(dx);
    values.y.setValue(dy);
    const timing = (value: Animated.Value) =>
      Animated.timing(value, { toValue: 0, duration: MOTION.slideMs, easing: MOTION.ease, useNativeDriver: nativeDriver });
    const animation = Animated.parallel([timing(values.x), timing(values.y)]);
    const entry: Slide = { dx, dy, start: at, animation };
    slides.set(id, entry);
    animation.start(({ finished }) => {
      if (slides.get(id) !== entry) return;
      slides.delete(id);
      if (finished) arrive(id);
    });
  }

  /** Web：偏移与可见性动在真卡上，只为换列/离开的卡出副本。 */
  function playOnCards(moves: LaneMove[], at: number, cardOf: (move: LaneMove) => C | undefined, viewport: Rect | null): void {
    const replaced = new Set<string>();
    const added: Ghost<C>[] = [];
    const origin = viewport ? { x: viewport.x, y: viewport.y } : { x: 0, y: 0 };
    for (const move of moves) {
      const values = cells.get(move.id)?.values ?? null;
      if (move.kind === "slide") {
        if (values) slide(move.id, values, move.dx, move.dy, at);
        continue;
      }
      replaced.add(move.id);
      const card = cardOf(move);
      if (!card || !viewport) {
        // 没有覆盖层画副本：卡直接显示在新位置。
        values?.opacity.setValue(1);
        continue;
      }
      if (move.kind === "leave") {
        added.push({ key: move.id, card, from: move.from, to: move.from, fade: "out", reveal: false, start: at, duration: MOTION.leaveMs, origin });
        continue;
      }
      const reveal = move.land && values !== null;
      if (values && reveal) {
        // 副本驮着卡飞；真卡原地不动地等着，藏到副本落到它上面。
        slides.get(move.id)?.animation.stop();
        slides.delete(move.id);
        values.x.setValue(0);
        values.y.setValue(0);
        values.opacity.setValue(0);
      } else {
        values?.opacity.setValue(1);
      }
      added.push({ key: move.id, card, from: move.from, to: move.to, fade: reveal ? "none" : "out", reveal, start: at, duration: MOTION.flyMs, origin });
    }
    if (replaced.size > 0 || added.length > 0) setGhosts([...ghostList.filter((ghost) => !replaced.has(ghost.key)), ...added]);
  }

  /** Native：遮盖下的每张副本奔向卡的新位置，新卡在它们上方淡入。 */
  function playCover(moves: LaneMove[], before: MotionFrame, after: MotionFrame, at: number, cardOf: (move: LaneMove) => C | undefined, current: ReadonlyMap<string, C>, moved: ReadonlySet<string>): void {
    const byId = new Map(moves.map((move) => [move.id, move]));
    const next: Ghost<C>[] = [];
    for (const ghost of ghostList) {
      if (!Number.isFinite(ghost.start)) {
        // 之前一次变化留下的淡出副本继续播。
        if (ghost.fade === "out") next.push(ghost);
        continue;
      }
      const move = byId.get(ghost.key);
      const to = after.cards.get(ghost.key);
      if (move?.kind === "fly") {
        next.push({ ...ghost, card: cardOf(move) ?? ghost.card, to: move.to, fade: move.land ? "none" : "out", start: at, duration: MOTION.flyMs });
      } else if (move?.kind === "leave" || !to) {
        next.push({ ...ghost, fade: "out", start: at, duration: MOTION.leaveMs });
      } else if (moved.has(ghost.key) && !inView(to, laneRectOf(after, ghost.key), after.viewport)) {
        // 在列内移出了视口（置顶改名）：原地淡出，下面的卡合拢缺口。
        next.push({ ...ghost, fade: "out", start: at, duration: MOTION.leaveMs });
      } else {
        next.push({ ...ghost, to, start: at, duration: MOTION.slideMs });
      }
    }
    const present = new Set(next.map((ghost) => ghost.key));
    const origin = next[0]?.origin ?? (after.viewport ? { x: after.viewport.x, y: after.viewport.y } : { x: 0, y: 0 });
    for (const [id, to] of after.cards) {
      const lane = after.laneOf.get(id);
      if (present.has(id) || lane === undefined || !coveredLanes.has(lane)) continue;
      const card = current.get(id);
      if (!card || !inView(to, after.lanes.get(lane) ?? null, after.viewport)) continue;
      const from = before.laneOf.get(id) === lane ? before.cards.get(id) : undefined;
      // 刚布局在视口外的，跟着周围的卡滑进来（列表已滚回）。
      if (from) next.push({ key: id, card, from, to, fade: "none", reveal: false, start: at, duration: MOTION.slideMs, origin });
      // 从视口外进来的：等周围的卡开始让位后入场。
      else next.push({ key: id, card, from: to, to, fade: "in", reveal: false, start: at + MOTION.enterDelayMs, duration: MOTION.enterMs, origin });
    }
    if (!next.some((ghost) => Number.isFinite(ghost.start))) {
      uncover();
      return;
    }
    holdCover(COVER_LIMIT_MS);
    setGhosts(next);
  }

  const store: LaneMotionStore<C> = {
    layer: null,
    attach(id, node, values, onArrive) {
      const cell = { node, values, onArrive };
      cells.set(id, cell);
      return () => {
        if (cells.get(id) !== cell) return;
        cells.delete(id);
        slides.get(id)?.animation.stop();
        slides.delete(id);
      };
    },
    setLane(id, node, scrollTo) {
      if (node) lanes.set(id, { node, scrollTo });
      else lanes.delete(id);
    },
    ghosts: () => ghostList,
    covered: () => coveredLanes,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot(current) {
      const at = now();
      const cards = new Map<string, Rect>();
      for (const [id, cell] of cells) {
        const rect = measureNow(cell.node);
        if (!rect) continue;
        const shift = offset(id, at);
        cards.set(id, { ...rect, x: rect.x + shift.x, y: rect.y + shift.y });
      }
      // 被副本顶替的卡，位置就是副本的位置，不是它藏身处的。
      const stand = standing();
      for (const ghost of ghostList) if (stand.has(ghost.key)) cards.set(ghost.key, ghostRect(ghost, at));
      const { laneOf, byId } = index(current);
      const flying = new Set(ghostList.filter((ghost) => ghost.reveal).map((ghost) => ghost.key));
      return { frame: { cards, lanes: laneRects(), laneOf, viewport: measureNow(store.layer) }, cards: byId, flying, neighbours: laneNeighbours(current, LANE_ORDER) };
    },
    freeze(before, last, next) {
      const viewport = before.frame.viewport;
      if (!COVER || !viewport) return;
      const changed = new Set(coveredLanes);
      LANE_ORDER.forEach((lane) => {
        // 加在列末尾之后的卡（执行中的新任务）不动屏幕上的任何东西：
        // 不用遮盖就入场，列的卡也不会为它多画一遍。
        if (!sameCards(last[lane].cards, next[lane].cards) && !appended(last[lane].cards, next[lane].cards)) changed.add(lane);
      });
      const { byId, laneOf } = index(next);
      const origin = { x: viewport.x, y: viewport.y };
      // 同一个对象，正在播的淡出得以继续而不是从头再来。
      const kept = ghostList.filter((ghost) => ghost.fade === "out" && Number.isFinite(ghost.start));
      const copies: Ghost<C>[] = [...kept];
      const taken = new Set(kept.map((ghost) => ghost.key));
      for (const [id, rect] of before.frame.cards) {
        const lane = before.frame.laneOf.get(id);
        if (taken.has(id) || lane === undefined || !changed.has(lane)) continue;
        if (!inView(rect, before.frame.lanes.get(lane) ?? null, viewport)) continue;
        // 离开屏幕列区的卡按原样淡出；留下或飞走的按现状显示。
        const leaves = !byId.has(id) || (!flights && laneOf.get(id) !== lane);
        const card = leaves ? before.cards.get(id) : byId.get(id);
        if (!card) continue;
        copies.push({ key: id, card, from: rect, to: rect, fade: "none", reveal: false, start: Infinity, duration: 0, origin });
      }
      // 列和层在同一次渲染里读；渲染期间不通知。
      coveredLanes = changed;
      ghostList = copies;
      // 从不提交的渲染不留遮盖。
      holdCover(COVER_LIMIT_MS);
    },
    play(before, next) {
      const at = now();
      const { laneOf, byId } = index(next);
      const laneAt = laneRects();
      const cards = new Map<string, Rect>();
      for (const [id, cell] of cells) {
        const rect = measureNow(cell.node);
        if (rect) cards.set(id, rect);
      }
      const viewport = measureNow(store.layer);
      const after: MotionFrame = { cards, lanes: laneAt, laneOf, viewport };
      const moved = movedCards(before.neighbours, laneNeighbours(next, LANE_ORDER));
      if (COVER) {
        // 每张卡按它的列表滚完之后会在的位置算。
        const shifts = scrollLists(before.frame, after, moved);
        for (const [id, rect] of cards) {
          const lane = laneOf.get(id);
          const shift = lane !== undefined ? shifts.get(lane) ?? 0 : 0;
          if (shift) cards.set(id, { ...rect, y: rect.y + shift });
        }
      }
      const moves = planLaneMotion(before.frame, after, { flights, flying: before.flying });
      for (const move of moves) {
        if (move.kind === "leave" || (move.kind === "fly" && !move.land)) {
          arrivals.delete(move.id);
          continue;
        }
        // 邻居没变的只是让位；要强调的只有更新的卡本身。
        if (before.cards.get(move.id) !== byId.get(move.id)) arrivals.add(move.id);
      }
      // 离开的卡按原样画；飞行的卡按它落定后的样子画。
      const cardOf = (move: LaneMove) => (move.kind === "leave" ? before.cards.get(move.id) : byId.get(move.id) ?? before.cards.get(move.id));
      if (COVER) {
        if (coveredLanes.size > 0) playCover(moves, before.frame, after, at, cardOf, byId, moved);
      } else if (moves.length > 0) {
        playOnCards(moves, at, cardOf, viewport);
      }
    },
    finish(key) {
      const ghost = ghostList.find((item) => item.key === key);
      if (!ghost) return;
      if (COVER) {
        // 最后一张副本到家，遮盖解除；淡出完的副本直接走。
        const rest = ghostList.filter((item) => item !== ghost);
        const moving = rest.some((item) => Number.isFinite(item.start) && now() < item.start + item.duration + 50);
        if (moving) {
          if (ghost.fade === "out") setGhosts(rest);
        } else uncover();
        return;
      }
      // 它驮的卡现身，副本一帧后再走，压在卡上面。
      if (ghost.reveal) {
        cells.get(key)?.values?.opacity.setValue(1);
        arrive(key);
      }
      const remove = () => setGhosts(ghostList.filter((item) => item !== ghost));
      if (ghost.reveal && typeof requestAnimationFrame === "function") requestAnimationFrame(remove);
      else remove();
    },
    settle() {
      arrivals.clear();
      slides.forEach((entry) => entry.animation.stop());
      slides.clear();
      cells.forEach((cell) => {
        cell.values?.x.setValue(0);
        cell.values?.y.setValue(0);
        cell.values?.opacity.setValue(1);
      });
      uncover();
    },
  };
  return store;
}

function laneRectOf(frame: MotionFrame, id: string): Rect | null {
  const lane = frame.laneOf.get(id);
  return lane === undefined ? null : frame.lanes.get(lane) ?? null;
}

function index<C>(lanes: Record<LaneId, LaneModel<C>>): { laneOf: Map<string, LaneId>; byId: Map<string, C> } {
  const laneOf = new Map<string, LaneId>();
  const byId = new Map<string, C>();
  LANE_ORDER.forEach((lane) => {
    for (const entry of lanes[lane].cards) {
      laneOf.set(entry.id, lane);
      byId.set(entry.id, entry.card);
    }
  });
  return { laneOf, byId };
}

/**
 * 板的泳道动效。`scope` 是用户主动的、立即生效的变化（搜索、排序、筛选）：跟着变的列不做动画
 * 直接就位——搜索时每次按键都让卡滑动就没法读了。`churnLimit`：一次变化带进/带出列的卡超过
 * 这个数就整批不做动画。Native 要给屏幕上变化列的每张卡出副本，几条列同时在屏时超限变化会让
 * 渲染翻倍、拖垮它本想保护的那一帧。
 */
export function useLaneMotion<C>(lanes: Record<LaneId, LaneModel<C>>, options: { enabled: boolean; scope: unknown; flights: boolean; churnLimit?: number }): LaneMotionStore<C> {
  const [store] = useState(() => createLaneMotionStore<C>(options.flights));
  const committed = useRef<{ lanes: Record<LaneId, LaneModel<C>>; scope: unknown } | null>(null);
  const pending = useRef<{ lanes: Record<LaneId, LaneModel<C>>; before: Snapshot<C> } | null>(null);
  const skipped = useRef(false);
  const { enabled, scope, churnLimit } = options;
  const last = committed.current;
  // 新列渲染期间，屏幕上还是旧列：现在就量。
  if (enabled && last && last.lanes !== lanes && last.scope === scope && pending.current?.lanes !== lanes && !sameOrder(last.lanes, lanes, LANE_ORDER)) {
    if (churnLimit !== undefined && laneChurn(last.lanes, lanes, LANE_ORDER, churnLimit) > churnLimit) {
      skipped.current = true;
    } else {
      const before = store.snapshot(last.lanes);
      store.freeze(before, last.lanes, lanes);
      pending.current = { lanes, before };
    }
  }
  useLayoutEffect(() => {
    committed.current = { lanes, scope };
    const before = pending.current;
    pending.current = null;
    if (enabled && before && before.lanes === lanes) store.play(before.before, lanes);
    // 大变化一次到位时，进行中的动画随之结束。
    else if (skipped.current) store.settle();
    skipped.current = false;
  }, [store, lanes, scope, enabled]);
  useEffect(() => {
    if (!enabled) store.settle();
  }, [store, enabled]);
  useEffect(() => () => store.settle(), [store]);
  return store;
}

const LaneMotionContext = createContext<LaneMotionStore<unknown> | null>(null);
export const LaneMotionProvider = LaneMotionContext.Provider;

/**
 * 一张卡的槽位在泳道动效里的角色：以卡的 id 向板的 store 注册节点；web 上还有自己的偏移与
 * 可见性。store 为空（板外的单列列表）、native、或 `off`（副本卡）时值为 null。
 */
export function useCardMotion(id: string, node: React.RefObject<unknown>, off: boolean, onArrive?: () => void): CellValues | null {
  const store = useContext(LaneMotionContext) as LaneMotionStore<unknown> | null;
  const [values] = useState<CellValues | null>(() => (COVER ? null : { x: new Animated.Value(0), y: new Animated.Value(0), opacity: new Animated.Value(1) }));
  const active = store && !off ? store : null;
  useLayoutEffect(() => {
    if (!active) return;
    return active.attach(id, node.current, values, onArrive);
  }, [active, id, node, values, onArrive]);
  return active ? values : null;
}

/** Native：列的列表藏在它卡的副本下面。 */
export function useLaneCovered(id: LaneId): boolean {
  const store = useContext(LaneMotionContext) as LaneMotionStore<unknown> | null;
  const read = () => (store ? store.covered().has(id) : false);
  return useSyncExternalStore(store ? store.subscribe : noSubscribe, read, read);
}

const noSubscribe = () => () => {};

/**
 * 移动中的卡副本，画在列上方、裁进列区。它自己的矩形就是副本的原点；它内部不接任何触摸。
 */
export function LaneMotionLayer<C>(props: { store: LaneMotionStore<C>; renderCard(card: C): ReactNode }) {
  const { store } = props;
  const ghosts = useSyncExternalStore(store.subscribe, store.ghosts, store.ghosts);
  const ref = useRef<View>(null);
  useLayoutEffect(() => {
    store.layer = ref.current;
    return () => {
      if (store.layer === ref.current) store.layer = null;
    };
  }, [store]);
  return (
    <View ref={ref} collapsable={false} pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" }}>
      {ghosts.map((ghost) => (
        <GhostCard key={ghost.key} ghost={ghost} onDone={store.finish} renderCard={props.renderCard} />
      ))}
    </View>
  );
}

/** 只在自己的副本变化时重画（竞品 memo 化；这里副本短暂存活、数量少，memo 的泛型在 TS 里不可靠，省去）。 */
function GhostCard<C>(props: { ghost: Ghost<C>; onDone(key: string): void; renderCard(card: C): ReactNode }) {
  const { ghost, onDone } = props;
  // 每张副本一个值：从中途续飞的副本在动它那一帧里从 0 出发，不需要 effect 重置——native
  // 驱动下重置会先于那一帧上屏。
  const t = useMemo(() => new Animated.Value(0), [ghost]);
  useLayoutEffect(() => {
    // 遮盖副本画在卡原来的位置上，直到知道去向。
    if (!Number.isFinite(ghost.start)) return;
    // 比规划晚画了一点：从卡此刻该在的地方接着走。
    const wait = Math.max(0, ghost.start - now());
    const elapsed = Math.min(ghost.duration, Math.max(0, now() - ghost.start));
    const animation = Animated.timing(t, { toValue: 1, delay: wait, duration: ghost.duration - elapsed, easing: MOTION.ease, useNativeDriver: ghostDriver });
    animation.start(({ finished }) => {
      if (finished) onDone(ghost.key);
    });
    return () => animation.stop();
  }, [ghost, t, onDone]);
  // 每张副本一套动画节点：每次绘制都换新的会在飞行中途重新挂到 native 值上。
  const style = useMemo(() => {
    const { origin } = ghost;
    const dx = ghost.to.x - ghost.from.x;
    const dy = ghost.to.y - ghost.from.y;
    const opacity =
      ghost.fade === "out"
        ? t.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })
        : ghost.fade === "in"
          ? t.interpolate({ inputRange: [0, 1], outputRange: [0, 1] })
          : 1;
    const scale =
      ghost.fade === "out"
        ? t.interpolate({ inputRange: [0, 1], outputRange: [1, 0.96] })
        : ghost.fade === "in"
          ? t.interpolate({ inputRange: [0, 1], outputRange: [MOTION.enterScale, 1] })
          : 1;
    // 入场的卡一边进来一边升到位。
    const rise = ghost.fade === "in" ? MOTION.enterShift : 0;
    return {
      position: "absolute" as const,
      left: ghost.from.x - origin.x,
      top: ghost.from.y - origin.y,
      width: ghost.to.width,
      opacity,
      transform: [
        { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [0, dx] }) },
        { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [rise, dy] }) },
        { scale },
      ],
    };
  }, [ghost, t]);
  return <Animated.View style={style}>{props.renderCard(ghost.card)}</Animated.View>;
}

/**
 * 列的卡展示区，供飞向它的卡落点：`node` 在展开时答列表、折叠时答竖条；`scrollTo` 滚列表，
 * 上方有卡来去时它保住屏幕上已有的内容。
 */
export function useLaneTarget(id: LaneId, node: () => unknown, scrollTo?: (offset: number) => void): void {
  const store = useContext(LaneMotionContext) as LaneMotionStore<unknown> | null;
  const latest = useRef({ node, scrollTo });
  latest.current = { node, scrollTo };
  useLayoutEffect(() => {
    if (!store) return;
    store.setLane(id, () => latest.current.node(), (offset) => latest.current.scrollTo?.(offset));
    return () => store.setLane(id, null);
  }, [store, id]);
}
