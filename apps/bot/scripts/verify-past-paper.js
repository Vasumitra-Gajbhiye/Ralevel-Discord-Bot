/**
 * Offline checks for /past-paper: the Best Exam Help addresses, then the command
 * through the real dispatcher (systems/commands.js) and its menu (systems/study.js).
 * Uses stubs only — never connects to Mongo, Redis, Discord or the internet.
 *
 * `--live` looks for one paper of every subject on the real site instead.
 */
const {
  PHYSICS,
  SHARED,
  STUDENT,
  assert,
  choose,
  client,
  configure,
  emit,
  interact,
  member,
  reset,
  setExams,
  world,
} = require("./helpers/fakeHelpServer");
const { DEFAULT_COMMAND_EPHEMERAL, DEFAULT_COMMAND_PERMISSIONS } = require("@ralevel/db");
const {
  PAPER_SUBJECTS,
  getPaperSubject,
  paperUrl,
  parseSittingPage,
  sittingUrl,
} = require("@ralevel/shared/bestExamHelp");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { clearSittingCache } = require("../utils/pastPapers");

const SITE = "https://bestexamhelp.com/exam";
const physics = getPaperSubject("9702");
const realFetch = global.fetch;

let requests = [];
/** What the site answers: { "9702/2024/summer": html }, or an Error. `gone` PDFs are missing. */
function stubSite(pages, gone = []) {
  clearSittingCache();
  requests = [];
  global.fetch = async (url, { method } = {}) => {
    if (pages instanceof Error) throw pages;
    if (method === "HEAD") return { status: gone.some((file) => url.endsWith(file)) ? 404 : 200 };
    requests.push(url);
    const key = url.match(/(\d{4}\/\d{4}\/\w+)\.php$/)[1];
    const html = pages[key];
    return { ok: Boolean(html), status: html ? 200 : 404, text: async () => html };
  };
}
const page = (...names) => names.map((n) => `<a href="${n}.php">Paper</a>`).join("\n");
const SUMMER = page(
  "9702-s24-qp-21", "9702-s24-qp-22", "9702-s24-qp-42", "9702-s24-ms-21", "9702-s24-ms-42",
  "9702-s24-in-42", "9702-s24-er", "9702-s24-gt", "9702-s24-ci-31",
);
const PAGES = {
  "9702/2024/summer": SUMMER,
  "0625/2023/winter": page("0625-w23-qp-42", "0625-w23-ms-42"),
};

function setUp(config = {}) {
  reset({ features: {}, ...config });
  setExams([]);
  stubSite(PAGES);
}

const run = ({ subject = "9702", year = 2024, series = "s", paper = null } = {}, props = {}) =>
  interact("command", {
    commandName: "past-paper",
    mayBePublic: true,
    options: {
      getString: (name) => ({ subject, series, paper })[name] ?? null,
      getInteger: () => year,
    },
    ...props,
  });
const links = (reply) => Object.fromEntries(reply.controls.filter((c) => c.url).map((c) => [c.label, c.url]));
const menus = (reply) => reply.controls.filter((c) => c.options);

/* ================= ADDRESSES ================= */

function testAddresses() {
  assert(new Set(PAPER_SUBJECTS.map((s) => s.code)).size === PAPER_SUBJECTS.length, "codes are unique");
  for (const s of PAPER_SUBJECTS) {
    assert(/^\d{4}$/.test(s.code) && s.name && s.folder.startsWith(`${SITE}/cambridge-`), `${s.code} is complete`);
  }
  // Opened by hand on 2026-12-24.
  const at = (code, series, year, type, component) => paperUrl(getPaperSubject(code), { series, year, type, component });
  assert(at("9702", "s", 2024, "qp", "21") === `${SITE}/cambridge-international-a-level/physics-9702/2024/9702_s24_qp_21.pdf`, "A Level");
  assert(at("0625", "s", 2023, "ms", "42") === `${SITE}/cambridge-igcse/physics-0625/2023/0625_s23_ms_42.pdf`, "IGCSE");
  assert(at("0972", "s", 2023, "qp", "42") === `${SITE}/cambridge-igcse-9-1/physics-0972/2023/0972_s23_qp_42.pdf`, "IGCSE 9-1");
  assert(sittingUrl(physics, "m", 2024).endsWith("/physics-9702/2024/march.php"), "a sitting's page");

  const papers = parseSittingPage(SUMMER, physics, "s", 2024);
  assert(papers.map((p) => `${p.component}:${p.types}`).join(" ") === "21:qp,ms 22:qp 42:qp,ms,in", "reads the papers on it");
  assert(!parseSittingPage(SUMMER, physics, "s", 2023).length, "not another year's");
}

