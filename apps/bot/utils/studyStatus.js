/**
 * Messages, choices and subject menu for /study status, shared by the command and
 * its menu handler (systems/study.js).
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} = require("discord.js");
const { truncate } = require("./definitions");
const {
  STUDY_STATES,
  checkStudyAccess,
  getStudySubjects,
  isStudyFeatureEnabled,
} = require("./studyPolicy");
const { getRule, listRuleIds, REGULATIONS_URL } = require("../systems/ruleSync");
const { getModMailChannelId } = require("../systems/modmail");

const STATUS_FEATURE = "status";
const STATUS_SETTING_KEY = "study status";
const STATUS_MENU_PREFIX = "study:status:";
const MAX_CHOICES = 25;
const MAX_MENUS = 5;
const RULE_EXCERPT = 400;
// Keeps the longest lists of subjects within one embed
const MAX_LISTED = 15;

// Looked up by title because rule numbers move when the rules are edited.
const EXAM_RULE_TITLE = "examination assistance";

const PRESENTATION = {
  [STUDY_STATES.restricted]: {
    heading: "🔴 Restricted right now",
    color: 0xe74c3c,
    advice:
      "Please don't post, ask for or hint at questions, answers or topics from this subject until the restriction is lifted.",
  },
  [STUDY_STATES.unavailable]: {
    heading: "🟡 Can't confirm right now",
    color: 0xf1c40f,
    advice: "This isn't an all-clear. Ask a moderator if you need to know.",
  },
  [STUDY_STATES.unrestricted]: {
    heading: "🟢 No restriction recorded",
    color: 0x2ecc71,
    advice:
      "Normal discussion is fine. Never share a paper's content while any candidate, in any time zone, could still be sitting it.",
  },
};

/* ================= SUBJECT CHOICES ================= */

function subjectName(subject) {
  const codes = subject.syllabusCodes ?? [];
  return truncate(
    codes.length ? `${subject.label} (${codes.join(", ")})` : subject.label,
    100,
  );
}

function sortedSubjects() {
  return getStudySubjects().sort((a, b) => a.label.localeCompare(b.label));
}

/** Autocomplete choices by name, ID or syllabus code; prefix matches first. */
function subjectChoices(query) {
  const q = String(query ?? "").trim().toLowerCase();
  const startsWith = (s) =>
    s.label.toLowerCase().startsWith(q) ||
    (s.syllabusCodes ?? []).some((code) => code.startsWith(q));

  return sortedSubjects()
    .filter((s) => startsWith(s) || s.label.toLowerCase().includes(q) || s.id.includes(q))
    .sort((a, b) => Number(startsWith(b)) - Number(startsWith(a)))
    .slice(0, MAX_CHOICES)
    .map((s) => ({ name: subjectName(s), value: s.id }));
}

/* ================= MESSAGES ================= */

function buildLinkRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel("Server rules")
      .setStyle(ButtonStyle.Link)
      .setURL(REGULATIONS_URL),
  );
}

function ruleText() {
  const rule = listRuleIds()
    .map(getRule)
    .find((r) => r.title.trim().toLowerCase() === EXAM_RULE_TITLE);
  if (!rule) return `See the [server rules](${REGULATIONS_URL}).`;
  return `**${rule.id} ${rule.title}**\n${truncate(rule.body, RULE_EXCERPT)}`;
}

function modmailText(client) {
  return getModMailChannelId() && client?.user
    ? `Send <@${client.user.id}> a direct message to reach the moderators.`
    : "Ask a moderator.";
}

