/**
 * Lookups and messages for /resource, shared by the command and its menus and
 * buttons (systems/study.js). Every lookup checks the feature switch, the
 * withdrawn links and the subject's restrictions again.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const {
  RESOURCES,
  RESOURCE_KINDS,
  getActiveResources,
  getResourceTitle,
} = require("@ralevel/shared/resourceCatalogue");
const { STUDY_COURSES } = require("@ralevel/shared/studySources");
const { OTHER_TOPIC } = require("@ralevel/shared/studyTopics");
const { PAPER_COUNTS, describePaper } = require("@ralevel/shared/cambridgePapers");
const { truncate } = require("./definitions");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { findAskChannelId } = require("./helpAccess");
const { buildAskButton } = require("./helpMessages");
const {
  RESOURCE_COURSES,
  decodeRequest,
  encodeRequest,
  findResourceInText,
  isEmptyRequest,
  parseResourceQuery,
  searchResources,
  suggestResources,
} = require("./resourceSearch");
const { countResource } = require("./resourceStats");
const {
  getAnswerId,
  getAnswerNo,
  getPublishedAnswers,
  isAnswerId,
} = require("./publishedAnswers");
const { lookupPaperRequest, readPaperReference } = require("./pastPapers");
const { STUDY_STATES, canUseCommand, isStudyFeatureEnabled } = require("./studyPolicy");
const {
  MAX_OPTIONS,
  REFERENCE_COLOR,
  RESOURCE_MENU_PREFIX,
  buildBlockedMessage,
  buildNotice,
  buildReferenceMenu,
  checkCourseAccess,
  checkedText,
  courseLabel,
} = require("./studyReference");
const { countTopicGap, getRequestTopicId, getResourceTopicId } = require("./topicGaps");

const RESOURCE_FEATURE = "resources";
const RESOURCE_SETTING_KEY = "resource";
const HELPFUL_PREFIX = "resource:helpful:";
const STUCK_PREFIX = "resource:stuck:";
const ALL_SUBJECTS_URL = "https://ralevel.com/resources";

// The boards a member can pick. Only Cambridge is in the catalogue so far.
const BOARDS = [
  { name: "Cambridge International", value: "cambridge" },
  { name: "Edexcel International A Level", value: "edexcel-international" },
  { name: "Edexcel UK A Level", value: "edexcel-uk" },
  { name: "AQA", value: "aqa" },
  { name: "OCR", value: "ocr" },
];
const LEVELS = [
  { name: "AS Level", value: "AS" },
  { name: "A Level only (A2)", value: "A2" },
];

/** No board picked counts as covered. */
const isCoveredBoard = (board) => !board || board === "cambridge";
const levelLabel = (level) => LEVELS.find((l) => l.value === level).name;

/* ================= ACCESS ================= */

/** Every link that may be shown now: the catalogue and published community answers. */
async function loadActiveResources(now) {
  const answers = await getPublishedAnswers(now);
  return getActiveResources(tryGetGuildConfig()?.study, [...RESOURCES, ...answers]);
}

/** Map of course -> restriction decision. */
async function checkCourses(courses, guild) {
  const unique = [...new Set(courses)];
  const decisions = await Promise.all(
    unique.map((course) => checkCourseAccess(course, guild, RESOURCE_FEATURE)),
  );
  return new Map(unique.map((course, i) => [course, decisions[i]]));
}

function buildDisabledMessage() {
  return buildNotice("The resource finder isn't turned on in this server.");
}

const buildHiddenMessage = (decision) => buildBlockedMessage(decision, "study links");

/** Says why there are no suggestions: Discord's own text claims that nothing matched. */
function hiddenChoice({ state }, course) {
  const name =
    state === STUDY_STATES.restricted
      ? `🔴 ${courseLabel(course)} is locked right now, so its links are hidden`
      : `🟡 I can't confirm ${courseLabel(course)} right now, so its links are hidden`;
  // Choosing it answers with the full explanation.
  return { name, value: course };
}

