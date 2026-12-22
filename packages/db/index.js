const connectDB = require("./src/database");

const User = require("./src/models/User");
const Reputation = require("./src/models/reputation");
const RepBan = require("./src/models/repban");
const RepGrant = require("./src/models/repGrant");
const XpBan = require("./src/models/xpban");
const XpFlushGrant = require("./src/models/xpFlushGrant");
const Sticky = require("./src/models/sticky");
const StickyLog = require("./src/models/stickyLog");
const Poll = require("./src/models/poll");
const PollVote = require("./src/models/pollVote");
const Confession = require("./src/models/confession");
const ConfessionBan = require("./src/models/confessionBan");
const ConfessionReply = require("./src/models/confessionReply");
const ModmailTicket = require("./src/models/modmailTicket");
const ModmailBan = require("./src/models/modmailBan");
const ModmailMessageLink = require("./src/models/modmailMessageLink");
const ModDm = require("./src/models/modDm");
const Certificate = require("./src/models/certificate");
const CertRotation = require("./src/models/certRotation");
const QotdRotation = require("./src/models/qotdRotation");
const Counter = require("./src/models/counter");
const ModLog = require("./src/models/modlog");
const Warning = require("./src/models/warning");
const VerbalWarning = require("./src/models/verbalWarning");
const ModPoint = require("./src/models/modPoint");
const Note = require("./src/models/note");
const Kick = require("./src/models/kick");
const Task = require("./src/models/task");
const TaskDisplay = require("./src/models/taskDisplay");
const HelperRole = require("./src/models/helperRole");
const Definition = require("./src/models/definition");
const DefinitionRequest = require("./src/models/definitionRequest");
const ResourceStat = require("./src/models/resourceStat");
const ReportCase = require("./src/models/reportCase");
const HelpQuestion = require("./src/models/helpQuestion");
const HelpStat = require("./src/models/helpStat");
const CommunityAnswer = require("./src/models/communityAnswer");
const TopicGap = require("./src/models/topicGap");
const ExamReminder = require("./src/models/examReminder");
const GuildConfig = require("./src/models/guildConfig");
const DashboardAccess = require("./src/models/dashboardAccess");
const ExamSession = require("./src/models/examSession");
const ExamPaper = require("./src/models/examPaper");
const ManualLock = require("./src/models/manualLock");
const ChannelDirectory = require("./src/models/channelDirectory");
const UserPrivacy = require("./src/models/userPrivacy");
const {
  buildDefaultGuildConfig,
  buildDefaultCertPanel,
  buildDefaultModmail,
  DEFAULT_COMMAND_PERMISSIONS,
  DEFAULT_COMMAND_DISCORD_PERMISSIONS,
  DEFAULT_COMMAND_EPHEMERAL,
  DEFAULT_BAN_MESSAGES,
  DEFAULT_MOD_POINTS,
  MOD_POINT_SOURCES,
  MOD_POINT_EXPIRY_SOURCES,
  MOD_POINT_DELETE_MESSAGE_OPTIONS,
  DEFAULT_QOTD_REMINDER_TEMPLATE,
  DEFAULT_MODMAIL_CATEGORIES,
} = require("./src/defaultGuildConfig");
const { normalizeModPointsConfig } = require("./src/modPointsConfig");
const {
  DEFINITION_LIMITS,
  DEFAULT_DEFINITION_SUBJECTS,
  DEFAULT_DEFINITION_BOARDS,
  buildDefaultDefinitions,
  normalizeTermKey,
  slugifyEntryId,
  normalizeDefinitionsConfig,
  normalizeDefinitionExtras,
  getCurrentExtras,
} = require("./src/definitionsConfig");
const {
  EXAM_LOCKING_LIMITS,
  buildDefaultExamLocking,
  normalizeExamLockingConfig,
} = require("./src/examLockingConfig");
const {
  STUDY_FEATURES,
  buildDefaultStudy,
  isStudyFeatureEnabled,
  isScheduleConfirmed,
  normalizeStudyConfig,
} = require("./src/studyConfig");
const reportConfig = require("./src/reportConfig");
const reportCases = require("./src/reportCases");
const helpQuestions = require("./src/helpQuestions");
const answerConfig = require("./src/answerConfig");
const communityAnswers = require("./src/communityAnswers");
const reminderConfig = require("./src/reminderConfig");
const examReminders = require("./src/examReminders");
const definitionCredits = require("./src/definitionCredits");
const {
  MERGED_SUBCOMMAND_KEYS,
  migrateGuildConfigDocument,
  migrateGuildConfigInPlace,
  normalizeIdLabels,
  normalizeReputationIdLabels,
  normalizeRanksIdLabels,
  migrateRankLadder,
  normalizeRanksConfig,
} = require("./src/migrateGuildConfig");
const {
  TIME_UTC_RE,
  DATE_RE,
  combineDateAndUtcTime,
  computePaperWindow,
} = require("./src/examWindows");

