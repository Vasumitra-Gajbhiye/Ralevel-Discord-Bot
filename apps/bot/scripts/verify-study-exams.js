/**
 * Offline checks for /study exam-timetable through the real dispatcher (systems/commands.js)
 * and component handler (systems/study.js).
 * Uses stubs only: never connects to Mongo, Redis, Discord or the internet.
 */
const {
  STUDENT, MODS,
  assert, choose, client, configure, emit, interact, member, press, reset, setExams, world,
} = require("./helpers/fakeHelpServer");
const { ExamPaper, HelpQuestion, UserPrivacy } = require("@ralevel/db");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { OFFICIAL_LINKS, isUsableOfficialLink } = require("@ralevel/shared/officialLinks");
const {
  lookupTimetable, lookupTimetableChoice, timetableSeriesChoices,
} = require("../utils/timetableFinder");

const ON = { features: { timetable: true } };
// The checked timetables are for March and June 2027, so "now" must stay before March ends.
const NOW = new Date("2027-01-10T12:00:00Z");
const TIMETABLES = OFFICIAL_LINKS.filter((l) => l.feature === "timetable");
const DOCUMENTS = TIMETABLES.filter((l) => l.kind === "document");

const run = (options = {}, props = {}) =>
  interact("command", {
    commandName: "study",
    options: { getSubcommand: () => "exam-timetable", getString: (name) => options[name] ?? null },
    ...props,
  });
const urls = (reply) => reply.controls.map((c) => c.url).filter(Boolean);
const textOf = (reply) => {
  for (const { fields = [] } of reply.embeds) {
    assert(fields.every((f) => f.value && f.value.length <= 1024), "fields fit");
  }
  return JSON.stringify([reply.content, reply.embeds, reply.controls]);
};
const optionFor = (reply, label) => {
  const found = reply.menu?.options.find((o) => o.label === label);
  assert(found, `"${label}" is in the menu: ${JSON.stringify(reply.menu)}`);
  return found.value;
};
const pick = (reply, label, props) => choose(reply, optionFor(reply, label), props);

/** The card for one zone, through every step. */
async function openCard(zone, props, series = "June 2027") {
  const zones = await pick(await run({}, props), series, props);
  const confirm = await pick(zones, zone, props);
  return press(confirm, "Yes, that's my zone", props);
}

/** Change a link for one check. */
async function withLink(id, changes, check) {
  const link = OFFICIAL_LINKS.find((l) => l.id === id);
  const before = { ...link };
  Object.assign(link, changes);
  try {
    await check();
  } finally {
    Object.assign(link, before);
  }
}

/** Run with a fixed clock: the dispatcher and menus read the real one. */
async function at(now, check) {
  const RealDate = Date;
  global.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [now.getTime()]));
    }
    static now() {
      return now.getTime();
    }
  };
  try {
    await check();
  } finally {
    global.Date = RealDate;
  }
}

/* ================= DATA ================= */

function testLinks() {
  assert(TIMETABLES.every(isUsableOfficialLink), "every link passes its checks");
  const june = DOCUMENTS.filter((l) => l.series === "s27");
  assert(june.map((l) => l.zone).sort().join() === "1,2,3,4,5,6,uk", "one timetable per zone, and the UK's own");
  for (const { zone, url, series, status, version } of june) {
    const name = zone === "uk" ? "zone-3-uk" : `zone-${zone}`;
    assert(url.endsWith(`-june-2027-${name}-timetable.pdf`) && series === "s27", `zone ${zone} opens its own file`);
    assert(status === "final" && version, `zone ${zone} says which version was checked`);
  }
  const march = DOCUMENTS.filter((l) => l.series !== "s27");
  assert(march.length === 1 && march[0].series === "m27" && march[0].zone === "4", "March 2027 only has a zone 4 timetable");
}

/* ================= CAMBRIDGE ================= */

