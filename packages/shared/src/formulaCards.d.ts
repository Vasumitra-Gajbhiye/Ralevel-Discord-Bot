import type { StudySource } from "./studySources";

export type FormulaCard = {
  id: string;
  course: string;
  level: string;
  name: string;
  equation: string;
  variables: { symbol: string; meaning: string; unit: string }[];
  note: string;
  /** Open the card directly; unique across all cards */
  aliases: string[];
  /** Only suggest the card; may be shared */
  keywords: string[];
  /** STUDY_SOURCES ids */
  sources: string[];
  page: number;
  section: string;
};
export declare const FORMULA_CARDS: FormulaCard[];
export declare const FORMULA_COURSES: string[];
export declare function getCardSources(card: FormulaCard): StudySource[];
export declare function getCardApprovalKey(card: FormulaCard): string;
export declare function getApprovedCards(
  study: { approvedCards?: string[] } | null | undefined,
): FormulaCard[];
