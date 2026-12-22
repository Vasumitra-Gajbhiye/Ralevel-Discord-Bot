/**
 * Offline checks for /study table, /study element and /study formula: the
 * datasets, then the commands through the real dispatcher (systems/commands.js)
 * and menu handler (systems/study.js).
 * Uses stubs only — never connects to Mongo, Redis, Discord or the internet.
 */
const redisPath = require.resolve("../redis");
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: {} };

const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const {
  ExamPaper,
  DEFAULT_COMMAND_EPHEMERAL,
  DEFAULT_COMMAND_PERMISSIONS,
  buildDefaultStudy,
  normalizeStudyConfig,
} = require("@ralevel/db");
const { ELEMENTS, ELEMENT_SPELLINGS } = require("@ralevel/shared/elements");
const {
  FORMULA_CARDS,
  FORMULA_COURSES,
  getApprovedCards,
  getCardApprovalKey,
  getCardSources,
} = require("@ralevel/shared/formulaCards");
const { STUDY_COURSES, STUDY_SOURCES, getCourseDataSources } = require("@ralevel/shared/studySources");
const { setGuildConfig } = require("../utils/guildConfigStore");
const { findElement, searchElements } = require("../utils/studyElements");
const { equationKey, textKey } = require("../utils/studyFormulas");
const { clearPaperCache } = require("../utils/studyPolicy");

const GUILD = "400000000000000001";
const USER = "200000000000000001";
const ROLE = "100000000000000001";
const CHEMISTRY = "500000000000000001";
const PHYSICS = "500000000000000002";
const HOUR = 3_600_000;
const ALL_APPROVED = FORMULA_CARDS.map(getCardApprovalKey);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ================= HARNESS ================= */

const subject = (id, label, syllabusCodes, channelId) => ({
  id,
  label,
  syllabusCodes,
  channels: [{ id: channelId, label: "#secret-channel" }],
  enabled: true,
});
const SUBJECTS = [
  subject("chemistry", "Chemistry", ["9701"], CHEMISTRY),
  subject("physics", "Physics", ["9702"], PHYSICS),
];

function configure({
  enabled = true,
  approved = ALL_APPROVED,
  subjects = SUBJECTS,
  roles = {},
  ephemeral = {},
  displayNames = {},
  confirmed = new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10),
} = {}) {
  clearPaperCache();
  setGuildConfig({
    guildId: GUILD,
    roles: [{ key: "helper", label: "Helper", roleId: ROLE }],
    commandPermissions: roles,
    commandEphemeral: ephemeral,
    commandDisplayNames: displayNames,
    examLocking: { subjects },
    study: {
      features: { reference: enabled },
      scheduleConfirmedUntil: confirmed,
      approvedCards: approved,
    },
  });
}

/** Active exam papers on these channels, or an Error to fail the read. */
let paperQueries = 0;
function stubPapers(channelIds = []) {
  clearPaperCache();
  paperQueries = 0;
  ExamPaper.find = () => {
    paperQueries += 1;
    const chain = {
      select: () => chain,
      lean: async () => {
        if (channelIds instanceof Error) throw channelIds;
        return channelIds.map((id) => ({
          channelIds: [id],
          status: "locked",
          lockAt: new Date(Date.now() - HOUR),
          unlockAt: new Date(Date.now() + HOUR),
        }));
      },
    };
    return chain;
  };
}

function member(...roleIds) {
  const cache = new Map(roleIds.map((id) => [id, { id }]));
  cache.some = (fn) => [...cache.values()].some(fn);
  return { roles: { cache } };
}

const listeners = [];
const client = { on: (event, handler) => event === "interactionCreate" && listeners.push(handler) };

async function dispatch(kind, props) {
  const calls = [];
  const record = (method) => async (payload) => {
    calls.push({ method, payload });
    if (method.startsWith("defer")) interaction.deferred = true;
    if (method === "reply") interaction.replied = true;
  };
  const channel = (id) => ({
    id,
    permissionOverwrites: {
      cache: new Map(
        (props.manualLocks ?? []).includes(id)
          ? [[GUILD, { deny: new PermissionsBitField(PermissionFlagsBits.SendMessages) }]]
          : [],
      ),
    },
  });
  const interaction = {
    client,
    guild: { id: GUILD, channels: { cache: new Map([CHEMISTRY, PHYSICS].map((id) => [id, channel(id)])) } },
    user: { id: USER },
    member: member(),
    commandName: "study",
    isAutocomplete: () => kind === "autocomplete",
    isChatInputCommand: () => kind === "command",
    isContextMenuCommand: () => false,
    isStringSelectMenu: () => kind === "menu",
    isButton: () => false,
    isModalSubmit: () => false,
    ...Object.fromEntries(
      ["reply", "deferReply", "deferUpdate", "editReply", "followUp", "respond"].map((m) => [m, record(m)]),
    ),
    ...props,
  };
  for (const listener of listeners) await listener(interaction);
  return calls;
}