/** Autocomplete choices, only for courses that aren't restricted. */
async function resourceChoices({ query, board, level, guild }) {
  if (!isStudyFeatureEnabled(RESOURCE_FEATURE)) return [];
  if (!isCoveredBoard(board)) return [];

  const request = parseResourceQuery(query, { level, board });
  const found = suggestResources(request, await loadActiveResources());
  const access = await checkCourses(found.map((r) => r.course), guild);
  if (found.length && !found.some((r) => access.get(r.course).allowed)) {
    return [...access].map(([course, decision]) => hiddenChoice(decision, course));
  }
  const seen = new Set();
  return found
    .filter((r) => access.get(r.course).allowed && !seen.has(r.id) && seen.add(r.id))
    .slice(0, MAX_OPTIONS)
    .map((r) => ({
      name: truncate(`${getResourceTitle(r)} · ${describeKind(r)}`, 100),
      value: r.id,
    }));
}

/* ================= MESSAGES ================= */

/** "Notes · Physics 9702 · AS Level". Papers already name their course. */
function describeKind({ kind, course, level, collection }) {
  const label = RESOURCE_KINDS[kind];
  return [
    collection && kind !== "archive" ? `${label} collection` : label,
    courseLabel(course),
    level && levelLabel(level),
  ]
    .filter(Boolean)
    .join(" · ");
}

const listLink = (r) => `- [${getResourceTitle(r)}](${r.url}) (${describeKind(r)})`;

function buildResourceMessage({ best, alternatives = [], heading = "Also useful", notes = [], userId, now }) {
  const embed = new EmbedBuilder()
    .setColor(REFERENCE_COLOR)
    .setTitle(getResourceTitle(best))
    .setURL(best.url)
    .setDescription(
      [
        describeKind(best),
        ...(best.years ? [`Exam years ${best.years}`] : []),
        `From ${best.publisher}. ${best.access}.`,
        checkedText(best, now),
      ].join("\n"),
    )
    .setFooter({ text: "Your search isn't saved." });
  if (alternatives.length) {
    embed.addFields({ name: heading, value: alternatives.map(listLink).join("\n") });
  }

  // The answers on the card, to check when a button is pressed: they can be withdrawn.
  const answerNos = [best, ...alternatives].map((r) => getAnswerNo(r.id)).filter(Boolean).join(".");
  const feedback = [
    [HELPFUL_PREFIX, "Helpful", "👍"],
    [STUCK_PREFIX, "Still stuck", "🙋"],
  ].map(([prefix, label, emoji]) =>
    new ButtonBuilder()
      .setCustomId(`${prefix}${userId}:${best.course}:${getResourceTopicId(best)}:${answerNos}`)
      .setLabel(label)
      .setEmoji(emoji)
      .setStyle(ButtonStyle.Secondary),
  );
  return {
    content: notes.join("\n"),
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel(best.kind === "archive" ? "Browse archive" : "Open")
          .setStyle(ButtonStyle.Link)
          .setURL(best.url),
        ...feedback,
      ),
    ],
  };
}

function buildUnsupportedMessage({ board, unsupported, edexcel }) {
  const covered = `I only have checked links for Cambridge ${RESOURCE_COURSES.map(courseLabel).join(", ")} so far.`;
  const lines = [covered];
  if (edexcel || board?.startsWith("edexcel")) {
    lines.push(
      "Edexcel has two different A Levels, International (IAL) and UK (GCE), with different papers. Check which one you take before using a paper or mark scheme.",
    );
  } else if (unsupported === "board" || board) {
    lines.push("Other boards use different papers and topics, so I won't guess a Cambridge match.");
  }
  if (unsupported === "subject") {
    lines.push("For past papers of any other Cambridge subject, use `/past-paper`.");
  }
  lines.push(`Browse every subject on r/alevel: <${ALL_SUBJECTS_URL}>`);
  return buildNotice(lines.join("\n"));
}

function buildNoMatchMessage() {
  return buildNotice(
    [
      "I couldn't match that to a checked link. Try a syllabus code with a topic or paper, such as `9702 2.1`, `9708 worksheets` or `9702/21 mj24 ms`.",
      `Or browse every subject on r/alevel: <${ALL_SUBJECTS_URL}>`,
    ].join("\n"),
  );
}

function buildCourseMenu({ request, courses, blocked, userId }) {
  const subject = request.paper ? `**${describePaper(request.paper)}**` : "that";
  return buildReferenceMenu({
    prefix: RESOURCE_MENU_PREFIX,
    userId,
    content: [
      `Which course do you need ${subject} for? It's different in each one.`,
      ...blocked.map((d) => `${d.displayReason} It isn't listed.`),
    ].join("\n"),
    placeholder: "Choose a course",
    options: courses.map((course) => ({
      label: `${STUDY_COURSES[course].board} ${courseLabel(course)}`,
      value: encodeRequest(course, request),
    })),
  });
}

