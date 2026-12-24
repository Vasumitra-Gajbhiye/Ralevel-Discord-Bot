/**
 * Offline checks for /study grade-thresholds: the exam board links and subject lists, then
 * the command and its menus through the real dispatcher (systems/commands.js) and
 * component handler (systems/study.js).
 * Uses stubs only: never connects to Mongo, Redis, Discord or the internet.
 */
const {
  PHYSICS, CHEMISTRY, STUDENT, MODS,
  assert, choose, client, configure, emit, interact, member, reset, setExams, world,
} = require("./helpers/fakeHelpServer");
const { DEFAULT_COMMAND_EPHEMERAL, normalizeStudyConfig } = require("@ralevel/db");
const { isSeriesOver } = require("@ralevel/shared/cambridgePapers");
const {
  OFFICIAL_LINKS, PUBLISHERS,
  getActiveOfficialLinks, isAllowedOfficialUrl, isUsableOfficialLink,
} = require("@ralevel/shared/officialLinks");
const { RESOURCES } = require("@ralevel/shared/resourceCatalogue");
const { QUALIFICATIONS } = require("@ralevel/shared/resultsSubjects");
const { readSeries } = require("../utils/examSeries");
const { findSubjects, lookupResults, readPapers } = require("../utils/resultsGuide");

const ON = { features: { results: true } };
const CARD = "https://www.cambridgeinternational.org/Images/761526-physics-9702-june-2026-grade-threshold-table.pdf";

const run = (subject, { qualification, series, papers } = {}, props = {}) =>
  interact("command", {
    commandName: "study",
    options: {
      getSubcommand: () => "grade-thresholds",
      getString: (name) => ({ subject, qualification, series, papers })[name] ?? null,
    },
    ...props,
  });

async function complete(focused, strings = {}, props = {}) {
  let choices;
  await emit("interactionCreate", {
    commandName: "study",
    guild: world.guild,
    member: member(STUDENT),
    isAutocomplete: () => true,
    isStringSelectMenu: () => false,
    isButton: () => false,
    options: {
      getSubcommand: () => "grade-thresholds",
      getFocused: () => ({ name: focused, value: strings[focused] ?? "" }),
      getString: (name) => strings[name] ?? null,
    },
    respond: async (list) => { choices = list; },
    ...props,
  });
  assert(choices.length <= 25, "at most 25 choices");
  assert(choices.every((c) => c.name.length <= 100 && c.value.length <= 100), "choices fit");
  return choices;
}

/** All the text and links of a reply, checked against Discord's embed limits. */
function textOf(reply) {
  for (const { title = "", description = "", fields = [], footer } of reply.embeds) {
    assert(fields.every((f) => f.value && f.value.length <= 1024), "fields fit");
    assert(title.length <= 256 && description.length <= 4096 && (footer?.text.length ?? 0) <= 2048, "embed fits");
  }
  for (const { options = [] } of reply.controls) {
    assert(options.length <= 25 && options.every((o) => o.label.length <= 100 && o.value.length <= 100), "menu fits");
  }
  return JSON.stringify([reply.content, reply.embeds, reply.controls]);
}
const urls = (reply) => reply.controls.map((c) => c.url).filter(Boolean);
const hosts = (reply) => [...new Set(urls(reply).map((u) => new URL(u).hostname))].join();
const optionFor = (reply, text) => {
  const found = reply.menu.options.find((o) => `${o.label} ${o.description ?? ""}`.includes(text));
  assert(found, `"${text}" is in the menu: ${JSON.stringify(reply.menu.options)}`);
  return found.value;
};

/* ================= DATA ================= */

