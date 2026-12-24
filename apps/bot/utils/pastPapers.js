/**
 * Lookups and messages for /past-paper, shared by the command and its menu
 * (systems/study.js), and by /resource for papers it has no checked link to.
 * Papers are on Best Exam Help. Its page for a sitting says which ones exist, so
 * members don't get a link to a paper that was never set.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} = require("discord.js");
const {
  FIRST_PAPER_YEAR,
  PAPER_SITE,
  PAPER_SUBJECTS,
  getPaperSubject,
  paperUrl,
  parseSittingPage,
  sittingUrl,
} = require("@ralevel/shared/bestExamHelp");
const { isSeriesOver, parseCambridgePaper } = require("@ralevel/shared/cambridgePapers");
const { PAPER_SERIES } = require("@ralevel/shared/resourceCatalogue");
const { checkStudyAccess, findStudySubject, isStudyFeatureEnabled } = require("./studyPolicy");
const { MAX_OPTIONS, REFERENCE_COLOR, buildBlockedMessage, buildNotice, plain } = require("./studyReference");

// The same switch as /resource: both hand out study links.
const PAST_PAPER_FEATURE = "resources";
const PAST_PAPER_SETTING_KEY = "past-paper";
const PAST_PAPER_PREFIX = "past-paper:pick:";
const SERIES_CHOICES = Object.entries(PAPER_SERIES).map(([value, name]) => ({ name, value }));
const MAX_MENUS = 5;

const FILE_LABELS = { qp: "Question paper", ms: "Mark scheme", in: "Insert" };

const FETCH_TIMEOUT_MS = 5000;
// Finished sittings hardly change, but new papers go up a few at a time.
const FOUND_CACHE_MS = 6 * 3_600_000;
const MISSING_CACHE_MS = 10 * 60_000;
const MAX_CACHED_SITTINGS = 300;

/* ================= SITTINGS ================= */

// page address -> { papers, expiresAt }, oldest first
const sittingCache = new Map();

/** Papers of one sitting, empty when the site has none. Rejects if it can't be read. */
async function loadSitting(subject, series, year, now = Date.now()) {
  const url = sittingUrl(subject, series, year);
  const cached = sittingCache.get(url);
  if (cached && cached.expiresAt > now) return cached.papers;

  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
  const papers = response.ok ? parseSittingPage(await response.text(), subject, series, year) : [];

  sittingCache.delete(url);
  sittingCache.set(url, {
    papers,
    expiresAt: now + (papers.length ? FOUND_CACHE_MS : MISSING_CACHE_MS),
  });
  if (sittingCache.size > MAX_CACHED_SITTINGS) {
    sittingCache.delete(sittingCache.keys().next().value);
  }
  return papers;
}