module.exports = {
  connectDB,
  User,
  Reputation,
  RepBan,
  RepGrant,
  REP_GRANT_TTL_SEC: RepGrant.REP_GRANT_TTL_SEC,
  XpBan,
  XpFlushGrant,
  XP_GRANT_RETENTION_DAYS: XpFlushGrant.XP_GRANT_RETENTION_DAYS,
  Sticky,
  StickyLog,
  Poll,
  PollVote,
  Confession,
  ConfessionBan,
  ConfessionReply,
  ModmailTicket,
  ModmailBan,
  ModmailMessageLink,
  ModDm,
  Certificate,
  CertRotation,
  QotdRotation,
  Counter,
  ModLog,
  Warning,
  VerbalWarning,
  ModPoint,
  Note,
  Kick,
  Task,
  TaskDisplay,
  HelperRole,
  Definition,
  DefinitionRequest,
  ResourceStat,
  ReportCase,
  HelpQuestion,
  HelpStat,
  CommunityAnswer,
  TopicGap,
  ExamReminder,
  GuildConfig,
  DashboardAccess,
  ExamSession,
  ExamPaper,
  ManualLock,
  ChannelDirectory,
  UserPrivacy,
  buildDefaultGuildConfig,
  buildDefaultCertPanel,
  buildDefaultModmail,
  DEFAULT_COMMAND_PERMISSIONS,
  DEFAULT_COMMAND_DISCORD_PERMISSIONS,
  DEFAULT_COMMAND_EPHEMERAL,
  DEFAULT_BAN_MESSAGES,
  DEFAULT_MOD_POINTS,
  MOD_POINT_SOURCES,
  MOD_POINT_EXPIRY_SOURCES,
  MOD_POINT_DELETE_MESSAGE_OPTIONS,
  normalizeModPointsConfig,
  DEFINITION_LIMITS,
  DEFAULT_DEFINITION_SUBJECTS,
  DEFAULT_DEFINITION_BOARDS,
  buildDefaultDefinitions,
  normalizeTermKey,
  slugifyEntryId,
  normalizeDefinitionsConfig,
  normalizeDefinitionExtras,
  getCurrentExtras,
  EXAM_LOCKING_LIMITS,
  buildDefaultExamLocking,
  normalizeExamLockingConfig,
  STUDY_FEATURES,
  buildDefaultStudy,
  isStudyFeatureEnabled,
  isScheduleConfirmed,
  normalizeStudyConfig,
  ...reportConfig,
  ...reportCases,
  ...helpQuestions,
  ...answerConfig,
  ...communityAnswers,
  ...reminderConfig,
  ...examReminders,
  ...definitionCredits,
  DEFAULT_QOTD_REMINDER_TEMPLATE,
  DEFAULT_MODMAIL_CATEGORIES,
  MERGED_SUBCOMMAND_KEYS,
  migrateGuildConfigDocument,
  migrateGuildConfigInPlace,
  normalizeIdLabels,
  normalizeReputationIdLabels,
  normalizeRanksIdLabels,
  migrateRankLadder,
  normalizeRanksConfig,
  TIME_UTC_RE,
  DATE_RE,
  combineDateAndUtcTime,
  computePaperWindow,
};