async function testCambridge() {
  reset(ON);
  const series = await run();
  assert(series.menu.options.map((o) => o.label).join() === "March 2027,June 2027,A different series", "asks for the series first");
  const zones = await pick(series, "June 2027");
  assert(zones.menu.options.length === 8 && zones.menu.options[0].label === "I don't know my zone", "then for the zone, with a way out");
  assert(!zones.menu.options.some((o) => o.default), "no zone is suggested");
  const confirm = await pick(zones, "Zone 4");
  assert(!urls(confirm).length && confirm.content.includes("June 2027, Zone 4"), "then to confirm it, before any link");

  const card = await press(confirm, "Yes, that's my zone");
  const text = textOf(card);
  assert(card.embeds[0].title === "Cambridge timetable · June 2027 · Zone 4", "shows the series and zone");
  assert(urls(card)[0].endsWith("766282-june-2027-zone-4-timetable.pdf"), "opens that zone's timetable");
  assert(text.includes("**Final** (Version 1, November 2026)") && text.includes("sometimes revised"), "final, but may be revised");
  assert(text.includes("From Cambridge International. Link checked 22 Dec 2026"), "source and check date");
  for (const word of ["**Timetable**", "**Key Time**", "**Your start time**", "**This server's restriction**", "exams officer"]) {
    assert(text.includes(word), `explains ${word}`);
  }
  assert(urls(await openCard("UK centres"))[0].includes("zone-3-uk"), "the UK has its own");
  assert(urls(await openCard("Zone 3"))[0].endsWith("766281-june-2027-zone-3-timetable.pdf"), "which isn't zone 3's");
}

async function testMarch() {
  reset(ON);
  const card = await openCard("Zone 4", {}, "March 2027");
  const text = textOf(card);
  assert(card.embeds[0].title === "Cambridge timetable · March 2027 · Zone 4", "shows the series and zone");
  assert(urls(card)[0].endsWith("/Images/686092-cambridge-final-examination-timetable.pdf"), "opens the March timetable");
  assert(urls(card)[1].endsWith("/march-series/"), "newer versions are on the March page, not the main one");
  assert(text.includes("**Final** (Version 1, July 2026)") && text.includes("Link checked 22 Dec 2026"), "status, version and check date");
  assert(!/\d{1,2} (?:February|March|Feb|Mar)\b/.test(text), "no exam dates");

  for (const zone of ["Zone 1", "Zone 2", "Zone 3", "Zone 5", "Zone 6", "UK centres"]) {
    const reply = await openCard(zone, {}, "March 2027");
    assert(reply.content.includes(`**March 2027, ${zone}.** I don't have a timetable for your zone`), `${zone} isn't covered`);
    assert(reply.content.includes("is for **Zone 4**") && reply.content.includes("Ask your exams officer"), "says what is, and who to ask");
    assert(!reply.embeds.length && !reply.controls.length, "and never opens zone 4's");
  }

  // The file name has no year, so the link must go when the series does.
  const now = new Date("2027-04-01T00:00:00Z");
  const before = lookupTimetableChoice({ value: "m27~4~yes", userId: STUDENT, now: new Date(now - 1) });
  assert(before.embeds.length === 1, "shown until the end of March");
  for (const reply of [
    lookupTimetable({ series: "March 2027", userId: STUDENT, now }),
    ...["m27", "m27~4", "m27~4~yes", "m27~5~yes"].map((value) => lookupTimetableChoice({ value, userId: STUDENT, now })),
  ]) {
    const shown = JSON.stringify(reply);
    assert(reply.content.includes("**March 2027** is over") && !shown.includes("686092"), "then gone, from old menus and buttons too");
    assert(!shown.includes('"m27"'), "and no longer offered");
  }
  for (const reply of [
    lookupTimetable({ userId: STUDENT, now }),
    lookupTimetable({ series: "March 2028", userId: STUDENT, now }),
    lookupTimetableChoice({ value: "m28~4~yes", userId: STUDENT, now }),
  ]) {
    assert(!JSON.stringify(reply).includes("686092"), "and never passed off as another year's");
  }
  assert(timetableSeriesChoices("", now).map((c) => c.value).join() === "s27", "autocomplete drops it");

  configure({ ...ON, withdrawn: ["timetable-cambridge-m27-4"] });
  const withdrawn = await run({ series: "March 2027" });
  assert(withdrawn.content.includes("don't have a checked timetable for **March 2027**"), "staff can withdraw it");
  assert(urls(withdrawn).join().endsWith("/march-series/"), "which leaves the March page");
}

async function testUnknownZone() {
  reset(ON);
  const zones = await pick(await run(), "June 2027");
  const unsure = await press(await pick(zones, "Zone 5"), "I'm not sure");
  for (const reply of [await pick(zones, "I don't know my zone"), unsure]) {
    assert(reply.content.includes("don't guess") && reply.content.includes("Ask your exams officer"), "says how to find out");
    assert(urls(reply).length === 1 && urls(reply)[0].endsWith("/administrative-zone/"), "links only the zone page, no timetable");
    assert(reply.menu, "and lets them carry on afterwards");
  }
  for (const locale of ["en-GB", "zh-CN"]) {
    const reply = await run({}, { locale, guildLocale: locale });
    assert(!/zone \d/i.test(textOf(reply)), "Discord's language never picks a zone");
  }
}

