/**
 * Messages for /study exam-timetable, shared by the command and its menus and buttons
 * (systems/study.js). Every step checks the feature switch and the withdrawn links
 * again.
 *
 * It only says which official timetable to open. Exam dates are never shown or
 * worked out, least of all from the bot's own exam locks, and the zone always comes
 * from the student: never from their language, location or profile. Nothing is stored.
 *
 * A choice travels as "<series>~<zone>~<answer>" in menu values and custom IDs, e.g.
 * "s27~4~yes". Later parts can be empty.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const {
  PUBLISHERS,
  describeSeries,
  getActiveOfficialLinks,
} = require("@ralevel/shared/officialLinks");
const { isOver, readSeries } = require("./examSeries");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { isStudyFeatureEnabled } = require("./studyPolicy");
const {
  REFERENCE_COLOR,
  buildLinkButton,
  buildNotice,
  buildReferenceMenu,
  sourceText,
} = require("./studyReference");

const TIMETABLE_FEATURE = "timetable";
const TIMETABLE_SETTING_KEY = "study exam-timetable";
// Menus and buttons both start with this
const TIMETABLE_PREFIX = "study:exams:";
const CAMBRIDGE = "cambridge";
const OTHER_BOARD = "other";
const UNKNOWN = "unknown";

const BOARD_CHOICES = [
  { name: "Cambridge International", value: CAMBRIDGE },
  { name: "Pearson Edexcel (International and UK)", value: "pearson" },
  { name: "AQA", value: "aqa" },
  { name: "OCR", value: "ocr" },
  { name: "Another board", value: OTHER_BOARD },
];

// What Cambridge's own page calls them. The UK has its own timetable.
const ZONES = [
  ...["1", "2", "3", "4", "5", "6"].map((zone) => ({ value: zone, label: `Zone ${zone}` })),
  { value: "uk", label: "UK centres" },
];
const getZone = (value) => ZONES.find((zone) => zone.value === value) ?? null;

/* ================= LINKS ================= */

function findLinks(publisher) {
  const links = getActiveOfficialLinks(tryGetGuildConfig()?.study).filter(
    (link) => link.feature === TIMETABLE_FEATURE && link.publisher === publisher,
  );
  const find = (kind) => links.find((link) => link.kind === kind) ?? null;
  return {
    documents: links.filter((link) => link.kind === "document"),
    index: find("index"),
    marchIndex: find("march-index"),
    zones: find("zones"),
    keyTimes: find("key-times"),
    startTimes: find("start-times"),
  };
}

/** Series with a timetable that can still matter, soonest first. */
function getOpenSeries({ documents }, now) {
  const order = "jmsw";
  return [...new Set(documents.map((link) => link.series))]
    .filter((series) => !isOver(series, now))
    .sort((a, b) => a.slice(1) - b.slice(1) || order.indexOf(a[0]) - order.indexOf(b[0]));
}

/** Cambridge's page for a series. March timetables are only on the March series page. */
const getSeriesPage = (series, { index, marchIndex }) =>
  (series?.startsWith("m") && marchIndex) || index;

const buildDisabledMessage = () =>
  buildNotice("The timetable finder isn't turned on in this server.");

const buildButtonRow = (...buttons) => {
  const shown = buttons.filter(Boolean);
  return shown.length ? [new ActionRowBuilder().addComponents(...shown)] : [];
};

/* ================= EXPLANATIONS ================= */

const CONFIRM_FIELD = {
  name: "Check with your centre",
  value:
    "Ask your exams officer for your own date, start time and room, and check your statement of entry. If they differ from the timetable, follow your centre.",
};
const SERVER_LINE =
  "**This server's restriction**: when members here can't discuss an exam. It says nothing about when yours is.";
const TIMES = {
  cambridge: [
    "**Timetable**: the day and session of each paper in your zone.",
    "**Key Time**: when everyone sitting must be in the exam or supervised by their centre. It isn't always when you start.",
    "**Your start time**: set by your centre. It can be before or after the Key Time.",
    SERVER_LINE,
  ],
  other: [
    "**Timetable**: the board's day and session for each paper.",
    "**Your start time**: set by your centre. It can differ from the board's.",
    SERVER_LINE,
  ],
};
const FOOTER = "Only you can see this, and nothing is saved.";

const buildTimesField = (publisher) => ({
  name: "Don't mix these up",
  value: (TIMES[publisher] ?? TIMES.other).map((line) => `- ${line}`).join("\n"),
});

function describeStatus({ status, version }) {
  const label = version ? ` (${version})` : "";
  if (status === "provisional") {
    return `⚠️ **Provisional**${label}. Dates can still change, so wait for the final one before you plan.`;
  }
  if (status === "final") {
    return `**Final**${label}. Final timetables are sometimes revised, so check the version at the bottom of its pages.`;
  }
  return "⚠️ I couldn't confirm whether this one is final, so check its cover.";
}

/* ================= STEPS ================= */

