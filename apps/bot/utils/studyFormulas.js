/**
 * Formula lookup for /study formula. Only cards approved in Settings → Study
 * tools are ever searched, so an unapproved card can't be shown or hinted at.
 */
const { EmbedBuilder } = require("discord.js");
const {
  getApprovedCards,
  getCardSources,
} = require("@ralevel/shared/formulaCards");
const { STUDY_COURSES, getCourseDataSources } = require("@ralevel/shared/studySources");
const { truncate } = require("./definitions");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { isStudyFeatureEnabled } = require("./studyPolicy");
const {
  FORMULA_MENU_PREFIX,
  MAX_OPTIONS,
  REFERENCE_COLOR,
  REFERENCE_FEATURE,
  buildBlockedMessage,
  buildDisabledMessage,
  buildNotice,
  buildReferenceMenu,
  checkCourseAccess,
} = require("./studyReference");

const COURSE_CODES = Object.keys(STUDY_COURSES);
const COURSE_WORDS = {
  9701: /\b(?:9701|chemistry|chem)\b/,
  9702: /\b(?:9702|physics|phys)\b/,
};
// Words that never change which card is meant.
const FILLER_WORDS =
  /\b(?:cambridge|cie|caie|as|a2|a[\s-]?levels?|formula[es]?|equations?|what|is|the|for|of)\b/g;
// Naming one of these means a Cambridge 9701 or 9702 card isn't what was asked for.
const OTHER_BOARDS =
  /\b(?:edexcel|pearson|ial|aqa|ocr|wjec|eduqas|ccea|sqa|ib|i?gcse|o[\s-]?levels?)\b/;

/* ================= SEARCH ================= */