/** A sitting's page can list a file that isn't there. Only a clear 404 counts as missing. */
async function isFileThere(url) {
  try {
    const { status } = await fetch(url, {
      method: "HEAD",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return status !== 404;
  } catch {
    return true;
  }
}

/** Drops a listed paper's missing files, once per cached sitting. */
async function dropMissingFiles(subject, series, year, paper) {
  if (paper.isChecked) return;
  // Kept apart, because someone else's lookup may finish first and shorten the list.
  const { types } = paper;
  const found = await Promise.all(
    types.map((type) =>
      isFileThere(paperUrl(subject, { series, year, type, component: paper.component })),
    ),
  );
  paper.types = types.filter((_, i) => found[i]);
  paper.isChecked = true;
}

const clearSittingCache = () => sittingCache.clear();

/* ================= SUBJECTS ================= */

const subjectLabel = ({ name, code, levelLabel }) => `${name} ${code} (${levelLabel})`;

/** Subject by code, or by name: "physics" is the A Level one. */
function findPaperSubject(typed) {
  const query = plain(typed).trim();
  const [code] = query.match(/\b\d{4}\b/) ?? [];
  if (code) return getPaperSubject(code);
  return PAPER_SUBJECTS.find((s) => plain(s.name) === query) ?? null;
}

function paperSubjectChoices(typed) {
  if (!isStudyFeatureEnabled(PAST_PAPER_FEATURE)) return [];
  const words = plain(typed).split(/\s+/).filter(Boolean);
  return PAPER_SUBJECTS.filter((s) => {
    const label = plain(subjectLabel(s));
    return words.every((word) => label.includes(word));
  })
    .slice(0, MAX_OPTIONS)
    .map((s) => ({ name: subjectLabel(s), value: s.code }));
}

/**
 * A subject's papers are hidden with its discussion, IGCSE ones included when the
 * server has a subject of that name. IGCSE subjects the server doesn't have can't
 * be locked here, so for those the series being over is enough.
 * @returns {Promise<object | null>} the blocking decision, or null
 */
async function getPaperBlock({ code, name, level }, guild) {
  const aLevel = PAPER_SUBJECTS.find((s) => s.name === name && s.level === "a-level");
  const subject = findStudySubject(code) ?? findStudySubject(name) ?? findStudySubject(aLevel?.code);
  if (!subject && level !== "a-level") return null;
  const decision = await checkStudyAccess({
    feature: PAST_PAPER_FEATURE,
    subject: subject?.id ?? code,
    guild,
  });
  return decision.allowed ? null : decision;
}

/* ================= MESSAGES ================= */

const sittingLabel = (series, year) => `${PAPER_SERIES[series]} ${year}`;

function buildPaperCard({ subject, series, year, component, types, unchecked = false }) {
  const { code, name, levelLabel } = subject;
  const missing = ["qp", "ms"].filter((type) => !types.includes(type));
  const embed = new EmbedBuilder()
    .setColor(REFERENCE_COLOR)
    .setTitle(`${name} ${code}/${component}, ${sittingLabel(series, year)}`)
    .setDescription(
      [
        `Cambridge ${levelLabel}`,
        ...missing.map((type) => `${PAPER_SITE.name} doesn't have the ${FILE_LABELS[type].toLowerCase()}.`),
        ...(unchecked ? [`⚠️ ${PAPER_SITE.name} isn't answering, so I couldn't check these links.`] : []),
      ].join("\n"),
    )
    .setFooter({ text: `Files are on ${PAPER_SITE.name}, which isn't run by r/alevel or Cambridge.` });
  const link = (label, url) =>
    new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
  return {
    content: "",
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        ...Object.keys(FILE_LABELS)
          .filter((type) => types.includes(type))
          .map((type) => link(FILE_LABELS[type], paperUrl(subject, { series, year, type, component }))),
        link("All files", sittingUrl(subject, series, year)),
      ),
    ],
  };
}

function buildPaperMenu({ subject, series, year, papers, userId, note }) {
  const rows = [];
  for (let i = 0; i < papers.length && rows.length < MAX_MENUS; i += MAX_OPTIONS) {
    const page = papers.slice(i, i + MAX_OPTIONS);
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${PAST_PAPER_PREFIX}${userId}:${rows.length}`)
          .setPlaceholder(
            papers.length > MAX_OPTIONS
              ? `Papers ${page[0].component} to ${page[page.length - 1].component}`
              : "Choose a paper",
          )
          .addOptions(
            page.map(({ component }) => ({
              label: `Paper ${component}`,
              value: [subject.code, series, year, component].join(":"),
            })),
          ),
      ),
    );
  }
  return {
    content: [
      note,
      `Which **${subject.name} ${subject.code}** paper from **${sittingLabel(series, year)}** do you need?`,
    ]
      .filter(Boolean)
      .join("\n"),
    embeds: [],
    components: rows,
  };
}

/* ================= LOOKUP ================= */

/** "21", "paper 21", "P2" or "9702/21" as "21" or "2". Null when it can't be a paper. */
function readComponent(typed) {
  const match = plain(typed)
    .trim()
    .match(/^(?:\d{4}\s*\/\s*)?(?:p|paper|component)?\s*([1-9]\d?)$/);
  return match?.[1] ?? null;
}

/**
 * The papers of a sitting that fit. Doesn't check restrictions.
 * @param {string | null} component  "21", "2" for every variant, or null for every paper
 * @returns {Promise<{ papers: object[], all: object[], unchecked?: boolean }>}
 */
async function findPapers({ subject, series, year, component }) {
  let all;
  try {
    all = await loadSitting(subject, series, year);
  } catch (err) {
    console.warn(`[past-paper] Couldn't read ${sittingUrl(subject, series, year)}: ${err.message}`);
    const papers = component?.length === 2 ? [{ component, types: ["qp", "ms"] }] : [];
    return { papers, all: [], unchecked: true };
  }
  const papers = all.filter(
    (p) => !component || p.component === component || (component.length === 1 && p.component[0] === component),
  );
  return { papers, all };
}

