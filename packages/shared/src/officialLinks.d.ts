export type Publisher = "cambridge" | "pearson" | "aqa" | "ocr";
export type OfficialLinkFeature = "results" | "timetable";
export type OfficialLink = {
  id: string;
  feature: OfficialLinkFeature;
  publisher: Publisher;
  /** What the page is, e.g. "index", "series" or "document" */
  kind: string;
  title: string;
  url: string;
  /** Exam series: j(anuary), m(arch), s (June) or w (October/November) and the year, "s26" */
  series: string | null;
  /** Cambridge syllabus code of a single-subject document */
  syllabus: string | null;
  /** ID in resultsSubjects, when one publisher's link is only for one qualification */
  qualification?: string;
  /** Component codes of the rows of a Cambridge threshold document, "11 21 31 41 51" */
  combinations?: string[];
  /** Rows that include AS marks from an earlier series, "41 51 84" */
  carriedForward?: string[];
  /** Cambridge administrative zone of a timetable, "1" to "6", or "uk" */
  zone?: string;
  /** What a timetable says about itself, or null if it doesn't */
  status?: "final" | "provisional" | null;
  version?: string | null;
  /** Days until the check counts as old, if it isn't the usual limit */
  staleAfterDays?: number;
  published: boolean;
  /** YYYY-MM-DD the link was last opened and read */
  verifiedOn: string;
};
export declare const PUBLISHERS: Record<Publisher, { name: string; host: string }>;
export declare const LINK_FEATURES: Record<OfficialLinkFeature, string>;
export declare const TIMETABLE_STALE_DAYS: number;
export declare const OFFICIAL_LINKS: OfficialLink[];
export declare function describeSeries(series: string, publisher: string): string;
export declare function isAllowedOfficialUrl(value: unknown, publisher: string): boolean;
export declare function isUsableOfficialLink(link: unknown): link is OfficialLink;
export declare function getActiveOfficialLinks(
  study: { withdrawnResources?: string[] } | null | undefined,
  links?: OfficialLink[],
): OfficialLink[];
export declare function isOfficialLinkStale(
  link: Pick<OfficialLink, "verifiedOn" | "staleAfterDays">,
  now?: Date,
): boolean;
