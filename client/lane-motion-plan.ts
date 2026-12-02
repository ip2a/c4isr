/**
 * 泳道变化的移动规划（better-paseo lane-motion-plan 移植）：板在列提交前后各量一次卡的位置，
 * 本模块纯几何对比两帧，决定每张卡怎么动；`lane-motion.tsx` 负责播放。
 *
 * 三类移动（对标 Linear 的看板：卡片改状态时旧列合拢、新列让位、卡片本身飞过去）：
 * - `slide`：留在原列但位移了的卡（上方的卡走了/来了），从旧位缓动到新位。
 * - `fly`：换列的卡，以副本身份在列上方的覆盖层里从旧位飞到新位，落定真卡才现身。
 *   新位置在视口外（列折叠/被滚走/未渲染）时朝列飞、途中淡出。
 * - `leave`：离开板面的卡，原地淡出。
 */

/** 列序 = 板的渲染顺序（SessionColumns）。 */
export const LANE_ORDER = ["running", "attention", "recent"] as const;
export type LaneId = (typeof LANE_ORDER)[number];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MotionFrame {
  /** 每张已渲染卡的位置（画出的旧帧 / 无偏移的新帧），窗口坐标。 */
  cards: ReadonlyMap<string, Rect>;
  /** 每条列展示卡的区域：展开列的列表、折叠列的竖条。 */
  lanes: ReadonlyMap<LaneId, Rect>;
  /** 每张卡（含未渲染的）所在列。 */
  laneOf: ReadonlyMap<string, LaneId>;
  /** 列区的范围；卡在它之外就是不可见。 */
  viewport: Rect | null;
}

export type LaneMove =
  | { kind: "slide"; id: string; dx: number; dy: number }
  /** `land`：副本落在真卡上（真卡藏到落定）；否则副本途中淡出。 */
  | { kind: "fly"; id: string; from: Rect; to: Rect; land: boolean }
  | { kind: "leave"; id: string; from: Rect };

export interface PlanOptions {
  /** 卡是否跨列飞行；手机单列形态关闭。 */
  flights: boolean;
  /** 副本还在空中的卡：真卡藏着，从副本当前位置续飞。 */
  flying: ReadonlySet<string>;
}

/** 小于这个值不算移动：同一位置两次测量的取整差。 */
const STILL = 0.5;

export function planLaneMotion(before: MotionFrame, after: MotionFrame, options: PlanOptions): LaneMove[] {
  const moves: LaneMove[] = [];
  for (const [id, to] of after.cards) {
    const from = before.cards.get(id);
    if (!from) continue;
    const was = before.laneOf.get(id);
    const lane = after.laneOf.get(id);
    const flying = options.flying.has(id);
    if (was === lane && !flying) {
      const dx = from.x - to.x;
      const dy = from.y - to.y;
      if (Math.abs(dx) >= STILL || Math.abs(dy) >= STILL) moves.push({ kind: "slide", id, dx, dy });
      continue;
    }
    // 之前不可见：没有起点，卡在落点淡入即可。
    if (!flying && !inView(from, laneRect(before, was), before.viewport)) continue;
    if (!options.flights) {
      moves.push({ kind: "leave", id, from });
      continue;
    }
    const target = laneRect(after, lane);
    if (inView(to, target, after.viewport)) moves.push({ kind: "fly", id, from, to, land: true });
    else if (target) moves.push({ kind: "fly", id, from, to: toward(from, to, target), land: false });
    else moves.push({ kind: "leave", id, from });
  }
  for (const [id, from] of before.cards) {
    if (after.cards.has(id)) continue;
    const was = before.laneOf.get(id);
    const lane = after.laneOf.get(id);
    // 还在自己的列里、只是不再渲染（被列表窗口挤出去）：不演。
    if (lane !== undefined && lane === was && !options.flying.has(id)) continue;
    if (!options.flying.has(id) && !inView(from, laneRect(before, was), before.viewport)) continue;
    const target = options.flights && lane !== undefined ? laneRect(after, lane) : null;
    if (target) moves.push({ kind: "fly", id, from, to: toward(from, null, target), land: false });
    else moves.push({ kind: "leave", id, from });
  }
  return moves;
}

function laneRect(frame: MotionFrame, lane: LaneId | undefined): Rect | null {
  return lane === undefined ? null : frame.lanes.get(lane) ?? null;
}

/** 卡有可见部分：在自己的列内（已知时）且在列区之内。 */
export function inView(card: Rect, lane: Rect | null, viewport: Rect | null): boolean {
  if (lane && !overlaps(card, lane)) return false;
  if (viewport && !overlaps(card, viewport)) return false;
  return true;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + b.height;
}