/* ================= COMMAND ================= */

async function testCard() {
  setUp();
  const card = await run({ paper: "21" });
  const [embed] = card.embeds;
  assert(embed.title === "Physics 9702/21, May/June 2024", `title: ${embed.title}`);
  assert(embed.footer.text.includes("isn't run by r/alevel or Cambridge"), "names whose files they are");
  const found = links(card);
  assert(found["Question paper"].endsWith("9702_s24_qp_21.pdf") && found["Mark scheme"].endsWith("9702_s24_ms_21.pdf"), "both files");
  assert(found["All files"].endsWith("/2024/summer.php") && !found.Insert, "and nothing that isn't there");
  assert(links(await run({ paper: "42" })).Insert.endsWith("9702_s24_in_42.pdf"), "an insert when there is one");
  const half = await run({ paper: "22" });
  assert(half.embeds[0].description.includes("doesn't have the mark scheme") && !links(half)["Mark scheme"], "a missing mark scheme");
  assert(requests.length === 1, "a sitting is read once");

  for (const paper of ["p42", "Paper 42", "9702/42", "4"]) {
    assert((await run({ paper })).embeds[0]?.title.includes("9702/42"), `"${paper}" is read`);
  }
  assert((await run({ subject: "physics", paper: "21" })).embeds[0].title.includes("9702"), "a plain name is the A Level");
  assert((await run({ subject: "0625", year: 2023, series: "w", paper: "42" })).embeds[0].title.startsWith("Physics 0625/42"), "IGCSE");
}

async function testMenu() {
  setUp();
  const list = await run();
  const { menu } = list;
  assert(menu.options.map((o) => o.label).join() === "Paper 21,Paper 22,Paper 42", "no paper lists them all");
  assert(menus(await run({ paper: "2" }))[0].options.length === 2, "a paper lists its variants");
  assert((await choose(list, list.menu.options[0].value)).embeds[0].title.includes("9702/21"), "a choice opens the paper");
  const wrong = await run({ paper: "99" });
  assert(wrong.content.includes("There is no Paper 99") && menus(wrong)[0].options.length === 3, "a wrong number offers the real ones");

  const many = Array.from({ length: 60 }, (_, i) => `9702-s24-qp-${i + 11}`);
  stubSite({ "9702/2024/summer": page(...many) });
  const all = menus(await run());
  assert(all.map((m) => m.options.length).join() === "25,25,10", "more than 25 papers use more menus");
  assert(new Set(all.map((m) => m.custom_id)).size === 3, "with their own IDs");

  const stranger = await choose(list, list.menu.options[0].value, { user: "200000000000000099" });
  assert(stranger.content.includes("someone else"), "only for the member who ran it");
  for (const value of ["", "9702", "9999:s:2024:21", "9702:x:2024:21", "9702:s:../..:21", "9702:s:2024:../x"]) {
    const forged = await choose(list, value);
    assert(!forged.embeds.length && !Object.keys(links(forged)).length, `forged "${value}" gets no link`);
  }
}

async function testNotFound() {
  setUp();
  assert((await run({ subject: "alchemy" })).content.includes("don't know that subject"), "unknown subject");
  assert((await run({ subject: "9999" })).content.includes("don't know that subject"), "unknown code");
  assert((await run({ paper: "twenty" })).content.includes("couldn't read that paper"), "unreadable paper");
  assert(requests.length === 0, "none of which reach the site");
  assert((await run({ year: 2015, series: "m" })).content.includes("has nothing for"), "a sitting that isn't there");
  const next = new Date().getUTCFullYear() + 1;
  requests = [];
  const early = await run({ year: next, paper: "21" });
  assert(early.content.includes("isn't over") && !Object.keys(links(early)).length, "an unreleased paper gets no link");
  assert(requests.length === 0, "and isn't looked for");

  stubSite(PAGES, ["9702_s24_ms_21.pdf", "9702_s24_qp_22.pdf"]);
  const partial = await run({ paper: "21" });
  assert(!links(partial)["Mark scheme"] && partial.embeds[0].description.includes("doesn't have the mark scheme"), "a listed file that isn't there gets no link");
  assert((await run({ paper: "22" })).content.includes("its files are missing"), "nor does a paper with none");

  stubSite(new Error("timed out"));
  const guess = await run({ paper: "21" });
  assert(guess.embeds[0].description.includes("couldn't check these links") && links(guess)["Question paper"], "says when links weren't checked");
  const down = await run();
  assert(down.content.includes("isn't answering") && down.content.includes("summer.php"), "without a paper it links the page");
  stubSite(PAGES);
  assert(!(await run({ paper: "21" })).embeds[0].description.includes("couldn't check"), "a failure isn't remembered");
}

