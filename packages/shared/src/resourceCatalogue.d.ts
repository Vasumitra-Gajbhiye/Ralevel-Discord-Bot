export type ResourceKind =
  | "notes"
  | "practice"
  | "flashcards"
  | "glossary"
  | "answer"
  | "question-paper"
  | "mark-scheme"
  | "archive"
  | "syllabus"
  | "data"
  | "periodic-table";
export type ResourcePaper = {
  component: string;
  series: "m" | "s" | "w";
  year: number;
  type: "qp" | "ms";
};
export type Resource = {
  id: string;
  course: string;
  kind: ResourceKind;
  title: string;
  /** Half of the course it covers, or null for both */
  level: "AS" | "A2" | null;
  /** Cambridge topic number: "2" for a topic, "2.1" for a lesson */
  ref: string | null;
  /** Topic number of a community answer, which covers only part of the topic */
  topicRef?: string;
  aliases: string[];
  /** Exam years it was checked against, e.g. "2025–2027" */
  years: string | null;
  url: string;
  publisher: string;
  access: string;
  /** Lists several resources */
  collection: boolean;
  paper: ResourcePaper | null;
  /** Years a past paper page can be filtered to */
  archiveYears?: number[];
  published: boolean;
  /** YYYY-MM-DD the link was last opened and read */
  verifiedOn: string;
};
export declare const RESOURCES: Resource[];
export declare const RESOURCE_KINDS: Record<ResourceKind, string>;
export declare const PAPER_SERIES: Record<ResourcePaper["series"], string>;
export declare const STALE_AFTER_DAYS: number;
export declare function paperRecord(
  fields: Pick<Resource, "course" | "url"> & ResourcePaper & Partial<Resource>,
): Resource;
export declare function answerRecord(
  fields: Pick<Resource, "id" | "course" | "title" | "url" | "verifiedOn"> & Partial<Resource>,
): Resource;
export declare function isAllowedResourceUrl(value: unknown): boolean;
export declare function isUsableResource(entry: unknown): entry is Resource;
export declare function getActiveResources(
  study: { withdrawnResources?: string[] } | null | undefined,
  resources?: Resource[],
): Resource[];
export declare function getResourceTitle(resource: Pick<Resource, "ref" | "title">): string;
export declare function isResourceStale(
  resource: Pick<Resource, "verifiedOn"> & { staleAfterDays?: number },
  now?: Date,
): boolean;