/** 新位置不可见时的去向：进到列里、靠落点最近的边缘（或离开时的高度）；列比卡窄（折叠竖条）则居中。 */
export function toward(from: Rect, to: Rect | null, lane: Rect): Rect {
  const width = to?.width ?? from.width;
  const height = to?.height ?? from.height;
  const x = lane.width < width ? lane.x + (lane.width - width) / 2 : to ? clamp(to.x, lane.x, lane.x + lane.width - width) : lane.x + (lane.width - width) / 2;
  const top = lane.y;
  const bottom = Math.max(top, lane.y + lane.height - height);
  const y = clamp(to ? to.y : from.y, top, bottom);
  return { x, y, width, height };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * 列表内容变短后它的滚动还要回落多少：滚过了新的末端（最后一张卡走了），
 * 视图回到末端，里面的每张卡随之向下移动这个差值。`viewport` 是列表、
 * `content` 是它滚的内容，都按刚布局好的算。
 */
export function listScroll(viewport: Rect, content: Rect, drift: number): { offset: number; target: number; shift: number } {
  const offset = viewport.y - content.y;
  const end = Math.max(0, content.height - viewport.height);
  const target = Math.min(end, Math.max(0, offset + drift));
  return { offset, target, shift: Math.abs(offset - target) >= STILL ? offset - target : 0 };
}

/** 每张卡在列里的邻居：上/下的 id，列的两端为 null。 */
export type Neighbours = ReadonlyMap<string, readonly [string | null, string | null]>;

export function laneNeighbours<Lane extends { cards: readonly { id: string }[] }>(lanes: Record<LaneId, Lane>, order: readonly LaneId[]): Map<string, readonly [string | null, string | null]> {
  const out = new Map<string, readonly [string | null, string | null]>();
  for (const lane of order) {
    const cards = lanes[lane].cards;
    cards.forEach((card, index) => out.set(card.id, [cards[index - 1]?.id ?? null, cards[index + 1]?.id ?? null]));
  }
  return out;
}

/** 自己动了位置的卡：两个邻居都变了。它离开的和它插入到中间的各保一个邻居——改名置顶的列只有它一张在动。 */
export function movedCards(before: Neighbours, after: Neighbours): Set<string> {
  const out = new Set<string>();
  for (const [id, [above, below]] of after) {
    const was = before.get(id);
    if (was && was[0] !== above && was[1] !== below) out.add(id);
  }
  return out;
}

/**
 * 滚动中的列表里屏幕最上方的卡移动了多少：列表跟着它走，屏幕上的内容就不动、只看到变化本身。
 * 列表在起点（顶端有卡进来要展示）、那张卡走了或就是要动的那张、或它没有新位置时，都是 0。
 */
export function anchorDrift(lane: LaneId, offset: number, before: MotionFrame, after: MotionFrame, moved: ReadonlySet<string>): number {
  if (offset < STILL) return 0;
  let top: { id: string; rect: Rect } | null = null;
  for (const [id, rect] of before.cards) {
    if (before.laneOf.get(id) !== lane || !inView(rect, laneRect(before, lane), before.viewport)) continue;
    if (!top || rect.y < top.rect.y) top = { id, rect };
  }
  if (!top || moved.has(top.id) || after.laneOf.get(top.id) !== lane) return 0;
  const to = after.cards.get(top.id);
  return to ? to.y - top.rect.y : 0;
}

/** 两条列持有同样的卡、同样的顺序：什么都没动（卡片本身变了也不算）。 */
export function sameOrder<Lane extends { cards: readonly { id: string }[] }>(left: Record<LaneId, Lane>, right: Record<LaneId, Lane>, lanes: readonly LaneId[]): boolean {
  return lanes.every((lane) => sameCards(left[lane].cards, right[lane].cards));
}

/**
 * 一次变化带进/带出列的卡数（换列的卡算两次），数过 `limit` 就停。
 * 超限的批量变化（筛选、初载）不做动画、直接就位。
 */
export function laneChurn<Lane extends { cards: readonly { id: string }[] }>(left: Record<LaneId, Lane>, right: Record<LaneId, Lane>, lanes: readonly LaneId[], limit: number): number {
  let churn = 0;
  for (const lane of lanes) {
    const before = left[lane].cards;
    const after = right[lane].cards;
    if (sameCards(before, after)) continue;
    const was = new Set(before.map((card) => card.id));
    const now = new Set(after.map((card) => card.id));
    for (const id of now) if (!was.has(id)) churn++;
    for (const id of was) if (!now.has(id)) churn++;
    if (churn > limit) return churn;
  }
  return churn;
}

export function sameCards(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index]!.id !== b[index]!.id) return false;
  return true;
}

/** `next` 就是 `last` 加了排在末尾之后的卡，且末尾之前至少有一张卡。 */
export function appended(last: readonly { id: string }[], next: readonly { id: string }[]): boolean {
  if (last.length === 0 || next.length <= last.length) return false;
  for (let index = 0; index < last.length; index++) if (last[index]!.id !== next[index]!.id) return false;
  return true;
}