/* ----- topics ----- */

const kindName = (kind) => RESOURCE_KINDS[kind].toLowerCase();

/** Says what couldn't be matched, so a near miss never looks like an exact match. */
function fallbackNote({ fallback, best }, request) {
  switch (fallback) {
    case "kind":
      return `I don't have checked ${kindName(request.kind)} for that topic yet. This is the closest match:`;
    case "level":
      return `That topic isn't in the ${levelLabel(request.level)} links I have. This is the closest match:`;
    case "ref":
      return `I don't have a checked link for ${request.ref} itself. This covers the whole of topic ${best.ref}:`;
    case "topic":
      return "I don't have an exact match for that topic. You can browse this instead:";
    default:
      return null;
  }
}

/* ----- papers ----- */

const joinWords = (list) =>
  list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0];

function readAsLine(course, paper) {
  const detail = describePaper(paper);
  return `I read this as **${[`Cambridge ${courseLabel(course)}`, detail].filter(Boolean).join(", ")}**.`;
}

function buildPaperMessage(outcome, request, { userId, now }) {
  const { type, course, archives = [] } = outcome;
  const { paper } = request;
  const intro = readAsLine(course, paper);
  const older =
    "This paper is older than the current syllabus, so check that its topics are still in yours.";

  if (type === "paper-invalid") {
    return buildNotice(
      `${intro}\n${courseLabel(course)} only has Papers 1 to ${PAPER_COUNTS[course]}. Check the number on your paper.`,
    );
  }
  if (type === "paper-unreleased") {
    return buildNotice(
      `${intro}\nThat series isn't over, so I can't look for it. Please don't ask for or share papers before they're released.`,
    );
  }
  if (type === "paper") {
    const missingPair =
      paper.type === "both" && !outcome.pair.length ? ["I only have a checked link for one of them."] : [];
    return buildResourceMessage({
      best: outcome.best,
      alternatives: outcome.pair,
      heading: outcome.best.kind === "mark-scheme" ? "Matching question paper" : "Matching mark scheme",
      notes: [intro, ...missingPair, ...(outcome.older ? [older] : [])],
      userId,
      now,
    });
  }

  const browse = archives.map((r) => `- [${r.title}](<${r.url}>), ${r.publisher}`);
  if (type === "paper-details") {
    const lines = [
      intro,
      `I still need the ${joinWords(outcome.missing)}, for example \`${course}/21 mj24 ms\`.`,
    ];
    if (browse.length) lines.push("**Browse archive:**", ...browse);
    if (!outcome.candidates.length) return buildNotice(lines.join("\n"));
    return buildReferenceMenu({
      prefix: RESOURCE_MENU_PREFIX,
      userId,
      content: [...lines, "Or pick one of the papers I have a checked link for:"].join("\n"),
      placeholder: "Choose a released paper",
      options: outcome.candidates.map((r) => ({ label: truncate(r.title, 100), value: r.id })),
    });
  }

  // "paper-missing" and "paper-other"
  const reason =
    type === "paper-other"
      ? "I only look up question papers and mark schemes."
      : "I don't have a checked link to that exact document.";
  if (!archives.length) return buildNotice(`${intro}\n${reason}`);
  const [best, ...others] = [...archives, ...(outcome.pair ?? [])];
  return buildResourceMessage({
    best,
    alternatives: others,
    heading: "Other places to look",
    notes: [
      `${intro}\n${reason} You can browse the archive instead, but check the code, series and variant on whatever you open.`,
    ],
    userId,
    now,
  });
}

/* ================= LOOKUP ================= */

// Withdrawn, expired, being corrected, turned off or not readable right now
const ANSWER_GONE = "That answer isn't available right now. Search again to see what is.";

async function answerResource(resource, { userId, guild, now, alternatives, notes }) {
  const access = await checkCourses([resource.course], guild);
  const decision = access.get(resource.course);
  if (!decision.allowed) return buildHiddenMessage(decision);
  return buildResourceMessage({ best: resource, alternatives, notes, userId, now });
}

/**
 * `best` is the closest page, for counting what was missing.
 * @returns {Promise<{ message: object, course: string | null, counts: string[], best?: object }>}
 */