function testLinks() {
  const ids = [...OFFICIAL_LINKS, ...RESOURCES].map((l) => l.id);
  assert(new Set(ids).size === ids.length, "link IDs are unique across both lists, which share the withdrawn setting");
  assert(OFFICIAL_LINKS.every(isUsableOfficialLink), "every link passes its own checks");
  assert(normalizeStudyConfig({ withdrawnResources: OFFICIAL_LINKS.map((l) => l.id) }).ok, "the dashboard accepts every ID");
  assert(new Set(OFFICIAL_LINKS.map((l) => l.url)).size === OFFICIAL_LINKS.length, "no page is listed twice");

  const good = "https://www.cambridgeinternational.org/Images/1.pdf";
  assert(isAllowedOfficialUrl(good, "cambridge"), "the board's own host");
  for (const bad of [
    good.replace("https", "http"),
    good.replace(".org/", ".org:8443/"),
    good.replace("://", "://user:pass@"),
    good.replace("://", "://www.cambridgeinternational.org@evil.example/"),
    good.replace("www.cambridgeinternational.org", "www.cambridgeinternational.org.evil.example"),
    good.replace("www.cambridgeinternational", "www.cambridge-international"),
    good.replace("www.", ""),
    good.replace("www.cambridgeinternational", "www.cаmbridgeinternational"),
    "javascript:alert(1)",
    "//www.cambridgeinternational.org/x",
    "", null, undefined,
  ]) {
    assert(!isAllowedOfficialUrl(bad, "cambridge"), `refuses ${bad}`);
  }
  for (const publisher of Object.keys(PUBLISHERS).filter((p) => p !== "cambridge")) {
    assert(!isAllowedOfficialUrl(good, publisher), `a Cambridge page can't be a ${publisher} link`);
  }
  assert(!isAllowedOfficialUrl(good, "constructor") && !isAllowedOfficialUrl(good), "needs a known publisher");

  const [link] = OFFICIAL_LINKS;
  for (const change of [{ published: false }, { title: " " }, { verifiedOn: "" }, { feature: "x" }, { publisher: "pearson" }]) {
    assert(getActiveOfficialLinks({}, [{ ...link, ...change }]).length === 0, `drops ${JSON.stringify(change)}`);
  }
  assert(getActiveOfficialLinks({ withdrawnResources: [link.id] }, [link]).length === 0, "withdrawn links are dropped");
  assert(getActiveOfficialLinks(null, [link]).length === 1, "configs without study settings withdraw nothing");
}

function testDocuments() {
  const documents = OFFICIAL_LINKS.filter((l) => l.feature === "results" && l.kind === "document");
  assert(documents.length === 32, "4 subjects in 8 series");
  const months = { m: "march", s: "june", w: "november" };
  for (const { id, url, series, syllabus, combinations, carriedForward } of documents) {
    assert(url.includes(`-${syllabus}-${months[series[0]]}-20${series.slice(1)}-`), `${id}: file is for this syllabus and series`);
    assert(isSeriesOver(series[0], 2000 + Number(series.slice(1)), new Date("2026-12-22")), `${id}: series is over`);
    assert(combinations.length > 0 && combinations.length <= 25, `${id}: combinations fit in a menu`);
    const all = [...combinations, ...carriedForward];
    assert(new Set(all).size === all.length, `${id}: no row is listed twice`);
    assert(all.every((row) => /^\d{2}( \d{2})*$/.test(row) && row === row.split(" ").sort().join(" ")), `${id}: rows are sorted codes`);
  }
}

function testSubjects() {
  for (const { id, subjects, series, publisher } of QUALIFICATIONS) {
    assert(PUBLISHERS[publisher], `${id} has a publisher`);
    assert(new Set(subjects.map((s) => s.id)).size === subjects.length, `${id}: unique subjects`);
    assert(subjects.every((s) => /^[a-z0-9-]+$/.test(s.id) && s.name), `${id}: usable IDs`);
    assert(series.length > 0 && series.length <= 25, `${id}: series fit in a menu`);
  }
  const names = (text, qualification) =>
    findSubjects(text, qualification).matches.map((m) => `${m.qualification.id}:${m.subject.code}`).join();
  assert(names("9702") === "cambridge:9702", "a Cambridge code is only Cambridge");
  assert(names("YPH11") === "pearson-ial:YPH11" && names("wph13") === "pearson-ial:YPH11", "IAL codes are only IAL");
  assert(names("9PH0") === "pearson-uk:9PH0" && names("7408") === "aqa:7408", "UK codes are only that board");
  assert(names("edexcel physics") === "pearson-ial:YPH11,pearson-uk:9PH0", "Edexcel alone could be either A Level");
  assert(names("wst01") === "pearson-ial:YFM01,pearson-ial:YMA01,pearson-ial:YPM01", "statistics units belong to three subjects");
  assert(names("maths", "cambridge") === "cambridge:9709", "maths is Mathematics");
  assert(names("arabic", "cambridge") === "cambridge:8680,cambridge:9680", "asks between Arabic Language and Arabic");
  assert(names("urdu", "cambridge").includes("8686") && names("urdu", "cambridge").includes("9686"), "asks between AS and A Level languages");
  assert(names("econ", "pearson-uk") === "pearson-uk:9EC0,pearson-uk:9EB0", "asks between two Economics courses");
}

