export type StudyFeature = {
  id: string;
  label: string;
  description: string;
  available: boolean;
};
export type StudyConfig = {
  features: Record<string, boolean>;
  /** YYYY-MM-DD (UTC, inclusive), or "" when the exam schedule isn't confirmed */
  scheduleConfirmedUntil: string;
  /** "<card ID>:<revision>" of each formula card a reviewer approved */
  approvedCards: string[];
  /** IDs of /resource links that members must not be shown */
  withdrawnResources: string[];
  /** Staff channel told about new and escalated reports, or "" for no messages */
  reportChannelId: string;
  /** Channels where /helper uses the help queue */
  helpChannelIds: string[];
  /** Role keys that see every subject's questions and can close them */
  helpStaffRoleKeys: string[];
};
export declare const STUDY_FEATURES: StudyFeature[];
export declare const DEFAULT_HELP_STAFF_ROLE_KEYS: string[];
export declare function buildDefaultStudy(): StudyConfig;
export declare function isStudyFeatureEnabled(
  study: Partial<StudyConfig> | null | undefined,
  featureId: string,
): boolean;
export declare function isScheduleConfirmed(
  study: Partial<StudyConfig> | null | undefined,
  now?: Date,
): boolean;
export declare function normalizeStudyConfig(
  raw: unknown,
  options?: { now?: Date },
): { ok: true; study: StudyConfig } | { ok: false; errors: string[] };
