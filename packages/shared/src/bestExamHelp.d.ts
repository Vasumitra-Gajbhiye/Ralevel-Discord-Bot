export type PaperSeries = "m" | "s" | "w";
export type PaperFileType = "qp" | "ms" | "in";
export interface PaperSubject {
  code: string;
  name: string;
  level: "a-level" | "igcse" | "igcse-9-1";
  levelLabel: string;
  folder: string;
}
export interface SittingPaper {
  component: string;
  types: PaperFileType[];
}

export declare const PAPER_SITE: { name: string; url: string };
export declare const FIRST_PAPER_YEAR: number;
export declare const PAPER_SUBJECTS: PaperSubject[];
export declare function getPaperSubject(code: string): PaperSubject | null;
export declare function sittingUrl(subject: PaperSubject, series: PaperSeries, year: number): string;
export declare function paperUrl(
  subject: PaperSubject,
  paper: { series: PaperSeries; year: number; type: PaperFileType; component: string },
): string;
export declare function parseSittingPage(
  html: string,
  subject: PaperSubject,
  series: PaperSeries,
  year: number,
): SittingPaper[];