function testReading() {
  const series = { "June 2026": "s26", "may/june 2025": "s25", mj24: "s24", "Nov 2025": "w25", "o/n 2024": "w24", "oct 2025": "w25", "January 2026": "j26", "jan 26": "j26", "march 2026": "m26", s26: "s26" };
  for (const [text, id] of Object.entries(series)) assert(readSeries(text).series === id, `${text} is ${id}`);
  assert(readSeries("2026").series === null && readSeries("2026").year === 2026, "a year alone isn't a series");
  assert(readSeries("last one").series === null && !readSeries("last one").year, "nonsense isn't a series");
  assert(readPapers("9702/21, 9702/11 & 31").join() === "11,21,31", "papers are read and sorted");
  assert(readPapers("11 11 21").join() === "11,21" && readPapers("1 2 3") === null, "needs two digits, once each");
}

/* ================= COMMAND ================= */

async function testCambridge() {
  reset(ON);
  const card = await run("9702", { series: "June 2026", papers: "11 21 31 41 51" });
  const text = textOf(card);
  assert(card.embeds[0].title === "Physics 9702 · June 2026", "names the subject and series");
  assert(text.includes("Cambridge International AS & A Level"), "names the qualification");
  assert(text.includes("Past series.") && text.includes("for June 2026 only"), "labelled as past");
  assert(text.includes("From Cambridge International. Link checked 22 Dec 2026"), "shows the source and check date");
  assert(text.includes("row **11, 21, 31, 41, 51**"), "says which row to read");
  assert(urls(card)[0] === CARD && hosts(card) === "www.cambridgeinternational.org", "links the exact document");
  assert(!/UMS|Pearson/.test(text), "nothing about Pearson");
  assert(!/predicted|you got|your grade is/i.test(text), "no prediction");

  const carried = await run("9702", { series: "s26", papers: "41 51 87" });
  assert(textOf(carried).includes("row **41, 51, 87**"), "carried forward AS marks have a row too");

  const ask = await run("9702", { series: "s26" });
  assert(textOf(ask).includes("Which papers did you sit?") && ask.menu.options.length === 15, "asks for the papers");
  assert(ask.menu.options.every((o) => !o.label.includes("87")), "only lists papers someone can sit");
  const chosen = await choose(ask, optionFor(ask, "12, 22, 33, 42, 52"));
  assert(textOf(chosen).includes("row **12, 22, 33, 42, 52**") && !chosen.menu, "the menu fills in the papers");

  const wrong = textOf(await run("9702", { series: "s26", papers: "11 22 31 41 51" }));
  assert(wrong.includes("**11, 22, 31, 41, 51** isn't a combination in this document"), "a wrong combination is refused");
  const partial = textOf(await run("9702", { series: "s26", papers: "41 51" }));
  assert(partial.includes("Rows with those papers: **11, 21, 31, 41, 51**"), "suggests rows for part of a combination");
  assert(textOf(await run("9702", { series: "s26", papers: "one and two" })).includes("couldn't read those papers"), "says when papers can't be read");
}