function plain(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/['’]/g, "");
}

/** "Newton's Second Law" -> "newtons second law" */
function textKey(value) {
  return plain(value)
    .replace(FILLER_WORDS, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** "Eₖ = ½ m v^2" -> "ek=1/2mv2", so subscripts, spacing and "lambda" don't matter. */
function equationKey(value) {
  return plain(value)
    .replace(/⁄/g, "/")
    .replace(/−/g, "-")
    .replace(/lambda/g, "λ")
    .replace(/delta/g, "δ")
    .replace(/[\s*×·^_().[\]]/g, "");
}

/** "Vₘ" can be typed as "Vm" or "V", and "ΔT" as "delta T" or "T". */
function symbolKeys(symbol) {
  return [symbol, symbol.replace(/\p{Lm}|\p{No}/gu, ""), symbol.replace("Δ", "")].map(equationKey);
}

function findVariable(card, key) {
  return card.variables.find((v) => symbolKeys(v.symbol).includes(key));
}

/** Split a search into the courses it covers and what is left to match. */
function parseFormulaQuery(query, course = null) {
  let text = plain(query);
  const codes = text.match(/\b\d{4}\b/g) ?? [];
  const unsupported =
    OTHER_BOARDS.test(text) || codes.some((code) => !COURSE_CODES.includes(code));

  const named = COURSE_CODES.filter((code) => COURSE_WORDS[code].test(text));
  for (const code of named) {
    text = text.replace(new RegExp(COURSE_WORDS[code], "g"), " ");
  }
  const courses = (named.length ? named : COURSE_CODES).filter(
    (code) => !course || code === course,
  );
  return { unsupported, courses, text: text.replace(FILLER_WORDS, " ").trim() };
}

/**
 * - `exact`: the full name, an alias or the equation
 * - `symbol`: uses that symbol; always ambiguous, even if only one card has it
 * - `partial`: every word typed starts a word of the card
 */
function searchCards({ courses, text }, cards) {
  const inScope = cards.filter((c) => courses.includes(c.course));
  const words = textKey(text);
  const equation = equationKey(text);
  if (!equation) return { exact: [], symbol: [], partial: inScope };

  const names = (card) => [card.name, ...card.aliases];
  return {
    exact: inScope.filter(
      (card) =>
        (words && names(card).some((n) => textKey(n) === words)) ||
        [card.equation, ...names(card)].some((n) => equationKey(n) === equation),
    ),
    symbol: inScope.filter((card) => findVariable(card, equation)),
    partial: inScope.filter((card) => {
      if (!words) return false;
      const cardWords = textKey([...names(card), ...card.keywords].join(" ")).split(" ");
      return words.split(" ").every((w) => cardWords.some((cw) => cw.startsWith(w)));
    }),
  };
}

function approvedCards() {
  return getApprovedCards(tryGetGuildConfig()?.study);
}

async function checkCourses(courses, guild) {
  const decisions = await Promise.all(courses.map((c) => checkCourseAccess(c, guild)));
  return new Map(courses.map((c, i) => [c, decisions[i]]));
}

const coursesOf = (cards) => [...new Set(cards.map((c) => c.course))];

function courseLabel(code) {
  return `${STUDY_COURSES[code].name} ${code}`;
}

/** Autocomplete choices: approved cards in courses that aren't restricted. */
async function formulaChoices({ query, course, guild }) {
  if (!isStudyFeatureEnabled(REFERENCE_FEATURE)) return [];
  const request = parseFormulaQuery(query, course);
  if (request.unsupported) return [];

  const { exact, symbol, partial } = searchCards(request, approvedCards());
  const found = [...new Set([...exact, ...symbol, ...partial])];
  const access = await checkCourses(coursesOf(found), guild);
  return found
    .filter((card) => access.get(card.course).allowed)
    .slice(0, MAX_OPTIONS)
    .map((card) => ({
      name: truncate(`${card.name}: ${card.equation} (${courseLabel(card.course)})`, 100),
      value: card.id,
    }));
}

/* ================= MESSAGES ================= */

const sourceLink = (s) => `[${s.title} ${s.years}](${s.url})`;

function buildFormulaMessage(card) {
  const course = STUDY_COURSES[card.course];
  const sources = getCardSources(card);
  const embed = new EmbedBuilder()
    .setColor(REFERENCE_COLOR)
    .setTitle(card.name)
    .setDescription(`## ${card.equation}`)
    .addFields(
      {
        name: "Where",
        value: card.variables
          .map(({ symbol, meaning, unit }) => `**${symbol}** = ${meaning} (${unit})`)
          .join("\n"),
      },
      { name: "Remember", value: card.note },
      {
        name: "Course",
        value: `${course.board} ${courseLabel(course.code)}, ${card.level}\nExam years: ${sources.map((s) => s.years).join(" and ")}`,
      },
      {
        name: "Source",
        value: `${sources.map(sourceLink).join("\n")}\nPage ${card.page}, ${card.section}`,
      },
      {
        name: "Official data and formulas",
        value: getCourseDataSources(card.course).map(sourceLink).join("\n"),
      },
    )
    .setFooter({ text: "Check your own exam's instructions for what it provides." });
  return { content: "", embeds: [embed], components: [] };
}

function buildNoMatchMessage(courses, access) {
  const allowed = courses.filter((c) => access.get(c).allowed);
  const lines = [
    `I don't have a reviewed formula card for that. Cards only cover some of Cambridge ${COURSE_CODES.map(courseLabel).join(" and ")} so far.`,
  ];
  if (allowed.length) {
    lines.push("Official data and formulas:");
    lines.push(...allowed.flatMap(getCourseDataSources).map((s) => `- [${s.title} ${s.years}](<${s.url}>)`));
  }
  return buildNotice(lines.join("\n"));
}

function buildFormulaMenu({ cards, symbolKey, blocked, userId }) {
  const question =
    cards.length === 1 ? "Is this the formula you mean?" : "Which formula do you mean?";
  const intro = symbolKey ? "Symbols can mean different things. " : "";
  const notes = blocked.map((d) => `${d.displayReason} Its cards aren't listed.`);
  return buildReferenceMenu({
    prefix: FORMULA_MENU_PREFIX,
    userId,
    content: [`${intro}${question}`, ...notes].join("\n"),
    placeholder: "Choose a formula",
    options: cards.map((card) => {
      const variable = symbolKey && findVariable(card, symbolKey);
      const detail = variable ? `${variable.symbol} = ${variable.meaning}` : card.equation;
      return {
        label: truncate(card.name, 100),
        value: card.id,
        description: truncate(`${courseLabel(card.course)} · ${detail}`, 100),
      };
    }),
  });
}

/** Answer a card ID from autocomplete or the menu, or a typed search. */
async function lookupFormula({ query, course = null, userId, guild }) {
  if (!isStudyFeatureEnabled(REFERENCE_FEATURE)) return buildDisabledMessage();

  const cards = approvedCards();
  const chosen = cards.find((c) => c.id === query);
  if (chosen) {
    const decision = await checkCourseAccess(chosen.course, guild);
    return decision.allowed ? buildFormulaMessage(chosen) : buildBlockedMessage(decision);
  }

  const request = parseFormulaQuery(query, course);
  if (request.unsupported) {
    return buildNotice(
      `Formula cards only cover Cambridge ${COURSE_CODES.map(courseLabel).join(" and ")}. Check your own board's specification, because symbols and requirements can differ.`,
    );
  }

  const { exact, symbol, partial } = searchCards(request, cards);
  const found = [exact, symbol, partial].find((list) => list.length) ?? [];
  const courses = found.length ? coursesOf(found) : request.courses;
  const access = await checkCourses(courses, guild);
  const blocked = courses.map((c) => access.get(c)).filter((d) => !d.allowed);
  if (courses.length && blocked.length === courses.length) {
    return buildBlockedMessage(blocked[0]);
  }
  if (!found.length) return buildNoMatchMessage(courses, access);

  const visible = found.filter((c) => access.get(c.course).allowed);
  if (found === exact && visible.length === 1) return buildFormulaMessage(visible[0]);
  return buildFormulaMenu({
    cards: visible,
    symbolKey: found === symbol ? equationKey(request.text) : null,
    blocked,
    userId,
  });
}

module.exports = {
  COURSE_CODES,
  courseLabel,
  equationKey,
  textKey,
  formulaChoices,
  lookupFormula,
};
