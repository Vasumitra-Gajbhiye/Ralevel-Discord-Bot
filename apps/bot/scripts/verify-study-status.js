/**
 * Offline checks for /study status through the real dispatcher
 * (systems/commands.js) and its subject menu (systems/study.js).
 * Uses stubs only — never connects to Mongo, Redis, Discord or the website.
 */
const path = require("path");

const redisPath = require.resolve("../redis");
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: {} };

// Replace the rule cache before anything reads it.
const ruleSync = require("../systems/ruleSync");
let rules = {};
ruleSync.listRuleIds = () => Object.keys(rules);
ruleSync.getRule = (id) => rules[id] ?? null;

const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const { ExamPaper, DEFAULT_COMMAND_EPHEMERAL, DEFAULT_COMMAND_PERMISSIONS } = require("@ralevel/db");
const { assertCommandLimits } = require("@ralevel/shared/commandLimits");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { loadCommandPayloads } = require("@ralevel/shared/registerGuildCommands");
const { setGuildConfig } = require("../utils/guildConfigStore");
const { clearPaperCache } = require("../utils/studyPolicy");
const { subjectChoices } = require("../utils/studyStatus");

const GUILD = "400000000000000001";
const USER = "200000000000000001";
const BOT = "200000000000000002";
const ROLE = "100000000000000001";
const MODMAIL_FORUM = "300000000000000001";
const PHYSICS_CHANNEL = "500000000000000001";
const SHARED_CHANNEL = "500000000000000002";
const GENERAL_CHANNEL = "500000000000000003";
const SECRETS = ["secret-channel", "Secret Paper 42", "Secret Session", PHYSICS_CHANNEL, SHARED_CHANNEL, "2099"];
const HOUR = 3_600_000;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function subject(id, label, syllabusCodes, channelId, enabled = true) {
  return { id, label, syllabusCodes, channels: [{ id: channelId, label: "#secret-channel" }], enabled };
}

const SUBJECTS = [
  subject("physics", "Physics", ["9702"], PHYSICS_CHANNEL),
  subject("mathematics", "Mathematics", ["9709"], SHARED_CHANNEL),
  subject("further-mathematics", "Further Mathematics", ["9231"], SHARED_CHANNEL),
  subject("latin", "Latin", [], GENERAL_CHANNEL, false),
];

function configure({
  enabled = true,
  roleKeys = [],
  ephemeral = true,
  confirmed = new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10),
  subjects = SUBJECTS,
  displayNames = {},
} = {}) {
  clearPaperCache();
  setGuildConfig({
    guildId: GUILD,
    roles: [{ key: "helper", label: "Helper", roleId: ROLE }],
    commandPermissions: { "study status": roleKeys },
    commandEphemeral: { "study status": ephemeral },
    commandDisplayNames: displayNames,
    modmail: { forumChannelId: MODMAIL_FORUM },
    examLocking: { subjects },
    study: { features: { status: enabled }, scheduleConfirmedUntil: confirmed },
  });
}

function makeGuild(lockedIds = []) {
  const channels = [PHYSICS_CHANNEL, SHARED_CHANNEL, GENERAL_CHANNEL].map((id) => [
    id,
    {
      id,
      name: "secret-channel",
      permissionOverwrites: {
        cache: new Map(
          lockedIds.includes(id)
            ? [[GUILD, { deny: new PermissionsBitField(PermissionFlagsBits.SendMessages) }]]
            : [],
        ),
      },
    },
  ]);
  return { id: GUILD, channels: { cache: new Map(channels) } };
}

let paperQueries = 0;
function stubPapers(papers) {
  clearPaperCache();
  paperQueries = 0;
  ExamPaper.find = () => {
    paperQueries += 1;
    const result = papers instanceof Error ? Promise.reject(papers) : Promise.resolve(papers);
    const chain = { select: () => chain, lean: () => result };
    return chain;
  };
}

function activePaper(channelId, endsInMs = HOUR) {
  return {
    label: "Secret Paper 42",
    session: "Secret Session",
    channelIds: [channelId],
    status: "locked",
    lockAt: new Date(Date.now() - HOUR),
    unlockAt: new Date(Date.now() + endsInMs),
  };
}

function member(...roleIds) {
  const cache = new Map(roleIds.map((id) => [id, { id }]));
  cache.some = (fn) => [...cache.values()].some(fn);
  return { roles: { cache } };
}

