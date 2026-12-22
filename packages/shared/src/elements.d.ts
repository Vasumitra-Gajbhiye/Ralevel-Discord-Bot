export type StudyElement = {
  number: number;
  symbol: string;
  name: string;
  period: number;
  /** null where tables disagree (H, lanthanoids, actinoids) */
  group: number | null;
  /** Abridged standard atomic weight, or null when CIAAW doesn't give one */
  weight: string | null;
};
export declare const ELEMENTS: StudyElement[];
export declare const ELEMENT_SPELLINGS: Record<string, string>;
