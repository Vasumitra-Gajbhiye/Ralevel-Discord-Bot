/** Periodic table link and element lookup for /study table and /study element. */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const { ELEMENTS, ELEMENT_SPELLINGS } = require("@ralevel/shared/elements");
const { STUDY_SOURCES } = require("@ralevel/shared/studySources");
const {
  ELEMENT_MENU_PREFIX,
  MAX_OPTIONS,
  REFERENCE_COLOR,
  buildBlockedMessage,
  buildNotice,
  buildReferenceMenu,
  checkCourseAccess,
} = require("./studyReference");

const CHEMISTRY = "9701";
const TABLE = STUDY_SOURCES["rsc-periodic-table"];
const WEIGHTS = STUDY_SOURCES["ciaaw-abridged-weights"];

/* ================= LOOKUP ================= */

function normalize(query) {
  return String(query ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function spellings(element) {
  return [
    element.name.toLowerCase(),
    ...Object.keys(ELEMENT_SPELLINGS).filter((s) => ELEMENT_SPELLINGS[s] === element.symbol),
  ];
}

/** 0 = exact, higher = weaker prefix match, null = no match. */
function matchRank(element, q) {
  const symbol = element.symbol.toLowerCase();
  const number = String(element.number);
  const names = spellings(element);
  if (symbol === q || number === q || names.includes(q)) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  if (symbol.startsWith(q)) return 2;
  if (number.startsWith(q)) return 3;
  return null;
}

/** Element by exact name, symbol or atomic number; null for anything else. */
function findElement(query) {
  const q = normalize(query);
  return ELEMENTS.find((e) => matchRank(e, q) === 0) ?? null;
}

/** Elements that match or start with the query, best match first. */
function searchElements(query) {
  const q = normalize(query);
  return ELEMENTS.map((element) => ({ element, rank: matchRank(element, q) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank - b.rank || a.element.number - b.element.number)
    .slice(0, MAX_OPTIONS)
    .map(({ element }) => element);
}

function elementLabel({ name, symbol, number }) {
  return `${name} (${symbol}, ${number})`;
}

async function elementChoices(query, guild) {
  const decision = await checkCourseAccess(CHEMISTRY, guild);
  if (!decision.allowed) return [];
  return searchElements(query).map((e) => ({ name: elementLabel(e), value: e.symbol }));
}

/* ================= MESSAGES ================= */

function linkRow(label, url) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url),
  );
}

function groupText({ number, group }) {
  if (group !== null) return String(group);
  if (number === 1) return "not given, because tables place hydrogen differently";
  return `not given (${number < 72 ? "lanthanoid" : "actinoid"})`;
}

function buildElementMessage(element) {
  const { name, symbol, number, period, weight } = element;
  const page = `${TABLE.url}element/${number}/${name.toLowerCase()}`;
  const embed = new EmbedBuilder()
    .setColor(REFERENCE_COLOR)
    .setTitle(`${name} (${symbol})`)
    .setDescription(
      [
        `**Symbol:** ${symbol}`,
        `**Atomic number:** ${number}`,
        `**Period:** ${period}`,
        `**Group (1–18):** ${groupText(element)}`,
        `**Relative atomic mass, Aᵣ:** ${weight ?? "no standard value"}`,
      ].join("\n"),
    )
    .addFields(
      weight === null
        ? {
            name: "Why there's no value",
            value:
              "CIAAW gives no standard atomic weight for this radioactive element. A number in square brackets on some tables is the mass number of one isotope, not a relative atomic mass.",
          }
        : {
            name: "In an exam",
            value: "Use the value on your own paper's Periodic Table. Boards round differently.",
          },
      {
        name: "Sources",
        value: `Atomic weight: [${WEIGHTS.title}](${WEIGHTS.url}), © CIAAW/IUPAC 2024\nPeriod and group: [${TABLE.title}](${page})`,
      },
    );

  return {
    content: "",
    embeds: [embed],
    components: [linkRow("More on this element", page)],
  };
}

/** @param {string} commandName  deployed name of /study, which admins can change */
async function lookupTable({ commandName, guild }) {
  const decision = await checkCourseAccess(CHEMISTRY, guild);
  if (!decision.allowed) return buildBlockedMessage(decision);

  const embed = new EmbedBuilder()
    .setColor(REFERENCE_COLOR)
    .setTitle("Interactive periodic table")
    .setURL(TABLE.url)
    .setDescription(
      [
        `Tap the button to open the ${TABLE.publisher} periodic table. It works in your phone's browser.`,
        "",
        "**Just need one element?** Look it up by symbol, name or atomic number:",
        `\`/${commandName} element query:Mg\``,
      ].join("\n"),
    );
  return {
    content: "",
    embeds: [embed],
    components: [linkRow("Open periodic table", TABLE.url)],
  };
}

async function lookupElement({ query, userId, guild }) {
  const decision = await checkCourseAccess(CHEMISTRY, guild);
  if (!decision.allowed) return buildBlockedMessage(decision);

  const element = findElement(query);
  if (element) return buildElementMessage(element);

  const suggestions = normalize(query) ? searchElements(query) : [];
  if (suggestions.length === 0) {
    return buildNotice(
      "I couldn't find that element. Use a name, a symbol or an atomic number from 1 to 118, such as `magnesium`, `Mg` or `12`.",
    );
  }
  return buildReferenceMenu({
    prefix: ELEMENT_MENU_PREFIX,
    userId,
    content: "That isn't a full name, symbol or atomic number. Which element do you mean?",
    placeholder: "Choose an element",
    options: suggestions.map((e) => ({ label: elementLabel(e), value: e.symbol })),
  });
}

module.exports = {
  findElement,
  searchElements,
  elementChoices,
  lookupTable,
  lookupElement,
};
