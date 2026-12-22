/**
 * Lookups and messages for /study results, shared by the command and its menus
 * (systems/study.js). Every lookup checks the feature switch, the withdrawn links
 * and the subject's restrictions again.
 *
 * It only says where an official document is and how to read it. It never asks for
 * marks, works out a grade or suggests what a later series will be.
 *
 * A choice travels as "<qualification>~<subject>~<series>~<papers>" in menu
 * values, e.g. "cambridge~9702~s26~11.21.31.41.51". Later parts can be empty.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const { isSeriesOver, parseCambridgePaper } = require("@ralevel/shared/cambridgePapers");
const { CAMBRIDGE_SYLLABUSES } = require("@ralevel/shared/cambridgeSyllabuses");
const {
  PUBLISHERS,
  describeSeries,
  getActiveOfficialLinks,
} = require("@ralevel/shared/officialLinks");
const { QUALIFICATIONS, getQualification } = require("@ralevel/shared/resultsSubjects");
const { truncate } = require("./definitions");
const { tryGetGuildConfig } = require("./guildConfigStore");
const {
  STUDY_STATES,
  checkStudyAccess,
  findStudySubject,
  isStudyFeatureEnabled,
} = require("./studyPolicy");
const {
  MAX_OPTIONS,
  REFERENCE_COLOR,
  buildBlockedMessage,
  buildNotice,
  buildReferenceMenu,
  checkedText,
  formatDay,
  plain,
} = require("./studyReference");

const RESULTS_FEATURE = "results";
const RESULTS_SETTING_KEY = "study results";
const RESULTS_MENU_PREFIX = "study:results:";
const MAX_PAPERS = 8;

/* ================= CHOICES ================= */

const encodeChoice = ({ qualification, subject, series = "", papers = [] }) =>
  [qualification.id, subject.id, series ?? "", papers.join(".")].join("~");

/** The choice in a menu value, or null if it isn't one we could have made. */
function decodeChoice(value) {
  const match = /^([a-z-]+)~([a-z0-9-]+)~([jmsw]\d{2})?~(\d{2}(?:\.\d{2})*)?$/.exec(value ?? "");
  const qualification = match && getQualification(match[1]);
  const subject = qualification?.subjects.find((s) => s.id === match[2]);
  if (!subject) return null;
  return {
    qualification,
    subject,
    series: match[3] ?? null,
    papers: match[4]?.split(".") ?? [],
  };
}

/** "Physics 9702", "Art and Design" */
const subjectLabel = ({ name, code }) => (code ? `${name} ${code}` : name);

/* ================= READING WHAT WAS TYPED ================= */

const SHORT_NAMES = {
  maths: "mathematics",
  math: "mathematics",
  chem: "chemistry",
  phys: "physics",
  bio: "biology",
  econ: "economics",
  eco: "economics",
  psych: "psychology",
  geo: "geography",
  acc: "accounting",
  eng: "english",
  lit: "literature",
  lang: "language",
  cs: "computer science",
  pe: "physical education",
  rs: "religious studies",
};
const UNSUPPORTED =
  /\b(?:wjec|eduqas|ccea|sqa|highers?|ib|igcse|gcse|o[\s-]?levels?|btec|ap)\b/;
const BOARD_WORDS = [
  [/\b(?:cambridge|caie|cie)\b/, ["cambridge"]],
  [/\bial\b|\binternational a[\s-]?levels?\b/, ["pearson-ial"]],
  [/\baqa\b/, ["aqa"]],
  [/\bocr\b/, ["ocr"]],
  [/\b(?:edexcel|pearson)\b/, ["pearson-ial", "pearson-uk"]],
  [/\b(?:uk|gce)\b/, ["aqa", "ocr", "pearson-uk"]],
];
const FILLER = /\b(?:as|a2|a[\s-]?levels?|levels?|and|international)\b|[^a-z0-9]+/g;

const words = (text) => plain(text).replace(FILLER, " ").trim().split(/\s+/).filter(Boolean);