/** Final message as plain JSON, checked against Discord's limits. */
function result(calls) {
  const last = calls[calls.length - 1];
  assert(last.method === "editReply", `expected an edited reply, got ${last.method}`);
  const { content, embeds, components } = last.payload;
  assert(content.length <= 2000, "content fits in a message");
  const embed = embeds[0]?.toJSON() ?? null;
  if (embed) {
    const fields = embed.fields ?? [];
    const size = [embed.title, embed.description, embed.footer?.text, ...fields.flatMap((f) => [f.name, f.value])]
      .join("").length;
    assert(size <= 6000 && fields.every((f) => f.value.length <= 1024), "embed is within Discord's limits");
  }
  const rows = components.map((row) => row.toJSON().components[0]);
  const text = JSON.stringify({ content, embed, rows });
  assert(!/secret-channel|50000000000000000\d/.test(text), `channel details leaked: ${text}`);
  return { content, embed, options: rows[0]?.options ?? null, menuId: rows[0]?.custom_id, url: rows[0]?.url, text };
}

const run = async (name, strings = {}, props = {}) =>
  result(
    await dispatch("command", {
      options: { getSubcommand: () => name, getString: (option) => strings[option] ?? null },
      ...props,
    }),
  );
const element = (query, props) => run("element", { query }, props);
const formula = (query, course, props) => run("formula", { query, subject: course }, props);
const pick = (kind, value, props = {}) =>
  dispatch("menu", { customId: `study:${kind}:${USER}`, values: [value], ...props });

const autocomplete = async (name, query, strings = {}, props = {}) => {
  const [call] = await dispatch("autocomplete", {
    options: {
      getSubcommand: () => name,
      getFocused: () => query,
      getString: (option) => strings[option] ?? null,
    },
    ...props,
  });
  assert(call.method === "respond" && call.payload.length <= 25, "at most 25 choices");
  assert(call.payload.every((c) => c.name.length <= 100 && c.value.length <= 100), "choices fit");
  return call.payload;
};

async function quietly(fn) {
  const { error } = console;
  console.error = () => {};
  try {
    await fn();
  } finally {
    console.error = error;
  }
}

/* ================= DATA ================= */

function testElementData() {
  assert(ELEMENTS.length === 118, "118 elements");
  assert(ELEMENTS.every((e, i) => e.number === i + 1), "numbered 1 to 118 in order");
  assert(new Set(ELEMENTS.map((e) => e.symbol)).size === 118, "unique symbols");
  assert(new Set(ELEMENTS.map((e) => e.name)).size === 118, "unique names");
  assert(ELEMENTS.every((e) => /^[A-Z][a-z]?$/.test(e.symbol) && /^[A-Z][a-z]+$/.test(e.name)), "well formed");
  assert(ELEMENTS.every((e) => e.weight === null || /^\d+\.\d+$/.test(e.weight)), "weights are plain decimals, never [98]");

  const noWeight = ELEMENTS.filter((e) => e.weight === null).map((e) => e.number);
  const expected = [43, 61, 84, 85, 86, 87, 88, 89, ...Array.from({ length: 26 }, (_, i) => 93 + i)];
  assert(noWeight.join() === expected.join(), "only the elements without a CIAAW value lack one");
  const noGroup = ELEMENTS.filter((e) => e.group === null).map((e) => e.number);
  const fBlock = [57, 89].flatMap((start) => Array.from({ length: 15 }, (_, i) => start + i));
  assert(noGroup.join() === [1, ...fBlock].join(), "group is left out only for H, lanthanoids and actinoids");

  // Position by hand for one element per region of the table.
  const positions = { He: [1, 18], Li: [2, 1], B: [2, 13], Mg: [3, 2], Al: [3, 13], Fe: [4, 8], Br: [4, 17], Hf: [6, 4], Pb: [6, 14], Rf: [7, 4], Og: [7, 18] };
  for (const [symbol, [period, group]] of Object.entries(positions)) {
    const e = findElement(symbol);
    assert(e.period === period && e.group === group, `${symbol} is in period ${period}, group ${group}`);
  }
  const names = new Set(ELEMENTS.map((e) => e.name.toLowerCase()));
  assert(Object.keys(ELEMENT_SPELLINGS).every((s) => !names.has(s)), "spelling variants aren't real names");
  assert(Object.values(ELEMENT_SPELLINGS).every((s) => ELEMENTS.some((e) => e.symbol === s)), "spellings point to an element");
}

