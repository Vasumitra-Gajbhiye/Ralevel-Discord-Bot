export type ResultsSubject = { id: string; code: string | null; name: string };
export type Qualification = {
  id: string;
  name: string;
  publisher: "cambridge" | "pearson" | "aqa" | "ocr";
  /** Series the board listed when it was checked, newest first */
  series: string[];
  /** Finished series that weren't listed, with the day that was checked */
  notListed: Record<string, string>;
  subjects: ResultsSubject[];
};
export declare const QUALIFICATIONS: Qualification[];
export declare function getQualification(id: string): Qualification | null;
