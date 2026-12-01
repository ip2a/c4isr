import { t } from "./text";

export const SHELVED_TAG = "shelved";
export const workflowTagLabel = (tag: string): string => tag === SHELVED_TAG ? t("workflowActions.shelvedTag") : tag;
export const workflowTagSearch = (tag: string): string => `#${workflowTagLabel(tag)}`;