function testSourceData() {
  const hosts = new Set(["www.cambridgeinternational.org", "periodic-table.rsc.org", "www.ciaaw.org"]);
  for (const [id, s] of Object.entries(STUDY_SOURCES)) {
    const url = new URL(s.url);
    assert(url.protocol === "https:" && hosts.has(url.hostname), `${id} links to an official site`);
    assert(s.title && s.publisher && s.kind, `${id} has its details`);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(s.verifiedOn), `${id} has a check date`);
    if (s.course) assert(STUDY_COURSES[s.course] && s.years && s.edition, `${id} names its course, years and edition`);
  }
  for (const code of FORMULA_COURSES) {
    assert(getCourseDataSources(code).length === 2, `${code} has data pages for both syllabuses`);
  }
}

function testFormulaData() {
  assert(FORMULA_CARDS.length === 12, "12 cards");
  assert(new Set(FORMULA_CARDS.map((c) => c.id)).size === 12, "unique IDs");
  for (const code of ["9701", "9702"]) {
    assert(FORMULA_CARDS.filter((c) => c.course === code).length === 6, `6 cards for ${code}`);
  }

  const owners = new Map();
  for (const card of FORMULA_CARDS) {
    const where = card.id;
    for (const field of ["name", "equation", "note", "level", "section"]) {
      assert(typeof card[field] === "string" && card[field].trim(), `${where}: ${field} is filled in`);
    }
    assert(card.id.startsWith(`${card.course}-`), `${where}: ID starts with the course`);
    assert(Number.isInteger(card.page) && card.page > 0, `${where}: page`);
    assert(card.variables.length >= 2, `${where}: variables`);
    for (const v of card.variables) {
      assert(v.symbol && v.meaning && v.unit, `${where}: ${v.symbol} has a meaning and unit`);
      assert(card.equation.includes(v.symbol), `${where}: ${v.symbol} is in the equation`);
      assert(!/\/|\^|-\d/.test(v.unit), `${where}: unit "${v.unit}" uses superscripts, e.g. m s⁻¹`);
    }
    assert(card.equation.length <= 40 && card.note.length <= 200, `${where}: short enough for a phone`);
    assert(card.sources.length > 0, `${where}: has a source`);
    for (const source of getCardSources(card)) {
      assert(source.course === card.course && source.kind === "syllabus", `${where}: source is this course's syllabus`);
      assert(new URL(source.url).hash === `#page=${card.page}`, `${where}: links to the page`);
    }

    const keys = new Set([card.name, ...card.aliases].map(textKey));
    for (const text of [card.equation, card.name, ...card.aliases]) keys.add(equationKey(text));
    for (const key of keys) {
      assert(key && !owners.has(key), `${where}: "${key}" is also used by ${owners.get(key)}`);
      assert([...key].length > 1, `${where}: a single letter is never a direct match`);
      owners.set(key, where);
    }
  }
}

function testApprovals() {
  const [card] = FORMULA_CARDS;
  assert(buildDefaultStudy().approvedCards.length === 0, "nothing is approved by default");
  for (const old of [undefined, null, {}, { approvedCards: null }]) {
    assert(getApprovedCards(old).length === 0, "configs from before this setting approve nothing");
  }
  assert(getApprovedCards({ approvedCards: ALL_APPROVED }).length === 12, "approval keys are recognised");
  assert(getApprovedCards({ approvedCards: [`${card.id}:00000000`, "removed-card:12345678"] }).length === 0, "outdated approvals are ignored");

  for (const change of [{ note: "x" }, { equation: "x" }, { page: 1 }, { sources: ["cambridge-9702-2025"] }]) {
    assert(getCardApprovalKey({ ...card, ...change }) !== getCardApprovalKey(card), `editing ${Object.keys(change)} needs a new review`);
  }

  const saved = normalizeStudyConfig({ approvedCards: [...ALL_APPROVED, ALL_APPROVED[0]] });
  assert(saved.ok && saved.study.approvedCards.length === 12, "dashboard input is accepted and deduplicated");
  for (const bad of [["9702-kinetic-energy"], [{ $gt: "" }], ["<script>:00000000"]]) {
    assert(!normalizeStudyConfig({ approvedCards: bad }).ok, `rejects ${JSON.stringify(bad)}`);
  }
}

