/**
 * Offline checks for /resource: the catalogue, the search and Cambridge paper
 * parsing, then the command through the real dispatcher (systems/commands.js)
 * and component handler (systems/study.js).
 * Uses stubs only — never connects to Mongo, Redis, Discord or the internet.
 * Run `check:resource-links` to check the real links instead.
 */
const redisPath = require.resolve("../redis");
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: {} };

const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const {
  ExamPaper,
  ResourceStat,
  DEFAULT_COMMAND_DISCORD_PERMISSIONS,
  DEFAULT_COMMAND_EPHEMERAL,
  DEFAULT_COMMAND_PERMISSIONS,
  buildDefaultStudy,
  normalizeStudyConfig,
} = require("@ralevel/db");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const {
  RESOURCES,
  STALE_AFTER_DAYS,
  getActiveResources,
  isAllowedResourceUrl,
  isUsableResource,
  paperRecord,
} = require("@ralevel/shared/resourceCatalogue");
const { STUDY_COURSES, STUDY_SOURCES } = require("@ralevel/shared/studySources");
const { isSeriesOver, parseCambridgePaper } = require("@ralevel/shared/cambridgePapers");
const { setGuildConfig } = require("../utils/guildConfigStore");
const { lookupResource } = require("../utils/resourceFinder");
const {
  decodeRequest,
  encodeRequest,
  parseResourceQuery,
  searchResources,
} = require("../utils/resourceSearch");
const { clearSittingCache } = require("../utils/pastPapers");
const { clearPaperCache } = require("../utils/studyPolicy");

const GUILD = "400000000000000001";
const USER = "200000000000000001";
const ROLE = "100000000000000001";
const CHEMISTRY = "500000000000000001";
const PHYSICS = "500000000000000002";
const ECONOMICS = "500000000000000003";
const HOUR = 3_600_000;

// Best Exam Help, which has no papers unless a check adds some. "9702 2022 s" -> page
const sittings = new Map();
global.fetch = async (url, { method } = {}) => {
  if (method === "HEAD") return { status: 200 };
  const [, code, year, series] = String(url).match(/-(\d{4})\/(\d{4})\/([msw])\w+\.php$/);
  const html = sittings.get(`${code} ${year} ${series}`);
  return { ok: Boolean(html), status: html ? 200 : 404, text: async () => html };
};
const NOW = new Date("2026-12-22T12:00:00Z");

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
  subject("economics", "Economics", ["9708"], ECONOMICS),
];

function configure({
  enabled = true,
  withdrawn = [],
  subjects = SUBJECTS,
  roles = {},
  ephemeral = {},
  displayNames = {},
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
      features: { resources: enabled },
      scheduleConfirmedUntil: new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10),
      withdrawnResources: withdrawn,
    },
  });
}

