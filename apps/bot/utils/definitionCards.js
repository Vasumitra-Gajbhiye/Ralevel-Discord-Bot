/**
 * The "Definition cards" study feature: /define asks which meaning is wanted,
 * shows reviewed extras and hides subjects whose discussion is restricted.
 * While the feature is off, nothing here changes how definitions work.
 *
 * Approvers can always edit, delete and review, so restrictions never hold up
 * staff. Reviewing itself (systems/definitions.js) isn't checked at all.
 */
const { Definition, getCurrentExtras, normalizeTermKey } = require("@ralevel/db");
const { getActiveResources } = require("@ralevel/shared/resourceCatalogue");
const {
  buildDefinitionEmbed,
  buildScopeFilter,
  buildSuggestRow,
  definitionChoice,
  definitionScopeLabel,
  getDefinitionsConfig,
  getSubject,
  isApprover,
  looseTermPattern,
  parseDefinitionRef,
  searchDefinitions,
  subjectLabel,
  truncate,
} = require("./definitions");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { RESOURCE_FEATURE } = require("./resourceFinder");
const {
  canUseCommand,
  checkStudyAccess,
  findStudySubject,
  getStudySubjects,
  isStudyFeatureEnabled,
} = require("./studyPolicy");
const {
  MAX_OPTIONS,
  buildBlockedMessage,
  buildNotice,
  buildReferenceMenu,
  checkCourseAccess,
} = require("./studyReference");

const CARDS_FEATURE = "definitions";
const DEFINE_SETTING_KEY = "define";
const PICK_PREFIX = "definition:pick:";
const NO_MENTIONS = { allowedMentions: { parse: [] } };

const isCardsOn = () => isStudyFeatureEnabled(CARDS_FEATURE);

/* ================= RESTRICTIONS ================= */

/**
 * Definition subjects and exam subjects are separate lists, matched by ID and
 * then name. A subject that isn't in Exam subjects can't be confirmed, so it is
 * hidden like any other unknown status.
 */
function checkSubject(subjectId, guild) {
  const subject = findStudySubject(subjectId) ?? findStudySubject(subjectLabel(subjectId));
  return checkStudyAccess({
    feature: CARDS_FEATURE,
    subject: subject?.id ?? subjectId,
    guild,
  });
}

async function getAllowedSubjects(guild) {
  const ids = [
    ...new Set([...getDefinitionsConfig().subjects, ...getStudySubjects()].map((s) => s.id)),
  ];
  const decisions = await Promise.all(ids.map((id) => checkSubject(id, guild)));
  return ids.filter((_, i) => decisions[i].allowed);
}

/**
 * Extra search scope for autocomplete, which skips the dispatcher's role gate.
 * Empty while the feature is off.
 */
async function getSearchScope(interaction, settingKey) {
  if (!isCardsOn()) return {};
  const allowedSubjects = canUseCommand(settingKey, interaction.member)
    ? await getAllowedSubjects(interaction.guild)
    : [];
  return { allowedSubjects };
}

/** Like getSearchScope, for /definition add, edit and delete. */
async function getContributionScope(interaction, settingKey) {
  return isApprover(interaction.member) ? {} : getSearchScope(interaction, settingKey);
}

/** The reply that stops a member changing a restricted subject, or null. */
async function getContributionBlock(interaction, subjectId) {
  if (!isCardsOn() || isApprover(interaction.member)) return null;
  const decision = await checkSubject(subjectId, interaction.guild);
  return decision.allowed ? null : buildBlockedMessage(decision, "definitions");
}

/* ================= LOOKUP ================= */

function countView({ definitionId }) {
  Promise.resolve(
    Definition.updateOne({ definitionId }, { $inc: { views: 1 } }, { timestamps: false }),
  ).catch((err) => console.error("[define] Failed to count view:", err));
}