async function answerRequest(request, { userId, guild, now }) {
  const outcome = searchResources(request, await loadActiveResources(now), now);

  if (outcome.type === "none") {
    // Don't say "no match" about a subject that is hidden.
    const [course] = request.courses;
    const decision = course && (await checkCourses([course], guild)).get(course);
    if (decision && !decision.allowed) return { message: buildHiddenMessage(decision), course, counts: [] };
    return { message: buildNoMatchMessage(), course: course ?? null, counts: ["noMatch"] };
  }

  if (outcome.type === "choose-course") {
    const access = await checkCourses(outcome.courses, guild);
    const allowed = outcome.courses.filter((c) => access.get(c).allowed);
    const blocked = outcome.courses.map((c) => access.get(c)).filter((d) => !d.allowed);
    if (!allowed.length) return { message: buildHiddenMessage(blocked[0]), course: null, counts: [] };
    return {
      message: buildCourseMenu({ request, courses: allowed, blocked, userId }),
      course: null,
      counts: ["clarified"],
    };
  }

  if (outcome.type !== "result") {
    const { course } = outcome;
    const decision = (await checkCourses([course], guild)).get(course);
    if (!decision.allowed) return { message: buildHiddenMessage(decision), course, counts: [] };
    if (["paper-missing", "paper-details"].includes(outcome.type)) {
      const found = await lookupPaperRequest({ code: course, paper: request.paper, userId, guild, now });
      if (found) return { message: found, course, counts: [] };
    }
    const counts = { paper: [], "paper-details": ["clarified"] }[outcome.type] ?? ["noMatch"];
    return { message: buildPaperMessage(outcome, request, { userId, now }), course, counts };
  }

  // A topic can be in several courses: only show the ones that aren't restricted.
  const found = [outcome.best, ...outcome.alternatives];
  const access = await checkCourses(found.map((r) => r.course), guild);
  const { course } = outcome.best;
  if (!access.get(course).allowed) {
    return { message: buildHiddenMessage(access.get(course)), course, counts: [] };
  }
  const note = fallbackNote(outcome, request);
  return {
    message: buildResourceMessage({
      best: outcome.best,
      alternatives: outcome.alternatives.filter((r) => access.get(r.course).allowed),
      notes: note ? [note] : [],
      userId,
      now,
    }),
    course,
    counts: outcome.fallback ? ["noMatch"] : [],
    best: outcome.best,
  };
}

/** A link picked from autocomplete or a menu, or null if it isn't a link ID. */
async function lookupById(id, context) {
  if (!isAnswerId(id) && !RESOURCES.some((r) => r.id === id)) return null;
  const resources = await loadActiveResources(context.now);
  const resource = resources.find((r) => r.id === id);
  if (!resource) {
    if (isAnswerId(id)) return buildNotice(ANSWER_GONE);
    return buildNotice("That link has been withdrawn. Search again to see what's available.");
  }
  if (resource.paper) {
    // Runs through the paper search for its matching paper and syllabus warning.
    const request = { courses: [resource.course], paper: resource.paper, year: resource.paper.year };
    return (await answerRequest(request, context)).message;
  }
  return answerResource(resource, context);
}

/** Answer /resource: a link ID from autocomplete, or whatever was typed. */
async function lookupResource({ query, board = null, level = null, userId, guild, now = new Date() }) {
  if (!isStudyFeatureEnabled(RESOURCE_FEATURE)) return buildDisabledMessage();
  const context = { userId, guild, now };

  // The board can be changed after a link was picked from autocomplete.
  const chosen = isCoveredBoard(board) && (await lookupById(query, context));
  if (chosen) {
    const picked = [...RESOURCES, ...(await getPublishedAnswers(now))].find((r) => r.id === query);
    countResource(picked?.course ?? null, ["searches"]);
    return chosen;
  }

  const request = parseResourceQuery(query, { level, board });
  if (request.unsupported === "subject" && isCoveredBoard(board)) {
    const reference = readPaperReference(query);
    const found = reference && (await lookupPaperRequest({ ...reference, ...context }));
    if (found) {
      countResource(null, ["searches"]);
      return found;
    }
  }
  if (request.unsupported || !isCoveredBoard(board)) {
    countResource(null, ["searches", "noMatch"]);
    countTopicGap(OTHER_TOPIC, "searches");
    return buildUnsupportedMessage({ board, ...request });
  }
  if (isEmptyRequest(request)) {
    countResource(null, ["searches", "noMatch"]);
    countTopicGap(OTHER_TOPIC, "searches");
    return buildNoMatchMessage();
  }

  const { message, course, counts, best } = await answerRequest(request, context);
  countResource(course, ["searches", ...counts]);
  if (counts.includes("noMatch")) countTopicGap(getRequestTopicId(request, best), "searches");
  return message;
}