/* ================= COMMANDS ================= */

async function testTable() {
  configure();
  stubPapers();
  const table = await run("table");
  assert(table.url === "https://periodic-table.rsc.org/", "links the interactive table");
  assert(table.embed.description.includes("/study element query:Mg"), "shows how to look up an element");
  assert(!table.embed.image, "without a tiny image");
  configure({ displayNames: { study: "learn" } });
  const renamed = await run("table", {}, { commandName: "learn" });
  assert(renamed.embed.description.includes("/learn element query:Mg"), "the example follows a dashboard rename");
}

async function testElement() {
  configure();
  stubPapers();
  const mg = await element("Mg");
  assert(mg.embed.title === "Magnesium (Mg)" && mg.embed.description.includes("24.305"), "Mg card");
  assert(mg.text.includes("© CIAAW/IUPAC 2024"), "credits CIAAW");
  assert(mg.text.includes("your own paper's Periodic Table"), "points to the exam paper");
  assert(mg.url === "https://periodic-table.rsc.org/element/12/magnesium", "links the RSC page");
  for (const same of ["mg", " MAGNESIUM ", "12"]) {
    assert((await element(same)).text === mg.text, `"${same}" gives the same card`);
  }
  const titles = { Al: "Aluminium (Al)", aluminum: "Aluminium (Al)", FE: "Iron (Fe)", c: "Carbon (C)", sulphur: "Sulfur (S)", cesium: "Caesium (Cs)" };
  for (const [query, title] of Object.entries(titles)) {
    assert((await element(query)).embed.title === title, `"${query}" is ${title}`);
  }

  const tc = await element("Tc");
  assert(tc.embed.description.includes("no standard value"), "no weight for technetium");
  assert(tc.text.includes("mass number of one isotope") && !/\[9[78]\]/.test(tc.text), "explains mass numbers without giving one");
  assert((await element("H")).embed.description.includes("hydrogen differently"), "hydrogen's group isn't guessed");
  assert((await element("U")).embed.description.includes("actinoid"), "nor uranium's");

  const ma = await element("ma");
  assert(!ma.embed && ma.options.map((o) => o.value).join() === "Mg,Mn", "an ambiguous prefix asks");
  assert((await element("magnesiu")).options.length === 1, "one possible match still asks");
  for (const bad of ["0", "119", "-1", "1.5", "012", "unobtainium", "@everyone", " "]) {
    const reply = await element(bad);
    assert(!reply.embed && !reply.options && reply.content.includes("1 to 118"), `"${bad}" is rejected`);
    assert(!reply.content.includes("@everyone"), "input isn't echoed");
  }

  const chosen = await pick("element", "Mn");
  assert(chosen[0].method === "deferUpdate" && result(chosen).embed.title === "Manganese (Mn)", "menu choice");

  assert((await autocomplete("element", "")).length === 25, "autocomplete is capped");
  assert((await autocomplete("element", "c"))[0].value === "C", "exact symbols come first");
  const [first] = await autocomplete("element", "12");
  assert(first.name === "Magnesium (Mg, 12)" && first.value === "Mg", "by atomic number");
  assert(ELEMENTS.every((e) => searchElements(e.symbol)[0] === e && findElement(e.name) === e), "every element can be found");
}