/** Every definition of the term in scope, most viewed first. */
async function findSenses(raw, scope) {
  const { definitionId, text } = parseDefinitionRef(raw);
  if (definitionId) return [await Definition.findOne({ definitionId }).lean()].filter(Boolean);

  const key = normalizeTermKey(text);
  if (!key) return [];
  const senses = await Definition.find({
    ...buildScopeFilter(scope),
    termKey: { $regex: `^${looseTermPattern(key)}$` },
  })
    .sort({ views: -1 })
    .limit(MAX_OPTIONS)
    .lean();
  if (!scope.boardId) return senses;

  // A version written for the chosen board replaces the subject's general one.
  const specific = new Set(senses.filter((d) => d.boardId).map((d) => d.subjectId));
  return senses.filter((d) => d.boardId || !specific.has(d.subjectId));
}

/** The reviewed link, unless it was withdrawn or /resource couldn't show it either. */
async function findExtraResource(definition, guild) {
  const id = getCurrentExtras(definition)?.resourceId;
  const resource =
    id && getActiveResources(tryGetGuildConfig()?.study).find((r) => r.id === id);
  if (!resource) return null;
  const { allowed } = await checkCourseAccess(resource.course, guild, RESOURCE_FEATURE);
  return allowed ? resource : null;
}

async function buildCard(definition, guild) {
  const card = isCardsOn() ? { resource: await findExtraResource(definition, guild) } : null;
  countView(definition);
  return {
    content: "",
    embeds: [buildDefinitionEmbed(definition, card)],
    components: [buildSuggestRow(definition.definitionId)],
    ...NO_MENTIONS,
  };
}

async function buildNotFound(raw, scope, guild) {
  const typed = parseDefinitionRef(raw).text;
  if (!typed) return buildNotice("❌ That definition no longer exists.");
  const suggestions = await searchDefinitions(
    typed,
    { ...scope, allowedSubjects: await getAllowedSubjects(guild) },
    5,
  );
  const hint = suggestions.length
    ? `\nDid you mean: ${suggestions.map((d) => `**${d.term}** (${definitionScopeLabel(d)})`).join(", ")}?`
    : "";
  return {
    ...buildNotice(
      `❌ No definition found for **${typed}**.${hint}\nYou can add one with \`/definition add\`.`,
    ),
    ...NO_MENTIONS,
  };
}

/**
 * Message for a /define search or a pick from its menu.
 * @param {{ raw: string, scope?: { subjectId?: string, boardId?: string },
 *   userId: string, guild: import("discord.js").Guild }} request
 */
async function lookupDefinition({ raw, scope = {}, userId, guild }) {
  const senses = await findSenses(raw, scope);
  // The menu was sent before the feature was turned off.
  if (!isCardsOn() && senses.length) return buildCard(senses[0], guild);

  const decisions = await Promise.all(senses.map((d) => checkSubject(d.subjectId, guild)));
  const visible = senses.filter((_, i) => decisions[i].allowed);

  if (senses.length && !visible.length) return buildBlockedMessage(decisions[0], "definitions");
  if (!visible.length) {
    if (scope.subjectId && getSubject(scope.subjectId)) {
      const decision = await checkSubject(scope.subjectId, guild);
      if (!decision.allowed) return buildBlockedMessage(decision, "definitions");
    }
    return buildNotFound(raw, scope, guild);
  }
  if (visible.length === 1) return buildCard(visible[0], guild);

  return {
    ...buildReferenceMenu({
      prefix: PICK_PREFIX,
      userId,
      content: `**${visible[0].term}** has more than one meaning here. Which one do you need?`,
      placeholder: "Choose a subject",
      options: visible.map((d) => {
        const { name, value } = definitionChoice(d);
        return { label: name, value, description: truncate(d.definition, 100) };
      }),
    }),
    ...NO_MENTIONS,
  };
}

module.exports = {
  DEFINE_SETTING_KEY,
  isCardsOn,
  getSearchScope,
  getContributionScope,
  getContributionBlock,
  countView,
  lookupDefinition,
};
