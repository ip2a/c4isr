/**
 * 看板键盘导航纯模型（better-paseo boardKeyReducer 裁剪版，board/navigation.ts）：
 * 上下在列内移动（夹边界），左右跨到显示顺序的邻列、行号保留（夹进目标列长度）；
 * 邻列不存在时原地不动（仍算 handled，页面不滚）。start/end 跳当前列首/尾、first/last
 * 跳看板首/尾（W3C APG grid 的 Home/End、Ctrl+Home/End 语义）。
 * 没有焦点时任意方向落首列第一张（end/last 落末列最后一张）；焦点卡还在但已不在板上
 * （轮询把它筛掉、归档）：有 last（上次落点，locate 给出）就夹紧到原列原行附近再移动
 * （竞品 clampFocus，列收缩不跳变），没有就同上落首张。
 * 调用方只给非空、未折叠的列（竞品把空列/折叠列的跳过放在 reducer 里，这里上移给调用方，
 * lanes 因此保证每列至少一张卡）。纯数据无 react-native——node 测试直接可用；
 * 按键绑定与滚动跟随在 dashboard.tsx。
 */

export type NavDir = "up" | "down" | "left" | "right" | "start" | "end" | "first" | "last";

/** 一条可导航的泳道：按显示顺序给，只给非空的。 */
export interface NavLane {
  ids: readonly string[];
}

/** 一张卡在泳道序列里的位置。 */
export interface NavPosition {
  lane: number;
  index: number;
}

/** 卡片所在泳道与行号；不在板上（被筛掉/归档）为 null。 */
export function locate(lanes: readonly NavLane[], id: string | null): NavPosition | null {
  if (!id) return null;
  for (let lane = 0; lane < lanes.length; lane++) {
    const found = lanes[lane]!.ids.indexOf(id);
    if (found >= 0) return { lane, index: found };
  }
  return null;
}

export function boardNav(dir: NavDir, currentId: string | null, lanes: readonly NavLane[], last?: NavPosition | null): string | null {
  if (!lanes.length) return null;
  const spot = locate(lanes, currentId);
  let at: number, index: number;
  if (spot) { at = spot.lane; index = spot.index; }
  else if (currentId && last) { at = Math.min(last.lane, lanes.length - 1); index = Math.min(last.index, lanes[at]!.ids.length - 1); }
  else {
    const tail = dir === "end" || dir === "last";
    const lane = lanes[tail ? lanes.length - 1 : 0]!;
    return lane.ids[tail ? lane.ids.length - 1 : 0]!;
  }
  if (dir === "up") return lanes[at]!.ids[Math.max(0, index - 1)]!;
  if (dir === "down") return lanes[at]!.ids[Math.min(lanes[at]!.ids.length - 1, index + 1)]!;
  if (dir === "start") return lanes[at]!.ids[0]!;
  if (dir === "end") return lanes[at]!.ids[lanes[at]!.ids.length - 1]!;
  if (dir === "first") return lanes[0]!.ids[0]!;
  if (dir === "last") { const lane = lanes[lanes.length - 1]!; return lane.ids[lane.ids.length - 1]!; }
  const next = lanes[dir === "left" ? at - 1 : at + 1];
  if (!next) return lanes[at]!.ids[index]!; // 已在边缘：原地
  return next.ids[Math.min(index, next.ids.length - 1)]!;
}