async function testFormula() {
  configure();
  stubPapers();
  const ke = await formula("kinetic energy");
  assert(ke.embed.title === "Kinetic energy" && ke.embed.description.includes("Eₖ = ½mv²"), "kinetic energy card");
  for (const part of ["mass (kg)", "Physics 9702", "2025–2027 and 2028–2030", "syllabus.pdf#page=19", "#page=58"]) {
    assert(ke.text.includes(part), `card shows ${part}`);
  }
  assert(!/will be (given|provided)/i.test(ke.text), "doesn't promise a formula sheet");

  const titles = {
    KE: "Kinetic energy",
    "½ m v^2": "Kinetic energy",
    "formula for kinetic energy": "Kinetic energy",
    "wave equation": "Wave speed",
    "V = f lambda": "Wave speed",
    "electrical power": "Electrical power",
    "Newton’s second law": "Newton's second law",
    "Ohm's law": "Resistance",
    "amount of substance": "Amount of substance",
    "chemistry concentration": "Concentration",
    "PV=nRT": "Ideal gas equation",
    pH: "pH",
  };
  for (const [query, title] of Object.entries(titles)) {
    const reply = await formula(query);
    assert(reply.embed?.title === title, `"${query}" opens ${title}, got ${reply.embed?.title ?? reply.content}`);
  }
  for (const card of FORMULA_CARDS) {
    assert((await formula(card.id)).embed.title === card.name, `${card.id} opens from autocomplete`);
    assert((await formula(card.equation)).embed.title === card.name, `${card.equation} opens its card`);
  }
}

async function testAmbiguousFormula() {
  configure();
  stubPapers();
  const p = await formula("p");
  assert(!p.embed && p.content.includes("different things"), "a symbol asks");
  const detail = p.options.map((o) => o.description).join("; ");
  for (const meaning of ["P = power", "p = momentum", "p = pressure"]) assert(detail.includes(meaning), meaning);
  assert((await formula("lambda")).options.length === 1, "a symbol asks even with one match");
  assert((await formula("moles")).options.length === 4, "a shared keyword asks");
  assert((await formula("p", "9701")).options.length === 1, "the subject option narrows it");
  assert((await formula("9702 v")).options.every((o) => o.description.startsWith("Physics")), "so does a syllabus code");
  assert((await formula("physics")).options.length === 6, "a course alone lists its cards");

  const chosen = result(await pick("formula", "9702-linear-momentum"));
  assert(chosen.embed.title === "Linear momentum", "menu choice");
}

async function testWrongBoard() {
  configure();
  stubPapers();
  for (const query of ["edexcel kinetic energy", "AQA concentration", "0625 power", "IGCSE wave speed", "9709 momentum"]) {
    const reply = await formula(query);
    assert(!reply.embed && !reply.options && reply.content.includes("only cover Cambridge"), `"${query}" gets no Cambridge card`);
    assert((await autocomplete("formula", query)).length === 0, `"${query}" gets no suggestions`);
  }
  const wrongCourse = await formula("kinetic energy", "9701");
  assert(!wrongCourse.embed && !wrongCourse.text.includes("9702 Data"), "a Physics card isn't offered for Chemistry");
  assert(wrongCourse.content.includes("9701 Data section"), "links that course's official data instead");
  assert((await formula("physics momentum", "9701")).content.includes("don't have"), "conflicting courses match nothing");

  const none = await formula("@everyone quadratic");
  assert(none.content.includes("don't have a reviewed") && !none.content.includes("@everyone"), "honest fallback, no echo");
}

async function testUnreviewedCards() {
  configure({ approved: [] });
  stubPapers();
  assert(!(await formula("kinetic energy")).embed, "an unapproved card isn't shown");
  assert(!(await formula("9702-kinetic-energy")).embed, "not by ID either");
  assert((await autocomplete("formula", "")).length === 0, "or suggested");
  assert(!result(await pick("formula", "9702-kinetic-energy")).embed, "an old menu can't open a withdrawn card");
  assert((await element("Mg")).embed, "elements don't need card approval");

  configure({ approved: ["9702-kinetic-energy"].map((id) => ALL_APPROVED.find((k) => k.startsWith(id))) });
  assert((await autocomplete("formula", "")).length === 1, "only approved cards are listed");
}