async function testWithoutExactDocument() {
  reset({ ...ON, subjects: [{ id: "biology", label: "Biology", syllabusCodes: ["9700"], channels: [{ id: PHYSICS }], enabled: true }] });
  const card = await run("9700", { series: "June 2023", papers: "11 21" });
  const text = textOf(card);
  assert(urls(card)[0].endsWith("/grade-threshold-tables/june-2023/"), "links that series' official list");
  assert(text.includes("I don't have the exact document for Biology 9700"), "says it isn't the exact document");
  assert(text.includes("**11, 21**") && text.includes("I can't check it from here"), "doesn't claim the papers were checked");
}

async function testPearson() {
  reset(ON);
  const card = await run("YPH11", { series: "June 2026" });
  const text = textOf(card);
  assert(text.includes("Pearson Edexcel International A Level") && card.embeds[0].title === "Physics YPH11 · June 2026", "names the IAL");
  assert(urls(card)[0].endsWith("/converting-marks-points-and-grades.html"), "the converter comes first");
  assert(urls(card)[1].endsWith("grade-boundaries-june-2026-international-advanced-level.pdf"), "then the IAL boundaries");
  assert(text.includes("**UMS**") && text.includes("**raw mark**") && text.includes("Past series."), "explains raw marks and UMS");
  assert(hosts(card) === "qualifications.pearson.com" && !/Cambridge|threshold/i.test(text), "nothing about Cambridge");

  const older = await run("YPH11", { series: "Jan 2025" });
  assert(urls(older).length === 2 && urls(older)[1].endsWith("/grade-boundaries.html"), "older series use Pearson's index");
  assert(textOf(older).includes("don't have a checked link for January 2025"), "and say so");
  assert(textOf(await run("YPH11", { series: "June 2026", papers: "11 21" })).includes("only for Cambridge"), "paper combinations are only for Cambridge");

  const uk = await run("9PH0", { series: "June 2026" });
  assert(urls(uk)[0].endsWith("grade-boundaries-june-2026-gce.pdf"), "the UK A Level has its own document");
  assert(textOf(uk).includes("don't use UMS") && !textOf(uk).includes("converter"), "and no UMS");
  for (const [code, host] of [["7408", "www.aqa.org.uk"], ["H556", "www.ocr.org.uk"]]) {
    assert(hosts(await run(code, { series: "s26" })) === host, `${code} stays on ${host}`);
  }
}

async function testAmbiguity() {
  reset(ON);
  const menu = await run("physics", { series: "June 2026", papers: "11 21 31 41 51" });
  assert(!menu.embeds.length && menu.menu.options.length === 6, "asks which physics: Cambridge, IAL, AQA, two OCR, Pearson UK");
  const card = await choose(menu, optionFor(menu, "Cambridge"));
  assert(textOf(card).includes("row **11, 21, 31, 41, 51**"), "keeps the series and papers");
  const pearson = await choose(menu, optionFor(menu, "Pearson Edexcel International"));
  assert(hosts(pearson) === "qualifications.pearson.com" && !textOf(pearson).includes("11, 21"), "the other choice is Pearson only");

  const conflict = await run("9702", { qualification: "pearson-ial", series: "June 2026" });
  assert(conflict.content.includes("isn't in my list for Pearson Edexcel International A Level"), "a code from another board is questioned");
  assert(optionFor(conflict, "Cambridge"), "and offered under its own board");
  const picked = (await complete("subject", { subject: "9702" }))[0].value;
  assert(textOf(await run(picked, { qualification: "aqa" })).includes("AQA A Level (UK)"), "changing the qualification afterwards isn't ignored");

  for (const text of ["IGCSE physics", "ib physics", "eduqas physics", "wjec maths", "O Level chemistry"]) {
    assert(textOf(await run(text)).includes("don't have checked results links for that qualification"), `${text} isn't supported`);
  }
  assert(textOf(await run("underwater basket weaving")).includes("couldn't match"), "unknown subject");
}