async function testRestrictions() {
  setUp();
  const list = await run();
  setExams([PHYSICS]);
  for (const options of [{ paper: "21" }, {}, { subject: "0625", year: 2023, series: "w", paper: "42" }]) {
    const blocked = await run(options);
    assert(blocked.content.startsWith("🔴") && !blocked.embeds.length && !blocked.controls.length, "hidden while Physics is locked");
  }
  assert((await choose(list, list.menu.options[0].value)).content.startsWith("🔴"), "old menus too");
  assert((await run({ subject: "9084" })).content.startsWith("🟡"), "an A Level the server hasn't set up can't be confirmed");
  setExams([SHARED]);
  assert((await run({ subject: "0580", year: 2023, paper: "11" })).content.startsWith("🔴"), "IGCSE Maths follows A Level Maths, whatever it's called here");
  stubSite({ "0460/2023/summer": page("0460-s23-qp-11", "0460-s23-ms-11") });
  assert((await run({ subject: "0460", year: 2023, paper: "11" })).embeds.length, "an IGCSE the server doesn't have still works");
}

async function testAccess() {
  setUp();
  assert((await run({ paper: "21" })).isPrivate === false, "everyone sees the answer");
  configure({ ephemeral: { "past-paper": true } });
  assert((await run({ paper: "21" })).isPrivate, "unless the dashboard says otherwise");
  assert(DEFAULT_COMMAND_EPHEMERAL["past-paper"] === false && DEFAULT_COMMAND_PERMISSIONS["past-paper"].length === 0, "defaults");
  assert(getCommandCatalog().some((c) => c.name === "past-paper"), "in the catalogue (run export-command-catalog)");

  let choices;
  const suggest = async (query) => {
    await emit("interactionCreate", {
      commandName: "past-paper",
      guild: world.guild,
      member: member(STUDENT),
      isAutocomplete: () => true,
      isStringSelectMenu: () => false,
      isButton: () => false,
      options: { getFocused: () => query },
      respond: async (value) => { choices = value; },
    });
    return choices.map((c) => c.value).join();
  };
  assert((await suggest("physics")) === "9702,0625,0972", `A Level first: ${await suggest("physics")}`);
  assert((await suggest("igcse 0580")) === "0580" && (await suggest("")).split(",").length === 25, "by code, at most 25");

  configure({ roles: { "past-paper": ["mods"] } });
  assert((await run()).content.includes("permission") && (await suggest("physics")) === "", "role gate");
  configure({ resources: false });
  assert((await run()).content.includes("aren't turned on") && (await suggest("physics")) === "", "switched off");
}

/** One question paper of every subject, from the first sitting that has one. */
async function checkSite() {
  global.fetch = realFetch;
  const broken = [];
  const check = async (subject) => {
    // Some are only sat in one series, and older syllabuses stopped before 2023.
    for (const year of [2023, 2021, 2017, 2014]) {
      for (const series of ["s", "w"]) {
        const response = await fetch(sittingUrl(subject, series, year));
        if (!response.ok) continue;
        const paper = parseSittingPage(await response.text(), subject, series, year).pop();
        if (!paper) continue;
        const url = paperUrl(subject, { series, year, type: paper.types[0], component: paper.component });
        const file = await fetch(url, { method: "HEAD" });
        if (file.headers.get("content-type")?.includes("pdf")) return;
      }
    }
    broken.push(subject.folder);
  };
  const queue = [...PAPER_SUBJECTS];
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) await check(queue.shift());
  }));
  console.log(broken.length ? `no papers found:\n${broken.join("\n")}` : `every subject has papers (${PAPER_SUBJECTS.length})`);
  process.exit(broken.length ? 1 : 0);
}

async function main() {
  if (process.argv.includes("--live")) return checkSite();
  console.warn = () => {};
  require("../systems/commands")(client);
  require("../systems/study")(client);
  testAddresses();
  for (const test of [testCard, testMenu, testNotFound, testRestrictions, testAccess]) await test();
  console.log("verify-past-paper: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-past-paper failed:", err.message, err.stack?.split("\n")[2] ?? "");
  process.exit(1);
});
