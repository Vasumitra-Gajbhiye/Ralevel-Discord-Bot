const mongoose = require("mongoose");
const {
  DEFAULT_BAN_MESSAGES,
  DEFAULT_MOD_POINTS,
  DEFAULT_QOTD_REMINDER_TEMPLATE,
} = require("../defaultGuildConfig");
const { DEFAULT_HELP_STAFF_ROLE_KEYS, STUDY_FEATURES } = require("../studyConfig");

const RoleEntrySchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    roleId: { type: String, default: "" },
  },
  { _id: false },
);

const ChannelEntrySchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, default: "" },
    channelId: { type: String, default: "" },
  },
  { _id: false },
);

const CategoryEntrySchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, default: "" },
    categoryId: { type: String, default: "" },
  },
  { _id: false },
);

const RepTierSchema = new mongoose.Schema(
  {
    roleKey: { type: String, required: true },
    threshold: { type: Number, required: true },
    label: { type: String, default: "" },
  },
  { _id: false },
);

const IdLabelSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    // Empty string is allowed — pickers often store id with blank label.
    label: { type: String, default: "" },
  },
  { _id: false },
);

const ModmailCategorySchema = new mongoose.Schema(
  {
    value: { type: String, required: true },
    label: { type: String, required: true },
    description: { type: String, default: "" },
    routeToAdmin: { type: Boolean, default: false },
  },
  { _id: false },
);

const RankEntrySchema = new mongoose.Schema(
  {
    roleKey: { type: String, required: true },
    xp: { type: Number, required: true },
    name: { type: String, default: "" },
  },
  { _id: false },
);

const CertTypeSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    requiredRoleKeys: { type: [String], default: [] },
    rewardRoleKey: { type: String, default: null },
  },
  { _id: false },
);

const CertPanelButtonSchema = new mongoose.Schema(
  {
    certTypeId: { type: String, required: true },
    label: { type: String, required: true },
    style: {
      type: String,
      enum: ["Primary", "Secondary", "Success", "Danger"],
      default: "Primary",
    },
    // Role keys the applicant must ALL hold to apply. Empty = no requirement.
    requiredRoleKeys: { type: [String], default: [] },
    // Whether the admin review message for this cert type should show the applicant's rep count.
    includeRepCount: { type: Boolean, default: false },
  },
  { _id: false },
);

const CertPanelSchema = new mongoose.Schema(
  {
    channelId: { type: String, default: "" },
    panelMessageId: { type: String, default: null },
    title: { type: String, default: "📄 Certificate Application" },
    description: { type: String, default: "" },
    color: { type: String, default: "#2CDAF2" },
    footer: {
      type: String,
      default: "Only one pending application per certificate is permitted.",
    },
    showTimestamp: { type: Boolean, default: true },
    buttons: { type: [CertPanelButtonSchema], default: [] },
  },
  { _id: false },
);

const TaskTeamSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    channelKey: { type: String, required: true },
    allowedRoleKeys: { type: [String], default: [] },
  },
  { _id: false },
);

const DefinitionSubjectSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    // Role keys whose holders can add definitions to this subject without review
    helperRoleKeys: { type: [String], default: [] },
    enabled: { type: Boolean, default: true },
  },
  { _id: false },
);

const DefinitionBoardSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    enabled: { type: Boolean, default: true },
  },
  { _id: false },
);

const ExamSubjectSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    // Cambridge syllabus codes, e.g. ["9709", "9231"]
    syllabusCodes: { type: [String], default: [] },
    // Channels made read-only while one of the syllabuses is being sat
    channels: { type: [IdLabelSchema], default: [] },
    enabled: { type: Boolean, default: true },
  },
  { _id: false },
);

const GuildConfigSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, unique: true, index: true },
    roles: { type: [RoleEntrySchema], default: [] },
    // Map of commandName -> array of role keys
    commandPermissions: { type: Map, of: [String], default: {} },
    // Map of commandName -> Discord PermissionFlagsBits name (empty string = Everyone)
    commandDiscordPermissions: { type: Map, of: String, default: {} },
    // Map of canonical commandName -> custom Discord slash name
    commandDisplayNames: { type: Map, of: String, default: {} },
    // Map of canonical commandName -> partial metadata override (description, option text)
    commandMetadataOverrides: {
      type: Map,
      of: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // Map of canonical commandName -> whether slash replies are ephemeral (visible only to user)
    commandEphemeral: { type: Map, of: Boolean, default: {} },
    channels: { type: [ChannelEntrySchema], default: [] },
    categories: { type: [CategoryEntrySchema], default: [] },
    features: {
      reputation: { type: Boolean, default: true },
      sticky: { type: Boolean, default: true },
      certificates: { type: Boolean, default: true },
      confessions: { type: Boolean, default: true },
      tasks: { type: Boolean, default: true },
      polls: { type: Boolean, default: true },
      welcome: { type: Boolean, default: true },
      qotd: { type: Boolean, default: true },
      xpRanks: { type: Boolean, default: true },
      definitions: { type: Boolean, default: true },
    },
    reputation: {
      tiers: { type: [RepTierSchema], default: [] },
      thankWords: { type: [String], default: [] },
      welcomeWords: { type: [String], default: [] },
      disabledChannels: { type: [IdLabelSchema], default: [] },
      disabledCategories: { type: [IdLabelSchema], default: [] },
    },
    ranks: {
      ladder: { type: [RankEntrySchema], default: [] },
      levelUpChannelKey: { type: String, default: "levelUp" },
      boosterRoleKey: { type: String, default: "booster" },
      boosterMultiplier: { type: Number, default: 2 },
      disabledChannels: { type: [IdLabelSchema], default: [] },
      disabledCategories: { type: [IdLabelSchema], default: [] },
    },
    schedules: {
      finalizeHourIst: { type: Number, default: 6 },
      qotdHourIst: { type: Number, default: 6 },
      certificatesHourIst: { type: Number, default: 6 },
      certificatesForfeitHourIst: { type: Number, default: 6 },
    },
    welcome: {
      title: { type: String, default: "Welcome to r/alevel 👋" },
      description: {
        type: String,
        default:
          "<@{userId}> has joined the community!\n\nSelect/edit your subject roles from **Channels & Roles** to access subject channels and resources!",
      },
      color: { type: String, default: "#2CDAF2" },
      avatarSize: { type: Number, default: 360 },
      avatarX: { type: Number, default: 600 },
      avatarY: { type: Number, default: 225 },
    },
    certificates: {
      types: { type: [CertTypeSchema], default: [] },
      modRoleKeys: { type: [String], default: ["admin"] },
      /** Extra Discord role IDs (legacy MOD_ROLES) beyond named keys */
      extraModRoleIds: { type: [String], default: [] },
      panel: { type: CertPanelSchema, default: () => ({}) },
    },
    confessions: {
      modChannelKey: { type: String, default: "modAction" },
      ventChannelKey: { type: String, default: "vent" },
      approverRoleKeys: { type: [String], default: ["admin", "dcHead", "srMods"] },
    },
    modmail: {
      forumChannelId: { type: String, default: "" },
      adminForumChannelId: { type: String, default: "" },
      categories: { type: [ModmailCategorySchema], default: [] },
    },
    tasks: {
      teams: { type: [TaskTeamSchema], default: [] },
    },
    polls: {
      breakdownRoleKeys: {
        type: [String],
        default: ["admin", "dcHead", "srMods", "jrMods"],
      },
      minOptions: { type: Number, default: 2 },
      maxOptions: { type: Number, default: 24 },
    },
    sticky: {
      defaultLineThreshold: { type: Number, default: 8 },
    },
    helper: {
      pingDelayMs: { type: Number, default: 10000 },
    },
    definitions: {
      subjects: { type: [DefinitionSubjectSchema], default: [] },
      boards: { type: [DefinitionBoardSchema], default: [] },
      reviewChannelId: { type: String, default: "" },
      // Where helper/approver changes are logged; falls back to reviewChannelId
      logChannelId: { type: String, default: "" },
      approverRoleKeys: { type: [String], default: ["admin", "hlpHead"] },
      pingRoleKeys: { type: [String], default: ["hlpHead"] },
      maxPendingPerUser: { type: Number, default: 5 },
    },
    examLocking: {
      subjects: { type: [ExamSubjectSchema], default: [] },
    },
    study: {
      // One switch per feature group, all off by default (see studyConfig.js)
      features: Object.fromEntries(
        STUDY_FEATURES.map(({ id }) => [id, { type: Boolean, default: false }]),
      ),
      // YYYY-MM-DD (UTC, inclusive); empty = exam schedule not confirmed
      scheduleConfirmedUntil: { type: String, default: "" },
      // "<card ID>:<revision>" of formula cards members may see
      approvedCards: { type: [String], default: [] },
      // IDs of /resource links members must not be shown
      withdrawnResources: { type: [String], default: [] },
      // Staff channel for new and escalated private reports; empty = no messages
      reportChannelId: { type: String, default: "" },
      // Channels where /helper uses the help queue; elsewhere it works as before
      helpChannelIds: { type: [String], default: [] },
      helpStaffRoleKeys: { type: [String], default: DEFAULT_HELP_STAFF_ROLE_KEYS },
    },
    // Goes up with every dashboard save of `study`, so an outdated save can be refused.
    // No default: Mongoose would write it back on unrelated saves. Missing counts as 0.
    studyRevision: { type: Number },
    qotd: {
      reminderTemplate: {
        type: String,
        default: DEFAULT_QOTD_REMINDER_TEMPLATE,
      },
    },
    moderation: {
      banAppealApproverRoleKeys: {
        type: [String],
        default: ["admin", "dcHead"],
      },
      banMessages: {
        appealUrl: { type: String, default: DEFAULT_BAN_MESSAGES.appealUrl },
        banAppealable: {
          type: String,
          default: DEFAULT_BAN_MESSAGES.banAppealable,
        },
        banNotAppealable: {
          type: String,
          default: DEFAULT_BAN_MESSAGES.banNotAppealable,
        },
        appealApproved: {
          type: String,
          default: DEFAULT_BAN_MESSAGES.appealApproved,
        },
        appealRejected: {
          type: String,
          default: DEFAULT_BAN_MESSAGES.appealRejected,
        },
      },
      points: {
        enabled: { type: Boolean, default: DEFAULT_MOD_POINTS.enabled },
        threshold: { type: Number, default: DEFAULT_MOD_POINTS.threshold },
        noticeDistance: {
          type: Number,
          default: DEFAULT_MOD_POINTS.noticeDistance,
        },
        expiryDays: {
          warn: { type: Number, default: DEFAULT_MOD_POINTS.expiryDays.warn },
          timeout: {
            type: Number,
            default: DEFAULT_MOD_POINTS.expiryDays.timeout,
          },
          kick: { type: Number, default: DEFAULT_MOD_POINTS.expiryDays.kick },
          softban: {
            type: Number,
            default: DEFAULT_MOD_POINTS.expiryDays.softban,
          },
          manual: {
            type: Number,
            default: DEFAULT_MOD_POINTS.expiryDays.manual,
          },
        },
        values: {
          warn: { type: Number, default: DEFAULT_MOD_POINTS.values.warn },
          timeout: { type: Number, default: DEFAULT_MOD_POINTS.values.timeout },
          kick: { type: Number, default: DEFAULT_MOD_POINTS.values.kick },
          softban: { type: Number, default: DEFAULT_MOD_POINTS.values.softban },
        },
        autoBan: {
          appealable: {
            type: Boolean,
            default: DEFAULT_MOD_POINTS.autoBan.appealable,
          },
          deleteMessages: {
            type: String,
            default: DEFAULT_MOD_POINTS.autoBan.deleteMessages,
          },
          reasonTemplate: {
            type: String,
            default: DEFAULT_MOD_POINTS.autoBan.reasonTemplate,
          },
        },
        banNoticeTemplate: {
          type: String,
          default: DEFAULT_MOD_POINTS.banNoticeTemplate,
        },
        appendToInfractionDms: {
          type: Boolean,
          default: DEFAULT_MOD_POINTS.appendToInfractionDms,
        },
        infractionDmSuffix: {
          type: String,
          default: DEFAULT_MOD_POINTS.infractionDmSuffix,
        },
      },
    },
  },
  { timestamps: true },
);

if (mongoose.models.GuildConfig) {
  mongoose.deleteModel("GuildConfig");
}

module.exports = mongoose.model("GuildConfig", GuildConfigSchema);