/** Whether "wph11" is a unit of YPH11. The maths subjects share their units. */
function isUnitOf(word, code) {
  const unit = /^[wx]([a-z]{2})\d{2}$/.exec(word)?.[1];
  const letters = code.slice(1, 3).toLowerCase();
  const maths = ["ma", "fm", "pm"];
  if (["ma", "fm", "me", "st", "dm"].includes(unit)) return maths.includes(letters);
  return unit === letters;
}

/** The subjects of one qualification that match, best matches only. */
function matchSubjects({ id, subjects }, wanted) {
  if (!wanted.length) return [];
  const byCode = subjects.filter((s) => s.code && wanted.includes(s.code.toLowerCase()));
  if (byCode.length) return byCode;
  const byUnit = subjects.filter(
    (s) => id === "pearson-ial" && wanted.some((word) => isUnitOf(word, s.code)),
  );
  if (byUnit.length) return byUnit;

  const text = wanted.join(" ");
  const named = subjects.map((subject) => ({ subject, name: words(subject.name).join(" ") }));
  // "Arabic" is also the start of "Arabic Language", so both are offered.
  if (named.some(({ name }) => name === text)) {
    return named
      .filter(({ name }) => name === text || name.startsWith(`${text} `))
      .map(({ subject }) => subject);
  }
  return named
    .filter(({ name }) => {
      const parts = name.split(" ");
      return wanted.every((word) => parts.some((part) => part.startsWith(word)));
    })
    .map(({ subject }) => subject);
}

/**
 * Every subject that could be meant, across the qualifications that could be meant.
 * @returns {{ matches: { qualification: object, subject: object }[], elsewhere: boolean }}
 *   `elsewhere`: the subject only exists in a different qualification than asked for
 */
function findSubjects(text, qualificationId) {
  let query = plain(text);
  let ids = QUALIFICATIONS.map((q) => q.id);
  for (const [pattern, meant] of BOARD_WORDS) {
    if (!pattern.test(query)) continue;
    query = query.replace(pattern, " ");
    ids = ids.filter((id) => meant.includes(id));
  }
  if (qualificationId) ids = ids.filter((id) => id === qualificationId);

  const wanted = words(query).flatMap((word) => (SHORT_NAMES[word] ?? word).split(" "));
  const all = QUALIFICATIONS.flatMap((qualification) =>
    matchSubjects(qualification, wanted).map((subject) => ({ qualification, subject })),
  );
  const matches = all.filter(({ qualification }) => ids.includes(qualification.id));
  return matches.length ? { matches, elsewhere: false } : { matches: all, elsewhere: true };
}

/** "june 2026", "mj26" or "s26" as a series ID, or just the year if that's all there is. */
function readSeries(text) {
  const query = plain(text).trim();
  if (/^[jmsw]\d{2}$/.test(query)) return { series: query };
  const january = query.match(/\bjan(?:uary)?\s*[/-]?\s*(?:20)?(\d{2})\b/);
  if (january) return { series: `j${january[1]}` };
  const { paper, year } = parseCambridgePaper(query);
  const wantedYear = paper?.year ?? year;
  if (!paper?.series || !wantedYear) return { series: null, year: wantedYear ?? null };
  return { series: `${paper.series}${String(wantedYear).slice(2)}` };
}

/** Component codes from "11 21 31" or "9702/11, 9702/21". Null if there are none. */
function readPapers(text) {
  const codes = plain(text).match(/(?<!\d)[1-9]\d(?!\d)/g) ?? [];
  return codes.length ? [...new Set(codes)].sort().slice(0, MAX_PAPERS) : null;
}

/* ================= ACCESS ================= */

/** The exam subject that covers this one: by its name, or the Cambridge course's. */
function findExamSubject({ qualification, subject }) {
  // "Biology A (Salters Nuffield)" -> "Biology"
  const name = subject.name.replace(/\s*\(.*\)$/, "").replace(/ [AB]$/, "");
  const course = name === "Pure Mathematics" ? "Mathematics" : name.replace(" and ", " & ");
  const code =
    qualification.id === "cambridge"
      ? subject.code
      : CAMBRIDGE_SYLLABUSES.find((s) => s.name === course)?.code;
  return findStudySubject(code) ?? findStudySubject(name) ?? findStudySubject(course);
}