/** A card or menu for papers that were found, or null when none were. */
async function answerSitting({ subject, series, year, component, userId }) {
  const { papers, all, unchecked } = await findPapers({ subject, series, year, component });
  if (papers.length === 1) {
    if (!unchecked) await dropMissingFiles(subject, series, year, papers[0]);
    if (!papers[0].types.length) return { message: null, all, isGone: true };
    return { message: buildPaperCard({ subject, series, year, ...papers[0], unchecked }) };
  }
  if (papers.length) return { message: buildPaperMenu({ subject, series, year, papers, userId }) };
  return { message: null, all, unchecked };
}

/**
 * Answer /past-paper.
 * @param {string} request.subject  code from autocomplete, or whatever was typed
 * @param {string | null} request.paper  as typed
 */
async function lookupPastPaper({ subject: typed, series, year, paper, userId, guild, now = new Date() }) {
  if (!isStudyFeatureEnabled(PAST_PAPER_FEATURE)) {
    return buildNotice("Past papers aren't turned on in this server.");
  }
  const subject = findPaperSubject(typed);
  if (!subject) {
    return buildNotice(
      "I don't know that subject. Pick one from the list, or type its Cambridge code, such as `9702`.",
    );
  }
  const block = await getPaperBlock(subject, guild);
  if (block) return buildBlockedMessage(block, "past papers");

  const component = paper ? readComponent(paper) : null;
  if (paper && !component) {
    return buildNotice("I couldn't read that paper number. Use one like `21` (Paper 2, variant 1) or `2`.");
  }
  const sitting = `**${subject.name} ${subject.code}, ${sittingLabel(series, year)}**`;
  if (!isSeriesOver(series, year, now)) {
    return buildNotice(
      `${sitting} isn't over, so I can't look for it. Please don't ask for or share papers before they're released.`,
    );
  }
  if (year < FIRST_PAPER_YEAR) {
    return buildNotice(`I only have papers from ${FIRST_PAPER_YEAR} on.`);
  }

  const { message, all, unchecked, isGone } = await answerSitting({ subject, series, year, component, userId });
  if (message) return message;
  if (unchecked) {
    return buildNotice(
      `${PAPER_SITE.name} isn't answering right now. Try again in a minute, or open its page for ${sitting}: <${sittingUrl(subject, series, year)}>`,
    );
  }
  if (isGone) {
    return buildNotice(
      `${PAPER_SITE.name} lists that paper, but its files are missing. See what it has for ${sitting}: <${sittingUrl(subject, series, year)}>`,
    );
  }
  if (!all.length) {
    return buildNotice(
      `${PAPER_SITE.name} has nothing for ${sitting}. The subject may not have been sat then${series === "m" ? " (February/March is only in some countries)" : ""}, or the papers aren't up yet.`,
    );
  }
  return buildPaperMenu({
    subject,
    series,
    year,
    papers: all,
    userId,
    note: `There is no Paper ${component} in that series.`,
  });
}

/** A menu choice: "9702:s:2024:21". */
async function lookupPastPaperChoice({ value, ...context }) {
  const [subject, series, year, paper] = String(value).split(":");
  if (!getPaperSubject(subject) || !PAPER_SERIES[series] || !/^\d{4}$/.test(year) || !paper) {
    return buildNotice("I couldn't read that choice. Run the command again.");
  }
  return lookupPastPaper({ subject, series, year: Number(year), paper, ...context });
}

/**
 * Papers for a /resource search that names a series and a year. Null when it isn't
 * one, or nothing was found: /resource then answers in its own way.
 */
async function lookupPaperRequest({ code, paper, userId, guild, now }) {
  const subject = getPaperSubject(code);
  if (!subject || !paper?.series || !paper.year || paper.type === "other") return null;
  const { component, series, year } = paper;
  if (year < FIRST_PAPER_YEAR || !isSeriesOver(series, year, now)) return null;
  const block = await getPaperBlock(subject, guild);
  if (block) return buildBlockedMessage(block, "past papers");
  return (await answerSitting({ subject, series, year, component, userId })).message;
}

/** The code and paper in a search for a subject the catalogue doesn't have, or null. */
function readPaperReference(query) {
  const text = plain(query);
  const code = text.match(/\b\d{4}\b/g)?.find(getPaperSubject);
  return code ? { code, paper: parseCambridgePaper(text).paper } : null;
}

module.exports = {
  PAST_PAPER_SETTING_KEY,
  PAST_PAPER_PREFIX,
  SERIES_CHOICES,
  paperSubjectChoices,
  lookupPastPaper,
  lookupPastPaperChoice,
  lookupPaperRequest,
  readPaperReference,
  clearSittingCache,
};
