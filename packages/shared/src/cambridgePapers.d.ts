export type PaperRequest = {
  component: string | null;
  series: string | null;
  year: number | null;
  type: string | null;
};
export declare const PAPER_COUNTS: Record<string, number>;
export declare function parseCambridgePaper(text: string): {
  paper: PaperRequest | null;
  year: number | null;
  rest: string;
};
export declare function describePaper(paper: PaperRequest): string;
export declare function isSeriesOver(series: string, year: number, now: Date): boolean;
export declare function mentionsUnreleasedPaper(text: string, now?: Date): boolean;