const checkAccess = (choice, guild) =>
  checkStudyAccess({
    feature: RESULTS_FEATURE,
    subject: findExamSubject(choice)?.id ?? choice.subject.name,
    guild,
  });

const buildDisabledMessage = () => buildNotice("The results guide isn't turned on in this server.");

const buildHiddenMessage = (decision) =>
  decision.state === STUDY_STATES.disabled
    ? buildDisabledMessage()
    : buildBlockedMessage(decision, "results links");

/* ================= AUTOCOMPLETE ================= */

async function subjectChoices({ query, qualification, guild }) {
  if (!isStudyFeatureEnabled(RESULTS_FEATURE)) return [];
  const listed = QUALIFICATIONS.filter((q) => !qualification || q.id === qualification);
  const matches = query.trim()
    ? findSubjects(query, qualification).matches
    : listed.flatMap((q) => q.subjects.map((subject) => ({ qualification: q, subject })));
  const access = await Promise.all(matches.map((match) => checkAccess(match, guild)));
  return matches
    .filter((_, i) => access[i].allowed)
    .slice(0, MAX_OPTIONS)
    .map((match) => ({
      name: truncate(`${subjectLabel(match.subject)} · ${match.qualification.name}`, 100),
      value: encodeChoice(match),
    }));
}

/** Series of the chosen subject's qualification. Without one there's nothing to list. */
function seriesChoices({ query, subject, qualification }) {
  if (!isStudyFeatureEnabled(RESULTS_FEATURE)) return [];
  const chosen = decodeChoice(subject)?.qualification ?? getQualification(qualification);
  if (!chosen) return [];
  const wanted = plain(query).trim();
  return chosen.series
    .map((series) => ({ name: describeSeries(series, chosen.publisher), value: series }))
    .filter(({ name, value }) => name.toLowerCase().includes(wanted) || value === wanted)
    .slice(0, MAX_OPTIONS);
}

/* ================= MENUS ================= */

const COVERED =
  "I cover Cambridge International AS & A Level, Pearson Edexcel International A Level, and UK A Levels from AQA, OCR and Pearson Edexcel.";

function buildNoMatchMessage() {
  return buildNotice(
    `I couldn't match that to a subject. Try its name or code, such as \`Physics\`, \`9702\` or \`YPH11\`.\n${COVERED}`,
  );
}

function buildUnsupportedMessage() {
  return buildNotice(
    `I don't have checked results links for that qualification. Look on its exam board's own website.\n${COVERED}`,
  );
}

function buildSubjectMenu({ matches, notes, userId, series, papers }) {
  const shown = matches.slice(0, MAX_OPTIONS);
  return buildReferenceMenu({
    prefix: RESULTS_MENU_PREFIX,
    userId,
    content: [
      ...notes,
      "Which one do you take? Each board has its own papers and grading. Your statement of entry has the code.",
      ...(matches.length > shown.length ? ["This isn't all of them. Type more of the name to narrow it down."] : []),
    ].join("\n"),
    placeholder: "Choose your qualification and subject",
    options: shown.map((match) => ({
      label: truncate(subjectLabel(match.subject), 100),
      description: match.qualification.name,
      value: encodeChoice({ ...match, series, papers }),
    })),
  });
}

function buildSeriesMenu(choice, { content, placeholder = "Choose an exam series", year, userId }) {
  const { qualification } = choice;
  const ofYear = qualification.series.filter((s) => s.slice(1) === String(year ?? "").slice(2));
  return buildReferenceMenu({
    prefix: RESULTS_MENU_PREFIX,
    userId,
    content,
    placeholder,
    options: (ofYear.length ? ofYear : qualification.series).map((series) => ({
      label: describeSeries(series, qualification.publisher),
      value: encodeChoice({ ...choice, series }),
    })),
  });
}

/* ================= LINKS ================= */

