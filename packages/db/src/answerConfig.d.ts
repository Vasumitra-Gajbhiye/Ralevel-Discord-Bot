export type AnswerStatus =
  | "review"
  | "changes"
  | "approved"
  | "published"
  | "rejected"
  | "withdrawn";
export type AnswerAction = "approve" | "request" | "reject" | "edit" | "publish" | "withdraw";
export type AnswerText = {
  title: string;
  explanation: string;
  misconception: string;
  source: string;
};
export type AnswerContent = AnswerText & {
  /** StudyTopic.id in @ralevel/shared/studyTopics */
  topicId: string;
  /** Exam years of the syllabus, "2025–2027" */
  years: string;
  /** YYYY-MM-DD, the last day (UTC) the answer is shown */
  reviewBy: string;
};
export declare const ANSWER_STATUSES: Record<AnswerStatus, string>;
export declare const ANSWER_ACTIONS: Record<
  AnswerAction,
  { label: string; from: AnswerStatus[]; independent?: boolean; identified?: boolean }
>;
export declare const ANSWER_LIMITS: Record<keyof AnswerText | "reason" | "url", number>;
export declare const ANSWER_FIELDS: (keyof AnswerText)[];
export declare const ANSWER_MAX_MONTHS: number;
export declare const ANSWER_REVIEW_MONTHS: number[];
export declare const ANSWER_RETENTION_DAYS: number;
export declare const ANSWER_MAX_WAITING: number;
export declare function addMonths(now: Date, months: number): string;
export declare function isAnswerExpired(answer: { reviewBy: string }, now?: Date): boolean;
export declare function normalizeAnswerUrl(value: unknown): string | null;
export declare function parseRedditUrl(
  value: unknown,
): { subreddit: string; postId: string } | null;
export declare function buildRedditUrl(subreddit: string, postId: string): string;
export declare function normalizeAnswerContent(
  raw: unknown,
  options?: { now?: Date },
): { ok: true; content: AnswerContent } | { ok: false; errors: string[] };
type AnswerActor = { id: string; discordUserId: string };
export declare function isAnswerAuthor(
  answer: { nominatorId?: string; editorIds?: string[] },
  actor: AnswerActor,
): boolean;
export declare function getAnswerActionProblem(
  answer: { status: AnswerStatus; reviewBy: string; nominatorId?: string; editorIds?: string[] },
  action: string,
  actor: AnswerActor,
  now?: Date,
): string | null;