async function testSeries() {
  reset(ON);
  assert((await run({ series: "June 2027" })).content.includes("Which administrative zone"), "a typed series skips the first menu");
  assert((await run({ series: "soon" })).content.includes("couldn't read that series"), "says when it can't read it");
  const other = await pick(await run(), "A different series");
  assert(other.content.includes("don't have a checked timetable") && urls(other)[0].endsWith("/exam-timetables/"), "another series goes to the official page");
  const ask = (series, now) => lookupTimetable({ series, userId: STUDENT, now: new Date(now) }).content;
  assert(ask("Nov 2026", "2026-12-22").includes("**November 2026** is over"), "a finished series");
  assert(ask("March 2027", "2026-12-22").includes("Which administrative zone"), "March 2027 has a timetable");
  assert(ask("Nov 2028", "2026-12-22").includes("may not be out yet"), "an unknown series");
  assert(ask("June 2027", "2027-07-02").includes("is over"), "stops offering a timetable once its exams are over");
  assert(!lookupTimetable({ userId: STUDENT, now: new Date("2027-07-02") }).content.includes("pick a series"), "even if it was the last one");
  const old = lookupTimetableChoice({ value: "s27~4~yes", userId: STUDENT, now: new Date("2027-07-02") });
  assert(old.content.includes("is over") && !old.embeds.length, "old buttons too");
}

async function testStatusAndStaleness() {
  reset(ON);
  const id = "timetable-cambridge-s27-4";
  await withLink(id, { status: "provisional", version: null }, async () => {
    const text = textOf(await openCard("Zone 4"));
    assert(text.includes("**Provisional**") && !text.includes("**Final**"), "a provisional timetable is labelled");
  });
  await withLink(id, { status: null, version: null }, async () => {
    assert(textOf(await openCard("Zone 4")).includes("couldn't confirm whether this one is final"), "unknown isn't called final");
  });
  await withLink(id, { version: "Version 2, February 2027", verifiedOn: "2027-02-09" }, async () => {
    const text = textOf(await openCard("Zone 4"));
    assert(text.includes("Version 2, February 2027") && text.includes("9 Feb 2027"), "a revised timetable shows its version and new check date");
  });
  const card = (now) => JSON.stringify(lookupTimetableChoice({ value: "s27~4~yes", userId: STUDENT, now: new Date(now) }).embeds);
  assert(!card("2027-01-30").includes("⚠️ Link"), "a recent check has no warning");
  assert(card("2027-02-10").includes("⚠️ Link last checked 22 Dec 2026"), "timetables are flagged after 45 days");
  await withLink(id, { url: "https://www.cambridgeinternational.org.evil.example/x.pdf" }, async () => {
    const fallback = await openCard("Zone 4");
    assert(urls(fallback)[0].endsWith("/exam-timetables/"), "a link on another host is never used");
  });
}

async function testWithdrawn() {
  reset(ON);
  const confirm = await pick(await pick(await run(), "June 2027"), "Zone 4");
  configure({ ...ON, withdrawn: ["timetable-cambridge-s27-4"] });
  const card = await press(confirm, "Yes, that's my zone");
  assert(urls(card)[0].endsWith("/exam-timetables/") && textOf(card).includes("Choose **Zone 4**"), "an open button follows a withdrawal");
  assert(!urls(card).some((u) => u.endsWith(".pdf")), "never another zone's timetable");
  configure({ ...ON, withdrawn: TIMETABLES.map((l) => l.id) });
  assert(!urls(await run()).length, "nothing left to link");
  configure({ ...ON, withdrawn: TIMETABLES.filter((l) => l.kind !== "document" || l.zone === "4").map((l) => l.id) });
  assert((await openCard("Zone 4")).content.includes("Staff have withdrawn"), "says so");
}

/* ================= OTHER BOARDS ================= */

async function testOtherBoards() {
  reset(ON);
  const hosts = { pearson: "qualifications.pearson.com", aqa: "www.aqa.org.uk", ocr: "www.ocr.org.uk" };
  for (const [board, host] of Object.entries(hosts)) {
    const card = await run({ board });
    assert(urls(card).length && urls(card).every((u) => new URL(u).hostname === host), `${board} stays on ${host}`);
    assert(!/zone|Key Time/i.test(textOf(card)), `${board} doesn't get Cambridge's rules`);
    assert(!urls(card).some((u) => u.endsWith(".pdf")), "links the board's page, not a document that wasn't matched");
  }
  const other = await run({ board: "other" });
  assert(!urls(other).length && other.content.includes("own website"), "an unsupported board gets no link");
}