/** This qualification's links by what they are. Never another board's. */
function findLinks({ qualification, subject, series }) {
  const links = getActiveOfficialLinks(tryGetGuildConfig()?.study).filter(
    (link) =>
      link.feature === RESULTS_FEATURE &&
      link.publisher === qualification.publisher &&
      (!link.qualification || link.qualification === qualification.id),
  );
  const find = (kind, test = () => true) => links.find((l) => l.kind === kind && test(l)) ?? null;
  return {
    document: find("document", (l) => l.series === series && l.syllabus === subject.code),
    series: find("series", (l) => l.series === series),
    index: find("index"),
    converter: qualification.id === "pearson-ial" ? find("converter") : null,
    guide: find("guide"),
  };
}

const linkButton = (label, link) =>
  new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(link.url);

/** "From Cambridge International. Link checked 22 Dec 2026", for the oldest check of them. */
function sourceText(links, now) {
  const [oldest] = [...links].sort((a, b) => a.verifiedOn.localeCompare(b.verifiedOn));
  return `From ${PUBLISHERS[oldest.publisher].name}. ${checkedText(oldest, now)}.`;
}

/* ================= THE CARD ================= */

const EXPLANATIONS = {
  cambridge: [
    "A **threshold** is the lowest mark that gets a grade.",
    "Each paper has thresholds, but your grade comes from the total for your **combination of papers**.",
    "Papers can be weighted before they're added, so adding up your raw marks can give the wrong total.",
    "A\\* is only for the whole A Level, never for one paper.",
  ],
  "pearson-ial": [
    "Each unit has a **raw mark**, the marks you got on the paper. Its grade boundaries can change every series.",
    "The raw mark is converted to **UMS**, so units from different series can be added fairly. UMS boundaries stay the same.",
    "Your subject grade comes from your total UMS.",
  ],
  uk: [
    "A **grade boundary** is the lowest mark that gets a grade. It can change every series.",
    "These A Levels don't use UMS. Your grade comes from your total for the whole subject.",
    "Some papers are scaled before they're added. Boundaries for one paper are only a guide.",
  ],
};
const FOOTER = "I don't predict grades. Please don't send marks or result slips here.";

const joinCodes = (codes) => codes.join(", ");

/** How to find the row of a Cambridge document, for the papers someone sat. */
function describeCombination({ papers }, { document }) {
  if (!document) {
    return papers.length
      ? `In your subject's document, look for the row **${joinCodes(papers)}** under “Combination of components”. I can't check it from here.`
      : "In your subject's document, look for the row with your papers under “Combination of components”.";
  }
  if (!papers.length) {
    return "Which papers did you sit? Choose below to see which row is yours. The two-digit codes are on your statement of entry. If you carried AS marks forward, look for the row that includes their code instead.";
  }
  const rows = [...document.combinations, ...document.carriedForward];
  if (rows.includes(papers.join(" "))) {
    return `Look for the row **${joinCodes(papers)}** under “Combination of components”. It has the total for each grade.`;
  }
  const close = rows
    .filter((row) => papers.every((paper) => row.split(" ").includes(paper)))
    .slice(0, 4);
  return [
    `**${joinCodes(papers)}** isn't a combination in this document. Check the codes on your statement of entry.`,
    ...(close.length
      ? [`Rows with those papers: ${close.map((row) => `**${joinCodes(row.split(" "))}**`).join(" or ")}.`]
      : []),
    "If you carried AS marks forward, your row has a separate code for them.",
  ].join(" ");
}

function describeSteps(choice, links) {
  const { qualification, subject } = choice;
  const name = subjectLabel(subject);
  const series = describeSeries(choice.series, qualification.publisher);
  if (qualification.id === "cambridge") {
    const where = links.document ? [] : [`I don't have the exact document for ${name}. Find it in the list on Cambridge's page.`];
    return [...where, describeCombination(choice, links)].join("\n");
  }
  if (qualification.id === "pearson-ial") {
    const steps = links.converter
      ? [`In the converter, choose **International A Level**, **${series}**, **${subject.name}**, then your unit.`]
      : [];
    return [...steps, `In the boundaries document, look for your unit code. **${subject.code}** is the whole A Level.`].join("\n");
  }
  return `Look for **${name}** in the document. If you chose options, find the row with yours.`;
}