async function testSeries() {
  reset(ON);
  const ask = await run("9702");
  assert(ask.content.includes("Which exam series") && ask.menu.options[0].label === "June 2026", "asks for a missing series");
  assert(urls(await choose(ask, optionFor(ask, "June 2026")))[0] === CARD, "and carries on");
  const year = await run("9702", { series: "2025" });
  assert(year.menu.options.map((o) => o.label).join() === "November 2025,June 2025,March 2025", "a year alone narrows the menu");
  assert((await run("9702", { series: "whenever" })).content.includes("couldn't read that series"), "says when it can't read it");
  assert((await run("YPH11")).menu.options.some((o) => o.label === "October 2025"), "IAL has October, not November");

  const at = (now, series, subject = "9702") =>
    lookupResults({ subject, series, userId: STUDENT, guild: world.guild, now: new Date(now) });
  const missing = async (...args) => (await at(...args)).content;
  assert((await missing("2026-12-22", "June 2027")).includes("isn't over yet"), "a future series");
  assert((await missing("2026-12-22", "Jan 2027", "YPH11")).includes("isn't over yet"), "a future January series");
  const unlisted = await missing("2027-01-15", "Nov 2026");
  assert(unlisted.includes("wasn't on Cambridge International's results page when I last checked, on 22 Dec 2026"), "dated, not a claim about today");
  assert(unlisted.includes("It may be there now"), "admits it may have changed");
  assert((await missing("2026-12-22", "June 2015")).includes("I don't know whether"), "an unchecked series is unknown");
  assert((await missing("2027-12-22", "June 2027")).includes("I don't know whether"), "so is one after the last check");
  const future = await run("9702", { series: "June 2027" });
  assert(urls(future).length === 1 && urls(future)[0].endsWith("/grade-threshold-tables/"), "links only the index");
}

async function testBrokenLinks() {
  const doc = "results-cambridge-9702-s26";
  reset({ ...ON });
  const menu = await run("9702");
  configure({ ...ON, withdrawn: [doc] });
  const list = await choose(menu, optionFor(menu, "June 2026"));
  assert(!urls(list).includes(CARD) && urls(list)[0].endsWith("/june-2026/"), "a withdrawn document falls back to its series page, in an open menu too");
  configure({ ...ON, withdrawn: [doc, "results-cambridge-s26"] });
  const index = await run("9702", { series: "s26" });
  assert(urls(index)[0].endsWith("/grade-threshold-tables/"), "then to the index");
  configure({ ...ON, withdrawn: OFFICIAL_LINKS.filter((l) => l.publisher === "cambridge").map((l) => l.id) });
  const gone = await run("9702", { series: "s26" });
  assert(!urls(gone).length && gone.content.includes("Staff have withdrawn"), "with nothing left it says so");
  assert(urls(await run("9702", { series: "June 2027" })).length === 0, "a missing series doesn't show withdrawn links either");
  assert(hosts(await run("YPH11", { series: "s26" })) === "qualifications.pearson.com", "other boards still work");

  configure(ON);
  const stale = await lookupResults({ subject: "9702", series: "s26", userId: STUDENT, guild: world.guild, now: new Date("2027-08-01") });
  assert(JSON.stringify(stale.embeds).includes("⚠️ Link last checked 22 Dec 2026"), "old checks are flagged");
}

/* ================= ACCESS ================= */

async function testRestrictions() {
  reset(ON);
  const menu = await run("9702");
  setExams([PHYSICS]);
  for (const reply of [await run("9702", { series: "s26" }), await choose(menu, optionFor(menu, "June 2026")), await run("YPH11", { series: "s26" }), await run("physics")]) {
    assert(!urls(reply).length && !reply.menu && reply.content.includes("results links are hidden"), "hidden while restricted, for every board");
  }
  assert(!(await complete("subject", { subject: "physics" })).length, "and not suggested");
  assert(urls(await run("9701", { series: "s26" })).length > 0, "other subjects still work");
  setExams([CHEMISTRY]);
  assert((await complete("subject", { subject: "chem" })).length === 0, "chemistry is hidden in turn");
  setExams(new Error("database is down"));
  const { error } = console;
  console.error = () => {};
  assert((await run("9702", { series: "s26" })).content.includes("can't confirm"), "fails closed");
  console.error = error;
  setExams([]);
  assert((await run("9084", { series: "s26" })).content.includes("can't confirm"), "a subject the server doesn't track can't be confirmed");
}