const buildMenu = (userId, props) =>
  buildReferenceMenu({ prefix: TIMETABLE_PREFIX, userId, ...props });

function buildSeriesMenu(series, { userId, notes = [] }) {
  return buildMenu(userId, {
    content: [...notes, "**Cambridge timetable finder.** Which exam series are you sitting?"].join("\n"),
    placeholder: "Choose an exam series",
    options: [
      ...series.map((id) => ({ label: describeSeries(id, CAMBRIDGE), value: id })),
      { label: "A different series", value: UNKNOWN },
    ],
  });
}

/** For a series without a timetable, or none left at all. */
function buildNoSeriesMessage(series, links, { userId, now }) {
  const label = series && `**${describeSeries(series, CAMBRIDGE)}**`;
  let reason = "I don't have a checked timetable for that series.";
  if (label && isOver(series, now)) reason = `${label} is over.`;
  else if (label) reason = `I don't have a checked timetable for ${label}. It may not be out yet.`;

  const page = getSeriesPage(series, links);
  const open = getOpenSeries(links, now);
  const message = open.length ? buildSeriesMenu(open, { userId }) : buildNotice("");
  return {
    ...message,
    content: [
      reason,
      "Look for it on Cambridge's own page, and ask your exams officer for your dates.",
      ...(page ? [sourceText([page], now)] : []),
      ...(open.length ? ["Or pick a series I do have:"] : []),
    ].join("\n"),
    components: [
      ...message.components,
      ...buildButtonRow(page && buildLinkButton("Cambridge timetables", page)),
    ],
  };
}

const buildZoneMenu = (series, { userId, content }) =>
  buildMenu(userId, {
    content,
    placeholder: "Choose your administrative zone",
    options: [
      { label: "I don't know my zone", value: `${series}~${UNKNOWN}` },
      ...ZONES.map(({ value, label }) => ({ label, value: `${series}~${value}` })),
    ],
  });

const askZone = (series, { userId }) =>
  buildZoneMenu(series, {
    userId,
    content: [
      `**${describeSeries(series, CAMBRIDGE)}.** Which administrative zone is your exam centre in?`,
      "Each zone has a different timetable. Don't guess from where you live: your exams officer knows it.",
    ].join("\n"),
  });

function buildUnknownZoneMessage(series, links, { userId, now }) {
  const shown = [links.zones, links.index].filter(Boolean);
  const message = buildZoneMenu(series, {
    userId,
    content: [
      "**Please don't guess your zone.** The wrong timetable can make you miss an exam.",
      "1. Ask your exams officer: “Which Cambridge administrative zone are we in, and what are my exam dates?”",
      "2. Or look it up on Cambridge's zone page. Its search isn't always working, so your exams officer may be quicker.",
      "3. Then choose it below. There's no need to post your school or location here.",
      ...(shown.length ? [sourceText(shown, now)] : []),
    ].join("\n"),
  });
  message.components.push(
    ...buildButtonRow(links.zones && buildLinkButton("Cambridge zone page", links.zones)),
  );
  return message;
}

function askConfirmation(series, zone, { userId }) {
  const button = (answer, label, style) =>
    new ButtonBuilder()
      .setCustomId(`${TIMETABLE_PREFIX}${userId}:${series}~${zone.value}~${answer}`)
      .setLabel(label)
      .setStyle(style);
  return {
    ...buildNotice(
      `**${describeSeries(series, CAMBRIDGE)}, ${zone.label}.** Has your centre or exams officer told you this is your zone?`,
    ),
    components: buildButtonRow(
      button("yes", "Yes, that's my zone", ButtonStyle.Primary),
      button("no", "I'm not sure", ButtonStyle.Secondary),
    ),
  };
}

/* ================= CARDS ================= */

function buildTimetableCard({ title, publisher, lines, buttons }) {
  return {
    content: "",
    embeds: [
      new EmbedBuilder()
        .setColor(REFERENCE_COLOR)
        .setTitle(title)
        .setDescription(lines.filter(Boolean).join("\n"))
        .addFields(buildTimesField(publisher), CONFIRM_FIELD)
        .setFooter({ text: FOOTER }),
    ],
    components: buildButtonRow(...buttons),
  };
}

/** The March series page doesn't link a timetable for every zone. */
function buildUncoveredZoneMessage(series, zone, documents) {
  const label = describeSeries(series, CAMBRIDGE);
  const covered = documents.map((link) => getZone(link.zone).label).join(", ");
  return buildNotice(
    [
      `**${label}, ${zone.label}.** I don't have a timetable for your zone. The only ${label} timetable I've checked is for **${covered}**, so please don't use that one.`,
      "Ask your exams officer whether your centre runs this series, and for your own dates.",
    ].join("\n"),
  );
}