const listeners = [];
const client = {
  user: { id: BOT },
  on: (event, handler) => event === "interactionCreate" && listeners.push(handler),
};

/** Send one interaction through every registered listener and record the replies. */
async function dispatch(kind, props) {
  const calls = [];
  const record = (method) => async (payload) => {
    calls.push({ method, payload });
    if (method === "deferReply" || method === "deferUpdate") interaction.deferred = true;
    if (method === "reply") interaction.replied = true;
  };
  const interaction = {
    client,
    guild: makeGuild(props.locked),
    guildId: GUILD,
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

function status(typed, props = {}) {
  return dispatch("command", {
    channel: { id: GENERAL_CHANNEL, isThread: () => false },
    options: { getSubcommand: () => "status", getString: () => typed ?? null },
    ...props,
  });
}

/** Result message as plain JSON, checked for staff-only details. */
function result(calls) {
  const last = calls[calls.length - 1];
  assert(last.method === "editReply", `expected an edited reply, got ${last.method}`);
  const { content, embeds, components } = last.payload;
  const message = {
    content,
    embed: embeds[0]?.toJSON() ?? null,
    components: components.map((row) => row.toJSON()),
  };
  const text = JSON.stringify(message);
  for (const secret of SECRETS) assert(!text.includes(secret), `"${secret}" leaked: ${text}`);
  return message;
}

const autocomplete = (query, props = {}) =>
  dispatch("autocomplete", {
    options: { getSubcommand: () => "status", getFocused: () => query },
    ...props,
  });

const pick = (subjectId, props = {}) =>
  dispatch("menu", { customId: `study:status:${USER}:0`, values: [subjectId], ...props });

// ---------------------------------------------------------------------------

function testRegistration() {
  const entries = loadCommandPayloads(path.join(__dirname, "..", "commands"));
  const counts = assertCommandLimits(entries.map((e) => e.payload));
  assert(counts.chatInput === 100 && counts.message === 3, `100 slash + 3 message commands, got ${JSON.stringify(counts)}`);
  const names = entries.map((e) => e.name);
  assert(new Set(names).size === names.length, "no duplicate command names");

  const study = entries.find((e) => e.name === "study");
  const saved = getCommandCatalog().find((c) => c.name === "study");
  assert(
    JSON.stringify(saved?.payload) === JSON.stringify(study.payload),
    "catalogue matches the command (run export-command-catalog)",
  );
  assert(saved.subcommandSettings.includes("study status"), "settings are stored per subcommand");
  assert(DEFAULT_COMMAND_EPHEMERAL["study status"] === true, "private by default");
  assert(DEFAULT_COMMAND_PERMISSIONS["study status"].length === 0, "open to everyone by default");
}

async function testStates() {
  configure();
  stubPapers([activePaper(PHYSICS_CHANNEL)]);
  const restricted = result(await status("physics"));
  assert(restricted.embed.title === "🔴 Restricted right now · Physics", `restricted title: ${restricted.embed.title}`);
  const checked = restricted.embed.fields.find((f) => f.name === "Last checked").value;
  const seconds = Number(checked.match(/^<t:(\d+):f> \(<t:\1:R>\)$/)?.[1]);
  assert(Math.abs(seconds - Date.now() / 1000) < 5, `last check time is now: ${checked}`);
  assert(!/exam (is|started|ends)|until <t:/i.test(JSON.stringify(restricted)), "no exam timing");

  stubPapers([]);
  const clear = result(await status("9702"));
  assert(clear.embed.title.includes("No restriction recorded"), "unrestricted");
  assert(clear.embed.description.includes("any time zone"), "an all-clear still warns about other zones");

  configure({ confirmed: "" });
  const unknown = result(await status("physics"));
  assert(unknown.embed.title.includes("Can't confirm"), "unconfirmed schedule");
  assert(unknown.embed.description.includes("treat it as restricted"), "unknown is not an all-clear");

  configure();
  stubPapers(new Error("mongo down"));
  const originalError = console.error;
  console.error = () => {};
  try {
    assert(result(await status("physics")).embed.title.includes("Can't confirm"), "failed read");
  } finally {
    console.error = originalError;
  }
}

async function testOverlap() {
  configure();
  stubPapers([{ ...activePaper(PHYSICS_CHANNEL), status: "unlocked", unlockAt: new Date() }, activePaper(PHYSICS_CHANNEL)]);
  assert(result(await status("physics")).embed.title.includes("Restricted"), "still restricted while a second paper runs");
  stubPapers([]);
  assert(result(await status("physics", { locked: [PHYSICS_CHANNEL] })).embed.title.includes("Restricted"), "manual lock");
}

/** Without a subject it lists what is locked, whichever channel it's used in. */
async function testOverview() {
  configure();
  stubPapers([]);
  const clear = result(await status(null));
  assert(clear.embed.title === "Nothing is locked right now", `all clear: ${clear.embed.title}`);
  assert(clear.embed.description.includes("any time zone"), "an all-clear still warns about other zones");
  assert(!clear.components.some((row) => row.components.some((c) => c.options)), "no subject is asked for");

  stubPapers([activePaper(PHYSICS_CHANNEL)]);
  for (const channel of [{ id: PHYSICS_CHANNEL, isThread: () => false }, { id: GENERAL_CHANNEL, isThread: () => false }, null]) {
    const locked = result(await status(null, { channel }));
    assert(locked.embed.title === "Locked right now", "says something is locked");
    assert(locked.embed.description.startsWith("🔴 **Physics**\n"), `names only what is locked: ${locked.embed.description}`);
    assert(locked.embed.description.includes("🟢 No restriction is recorded for the other subjects"), "and that the rest is clear");
  }
  assert(paperQueries === 1, "one read covers every subject");
  assert(!/exam (is|started|ends)|until <t:/i.test(JSON.stringify(result(await status(null)))), "no exam timing");

  configure({ confirmed: "" });
  const unsure = result(await status(null)).embed;
  assert(unsure.title === "Locked right now" && unsure.description.includes("🟡 I can't confirm **Further Mathematics**, **Mathematics**"), "names what it can't confirm");
  assert(!unsure.description.includes("🟢"), "without an all-clear");
  stubPapers([]);
  const unknown = result(await status(null)).embed;
  assert(unknown.title.startsWith("Can't confirm") && unknown.description.includes("treat them all as restricted"), "unknown is not an all-clear");

  configure({
    subjects: Array.from({ length: 100 }, (_, i) => subject(`s-${i}`, `${i} ${"x".repeat(95)}`, [], PHYSICS_CHANNEL)),
  });
  stubPapers([activePaper(PHYSICS_CHANNEL)]);
  const many = result(await status(null)).embed.description;
  assert(many.length <= 4096 && many.includes("and 85 more"), "100 locked subjects fit");
}

async function testInvalidInput() {
  configure();
  stubPapers([]);
  const unknown = result(await status("@everyone <@1>"));
  assert(unknown.content.includes("can't confirm"), "an unknown subject can't be confirmed");
  assert(!unknown.content.includes("@everyone"), "input isn't echoed");
  assert(unknown.components.length === 1, "and offers a choice");

  configure({ subjects: [] });
  const none = result(await status(null));
  assert(none.content.includes("No subjects are set up") && none.components.length === 0, "no subjects configured");

  configure({
    subjects: Array.from({ length: 100 }, (_, i) => subject(`s-${i}`, `Subject ${String(i).padStart(3, "0")}`, [], GENERAL_CHANNEL)),
  });
  const all = result(await status("latin"));
  const menus = all.components.map((row) => row.components[0]);
  assert(menus.length === 4 && menus.every((m) => m.options.length === 25), "100 subjects fit in 4 menus of 25");
  assert(new Set(menus.map((m) => m.custom_id)).size === 4, "menu IDs are unique");
  assert(menus[1].placeholder === "Subject 025 – Subject 049", `menus are labelled: ${menus[1].placeholder}`);
}

async function testAccessAndVisibility() {
  stubPapers([]);
  configure({ roleKeys: ["helper"] });
  const denied = await status("physics");
  assert(denied.length === 1 && denied[0].payload.ephemeral && denied[0].payload.content.includes("permission"), "role gate");
  assert((await autocomplete("phy"))[0].payload.length === 0, "autocomplete follows the role gate");
  assert((await pick("physics"))[0].payload.content.includes("permission"), "a lost role stops the menu");
  assert(paperQueries === 0, "denied requests don't query papers");

  const helper = { member: member(ROLE) };
  assert(result(await status("physics", helper)).embed, "allowed role");
  assert((await autocomplete("phy", helper))[0].payload.length === 1, "autocomplete for an allowed role");
  assert(result(await pick("physics", helper)).embed, "menu for an allowed role");

  for (const ephemeral of [true, false]) {
    configure({ ephemeral });
    const [defer] = await status("physics");
    assert(defer.method === "deferReply" && defer.payload.ephemeral === ephemeral, `dashboard visibility: ephemeral=${ephemeral}`);
  }

  configure({ displayNames: { study: "learn" } });
  assert(result(await status("physics", { commandName: "learn" })).embed, "works when renamed in the dashboard");
}

async function testDisabled() {
  configure({ enabled: false });
  stubPapers([activePaper(PHYSICS_CHANNEL)]);
  const off = result(await status("physics"));
  assert(off.content.includes("isn't turned on") && !off.embed, "disabled message");
  assert(off.content.includes(ruleSync.REGULATIONS_URL), "with the rules link");
  assert((await autocomplete(""))[0].payload.length === 0, "no autocomplete when disabled");
  const menu = result(await pick("physics"));
  assert(menu.content.includes("isn't turned on") && menu.components.length === 0, "an old menu stops working when disabled");
  assert(paperQueries === 0, "disabled requests don't query papers");
}

async function testAutocomplete() {
  configure();
  const names = async (query) => (await autocomplete(query))[0].payload.map((c) => c.name).join("; ");
  assert((await names("")) === "Further Mathematics (9231); Mathematics (9709); Physics (9702)", "all enabled subjects, sorted");
  assert((await names("MATH")).startsWith("Mathematics (9709); Further"), "prefix matches first");
  assert((await names("9702")) === "Physics (9702)", "by syllabus code");
  assert((await names("latin")) === "", "disabled subjects aren't offered");

  configure({
    subjects: Array.from({ length: 60 }, (_, i) => subject(`s-${i}`, "x".repeat(100), ["9709"], GENERAL_CHANNEL)),
  });
  const choices = subjectChoices("");
  assert(choices.length === 25 && choices.every((c) => c.name.length <= 100), "within Discord's autocomplete limits");
}

async function testMenu() {
  configure();
  stubPapers([]);
  const calls = await pick("physics");
  assert(calls[0].method === "deferUpdate", "the menu message is updated in place");
  assert(result(calls).embed.title.includes("No restriction recorded"), "menu result");

  stubPapers([activePaper(PHYSICS_CHANNEL)]);
  assert(result(await pick("physics")).embed.title.includes("Restricted"), "restrictions are checked again on selection");
  assert(result(await pick("removed-subject")).embed.title === "🟡 Can't confirm right now", "a subject removed since");

  const stranger = await pick("physics", { user: { id: "200000000000000009" } });
  assert(stranger.length === 1 && stranger[0].payload.ephemeral && stranger[0].payload.content.includes("someone else"), "only the member who ran it");
  assert((await pick("physics", { customId: "other:menu" })).length === 0, "other menus are ignored");

  const originalError = console.error;
  console.error = () => {};
  try {
    const failed = await pick("physics", { editReply: async () => { throw new Error("discord down"); } });
    const last = failed[failed.length - 1];
    assert(last.method === "followUp" && last.payload.ephemeral, "a failure is reported privately");
  } finally {
    console.error = originalError;
  }
}

async function testRuleAndModmail() {
  configure();
  stubPapers([]);
  const field = async (name) => result(await status("physics")).embed.fields.find((f) => f.name === name).value;
  assert((await field("Server rule")).includes(ruleSync.REGULATIONS_URL), "falls back to the rules page");

  rules = {
    "1.1": { id: "1.1", title: "Paper Sharing", body: "Other." },
    "1.9": { id: "1.9", title: "Examination Assistance", body: "r".repeat(3000) },
  };
  try {
    const rule = await field("Server rule");
    assert(rule.startsWith("**1.9 Examination Assistance**") && rule.length < 1024, "finds the rule by title, whatever its number");
  } finally {
    rules = {};
  }

  const link = result(await status("physics")).components[0].components[0];
  assert(link.url === ruleSync.REGULATIONS_URL, "links the full rules");
  assert((await field("Questions?")).includes(`<@${BOT}>`), "points to modmail");
}

async function main() {
  const originalFind = ExamPaper.find;
  console.warn = () => {};
  require("../systems/commands")(client);
  require("../systems/study")(client);
  try {
    testRegistration();
    await testStates();
    await testOverlap();
    await testOverview();
    await testInvalidInput();
    await testAccessAndVisibility();
    await testDisabled();
    await testAutocomplete();
    await testMenu();
    await testRuleAndModmail();
  } finally {
    ExamPaper.find = originalFind;
  }
  console.log("verify-study-status: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-study-status failed:", err.message);
  process.exit(1);
});