/** Active exam papers on these channels, or an Error to fail the read. */
function stubPapers(channelIds = []) {
  clearPaperCache();
  ExamPaper.find = () => {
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

let stats = [];
function stubStats(error = null) {
  stats = [];
  ResourceStat.updateOne = async (filter, update, options) => {
    if (error) throw error;
    stats.push({ filter, update, options });
  };
}
const counted = () => stats.map((s) => `${s.filter.course}:${Object.keys(s.update.$inc).join("+")}`).join(" ");

/** Add fixture records for one check. They never use real paper links. */
async function withFixtures(records, fn) {
  RESOURCES.push(...records);
  try {
    return await fn();
  } finally {
    RESOURCES.length -= records.length;
  }
}
const fixturePaper = (fields) =>
  paperRecord({ url: "https://ralevel.com/test-fixture", ...fields });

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
    guild: {
      id: GUILD,
      channels: { cache: new Map([CHEMISTRY, PHYSICS, ECONOMICS].map((id) => [id, channel(id)])) },
    },
    user: { id: USER },
    member: member(),
    commandName: "resource",
    isAutocomplete: () => kind === "autocomplete",
    isChatInputCommand: () => kind === "command",
    isContextMenuCommand: () => false,
    isStringSelectMenu: () => kind === "menu",
    isButton: () => kind === "button",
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
  const embed = embeds[0] ? (embeds[0].toJSON?.() ?? embeds[0]) : null;
  assert(!embed || (embed.fields ?? []).every((f) => f.value.length <= 1024), "fields fit in an embed");
  const row = components[0]?.toJSON().components ?? [];
  assert(row.every((c) => !c.custom_id || c.custom_id.length <= 100), "custom IDs fit");
  const text = JSON.stringify({ content, embed, row });
  assert(!/secret-channel|50000000000000000\d/.test(text), `channel details leaked: ${text}`);
  const options = row[0]?.options ?? null;
  assert(!options || options.every((o) => o.label.length <= 100 && o.value.length <= 100), "options fit");
  return {
    content,
    embed,
    options,
    menuId: options && row[0].custom_id,
    url: row[0]?.url ?? null,
    buttons: row.filter((c) => c.custom_id && !c.options).map((c) => c.custom_id),
    also: embed?.fields?.[0]?.value ?? "",
    payload: last.payload,
    text,
  };
}

const find = async (query, strings = {}, props = {}) =>
  result(
    await dispatch("command", {
      options: { getString: (option) => ({ query, ...strings })[option] ?? null },
      ...props,
    }),
  );
const pick = async (value, props = {}) =>
  result(await dispatch("menu", { customId: `resource:pick:${USER}`, values: [value], ...props }));

let cardNumber = 0;
/** Press a button on a card that was shown earlier. */
const press = (card, customId, props = {}) => {
  cardNumber += 1;
  return dispatch("button", {
    customId,
    message: {
      id: `card-${cardNumber}`,
      embeds: [card.embed],
      components: [{ components: card.payload.components[0].toJSON().components }],
    },
    ...props,
  });
};

const autocomplete = async (query, strings = {}, props = {}) => {
  const [call] = await dispatch("autocomplete", {
    options: { getFocused: () => query, getString: (option) => strings[option] ?? null },
    ...props,
  });
  assert(call.method === "respond" && call.payload.length <= 25, "autocomplete responds with at most 25");
  assert(call.payload.every((c) => c.name.length <= 100 && c.value.length <= 100), "choices fit");
  return call.payload;
};

/* ================= CATALOGUE ================= */

function testCatalogue() {
  const ids = RESOURCES.map((r) => r.id);
  assert(new Set(ids).size === ids.length, "IDs are unique");
  assert(RESOURCES.every(isUsableResource), "every record is complete and on an allowed site");

  for (const r of RESOURCES) {
    assert(!r.ref || /^\d{1,2}(\.\d{1,2})?$/.test(r.ref), `${r.id} has a valid topic number`);
    assert([null, "AS", "A2"].includes(r.level), `${r.id} has a valid level`);
    // These return 200 with placeholder text or an empty list.
    assert(!/\/practice\/|mcq-practice|theory-practice|flashcards\/(?:chemistry|economics)|pdf-books/.test(r.url), `${r.id} avoids placeholder and textbook pages`);
    if (!r.paper) continue;
    const { component, series, year, type } = r.paper;
    assert(r.url.startsWith("https://www.cambridgeinternational.org/Images/"), `${r.id} is Cambridge's own copy`);
    assert(isSeriesOver(series, year, new Date(r.verifiedOn)), `${r.id} was already released`);
    assert(r.url.includes(type === "ms" ? "mark-scheme" : "question-paper"), `${r.id} links to the right kind of file`);
    assert(r.url.endsWith(`paper-${component}.pdf`), `${r.id} links to the right component`);
  }

  // The same record as /study, not a copy.
  const table = RESOURCES.find((r) => r.id === "rsc-periodic-table");
  assert(table.url === STUDY_SOURCES["rsc-periodic-table"].url && table.course === "9701", "periodic table is shared");
  for (const course of Object.keys(STUDY_COURSES)) {
    for (const kind of ["notes", "practice", "archive", "syllabus"]) {
      assert(RESOURCES.some((r) => r.course === course && r.kind === kind), `${course} has ${kind}`);
    }
  }
}

/** Question paper and mark scheme pairs whose covers were read and agree. */
function countPairs() {
  const papers = RESOURCES.filter((r) => r.paper);
  const key = ({ course, paper: p }) => `${course}/${p.component} ${p.series}${p.year}`;
  const pairs = papers.filter(
    (r) => r.paper.type === "qp" && papers.some((o) => o.paper.type === "ms" && key(o) === key(r)),
  );
  assert(pairs.length * 2 === papers.length, "every indexed paper has its mark scheme");
  return pairs.length;
}

function testUnsafeRecords() {
  for (const url of [
    "http://ralevel.com/x",
    "https://ralevel.com.evil.test/x",
    "https://evil.test/?u=ralevel.com",
    "https://ralevel.com@evil.test/x",
    "https://user:pass@ralevel.com/x",
    "https://ralevel.com:8443/x",
    "https://sub.ralevel.com/x",
    "javascript:alert(1)",
    "//ralevel.com/x",
    "",
    null,
    undefined,
  ]) {
    assert(!isAllowedResourceUrl(url), `${url} is refused`);
  }

  const good = RESOURCES[0];
  for (const change of [
    { title: " " },
    { title: undefined },
    { url: "" },
    { url: "https://evil.test/" },
    { published: false },
    { published: undefined },
    { course: "9709" },
    { kind: "leak" },
    { verifiedOn: "" },
  ]) {
    assert(!isUsableResource({ ...good, ...change }), `${JSON.stringify(change)} is dropped`);
  }
  // A blank row in the source must not hide the rest.
  assert(getActiveResources(null, [undefined, {}, good]).length === 1, "blank rows are skipped");
  assert(getActiveResources({ withdrawnResources: [good.id] }, [good]).length === 0, "withdrawn links are dropped");
  assert(getActiveResources({}, [good]).length === 1, "configs saved before withdrawals work");
}

function testConfig() {
  assert(buildDefaultStudy().features.resources === false, "off by default");
  assert(buildDefaultStudy().withdrawnResources.length === 0, "nothing withdrawn by default");
  const saved = normalizeStudyConfig({ features: { resources: true }, withdrawnResources: ["a-1", "a-1"] });
  assert(saved.ok && saved.study.features.resources, "the switch can be turned on");
  assert(saved.study.withdrawnResources.join() === "a-1", "withdrawals are de-duplicated");
  assert(normalizeStudyConfig({}).study.withdrawnResources.length === 0, "older configs normalise");
  for (const bad of [["<script>"], [1], [{ $ne: 1 }], ["x".repeat(61)]]) {
    assert(!normalizeStudyConfig({ withdrawnResources: bad }).ok, `${JSON.stringify(bad)} is refused`);
  }
}

/* ================= SEARCH ================= */

const active = getActiveResources({});
/** "type best-id", plus "~reason" when it isn't an exact match. */
function outcomeOf(query, options, resources = active, now = NOW) {
  const request = parseResourceQuery(query, options);
  if (request.unsupported) return `unsupported ${request.unsupported}`;
  const o = searchResources(request, resources, now);
  return [o.type, o.best?.id, o.fallback && `~${o.fallback}`].filter(Boolean).join(" ");
}

function testSearch() {
  const cases = {
    // Topic numbers match exactly
    "9702 2.1": "result 9702-lesson-2-1",
    "9702 2.1.3 notes": "result 9702-lesson-2-1",
    "9702 2.1 practice": "result 9702-lesson-2-1 ~kind",
    "9702 2.10": "result 9702-topic-2 ~ref",
    "9702 12.1": "result 9702-flashcards-12 ~ref",
    "9702 11.2": "result 9702-lesson-11-2",
    "9702 topic 12": "result 9702-flashcards-12",
    // Titles, then aliases
    "9702 waves": "result 9702-topic-7",
    "cie physics graphs": "result 9702-lesson-2-1",
    "CAIE Physics graph": "result 9702-lesson-2-1",
    "Kirchhoff's laws": "result 9702-lesson-10-2",
    "newtons laws notes": "result 9702-lesson-3-1",
    diffraction: "result 9702-lesson-8-2",
    suvat: "result 9702-lesson-2-1",
    emf: "result 9702-lesson-10-1",
    "half-life": "result 9702-flashcards-23",
    "kinetic energy practice questions": "result 9702-lesson-5-2 ~kind",
    "waves flashcards": "result 9702-flashcards-7",
    "oscillations notes": "result 9702-flashcards-17 ~kind",
    "as physics oscillations": "result 9702-flashcards-17 ~level",
    // Course pages
    "9702": "result 9702-as-notes",
    "chem notes": "result 9701-notes",
    "economics worksheets": "result 9708-worksheets",
    "9708 evaluate 12 marks": "result 9708-worksheets",
    "9708 elasticity": "result 9708-notes ~topic",
    "9701 titration practice": "result 9701-worksheets ~topic",
    "paper 1 practice 9708": "result 9708-worksheets",
    // Shared with /study
    "periodic table": "result rsc-periodic-table",
    "9702 formula sheet": "result cambridge-9702-2025-data",
    "9701 data booklet": "result cambridge-9701-2025-data",
    "9702 syllabus": "result cambridge-9702-2025",
    "9702 syllabus 2028": "result cambridge-9702-2028",
    "9708 spec": "result cambridge-9708-2026",
    // Past papers by year
    "economics past papers": "result 9708-official-papers",
    "9702 2022": "result 9702-papers",
    "9702 past papers 2022": "result 9702-papers",
    "9708 past papers 2019": "result 9708-official-papers",
    // Needs a course first
    P1: "choose-course",
    "2.1 notes": "choose-course",
    "past papers": "choose-course",
    "physics and chemistry notes": "choose-course",
    // Not covered
    "edexcel maths": "unsupported board",
    "edexcel physics waves": "unsupported board",
    "IAL physics P1": "unsupported board",
    "igcse physics": "unsupported board",
    "physics wph11 june 2023 ms": "unsupported board",
    "WPH11/01 ms": "unsupported board",
    "WPH11_01_que physics": "unsupported board",
    "physics wph1101": "unsupported board",
    "physics wph 11 june 2023 ms": "unsupported board",
    "physics YPH11": "unsupported board",
    "9PH0 physics paper 2": "unsupported board",
    "physics 9ph0/02": "unsupported board",
    "8PH0 physics": "unsupported board",
    "4PH1 physics paper 1": "unsupported board",
    "9EC0 economics paper 1 june 2024 ms": "unsupported board",
    "h556 physics paper 1": "unsupported board",
    "physics H556/01": "unsupported board",
    "H432 chemistry": "unsupported board",
    "International A Level physics": "unsupported board",
    "physics international A-levels paper 1": "unsupported board",
    "cambridge WPH11": "unsupported board",
    // Cambridge's A Levels are international too
    "cambridge international a level physics": "result 9702-as-notes ~topic",
    "9702 international a level": "result 9702-as-notes ~topic",
    "international as & a level physics": "result 9702-as-notes ~topic",
    "maths P1": "unsupported subject",
    "9709 differentiation": "unsupported subject",
    "further maths": "unsupported subject",
    asdfgh: "none",
    "": "none",
    "please help me": "none",
  };
  for (const [query, expected] of Object.entries(cases)) {
    const actual = outcomeOf(query);
    assert(actual === expected, `"${query}" should give "${expected}", got "${actual}"`);
  }

  assert(
    outcomeOf("international a level physics", { board: "cambridge" }) === "result 9702-as-notes ~topic",
    "the board option settles which international A Level is meant",
  );
  assert(outcomeOf("physics waves", { level: "A2" }).endsWith("~level"), "the level option is applied");
  assert(
    outcomeOf("9702 syllabus", {}, active, new Date("2027-12-02")) === "result cambridge-9702-2028",
    "the next syllabus comes first once the last exams are over",
  );
  const { best, alternatives } = searchResources(parseResourceQuery("9702 past papers 2022"), active, NOW);
  assert(best.url === "https://ralevel.com/resources/physics?board=CAIE&year=2022#papers", "opens at the year");
  assert(alternatives.length <= 2, "at most two alternatives");
  assert(alternatives.some((r) => r.id === "9702-official-papers"), "the official page is offered too");

  // With nothing left in the catalogue nothing is invented.
  assert(outcomeOf("9702 2.1", {}, []) === "none", "an empty catalogue finds nothing");
}

function testPaperParsing() {
  const cases = {
    "9702/21 mj22 ms": ["21", "s", 2022, "ms"],
    "9702_s22_qp_21": ["21", "s", 2022, "qp"],
    "9702_m24_ms_42": ["42", "m", 2024, "ms"],
    "9708 paper 2": ["2", null, null, null],
    "9702/21/m/j/22": ["21", "s", 2022, null],
    "9702/42/o/n/23": ["42", "w", 2023, null],
    "9702/42 on23 qp": ["42", "w", 2023, "qp"],
    "9702 p21 may june 2022 mark scheme": ["21", "s", 2022, "ms"],
    "9702 21 mj22": ["21", "s", 2022, null],
    "9702 paper 4 variant 2 w23": ["42", "w", 2023, null],
    "9701 oct/nov 2023 paper 31 question paper": ["31", "w", 2023, "qp"],
    "march 2024 9702/12": ["12", "m", 2024, null],
    "2023 nov 9702 p4": ["4", "w", 2023, null],
    "9702/21 mj24 qp and ms": ["21", "s", 2024, "both"],
    "9702 june 2024 examiner report": [null, "s", 2024, "other"],
    "9702/21 mj99": ["21", "s", 1999, null],
    p1: ["1", null, null, null],
  };
  for (const [query, expected] of Object.entries(cases)) {
    const { paper } = parseCambridgePaper(query);
    const actual = paper && [paper.component, paper.series, paper.year, paper.type];
    assert(JSON.stringify(actual) === JSON.stringify(expected), `"${query}" read as ${JSON.stringify(actual)}`);
  }
  for (const text of ["9702 2.1 practice", "9702 12.1", "notes on 22", "physics may help", "evaluate 12", "9702 2022", "g = 9.81"]) {
    assert(parseCambridgePaper(text).paper === null, `"${text}" isn't a paper`);
  }

  assert(!isSeriesOver("s", 2026, new Date("2026-06-30T23:00:00Z")), "June papers aren't released in June");
  assert(isSeriesOver("s", 2026, new Date("2026-07-01T00:00:00Z")), "a series is over the month after");
}

function testMenuValues() {
  for (const query of ["P1", "2.1 practice", "past papers 2022", "a2 notes", "mj22 ms 21", "paper 42 qp and ms"]) {
    const request = parseResourceQuery(query);
    const value = encodeRequest("9702", request);
    assert(value.length <= 100, "fits in a menu option");
    const { courses, kind, level, ref, year, paper } = decodeRequest(value);
    assert(
      JSON.stringify([courses, kind, level, ref, year, paper]) ===
        JSON.stringify([["9702"], request.kind, request.level, request.ref, request.year, request.paper]),
      `"${query}" survives the menu, got ${value}`,
    );
  }
  assert(!encodeRequest("9702", parseResourceQuery("my name is sam, p1")).includes("sam"), "typed words aren't kept");
  for (const value of ["", "r:9999::::::::0", "r:9702", "nonsense"]) {
    assert(decodeRequest(value) === null, `${value} is refused`);
  }
}

/* ================= COMMAND ================= */

async function testCard() {
  configure();
  stubPapers();
  stubStats();

  const card = await find("9702 2.1");
  assert(card.embed.title === "2.1 Equations of motion", "titled with the topic number");
  assert(card.url === card.embed.url && card.url.endsWith("/kinematics/equations-of-motion"), "opens the lesson");
  for (const part of ["Notes · Physics 9702 · AS Level", "Exam years 2025–2027", "From r/alevel", "Free, no sign-in", "Link checked 22 Dec 2026"]) {
    assert(card.embed.description.includes(part), `card shows "${part}"`);
  }
  assert(card.also.split("\n").length === 2, "two alternatives");
  assert(card.content === "" && card.buttons.length === 2, "an exact match needs no note");
  assert(counted() === "9702:searches", `counts one search, got ${counted()}`);

  const near = await find("9702 2.1 practice");
  assert(near.content.includes("don't have checked practice"), "says there is no exact match");
  assert(near.embed.title === "2.1 Equations of motion", "still offers the topic");
  assert(counted().endsWith("9702:searches+noMatch"), "counted as a miss");

  const chosen = await find("9702-flashcards-7");
  assert(chosen.url === "https://ralevel.com/flashcards/physics/waves", "autocomplete values open directly");
  assert((await find("periodic table")).url === "https://periodic-table.rsc.org/", "periodic table opens");
}

async function testUnsupported() {
  configure();
  stubPapers();
  stubStats();
  const edexcel = await find("edexcel maths p1");
  assert(edexcel.content.includes("International (IAL) and UK (GCE)"), "Edexcel's two A Levels are kept apart");
  assert(!edexcel.options && !edexcel.embed, "no Cambridge link is offered instead");
  const option = await find("physics waves", { board: "edexcel-uk" });
  assert(option.content.includes("UK (GCE)") && !option.embed, "the board option is respected");
  assert((await find("9702 waves", { board: "aqa" })).content.includes("won't guess"), "other boards aren't guessed");
  for (const query of [
    "physics wph11 june 2023 ms",
    "WPH11/01 ms",
    "WPH11_01_ms",
    "9PH0 physics paper 2",
    "9EC0 economics paper 1 june 2024 ms",
    "International A Level physics",
  ]) {
    const reply = await find(query);
    assert(reply.content.includes("Edexcel has two different A Levels"), `"${query}" is Edexcel`);
    assert(!reply.options && !reply.embed, `"${query}" offers no Cambridge link`);
  }
  const ocr = await find("h556 physics paper 1");
  assert(ocr.content.includes("won't guess") && !ocr.options && !ocr.embed, "OCR codes aren't Cambridge");

  // A link picked from autocomplete before the board was changed
  for (const board of ["aqa", "ocr", "edexcel-uk", "edexcel-international"]) {
    const picked = await find("9702-lesson-2-1", { board });
    assert(picked.content.includes("only have checked links for Cambridge") && !picked.embed, `${board} applies to picks`);
  }
  assert((await find("9702-lesson-2-1", { board: "cambridge" })).embed, "picks work with Cambridge");
  assert((await find("maths p1")).content.includes("Physics 9702"), "says what is covered");
  assert((await find("zzzz")).content.includes("couldn't match"), "a miss is honest");
  assert((await find("9702 waves", { board: "cambridge" })).embed, "Cambridge works");
  assert(counted().split(" ").slice(0, 5).every((c) => c === "other:searches+noMatch"), "misses are counted without the text");
}

async function testPapers() {
  configure();
  stubPapers();
  stubStats();

  const exact = await find("9702/21 mj24 ms");
  assert(exact.content.includes("**Cambridge Physics 9702, component 21, May/June 2024, mark scheme**"), "echoes the request");
  assert(exact.url.endsWith("567863-june-2024-mark-scheme-paper-21.pdf"), "links to that mark scheme");
  assert(exact.embed.fields[0].name === "Matching question paper", "labels the pair");
  assert(exact.also.includes("567868-june-2024-question-paper-21.pdf"), "pairs the question paper");
  assert(exact.content.includes("older than the current syllabus"), "warns about older papers");
  const paperFirst = await find("9702/21 mj24");
  assert(paperFirst.url.includes("question-paper-21") && paperFirst.also.includes("mark-scheme-paper-21"), "paper first");

  // No verified link: an archive, never a near miss.
  for (const query of ["9702/21 mj22 ms", "9702/22 mj24 ms", "9702/21 on24 ms"]) {
    const missing = await find(query);
    assert(missing.content.includes("don't have a checked link to that exact document"), `${query} says so`);
    assert(missing.payload.components[0].toJSON().components[0].label === "Browse archive", "labelled as an archive");
    assert(!missing.text.includes("/Images/"), `${query} doesn't offer another paper`);
  }
  assert((await find("9702/21 mj22 ms")).url.includes("year=2022"), "the archive opens at that year");
  assert((await find("9708/21 mj19 ms")).url.includes("cambridgeinternational.org"), "years the site lacks use the official page");

  const partial = await find("9708 paper 2");
  assert(partial.content.includes("Cambridge Economics 9708, Paper 2"), "echoes what it read");
  assert(partial.content.includes("still need the variant, series and year"), "asks for what is missing");
  assert(partial.options.length === 2 && partial.options.every((o) => o.label.startsWith("9708/21")), "offers papers that fit");
  const picked = await pick(partial.options[1].value);
  assert(picked.url.endsWith("mark-scheme-paper-21.pdf") && picked.also.includes("question-paper-21"), "a pick keeps its pair");

  const p1 = await find("P1");
  assert(p1.options.length === 3 && p1.content.includes("**Paper 1**"), "P1 asks for the course");
  const p1Physics = await pick(p1.options.find((o) => o.label.includes("Physics")).value);
  assert(p1Physics.options.every((o) => o.label.startsWith("9702/11")), "then for the paper");

  assert((await find("9708/51 mj24")).content.includes("only has Papers 1 to 4"), "impossible papers are caught");
  assert((await find("9702 june 2024 examiner report")).content.includes("only look up question papers"), "other documents");
  const next = new Date().getUTCFullYear() + 1;
  const unreleased = await find(`9702/21 mj${String(next).slice(2)} qp`);
  assert(unreleased.content.includes("isn't over") && !unreleased.embed, "unreleased papers get no link");
}

/** Papers the catalogue doesn't have are looked up on Best Exam Help. */
async function testPaperSite() {
  configure();
  stubPapers();
  stubStats();
  clearSittingCache();
  sittings.set("9702 2022 s", "9702-s22-qp-21.php 9702-s22-ms-21.php 9702-s22-qp-22.php");
  sittings.set("9709 2023 s", "9709-s23-qp-12.php 9709-s23-ms-12.php");
  try {
    const found = await find("9702/21 mj22 ms");
    assert(found.embed.title === "Physics 9702/21, May/June 2022", "a paper without a checked link");
    assert(found.text.includes("/physics-9702/2022/9702_s22_ms_21.pdf"), "links its mark scheme");
    assert((await find("9702 mj22 p2")).options.length === 2, "a missing variant is a choice");
    assert((await find("9702/21 mj24 ms")).url.includes("cambridgeinternational.org"), "checked links still come first");
    assert((await find("9702/23 mj22")).content.includes("don't have a checked link"), "a variant that wasn't set");
    stubStats();
    const maths = await find("9709/12 mj23");
    assert(maths.content.includes("can't confirm"), "a subject the server hasn't set up stays hidden");
    configure({ subjects: [...SUBJECTS, subject("mathematics", "Mathematics", ["9709"], PHYSICS)] });
    assert((await find("9709/12 mj23")).embed.title === "Mathematics 9709/12, May/June 2023", "other subjects work too");
    assert(!counted().includes("noMatch"), "and don't count as missing");
    assert((await find("9709 differentiation")).content.includes("`/past-paper`"), "topics point to /past-paper");
    assert((await find("edexcel 9709/12 mj23")).content.includes("Edexcel"), "another board never gets a Cambridge paper");
    configure();
    stubPapers([PHYSICS]);
    assert((await find("9702/21 mj22 ms")).content.startsWith("🔴"), "hidden while Physics is locked");
  } finally {
    sittings.clear();
    clearSittingCache();
  }
}

async function testPaperPairing() {
  configure();
  stubPapers();
  stubStats();
  // Each differs from 9702/23 May/June 2023 in exactly one way.
  const nearMisses = [
    { course: "9702", component: "23", series: "w", year: 2023, type: "ms" },
    { course: "9702", component: "23", series: "s", year: 2022, type: "ms" },
    { course: "9702", component: "22", series: "s", year: 2023, type: "ms" },
    { course: "9701", component: "23", series: "s", year: 2023, type: "ms" },
  ].map(fixturePaper);
  const paper = fixturePaper({ course: "9702", component: "23", series: "s", year: 2023, type: "qp" });
  await withFixtures([paper, ...nearMisses], async () => {
    const card = await find("9702/23 mj23");
    assert(card.embed.title.startsWith("9702/23 May/June 2023") && !card.embed.fields, "no mismatched mark scheme");
    const scheme = await find("9702/23 mj23 ms");
    assert(scheme.content.includes("don't have a checked link"), "the paper isn't passed off as its mark scheme");
    assert(scheme.also.includes("9702/23 May/June 2023 question paper"), "but it is offered, labelled");
    assert((await find("9702/23 mj23 qp and ms")).content.includes("only have a checked link for one"), "half a pair");
  });

  // Broken or withdrawn documents fall back to the archive.
  const broken = fixturePaper({ course: "9702", component: "23", series: "s", year: 2023, type: "ms", url: "" });
  await withFixtures([broken], async () => {
    assert((await find("9702/23 mj23 ms")).content.includes("don't have a checked link"), "a blank link isn't used");
  });
  configure({ withdrawn: ["9702-s24-ms-21"] });
  const withdrawn = await find("9702/21 mj24 ms");
  assert(withdrawn.content.includes("don't have a checked link") && !withdrawn.text.includes("567863"), "withdrawn paper");
  assert((await find("9702-s24-ms-21")).content.includes("withdrawn"), "an old suggestion says it was withdrawn");
  assert((await pick("9702-s24-ms-21")).content.includes("withdrawn"), "so does an old menu");

  configure({ withdrawn: ["9702-papers", "9702-official-papers"] });
  const noArchive = await find("9702/21 mj22 ms");
  assert(noArchive.content.includes("don't have a checked link") && !noArchive.embed, "works with no archive left");
}

async function testStaleLinks() {
  configure();
  stubPapers();
  stubStats();
  const guild = { id: GUILD, channels: { cache: new Map() } };
  const later = new Date(Date.parse("2026-12-22") + (STALE_AFTER_DAYS + 1) * 24 * HOUR);
  guild.channels.cache.set(PHYSICS, { id: PHYSICS, permissionOverwrites: { cache: new Map() } });
  const { embeds } = await lookupResource({ query: "9702 2.1", userId: USER, guild, now: later });
  assert(embeds[0].toJSON().description.includes("⚠️ Link last checked 22 Dec 2026"), "old checks are flagged");
}

async function testRestrictions() {
  configure();
  stubStats();
  stubPapers();
  const card = await find("9702 2.1");
  const [helpful, stuck] = card.buttons;

  stubPapers([PHYSICS]);
  for (const query of ["9702 2.1", "diffraction", "9702-lesson-2-1", "9702/21 mj24 ms", "9702 paper 2", "9702 mj22 ms 21", "9702 qwerty", "9702 past papers"]) {
    const blocked = await find(query);
    assert(blocked.content.startsWith("🔴") && !blocked.embed && !blocked.options, `"${query}" is hidden`);
    assert(!blocked.text.includes("9702/"), "nothing about the paper is echoed");
  }
  assert((await pick("9702-s24-qp-21")).content.startsWith("🔴"), "old menus are hidden");
  assert((await pick(encodeRequest("9702", parseResourceQuery("p1")))).content.startsWith("🔴"), "so are course menus");
  for (const query of ["9702", "waves"]) {
    const [hidden, ...others] = await autocomplete(query);
    assert(hidden.name.startsWith("🔴 Physics 9702 is locked") && !others.length, `"${query}" says why nothing is suggested`);
    assert((await find(hidden.value)).content.startsWith("🔴"), "choosing it explains");
  }
  assert(!(await autocomplete("zzzz")).length, "nothing is said when nothing matches");

  const p1 = await find("P1");
  assert(p1.options.length === 2 && p1.content.includes("Physics"), "other courses stay available");
  assert((await find("9701 notes")).embed, "other subjects work");

  // Buttons on a card opened before the restriction stop showing its links.
  for (const id of [helpful, stuck]) {
    const after = result(await press(card, id));
    assert(after.content.startsWith("🔴") && !after.embed && !after.url, "old cards lose their links");
  }
  assert(!counted().includes("helpful") && !counted().includes("stillStuck"), "and aren't counted");

  stubPapers([CHEMISTRY]);
  assert((await find("periodic table")).content.startsWith("🔴"), "the periodic table follows Chemistry");

  stubPapers();
  assert((await find("9702 2.1", {}, { manualLocks: [PHYSICS] })).content.startsWith("🔴"), "manual locks count");
  stubPapers(new Error("mongo down"));
  assert((await find("9702 2.1")).content.startsWith("🟡"), "unknown status hides links");
  assert((await autocomplete("waves"))[0].name.startsWith("🟡"), "and suggestions say so");
  configure({ subjects: SUBJECTS.map((s) => ({ ...s, enabled: s.id !== "physics" })) });
  stubPapers();
  assert((await find("9702 2.1")).content.startsWith("🟡"), "one subject can be turned off");
  assert((await find("9708 worksheets")).embed, "without affecting the others");
}

async function testFeedback() {
  configure({ displayNames: { helper: "ask-helper" } });
  stubPapers();
  stubStats();
  const card = await find("9702 2.1");
  const [helpful, stuck] = card.buttons;
  stubStats();

  const thanked = result(await press(card, helpful));
  assert(thanked.content.includes("Thanks") && thanked.buttons.length === 0, "thanks once");
  assert(thanked.url === card.url && thanked.embed, "the link stays");
  const help = result(await press(card, stuck));
  assert(help.content.includes("`/ask-helper`"), "points to /helper by its deployed name");
  assert(help.content.includes("No question has been posted for you"), "nothing is shared");
  assert(counted() === "9702:helpful 9702:stillStuck", `counts by course, got ${counted()}`);

  // A double tap on the same card.
  cardNumber = 500;
  await press(card, helpful);
  cardNumber = 500;
  await press(card, stuck);
  assert(stats.length === 3, "a card counts once");

  const [stranger] = await press(card, helpful, { user: { id: "9" } });
  assert(stranger.method === "reply" && stranger.payload.ephemeral, "someone else's card");
  const forged = result(await press(card, `resource:helpful:${USER}:9999`));
  assert(!forged.embed && stats.length === 3, "a forged course isn't counted");

  for (const { filter, update, options } of stats) {
    assert(Object.keys(filter).sort().join() === "course,guildId,month" && options.upsert, "monthly totals per course");
    assert(/^\d{4}-\d{2}$/.test(filter.month), "no time beyond the month");
    assert(!JSON.stringify([filter, update]).includes(USER), "no user");
  }
  stubStats(new Error("mongo down"));
  assert((await find("9702 2.1")).embed, "a failed count doesn't break the reply");
}

async function testPrivacyAndAccess() {
  stubPapers();
  stubStats();
  for (const [ephemeral, expected] of [[{}, false], [{ resource: false }, false], [{ resource: true }, true]]) {
    configure({ ephemeral });
    const calls = await dispatch("command", { options: { getString: (o) => (o === "query" ? "9702 2.1" : null) } });
    assert(calls[0].method === "deferReply" && calls[0].payload.ephemeral === expected, "public unless the dashboard says private");
    assert(!result(calls).text.includes("Only you"), "the card doesn't claim to be private");
  }
  configure();
  assert(DEFAULT_COMMAND_EPHEMERAL.resource === false, "public by default");
  assert(DEFAULT_COMMAND_PERMISSIONS.resource.length === 0, "open to everyone by default");
  assert(DEFAULT_COMMAND_DISCORD_PERMISSIONS.resource === "", "no Discord permission needed");
  assert(!getCommandCatalog().find((c) => c.name === "resource")?.alwaysPrivate, "the dashboard can change it");

  const secret = "zzz my name is sam";
  const typed = await find(secret);
  assert(!typed.text.includes("sam") && !JSON.stringify(stats).includes("sam"), "the search text isn't repeated or stored");

  const card = await find("9702 2.1");
  configure({ roles: { resource: ["helper"] } });
  const denied = await dispatch("command", { options: { getString: () => "9702 2.1" } });
  assert(denied.length === 1 && denied[0].payload.content.includes("permission"), "role gate");
  assert(!(await autocomplete("9702")).length, "autocomplete follows the role gate");
  const [button] = await press(card, card.buttons[0]);
  assert(button.method === "reply" && button.payload.content.includes("permission"), "buttons follow it too");
  assert((await autocomplete("9702", {}, { member: member(ROLE) })).length, "allowed roles get suggestions");
}

async function testDisabled() {
  configure();
  stubPapers();
  stubStats();
  const card = await find("9702 2.1");
  configure({ enabled: false });
  stubStats();
  assert((await find("9702 2.1")).content.includes("isn't turned on"), "command");
  assert((await pick("9702-lesson-2-1")).content.includes("isn't turned on"), "menu");
  const pressed = result(await press(card, card.buttons[0]));
  assert(pressed.content.includes("isn't turned on") && !pressed.embed, "buttons");
  assert(!(await autocomplete("9702")).length, "autocomplete");
  assert(stats.length === 0, "nothing is counted");
}

async function testAutocomplete() {
  configure();
  stubPapers();
  const values = async (...args) => (await autocomplete(...args)).map((c) => c.value);
  assert((await values("9702 2.1"))[0] === "9702-lesson-2-1", "topic numbers");
  assert(!(await values("9702 2.1")).some((v) => /2-10|12/.test(v)), "2.1 only");
  assert((await values("9702/21 mj24")).slice(0, 2).join() === "9702-s24-qp-21,9702-s24-ms-21", "papers and pairs");
  assert((await values("")).length > 5, "suggests course pages before typing");
  assert((await values("waves", { level: "A2" })).length === 0, "level filter");
  assert((await values("waves", { board: "aqa" })).length === 0, "board filter");
  for (const query of ["edexcel waves", "physics wph11", "9PH0 physics", "h556 physics", "international a level physics"]) {
    assert((await values(query)).length === 0, `no Cambridge suggestions for "${query}"`);
  }
  assert((await autocomplete("diffraction"))[0].name === "8.2 Diffraction · Notes · Physics 9702 · AS Level", "labels");
}

async function testFailure() {
  configure();
  stubPapers();
  const calls = await dispatch("menu", { customId: `resource:pick:${USER}`, values: null });
  const last = calls[calls.length - 1];
  assert(last.method === "followUp" && last.payload.ephemeral, "unexpected errors are private");
}

async function main() {
  const { error } = console;
  console.warn = () => {};
  console.error = () => {};
  const tests = [
    testCatalogue,
    testUnsafeRecords,
    testConfig,
    testSearch,
    testPaperParsing,
    testMenuValues,
    testCard,
    testUnsupported,
    testPapers,
    testPaperSite,
    testPaperPairing,
    testStaleLinks,
    testRestrictions,
    testFeedback,
    testPrivacyAndAccess,
    testDisabled,
    testAutocomplete,
    testFailure,
  ];
  try {
    require("../systems/commands.js")(client);
    require("../systems/study.js")(client);
    for (const test of tests) await test();
  } finally {
    console.error = error;
  }
  console.log(
    `verify-resources: all checks passed (${RESOURCES.length} links, ${countPairs()} verified paper and mark scheme pairs)`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-resources failed:", err.message);
  process.exit(1);
});
