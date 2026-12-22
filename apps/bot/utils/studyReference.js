/**
 * What the /study cards and /resource share: search
 * text and course names, the restriction check for a course, how long ago a link
 * was checked and the plain-text and menu replies.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} = require("discord.js");
const { PUBLISHERS } = require("@ralevel/shared/officialLinks");
const { isResourceStale } = require("@ralevel/shared/resourceCatalogue");
const { STUDY_COURSES } = require("@ralevel/shared/studySources");
const { checkStudyAccess, findStudySubject, STUDY_STATES } = require("./studyPolicy");
const { REGULATIONS_URL } = require("../systems/ruleSync");

const REFERENCE_FEATURE = "reference";
const REFERENCE_COLOR = 0x3498db;
const ELEMENT_MENU_PREFIX = "study:element:";
const FORMULA_MENU_PREFIX = "study:formula:";
const RESOURCE_MENU_PREFIX = "resource:pick:";
const MAX_OPTIONS = 25;

const COURSE_WORDS = {
  9701: /\b(?:9701|chemistry|chem)\b/,
  9702: /\b(?:9702|physics|phys)\b/,
  9708: /\b(?:9708|economics|econ|eco)\b/,
};
// Naming one of these means Cambridge A Level content isn't what was asked for.
const OTHER_BOARDS =
  /\b(?:edexcel|pearson|ial|aqa|ocr|wjec|eduqas|ccea|sqa|ib|i?gcse|o[\s-]?levels?)\b/;

/** Lowercase search text without compatibility characters or apostrophes. */
function plain(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/['’]/g, "");
}

function courseLabel(code) {
  return `${STUDY_COURSES[code].name} ${code}`;
}

/**
 * The exam subject of a course ("9701"): the one with that syllabus code, or else
 * the one named after the course ("Chemistry").
 */
const findCourseSubject = (course) =>
  findStudySubject(course) ?? findStudySubject(STUDY_COURSES[course].name);

/** Restrictions for a course ("9701"). */
function checkCourseAccess(course, guild, feature = REFERENCE_FEATURE) {
  return checkStudyAccess({
    feature,
    subject: findCourseSubject(course)?.id ?? course,
    guild,
  });
}

/** Sets every field, so an edit clears whatever was there. */
function buildNotice(content) {
  return { content, embeds: [], components: [] };
}

function buildDisabledMessage() {
  return buildNotice("Reference cards aren't turned on in this server.");
}

/** `hidden` names what isn't shown: "Its reference cards are hidden for now." */
function buildBlockedMessage(decision, hidden = "reference cards") {
  if (decision.state === STUDY_STATES.disabled) return buildDisabledMessage();
  const icon = decision.state === STUDY_STATES.restricted ? "🔴" : "🟡";
  return buildNotice(
    `${icon} ${decision.displayReason} Its ${hidden} are hidden for now. Server rules: <${REGULATIONS_URL}>`,
  );
}

/** "22 Dec 2026" from "2026-12-22" */
function formatDay(day) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** When a link was last opened and read, with a warning once that is too long ago. */
function checkedText(link, now) {
  const date = formatDay(link.verifiedOn);
  return isResourceStale(link, now)
    ? `⚠️ Link last checked ${date}, so it may have changed`
    : `Link checked ${date}`;
}

/** "From Cambridge International. Link checked 22 Dec 2026.", for the oldest check of them. */
function sourceText(links, now) {
  const [oldest] = [...links].sort((a, b) => a.verifiedOn.localeCompare(b.verifiedOn));
  return `From ${PUBLISHERS[oldest.publisher].name}. ${checkedText(oldest, now)}.`;
}

const buildLinkButton = (label, link) =>
  new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(link.url);

/** Ask the member to choose. `options` are select menu options. */
function buildReferenceMenu({ prefix, userId, content, placeholder, options }) {
  return {
    content,
    embeds: [],
    components: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${prefix}${userId}`)
          .setPlaceholder(placeholder)
          .addOptions(options.slice(0, MAX_OPTIONS)),
      ),
    ],
  };
}

module.exports = {
  REFERENCE_FEATURE,
  REFERENCE_COLOR,
  ELEMENT_MENU_PREFIX,
  FORMULA_MENU_PREFIX,
  RESOURCE_MENU_PREFIX,
  MAX_OPTIONS,
  COURSE_WORDS,
  OTHER_BOARDS,
  plain,
  courseLabel,
  findCourseSubject,
  checkCourseAccess,
  formatDay,
  checkedText,
  sourceText,
  buildLinkButton,
  buildNotice,
  buildDisabledMessage,
  buildBlockedMessage,
  buildReferenceMenu,
};
