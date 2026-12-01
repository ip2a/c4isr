/** 标签字符串即显示文案;唯一的 legacy 映射: 可配置词汇表之前落盘的英文 slug 按发布默认名显示(改名 RPC 会一并重写)。 */
export const SHELVED_TAG = "shelved";
const LEGACY_LABELS: Record<string, string> = { [SHELVED_TAG]: "搁置" };
export const workflowTagLabel = (tag: string): string => LEGACY_LABELS[tag] ?? tag;
export const workflowTagSearch = (tag: string): string => `#${workflowTagLabel(tag)}`;