function buildCambridgeCard(series, zone, links, { now }) {
  const documents = links.documents.filter((l) => l.series === series);
  const document = documents.find((l) => l.zone === zone.value);
  if (!document && series.startsWith("m")) return buildUncoveredZoneMessage(series, zone, documents);
  const page = getSeriesPage(series, links);
  const main = document ?? page;
  if (!main) return buildWithdrawnMessage(CAMBRIDGE);
  return buildTimetableCard({
    title: `Cambridge timetable · ${describeSeries(series, CAMBRIDGE)} · ${zone.label}`,
    publisher: CAMBRIDGE,
    lines: [
      document
        ? describeStatus(document)
        : `I don't have a checked link to this exact timetable. Choose **${zone.label}** and **${describeSeries(series, CAMBRIDGE)}** on Cambridge's page.`,
      "It also lists IGCSE papers, so match your syllabus code.",
      sourceText([main], now),
    ],
    buttons: [
      document && buildLinkButton("Open timetable", document),
      page && buildLinkButton(document ? "Check for a newer version" : "Cambridge timetables", page),
      links.keyTimes && buildLinkButton("About Key Times", links.keyTimes),
    ],
  });
}

const OTHER_BOARD_NOTES = {
  pearson:
    "International A Level and UK A Level have separate timetables on this page. Open the one for your qualification and series.",
  aqa: "Open the one for AS and A-level and your series.",
  ocr: "Open the one for AS and A Level and your series.",
};

function buildOtherBoardMessage(board, { now }) {
  if (!OTHER_BOARD_NOTES[board]) {
    return buildNotice(
      "I only have checked timetable pages for Cambridge International, Pearson Edexcel, AQA and OCR. For any other board, use its own website and ask your exams officer for your dates.",
    );
  }
  const { index, startTimes } = findLinks(board);
  if (!index) return buildWithdrawnMessage(board);
  return buildTimetableCard({
    title: `${PUBLISHERS[board].name} timetables`,
    publisher: board,
    lines: [
      OTHER_BOARD_NOTES[board],
      "Check whether it's marked provisional or final. I haven't matched it to your papers.",
      sourceText([index, startTimes].filter(Boolean), now),
    ],
    buttons: [
      buildLinkButton("Open timetables", index),
      startTimes && buildLinkButton("International start times", startTimes),
    ],
  });
}

function buildWithdrawnMessage(publisher) {
  return buildNotice(
    `Staff have withdrawn the timetable links for ${PUBLISHERS[publisher].name}. Ask your exams officer, or look on the board's own website.`,
  );
}

/* ================= LOOKUP ================= */

/** The next step for what has been chosen so far. */
function answerCambridge({ series, zone, answer, notes = [] }, { userId, now }) {
  const links = findLinks(CAMBRIDGE);
  const context = { userId, now, notes };
  const open = getOpenSeries(links, now);
  if (!series && open.length) return buildSeriesMenu(open, context);
  if (!series || !open.includes(series)) return buildNoSeriesMessage(series, links, context);
  if (!zone) return askZone(series, context);

  const chosen = getZone(zone);
  if (!chosen || answer === "no") return buildUnknownZoneMessage(series, links, context);
  if (answer !== "yes") return askConfirmation(series, chosen, context);
  return buildCambridgeCard(series, chosen, links, context);
}

/** Answer /study exam-timetable. */
function lookupTimetable({ board, series: seriesText, userId, now = new Date() }) {
  if (!isStudyFeatureEnabled(TIMETABLE_FEATURE)) return buildDisabledMessage();
  if (board && board !== CAMBRIDGE) return buildOtherBoardMessage(board, { now });

  const { series } = seriesText ? readSeries(seriesText) : { series: null };
  const notes = seriesText && !series ? ["I couldn't read that series. Try `June 2027`."] : [];
  return answerCambridge({ series, notes }, { userId, now });
}

/** A menu or button: the choice so far with one more part filled in. */
function lookupTimetableChoice({ value, userId, now = new Date() }) {
  if (!isStudyFeatureEnabled(TIMETABLE_FEATURE)) return buildDisabledMessage();
  if (value === UNKNOWN) return buildNoSeriesMessage(null, findLinks(CAMBRIDGE), { userId, now });
  const match = /^([jmsw]\d{2})(?:~([1-6]|uk|unknown)(?:~(yes|no))?)?$/.exec(value ?? "");
  const [, series, zone, answer] = match ?? [];
  return answerCambridge({ series: series ?? null, zone, answer }, { userId, now });
}

/** Series with a checked timetable. */
function timetableSeriesChoices(query, now = new Date()) {
  if (!isStudyFeatureEnabled(TIMETABLE_FEATURE)) return [];
  return getOpenSeries(findLinks(CAMBRIDGE), now)
    .map((series) => ({ name: describeSeries(series, CAMBRIDGE), value: series }))
    .filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()));
}

module.exports = {
  TIMETABLE_SETTING_KEY,
  TIMETABLE_PREFIX,
  BOARD_CHOICES,
  lookupTimetable,
  lookupTimetableChoice,
  timetableSeriesChoices,
};