/** A menu choice: a link ID or a request for one course. Not a new search. */
async function lookupResourceChoice({ value, userId, guild, now = new Date() }) {
  if (!isStudyFeatureEnabled(RESOURCE_FEATURE)) return buildDisabledMessage();
  const context = { userId, guild, now };
  const chosen = await lookupById(value, context);
  if (chosen) return chosen;
  const request = decodeRequest(value);
  if (!request) return buildNoMatchMessage();
  return (await answerRequest(request, context)).message;
}

/**
 * One checked page that might answer a question before it is posted (/helper), as
 * a Markdown link, or null. The words are only used for this lookup.
 */
async function suggestForQuestion({ text, courses, member, guild }) {
  const course = courses.find((code) => STUDY_COURSES[code]);
  if (!course || !isStudyFeatureEnabled(RESOURCE_FEATURE)) return null;
  if (!canUseCommand(RESOURCE_SETTING_KEY, member)) return null;
  const resource = findResourceInText(text, course, await loadActiveResources());
  if (!resource || !(await checkCourses([course], guild)).get(course).allowed) return null;
  return `[${getResourceTitle(resource)}](<${resource.url}>) (${describeKind(resource)})`;
}

/**
 * How to get help from a person after Still stuck. The button opens an empty
 * question form: nothing from the search is carried over.
 */
async function buildStuckHelp({ course, userId, member, guild }) {
  const nothingShared =
    "No question has been posted for you. Leave out names, candidate details and anything from an ongoing exam.";
  const channelId = await findAskChannelId({ course, member, guild }).catch((err) => {
    console.error("[resource] Couldn't look up the help queue:", err.message);
    return null;
  });
  if (channelId) {
    return {
      text: `**Ask a helper:** you can check your question before it's posted in <#${channelId}>.\n${nothingShared}`,
      buttons: [buildAskButton(userId, channelId)],
    };
  }
  const helper = tryGetGuildConfig()?.commandDisplayNames?.helper || "helper";
  return {
    text: `**Ask a helper:** go to the ${STUDY_COURSES[course].name} channel, post your question and what you've tried, then run \`/${helper}\`.\n${nothingShared}`,
    buttons: [],
  };
}

async function areAnswersActive(answerNos) {
  const ids = answerNos.split(".").filter(Boolean).map(getAnswerId);
  if (!ids.length) return true;
  const active = new Set((await loadActiveResources()).map((r) => r.id));
  return ids.every((id) => active.has(id));
}

/**
 * Helpful / Still stuck. Removes the feedback buttons so a card counts once, and
 * the links if a community answer on it isn't available anymore.
 * @param {string} [request.answerNos]  "12.15"; missing on cards sent before answers existed
 * @returns {Promise<object>} an edit for the card
 */
async function answerFeedback({ kind, course, topicId, answerNos = "", message, userId, member, guild }) {
  if (!isStudyFeatureEnabled(RESOURCE_FEATURE)) return buildDisabledMessage();
  if (!STUDY_COURSES[course]) return buildNoMatchMessage();
  const decision = (await checkCourses([course], guild)).get(course);
  // The card may have been opened before the subject was restricted.
  if (!decision.allowed) return buildHiddenMessage(decision);

  countResource(course, [kind]);
  if (kind === "stillStuck") countTopicGap(topicId, kind);
  const [openButton] = message.components[0].components;
  const { text, buttons } =
    kind === "helpful"
      ? { text: "Thanks, glad it helped!", buttons: [] }
      : await buildStuckHelp({ course, userId, member, guild });
  if (!(await areAnswersActive(answerNos))) {
    return {
      ...buildNotice(`${ANSWER_GONE}\n${text}`),
      components: buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [],
    };
  }
  return {
    content: text,
    embeds: message.embeds,
    components: [
      new ActionRowBuilder().addComponents(ButtonBuilder.from(openButton), ...buttons),
    ],
  };
}

module.exports = {
  RESOURCE_FEATURE,
  RESOURCE_SETTING_KEY,
  RESOURCE_MENU_PREFIX,
  HELPFUL_PREFIX,
  STUCK_PREFIX,
  BOARDS,
  LEVELS,
  resourceChoices,
  lookupResource,
  lookupResourceChoice,
  suggestForQuestion,
  answerFeedback,
};