/** The row for choosing papers, when it changes which numbers to read. */
function buildPaperMenu(choice, { document }, userId) {
  if (!document || choice.papers.length) return [];
  return buildReferenceMenu({
    prefix: RESULTS_MENU_PREFIX,
    userId,
    content: "",
    placeholder: "Which papers did you sit?",
    options: document.combinations.map((row) => ({
      label: joinCodes(row.split(" ")),
      value: encodeChoice({ ...choice, papers: row.split(" ") }),
    })),
  }).components;
}

function buildCard(choice, { userId, now, notes }) {
  const { qualification, subject } = choice;
  const links = findLinks(choice);
  const main = links.document ?? links.series ?? links.index;
  const buttons = [
    links.converter && linkButton("Open converter", links.converter),
    main &&
      linkButton(qualification.id === "cambridge" ? "Open thresholds" : "Open grade boundaries", main),
    links.index && links.index !== main && linkButton("Other series", links.index),
    links.guide && linkButton("How weighting works", links.guide),
  ].filter(Boolean);
  if (!buttons.length) return buildWithdrawnMessage(qualification);

  const label = describeSeries(choice.series, qualification.publisher);
  const exact = links.document ?? links.series;
  const embed = new EmbedBuilder()
    .setColor(REFERENCE_COLOR)
    .setTitle(truncate(`${subjectLabel(subject)} · ${label}`, 256))
    .setDescription(
      [
        `**${qualification.name}**`,
        `⏪ **Past series.** These numbers are for ${label} only. Other series have their own.`,
        ...(exact ? [] : [`I don't have a checked link for ${label} itself, so look for it on the board's page.`]),
        sourceText([main, links.converter].filter(Boolean), now),
      ].join("\n"),
    )
    .addFields(
      { name: "Find yours", value: describeSteps(choice, links) },
      {
        name: "What it means",
        value: (EXPLANATIONS[qualification.id] ?? EXPLANATIONS.uk).map((line) => `- ${line}`).join("\n"),
      },
    )
    .setFooter({ text: FOOTER });
  return {
    content: notes.join("\n"),
    embeds: [embed],
    components: [
      ...buildPaperMenu(choice, links, userId),
      new ActionRowBuilder().addComponents(...buttons),
    ],
  };
}

function buildWithdrawnMessage(qualification) {
  return buildNotice(
    `Staff have withdrawn the results links for ${qualification.name}. Look on ${PUBLISHERS[qualification.publisher].name}'s own website for now.`,
  );
}

/* ----- a series without results ----- */

// January exams end that month. Cambridge's own series are in isSeriesOver.
function isOver(series, now) {
  const year = 2000 + Number(series.slice(1));
  return series[0] === "j"
    ? now.getTime() >= Date.UTC(year, 1, 1)
    : isSeriesOver(series[0], year, now);
}

/** Why there's nothing to show for a series, or null when the board has listed it. */
function explainMissing({ qualification, series }, now) {
  if (qualification.series.includes(series)) return null;
  const label = `**${describeSeries(series, qualification.publisher)}**`;
  const board = PUBLISHERS[qualification.publisher].name;
  if (!isOver(series, now)) {
    return `${label} isn't over yet, so there are no results for it.`;
  }
  const checkedOn = qualification.notListed[series];
  if (checkedOn) {
    return `${label} wasn't on ${board}'s results page when I last checked, on ${formatDay(checkedOn)}. It may be there now.`;
  }
  return `I don't know whether ${board} has results for ${label}. Look on its page.`;
}

function buildMissingMessage(choice, reason, { userId, now }) {
  const { index } = findLinks(choice);
  const menu = buildSeriesMenu(choice, {
    content: [
      `${reason} An older series won't tell you what its grades need.`,
      ...(index ? [sourceText([index], now)] : []),
    ].join("\n"),
    placeholder: "See a past series",
    userId,
  });
  if (index) {
    menu.components.push(
      new ActionRowBuilder().addComponents(linkButton("Open official page", index)),
    );
  }
  return menu;
}