/** How to tell moderators about something, with or without a message to point at. */
function reportText(client) {
  return [
    isStudyFeatureEnabled("reports")
      ? "**A message here:** open its menu and choose **Apps → Report privately**."
      : null,
    `**No message to point at** (a DM, a rumour, another site): ${modmailText(client)}`,
    "Please don't send copies of papers.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Every message sets all three fields, so an edit clears whatever was there. */
function buildDisabledMessage() {
  return {
    content: `Study status isn't turned on in this server. The rules still apply: <${REGULATIONS_URL}>`,
    embeds: [],
    components: [],
  };
}

function buildStatusMessage(decision, client) {
  if (decision.state === STUDY_STATES.disabled) return buildDisabledMessage();

  const { heading, color, advice } = PRESENTATION[decision.state];
  const checked = Math.floor(decision.checkedAt.getTime() / 1000);

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(
      truncate(decision.subject ? `${heading} · ${decision.subject.label}` : heading, 256),
    )
    .setDescription(`${decision.displayReason}\n${advice}`)
    .addFields(
      { name: "Server rule", value: ruleText() },
      { name: "Questions?", value: modmailText(client) },
      { name: "Report something", value: reportText(client) },
      { name: "Last checked", value: `<t:${checked}:f> (<t:${checked}:R>)` },
    );

  return { content: "", embeds: [embed], components: [buildLinkRow()] };
}

function buildNoSubjectsMessage() {
  return {
    content: `🟡 No subjects are set up here yet, so I can't confirm any status. Server rules: <${REGULATIONS_URL}>`,
    embeds: [],
    components: [],
  };
}

/** Status of every enabled subject, by name. */
function checkAllSubjects(guild, now = new Date()) {
  return Promise.all(
    sortedSubjects().map((s) =>
      checkStudyAccess({ feature: STATUS_FEATURE, subject: s.id, guild, now }),
    ),
  );
}

function listSubjects(decisions) {
  const names = decisions.map((d) => `**${d.subject.label}**`);
  const more = names.length - MAX_LISTED;
  return names.slice(0, MAX_LISTED).join(", ") + (more > 0 ? ` and ${more} more` : "");
}

/** What is locked right now, for a member who didn't name a subject. */
function buildOverviewMessage(decisions, client) {
  if (!decisions.length) return buildNoSubjectsMessage();
  const { restricted, unavailable, unrestricted } = STUDY_STATES;
  const inState = (state) => decisions.filter((d) => d.state === state);
  const locked = inState(restricted);
  const unknown = inState(unavailable);
  const hasClear = locked.length + unknown.length < decisions.length;

  const [state, title] = locked.length
    ? [restricted, "Locked right now"]
    : unknown.length
      ? [unavailable, "Can't confirm every subject right now"]
      : [unrestricted, "Nothing is locked right now"];
  const lines = [];
  if (locked.length) {
    lines.push(
      `🔴 ${listSubjects(locked)}\nPlease don't post, ask for or hint at questions, answers or topics from these in any channel until the restriction is lifted.`,
    );
  }
  if (unknown.length === decisions.length) {
    lines.push("🟡 I can't confirm any subject. Please treat them all as restricted.");
  } else if (unknown.length) {
    lines.push(`🟡 I can't confirm ${listSubjects(unknown)}. Please treat as restricted.`);
  }
  if (hasClear) {
    const rest = lines.length ? "the other subjects" : "any subject";
    lines.push(`🟢 No restriction is recorded for ${rest}. ${PRESENTATION[unrestricted].advice}`);
  }

  const checked = Math.floor(decisions[0].checkedAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setColor(PRESENTATION[state].color)
    .setTitle(title)
    .setDescription(lines.join("\n\n"))
    .addFields(
      { name: "Questions?", value: modmailText(client) },
      { name: "Last checked", value: `<t:${checked}:f> (<t:${checked}:R>)` },
    );
  return { content: "", embeds: [embed], components: [buildLinkRow()] };
}

/** Ask which subject was meant: every enabled one, over as many menus as needed. */
function buildSubjectPicker(userId) {
  const options = sortedSubjects();
  if (options.length === 0) return buildNoSubjectsMessage();

  const menus = [];
  for (let i = 0; i < options.length && menus.length < MAX_MENUS; i += MAX_CHOICES) {
    const page = options.slice(i, i + MAX_CHOICES);
    const range =
      options.length > MAX_CHOICES
        ? `${page[0].label} – ${page[page.length - 1].label}`
        : "Choose a subject";
    menus.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${STATUS_MENU_PREFIX}${userId}:${menus.length}`)
          .setPlaceholder(truncate(range, 150))
          .addOptions(page.map((s) => ({ label: subjectName(s), value: s.id }))),
      ),
    );
  }

  return {
    content:
      "I couldn't match that to one subject, so I can't confirm its status. Which subject do you mean?",
    embeds: [],
    components: menus,
  };
}

module.exports = {
  STATUS_FEATURE,
  STATUS_SETTING_KEY,
  STATUS_MENU_PREFIX,
  modmailText,
  subjectChoices,
  buildDisabledMessage,
  buildStatusMessage,
  buildOverviewMessage,
  buildSubjectPicker,
  checkAllSubjects,
};
