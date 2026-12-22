export type ReportCategoryId = "leak" | "scam" | "harassment" | "other";
export type ReportCategory = { id: ReportCategoryId; label: string; description: string };
export type ReportStatus = "open" | "claimed" | "escalated" | "dismissed" | "resolved";
export declare const REPORT_CATEGORIES: ReportCategory[];
export declare const REPORT_STATUSES: Record<ReportStatus, string>;
export declare const ACTIVE_REPORT_STATUSES: ReportStatus[];
export declare const CLOSED_REPORT_STATUSES: ReportStatus[];
export declare const REPORT_RETENTION_DAYS: number;
export declare const REPORT_COOLDOWN_MS: number;
export declare function getReportCategory(id: string): ReportCategory | null;
export declare function getMessageUrl(ids: {
  guildId: string;
  channelId: string;
  messageId: string;
}): string;