/* ================= LOOKUP ================= */

/** Answer for one subject of one qualification. */
async function answerChoice(choice, { userId, guild, now, notes = [], year }) {
  const decision = await checkAccess(choice, guild);
  if (!decision.allowed) return buildHiddenMessage(decision);

  if (!choice.series) {
    return buildSeriesMenu(choice, {
      content: [
        ...notes,
        `**${subjectLabel(choice.subject)}, ${choice.qualification.name}.** Which exam series did you sit?`,
      ].join("\n"),
      year,
      userId,
    });
  }
  const missing = explainMissing(choice, now);
  if (missing) return buildMissingMessage(choice, missing, { userId, now });
  return buildCard(choice, { userId, now, notes });
}

/** Answer /study results: a subject from autocomplete, or whatever was typed. */
async function lookupResults({
  subject: text,
  qualification = null,
  series: seriesText = null,
  papers: papersText = null,
  userId,
  guild,
  now = new Date(),
}) {
  if (!isStudyFeatureEnabled(RESULTS_FEATURE)) return buildDisabledMessage();

  const notes = [];
  const { series, year } = seriesText ? readSeries(seriesText) : { series: null };
  if (seriesText && !series && !year) {
    notes.push("I couldn't read that series. Try `June 2026` or `Nov 2025`.");
  }
  const papers = papersText ? readPapers(papersText) : [];
  if (!papers) notes.push("I couldn't read those papers. Use two-digit codes, like `11 21 31 41 51`.");

  let picked = decodeChoice(text);
  if (!picked || (qualification && picked.qualification.id !== qualification)) {
    const query = picked?.subject.name ?? text;
    if (UNSUPPORTED.test(plain(query))) return buildUnsupportedMessage();
    const { matches, elsewhere } = findSubjects(query, qualification);
    if (!matches.length) return buildNoMatchMessage();
    if (elsewhere || matches.length > 1) {
      return chooseSubject(matches, { elsewhere, qualification, notes, series, papers, userId, guild });
    }
    [picked] = matches;
  }

  const choice = { ...picked, series, papers: papers ?? [] };
  if (choice.papers.length && choice.qualification.id !== "cambridge") {
    choice.papers = [];
    notes.push("Paper combinations are only for Cambridge, so I left yours out.");
  }
  return answerChoice(choice, { userId, guild, now, notes, year });
}

async function chooseSubject(matches, { elsewhere, qualification, notes, series, papers, userId, guild }) {
  const access = await Promise.all(matches.map((match) => checkAccess(match, guild)));
  const allowed = matches.filter((_, i) => access[i].allowed);
  if (!allowed.length) return buildHiddenMessage(access[0]);
  const asked = getQualification(qualification);
  return buildSubjectMenu({
    matches: allowed,
    notes: [
      ...notes,
      ...(elsewhere
        ? [`That subject or code isn't in ${asked ? `my list for ${asked.name}` : "that board's list"}. It could be one of these.`]
        : []),
    ],
    userId,
    series,
    papers: papers ?? [],
  });
}

/** A menu choice: the same card with one more part filled in. */
async function lookupResultsChoice({ value, userId, guild, now = new Date() }) {
  if (!isStudyFeatureEnabled(RESULTS_FEATURE)) return buildDisabledMessage();
  const choice = decodeChoice(value);
  if (!choice) return buildNoMatchMessage();
  if (choice.qualification.id !== "cambridge") choice.papers = [];
  return answerChoice(choice, { userId, guild, now });
}

module.exports = {
  RESULTS_SETTING_KEY,
  RESULTS_MENU_PREFIX,
  QUALIFICATION_CHOICES: QUALIFICATIONS.map(({ id, name }) => ({ name, value: id })),
  readPapers,
  readSeries,
  findSubjects,
  subjectChoices,
  seriesChoices,
  lookupResults,
  lookupResultsChoice,
};
