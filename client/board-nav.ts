/**
 * 看板方向键导航纯模型（better-paseo boardKeyReducer 裁剪版，board/navigation.ts）：
 * 上下在列内移动（夹边界），左右跨到显示顺序的邻列、行号保留（夹进目标列长度）；
 * 邻列不存在时原地不动（仍算 handled，页面不滚）。没有焦点或焦点卡已不在板上
 * （轮询把它筛掉、所在列被折叠）：任意方向落第一列第一张。
 * 调用方只给非空、未折叠的列（竞品把空列/折叠列的跳过放在 reducer 里，这里上移给调用方，
 * lanes 因此保证每列至少一张卡）。纯数据无 react-native——node 测试直接可用；
 * 按键绑定与滚动跟随在 dashboard.tsx。
 */

export type NavDir = "up" | "down" | "left" | "right";

/** 一条可导航的泳道：按显示顺序给，只给非空的。 */
export interface NavLane {
  ids: readonly string[];
}

export function boardNav(dir: NavDir, currentId: string | null, lanes: readonly NavLane[]): string | null {
  if (!lanes.length) return null;
  let at = -1;
  let index = -1;
  if (currentId) {
    for (let lane = 0; lane < lanes.length && at < 0; lane++) {
      const found = lanes[lane]!.ids.indexOf(currentId);
      if (found >= 0) { at = lane; index = found; }
    }
  }
  if (at < 0) return lanes[0]!.ids[0]!; // 无焦点/焦点已失效：第一列第一张
  if (dir === "up") return lanes[at]!.ids[Math.max(0, index - 1)]!;
  if (dir === "down") return lanes[at]!.ids[Math.min(lanes[at]!.ids.length - 1, index + 1)]!;
  const next = lanes[dir === "left" ? at - 1 : at + 1];
  if (!next) return lanes[at]!.ids[index]!; // 已在边缘：原地
  return next.ids[Math.min(index, next.ids.length - 1)]!;
}