/* ================= PRIVACY AND ACCESS ================= */

async function testPrivate() {
  reset({ ...ON, ephemeral: { "study exam-timetable": false } });
  // interact() fails if any new reply is public.
  assert((await run()).isPrivate, "private even when the dashboard says public");
  assert((await run({ board: "aqa" })).isPrivate, "for every board");
  const entry = getCommandCatalog().find((c) => c.name === "study");
  assert(entry.alwaysPrivateSubcommands.includes("exam-timetable"), "the dashboard shows it as locked");
  assert(!entry.alwaysPrivateSubcommands.includes("grade-thresholds") && !entry.alwaysPrivate, "the others can still be changed");
}

async function testNothingStored() {
  reset(ON);
  setExams([]);
  let touched = 0;
  const stop = () => {
    touched += 1;
    throw new Error("nothing should be read or written");
  };
  const originals = [];
  for (const model of [ExamPaper, HelpQuestion, UserPrivacy]) {
    for (const method of ["find", "findOne", "create", "updateOne", "findOneAndUpdate"]) {
      originals.push([model, method, model[method]]);
      model[method] = stop;
    }
  }
  const logged = [];
  const { log, error, warn, info } = console;
  Object.assign(console, { log: (...a) => logged.push(a), error: (...a) => logged.push(a), warn: (...a) => logged.push(a), info: (...a) => logged.push(a) });
  try {
    await openCard("Zone 6");
  } finally {
    Object.assign(console, { log, error, warn, info });
    for (const [model, method, original] of originals) model[method] = original;
  }
  assert(touched === 0, "no database access, exam locks included");
  assert(logged.length === 0, "nothing is logged");
}

async function testAccess() {
  reset(ON);
  const menu = await run();
  const confirm = await pick(await pick(menu, "June 2027"), "Zone 4");
  const complete = async () => {
    let choices;
    await emit("interactionCreate", {
      commandName: "study",
      guild: world.guild,
      member: member(STUDENT),
      isAutocomplete: () => true,
      isStringSelectMenu: () => false,
      isButton: () => false,
      options: { getSubcommand: () => "exam-timetable", getFocused: () => "" },
      respond: async (list) => { choices = list; },
    });
    return choices;
  };
  assert((await complete()).map((c) => c.name).join() === "March 2027,June 2027", "autocomplete");

  configure({ features: { timetable: false } });
  for (const reply of [await run(), await run({ board: "aqa" }), await pick(menu, "June 2027"), await press(confirm, "Yes, that's my zone")]) {
    assert(reply.content.includes("isn't turned on") && !reply.controls.length, "off stops the command, menus and buttons");
  }
  assert(!(await complete()).length, "and autocomplete");

  configure({ ...ON, roles: { "study exam-timetable": ["mods"] } });
  for (const reply of [await run(), await pick(menu, "June 2027"), await press(confirm, "Yes, that's my zone")]) {
    assert(reply.content.includes("do not have permission"), "losing the role stops all of them");
  }
  assert(!(await complete()).length, "and autocomplete");
  assert((await run({}, { roles: [MODS] })).menu, "allowed role");

  configure(ON);
  assert((await press(confirm, "Yes, that's my zone", { user: "200000000000000009" })).content.includes("belongs to someone else"), "someone else's button");
  for (const forged of ["s27~9~yes", "s27~4~maybe", "x", "", "s27~4~yes~more"]) {
    const reply = await choose(menu, forged);
    assert(!reply.embeds.length && reply.menu, `forged "${forged}" starts again`);
  }
}

async function main() {
  const { warn } = console;
  console.warn = () => {};
  require("../systems/commands")(client);
  require("../systems/study")(client);
  await at(NOW, async () => {
    for (const test of [
      testLinks, testCambridge, testMarch, testUnknownZone, testSeries, testStatusAndStaleness, testWithdrawn,
      testOtherBoards, testPrivate, testNothingStored, testAccess,
    ]) {
      await test();
    }
  });
  console.warn = warn;
  console.log("verify-study-exams: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-study-exams failed:", err.message, err.stack.split("\n").find((l) => l.includes("verify-study")));
  process.exit(1);
});