async function testRestrictions() {
  configure();
  stubPapers([CHEMISTRY]);
  for (const reply of [await run("table"), await element("Mg"), await element("ma"), await formula("concentration")]) {
    assert(!reply.embed && !reply.options && reply.content.startsWith("🔴"), `hidden while restricted: ${reply.content}`);
    assert(!reply.text.includes("periodic-table.rsc.org"), "without the content link");
  }
  assert((await autocomplete("element", "mg")).length === 0, "no element suggestions");
  assert(!result(await pick("element", "Mg")).embed, "an old menu is checked again");
  assert(!result(await pick("formula", "9701-concentration")).embed, "for formulas too");
  assert((await formula("kinetic energy")).embed, "Physics is unaffected");

  const p = await formula("p");
  assert(p.options.length === 2 && p.content.includes("Chemistry"), "a mixed search drops the restricted subject and says so");
  assert((await autocomplete("formula", "")).every((c) => c.value.startsWith("9702")), "autocomplete drops it too");
  const none = await formula("quadratic");
  assert(none.text.includes("9702 Data") && !none.text.includes("9701 Data"), "official links follow restrictions");

  stubPapers([CHEMISTRY, PHYSICS]);
  assert((await formula("quadratic")).content.startsWith("🔴"), "everything restricted");

  stubPapers();
  assert((await element("Mg", { manualLocks: [CHEMISTRY] })).content.startsWith("🔴"), "manual lock");
  configure({ confirmed: "" });
  assert((await element("Mg")).content.startsWith("🟡"), "unconfirmed schedule");
  configure({ subjects: [SUBJECTS[1]] });
  assert((await element("Mg")).content.startsWith("🟡"), "Chemistry isn't set up");
  configure({ subjects: [subject("chemistry", "Chemistry", [], CHEMISTRY)] });
  assert((await element("Mg")).embed, "a subject without a syllabus code is found by name");
  await quietly(async () => {
    configure();
    stubPapers(new Error("mongo down"));
    assert((await element("Mg")).content.startsWith("🟡"), "failed read");
  });
}

async function testDisabled() {
  configure({ enabled: false });
  stubPapers();
  for (const reply of [await run("table"), await element("Mg"), await formula("ke"), result(await pick("element", "Mg")), result(await pick("formula", "9702-wave-speed"))]) {
    assert(reply.content.includes("aren't turned on") && !reply.embed, "off");
  }
  assert((await autocomplete("element", "mg")).length === 0 && (await autocomplete("formula", "ke")).length === 0, "no autocomplete");
  assert(paperQueries === 0, "without querying papers");
}

async function testAccessAndVisibility() {
  stubPapers();
  for (const name of ["study table", "study element", "study formula"]) {
    assert(DEFAULT_COMMAND_EPHEMERAL[name] === true, `${name} is private by default`);
    assert(DEFAULT_COMMAND_PERMISSIONS[name]?.length === 0, `${name} is open to everyone by default`);
  }
  configure({ roles: { "study element": ["helper"], "study formula": ["helper"] } });
  const strings = { getSubcommand: () => "element", getString: () => "Mg" };
  const [denied] = await dispatch("command", { options: strings });
  assert(denied.method === "reply" && denied.payload.ephemeral && denied.payload.content.includes("permission"), "role gate");
  assert((await autocomplete("element", "mg")).length === 0 && (await autocomplete("formula", "ke")).length === 0, "autocomplete follows it");
  assert((await pick("element", "Mg"))[0].payload.content.includes("permission"), "so do menus");
  assert(paperQueries === 0, "denied requests don't query papers");
  const helper = { member: member(ROLE) };
  assert((await element("Mg", helper)).embed && (await autocomplete("formula", "ke", {}, helper)).length === 1, "allowed role");
  assert(result(await pick("formula", "9702-wave-speed", helper)).embed, "allowed role in menus");

  for (const ephemeral of [true, false]) {
    configure({ ephemeral: { "study element": ephemeral } });
    const [defer] = await dispatch("command", { options: strings });
    assert(defer.method === "deferReply" && defer.payload.ephemeral === ephemeral, `visibility follows the dashboard: ${ephemeral}`);
  }

  const stranger = await pick("formula", "9702-wave-speed", { user: { id: "200000000000000009" } });
  assert(stranger.length === 1 && stranger[0].payload.ephemeral && stranger[0].payload.content.includes("someone else"), "menus belong to one member");
  const menu = await element("ma");
  assert(menu.menuId === `study:element:${USER}`, "menu state is in its ID, so it survives a restart");
  await quietly(async () => {
    const failed = await pick("element", "Mg", { editReply: async () => { throw new Error("discord down"); } });
    assert(failed.at(-1).method === "followUp" && failed.at(-1).payload.ephemeral, "a failure is reported privately");
  });
}

async function main() {
  console.warn = () => {};
  require("../systems/commands")(client);
  require("../systems/study")(client);
  for (const test of [
    testElementData,
    testSourceData,
    testFormulaData,
    testApprovals,
    testTable,
    testElement,
    testFormula,
    testAmbiguousFormula,
    testWrongBoard,
    testUnreviewedCards,
    testRestrictions,
    testDisabled,
    testAccessAndVisibility,
  ]) {
    await test();
  }
  console.log("verify-study-reference: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-study-reference failed:", err.message);
  process.exit(1);
});