async function testAccess() {
  reset(ON);
  const menu = await run("9702");
  configure({ features: { results: false } });
  assert((await run("9702")).content.includes("isn't turned on"), "off");
  assert((await choose(menu, optionFor(menu, "June 2026"))).content.includes("isn't turned on"), "open menus stop");
  assert(!(await complete("subject", { subject: "phy" })).length && !(await complete("series", { subject: "cambridge~9702~~" })).length, "autocomplete stops");

  configure({ ...ON, roles: { "study grade-thresholds": ["mods"] } });
  assert((await run("9702")).content.includes("do not have permission"), "role gate");
  assert((await choose(menu, optionFor(menu, "June 2026"))).content.includes("do not have permission"), "role gate in menus");
  assert(!(await complete("subject", { subject: "phy" })).length, "role gate in autocomplete");
  assert((await run("9702", {}, { roles: [MODS] })).menu, "allowed role");

  configure(ON);
  const other = await choose(menu, optionFor(menu, "June 2026"), { user: "200000000000000009" });
  assert(other.content.includes("belongs to someone else"), "someone else's menu");
  for (const forged of ["cambridge~9999~s26~", "pearson-ial~9702~s26~", "__proto__~x~~", "cambridge~9702~s26~11.x", ""]) {
    assert((await choose(menu, forged)).content.includes("couldn't match"), `forged value ${forged}`);
  }
  assert(!urls(await run("9702", { series: "s26" }, { guild: { ...world.guild, id: "400000000000000009" } })).length, "nothing in another server");

  assert(DEFAULT_COMMAND_EPHEMERAL["study grade-thresholds"] === true, "private by default");
  configure({ ...ON, ephemeral: { "study grade-thresholds": false } });
  assert((await run("9702", {}, { mayBePublic: true })).isPrivate === false, "visibility follows the dashboard");
}

async function testAutocomplete() {
  reset(ON);
  const all = await complete("subject", { subject: "physics" });
  assert(all.some((c) => c.name === "Physics 9702 · Cambridge International AS & A Level"), "names the board");
  assert((await complete("subject", { subject: "physics", qualification: "ocr" })).every((c) => c.name.includes("OCR")), "follows the qualification");
  assert(urls(await run(all[0].value, { series: "s26" }))[0] === CARD, "a suggestion works as the subject");
  const series = await complete("series", { subject: all[0].value, series: "nov" });
  assert(series.length === 4 && series[0].name === "November 2025", "series follow the subject's board");
  assert(!(await complete("series", { subject: "physics", series: "" })).length, "no guess before the board is known");
}

async function testErrors() {
  reset(ON);
  const logged = [];
  const { error } = console;
  console.error = (...args) => logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  const broken = Object.assign(new Error("Service unavailable"), { requestBody: { json: { content: "SECRET REPLY" } } });
  const menu = await run("9702");
  assert((await run("9702", {}, { fail: { editReply: broken } })).content.includes("There was an error"), "a failed command says so");
  assert((await choose(menu, optionFor(menu, "June 2026"), { fail: { editReply: broken } })).content.includes("Please try again"), "a failed menu says so");
  console.error = error;
  assert(logged.length === 2 && !logged.join().includes("SECRET REPLY"), "logs leave out what Discord was sent");
}

async function main() {
  const { warn } = console;
  console.warn = () => {};
  require("../systems/commands")(client);
  require("../systems/study")(client);
  for (const test of [
    testLinks, testDocuments, testSubjects, testReading,
    testCambridge, testWithoutExactDocument, testPearson, testAmbiguity, testSeries, testBrokenLinks,
    testRestrictions, testAccess, testAutocomplete, testErrors,
  ]) {
    await test();
  }
  console.warn = warn;
  console.log("verify-study-results: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-study-results failed:", err.message, err.stack.split("\n").find((l) => l.includes("verify-study")));
  process.exit(1);
});
