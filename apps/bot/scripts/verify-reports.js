/**
 * Offline checks for Apps → Report privately, through the real dispatcher
 * (systems/commands.js) and component handler (systems/reports.js).
 * Uses stubs and made-up IDs only — never connects to Mongo, Redis or Discord.
 */
const redisPath = require.resolve("../redis");
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: {} };

const { inspect } = require("node:util");
const { ChannelType, PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const {
  ReportCase,
  DEFAULT_COMMAND_DISCORD_PERMISSIONS,
  DEFAULT_COMMAND_EPHEMERAL,
  DEFAULT_COMMAND_PERMISSIONS,
  REPORT_CATEGORIES,
  REPORT_COOLDOWN_MS,
  applyReportAction,
  buildDefaultStudy,
  fileReport,
  listReportCases,
  normalizeStudyConfig,
} = require("@ralevel/db");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { fakeReportCases } = require("./helpers/fakeReportCases");
const { postNotices } = require("../systems/reportNotices");
const { setGuildConfig } = require("../utils/guildConfigStore");

const GUILD = "400000000000000001";
const OTHER_GUILD = "400000000000000002";
const CHANNEL = "500000000000000001";
const PRIVATE_THREAD = "500000000000000002";
const OTHER_CHANNEL = "500000000000000009";
const MESSAGE = "600000000000000001";
const AUTHOR = "210000000000000001";
const BOT = "220000000000000001";
const ROLE = "100000000000000001";
const reporter = (n) => `20000000000000000${n}`;
const STAFF_CHANNEL = "500000000000000100";
const ADMIN_ROLE = "100000000000000009";
const SECRET_TEXT = "SECRET MESSAGE TEXT";

const NAME = "Report privately";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ================= HARNESS ================= */

let db;
let discord;
const logs = [];

function configure({ enabled = true, roles = {}, ephemeral = {}, status = true, reportChannelId = "" } = {}) {
  setGuildConfig({
    guildId: GUILD,
    roles: [{ key: "helper", roleId: ROLE }, { key: "admin", roleId: ADMIN_ROLE }],
    commandPermissions: roles,
    commandEphemeral: ephemeral,
    modmail: { forumChannelId: "500000000000000777" },
    study: { features: { reports: enabled, status }, reportChannelId },
    examLocking: { subjects: [] },
  });
}

/** A clean database and a server where everyone can see CHANNEL and MESSAGE. */
function reset(options) {
  db = fakeReportCases();
  discord = {
    hiddenFrom: new Set(),
    threadMembers: new Set(),
    messages: new Map([[MESSAGE, AUTHOR]]),
    fetchError: null,
    onFetch: null,
  };
  configure(options);
}

const discordError = (code) => Object.assign(new Error("Discord said no"), { code, name: "DiscordAPIError" });

function makeChannel(id, guildId = GUILD) {
  return {
    id,
    guildId,
    type: id === PRIVATE_THREAD ? ChannelType.PrivateThread : ChannelType.GuildText,
    permissionsFor: (member) =>
      new PermissionsBitField(discord.hiddenFrom.has(member.id) ? 0n : PermissionFlagsBits.ViewChannel),
    members: {
      fetch: async (userId) => {
        if (!discord.threadMembers.has(userId)) throw discordError(10007);
        return { id: userId };
      },
    },
    messages: {
      fetch: async ({ message, force }) => {
        assert(force === true, "the message is fetched again, not read from the cache");
        await discord.onFetch?.();
        if (discord.fetchError) throw discord.fetchError;
        const authorId = discord.messages.get(message);
        if (!authorId) throw discordError(10008);
        return { id: message, content: SECRET_TEXT, attachments: [SECRET_TEXT], author: { id: authorId } };
      },
    },
  };
}

function makeGuild(id = GUILD) {
  const known = new Map([CHANNEL, PRIVATE_THREAD].map((c) => [c, makeChannel(c)]));
  return {
    id,
    channels: {
      cache: known,
      fetch: async (channelId) => {
        if (!known.has(channelId)) throw discordError(10003);
        return known.get(channelId);
      },
    },
  };
}

const listeners = [];
const client = {
  user: { id: BOT },
  on: (event, handler) => event === "interactionCreate" && listeners.push(handler),
};

let nextReply = 1;
/** Send an interaction through every listener, as discord.js does. */
async function dispatch(kind, userId, props = {}) {
  const calls = [];
  const fail = props.fail ?? {};
  const record = (method) => async (payload) => {
    if (fail[method]) throw fail[method];
    calls.push({ method, payload: payload ?? {} });
    if (method.startsWith("defer")) interaction.deferred = true;
    if (method === "reply") interaction.replied = true;
  };
  const roles = new Map((props.roles ?? []).map((id) => [id, { id }]));
  roles.some = (fn) => [...roles.values()].some(fn);
  const interaction = {
    client,
    guild: makeGuild(props.guildId),
    channelId: CHANNEL,
    targetId: MESSAGE,
    user: { id: userId },
    member: { id: userId, roles: { cache: roles } },
    commandName: NAME,
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isContextMenuCommand: () => kind === "command",
    isStringSelectMenu: () => kind === "menu",
    isButton: () => kind === "button",
    isModalSubmit: () => false,
    ...Object.fromEntries(
      ["reply", "deferReply", "deferUpdate", "editReply", "followUp"].map((m) => [m, record(m)]),
    ),
    ...props,
  };
  delete interaction.fail;
  await Promise.all(listeners.map((listener) => listener(interaction)));
  return calls;
}

/** The message a member sees after these calls, checked for privacy and limits. */
function shown(calls, reply) {
  const [first] = calls;
  // A component edits the private reply it is on. Anything new must say it's private.
  assert(
    calls.every(({ method, payload }) => !["reply", "deferReply", "followUp"].includes(method) || payload.ephemeral === true),
    `every new reply is private: ${JSON.stringify(calls)}`,
  );
  assert(["deferReply", "deferUpdate", "reply"].includes(first?.method), "it answers Discord first");
  const last = calls[calls.length - 1];
  if (last.method === "deferUpdate") return null;
  const { content, components = [] } = last.payload;
  assert(content.length <= 600, `short enough for a phone: ${content.length}`);
  const rows = components.map((row) => row.toJSON().components);
  const controls = rows.flat();
  assert(controls.every((c) => c.custom_id.length <= 100), "custom IDs fit");
  assert(!content.includes(SECRET_TEXT), "never shows message text");
  return {
    content,
    replyId: reply ?? `reply-${nextReply++}`,
    options: controls.find((c) => c.options)?.options ?? null,
    menuId: controls.find((c) => c.options)?.custom_id ?? null,
    button: (label) => controls.find((c) => c.label === label)?.custom_id ?? null,
    controls,
  };
}

const open = async (userId, props) => shown(await dispatch("command", userId, props));
const click = async (userId, card, customId, props) =>
  shown(
    await dispatch("button", userId, { customId, message: { id: card.replyId }, ...props }),
    card.replyId,
  );
const pick = async (userId, card, category, props) =>
  shown(
    await dispatch("menu", userId, {
      customId: card.menuId,
      values: [category],
      message: { id: card.replyId },
      ...props,
    }),
    card.replyId,
  );
const preview = async (userId, category = "leak", props) => pick(userId, await open(userId, props), category, props);
const send = (userId, card, props) => click(userId, card, card.button("Send report"), props);

const isReceipt = (card) => card?.content.startsWith("✅ **Report sent");
const aCase = () => db.cases[0];
/** Move a member's reports into the past, so the cooldown is over. */
function passCooldown() {
  for (const c of db.cases) for (const r of c.reporters) r.at = new Date(r.at - REPORT_COOLDOWN_MS - 1000);
}

/* ================= FLOW ================= */

function testRegistration() {
  const entry = getCommandCatalog().find((c) => c.name === NAME);
  assert(entry?.payload.type === 3 && entry.alwaysPrivate, "the catalogue has it as an always-private message action");
  assert(entry.payload.dm_permission === false, "it isn't offered in DMs");
  assert(DEFAULT_COMMAND_PERMISSIONS[NAME]?.length === 0, "anyone may report by default");
  assert(DEFAULT_COMMAND_DISCORD_PERMISSIONS[NAME] === "", "visible to everyone by default");
  assert(DEFAULT_COMMAND_EPHEMERAL[NAME] === true, "private by default");
  assert(buildDefaultStudy().features.reports === false, "the feature is off by default");
}

async function testHappyPath() {
  reset();
  const user = reporter(1);
  const form = await open(user);
  assert(form.options.length === 4 && !form.button("Send report"), "the member chooses a category first");
  assert(form.content.includes(`https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`), "it links the message");

  for (const { id, label } of REPORT_CATEGORIES) {
    const card = await pick(user, form, id);
    assert(card.content.includes(`**${label}**`), `${id} is previewed`);
    assert(card.options.find((o) => o.default)?.value === id, "the choice can still be changed");
  }
  assert(db.writes === 0 && db.cases.length === 0, "nothing is saved before confirming");

  const card = await pick(user, form, "scam");
  const receipt = await send(user, card);
  assert(isReceipt(receipt) && receipt.controls.length === 0, `a receipt with no buttons left: ${receipt?.content}`);
  assert(receipt.content.includes(`<@${BOT}>`), "it says how to reach modmail");

  const saved = aCase();
  assert(saved.reportCount === 1 && saved.categoryCounts.scam === 1, "one report is counted");
  assert(saved.authorId === AUTHOR && saved.status === "open", "the case has the author and is open");
  assert(saved.reporters[0].userId === user && saved.reporters[0].category === "scam", "the reporter is kept for counting");
  const stored = JSON.stringify(saved);
  assert(!stored.includes(SECRET_TEXT), "message text and attachments are never stored");
  const allowed = Object.keys(ReportCase.schema.tree);
  assert(Object.keys(saved).every((k) => allowed.includes(k)), "only fields in the model are written");
}

async function testFiveReporters() {
  reset();
  const users = [1, 2, 3, 4, 5].map(reporter);
  // Everyone confirms at the same moment.
  const cards = await Promise.all(users.map((u, i) => preview(u, i < 2 ? "scam" : "leak")));
  const receipts = await Promise.all(users.map((u, i) => send(u, cards[i])));

  assert(db.cases.length === 1, "five people reporting one message make one case");
  assert(aCase().reportCount === 5 && aCase().reporters.length === 5, "with a count of five");
  assert(aCase().categoryCounts.leak === 3 && aCase().categoryCounts.scam === 2, "and both categories counted");
  assert(receipts.every(isReceipt), "each gets a private receipt");
  assert(new Set(receipts.slice(2).map((r) => r.content)).size === 1, "which is the same for the third and the fifth");
  for (const [i, { content }] of receipts.entries()) {
    assert(!users.some((u) => content.includes(u)), "no receipt names a reporter");
    assert(!/\b(5|five|others?|already)\b/i.test(content), `receipt ${i} doesn't hint at other reports`);
  }

  const again = await open(users[0]);
  assert(again.content.includes("already reported"), "reporting again is refused");
  assert(aCase().reportCount === 5, "and isn't counted");
}

async function testRepeatedClicks() {
  reset();
  const user = reporter(1);
  const card = await preview(user);
  const results = await Promise.all([1, 2, 3, 4].map(() => send(user, card)));
  assert(results.filter(Boolean).length === 1 && isReceipt(results.find(Boolean)), "only one of four clicks answers");
  assert(aCase().reportCount === 1 && aCase().reporters.length === 1, "and one report is saved");
  assert((await send(user, card)) === null, "a late click on a finished report changes nothing");
  assert((await click(user, card, `report:cancel:${user}:${CHANNEL}:${MESSAGE}`)) === null, "a late Cancel can't claim nothing was sent");
  assert(aCase().reportCount === 1, "still one report");

  // Two forms for the same message, sent together.
  reset();
  const [a, b] = [await preview(user), await preview(user)];
  await Promise.all([send(user, a), send(user, b)]);
  assert(aCase().reportCount === 1, "two open forms can't count twice");
}

/** The store itself, without the bot's own double-click guard in front. */
async function testAtomicStore() {
  reset();
  const report = (n, category = "leak") =>
    fileReport({ guildId: GUILD, channelId: CHANNEL, messageId: MESSAGE, authorId: AUTHOR, reporterId: reporter(n), category });
  const results = await Promise.all([1, 1, 1, 2, 2, 3].map((n) => report(n)));
  assert(db.cases.length === 1 && aCase().reportCount === 3, "simultaneous saves count three people once each");
  const count = (r) => results.filter((x) => x === r).length;
  assert(count("created") === 1 && count("joined") === 2 && count("duplicate") === 3, `got ${results}`);

  Object.assign(aCase(), { status: "dismissed", closedAt: new Date(), expiresAt: new Date(), assignee: { id: "s", name: "S" }, revision: 4 });
  assert((await report(1)) === "duplicate" && aCase().status === "dismissed", "the same person can't reopen a closed case");
  const reopened = await Promise.all([report(4), report(5)]);
  assert(reopened.filter((r) => r === "reopened").length === 1, "a new person reopens it, once");
  assert(aCase().status === "open" && aCase().reportCount === 5 && aCase().revision === 5, "with both counted");
  assert(aCase().expiresAt === null && aCase().closedAt === null && aCase().assignee === null, "and it's no longer due for deletion");
  assert(aCase().history.at(-1).action === "reopen", "and the history says so");

  for (const bad of [{ reporterId: "1" }, { messageId: "x" }, { guildId: { $ne: null } }, { category: "constructor" }, { category: "" }]) {
    const error = await fileReport({
      guildId: GUILD, channelId: CHANNEL, messageId: MESSAGE, authorId: AUTHOR, reporterId: reporter(9), category: "leak", ...bad,
    }).catch((e) => e);
    assert(error instanceof TypeError, `${JSON.stringify(bad)} is refused`);
  }
}

async function testCancel() {
  reset();
  const user = reporter(1);
  const early = await open(user);
  assert((await click(user, early, early.button("Cancel"))).content.startsWith("Cancelled"), "cancel before choosing");
  const card = await preview(user);
  const cancelled = await click(user, card, card.button("Cancel"));
  assert(cancelled.content.startsWith("Cancelled") && !cancelled.controls.length, "cancel from the preview");
  assert((await send(user, card)) === null && db.writes === 0, "a cancelled report can't be sent and saves nothing");
  assert(isReceipt(await send(user, await preview(user))), "cancelling doesn't start the cooldown");
}

async function testForgedIds() {
  reset();
  const user = reporter(1);
  const card = await preview(user);
  const other = await send(reporter(2), card);
  assert(other.content.includes("someone else"), "another member's button is refused");
  assert((await pick(reporter(2), card, "leak")).content.includes("someone else"), "and their menu");

  for (const customId of [
    "report:",
    `report:send:${user}:${CHANNEL}:${MESSAGE}`,
    `report:send:bribe:${user}:${CHANNEL}:${MESSAGE}`,
    `report:send:constructor:${user}:${CHANNEL}:${MESSAGE}`,
    `report:send:leak:${user}:${CHANNEL}`,
    `report:send:leak:${user}:${CHANNEL}:1`,
    `report:send:leak:${user}:${CHANNEL}:${MESSAGE}:extra`,
    `report:claim:${user}:${CHANNEL}:${MESSAGE}`,
  ]) {
    assert((await click(user, card, customId)).content.includes("someone else"), `${customId} is refused`);
  }
  const gone = await click(user, { replyId: "f1" }, `report:send:leak:${user}:${OTHER_CHANNEL}:${MESSAGE}`);
  assert(gone.content.includes("isn't there"), "a channel outside this server is refused");
  const missing = await click(user, { replyId: "f2" }, `report:send:leak:${user}:${CHANNEL}:600000000000000999`);
  assert(missing.content.includes("isn't there"), "a made-up message is refused");
  const madeUp = await pick(user, { menuId: `report:pick:${user}:${CHANNEL}:${MESSAGE}`, replyId: "f3" }, "bribe");
  assert(!madeUp.button("Send report"), "a made-up category can't be confirmed");
  const elsewhere = await open(user, { guildId: OTHER_GUILD });
  assert(elsewhere.content.includes("only works inside the server"), "another server is refused");
  assert(db.writes === 0, "none of them saved anything");
}

async function testCooldown() {
  reset();
  const user = reporter(1);
  const second = "600000000000000002";
  const third = "600000000000000003";
  discord.messages.set(second, AUTHOR).set(third, AUTHOR);
  const cards = [];
  for (const targetId of [MESSAGE, second, third]) cards.push(await preview(user, "leak", { targetId }));

  // Two different messages at once: the cooldown has to hold here too.
  await Promise.all([send(user, cards[0]), send(user, cards[1])]);
  assert(db.cases.length === 1, "reports sent together can't skip the cooldown");
  assert((await send(user, cards[2])).content.includes("60 seconds"), "the cooldown is checked on submit");
  assert((await open(user, { targetId: third })).content.includes("60 seconds"), "and when opening");
  assert((await open(user)).content.includes("already reported"), "a repeat says so instead of asking to wait");
  assert(isReceipt(await send(reporter(2), await preview(reporter(2)))), "other members aren't affected");
  passCooldown();
  assert(isReceipt(await send(user, await preview(user, "leak", { targetId: third }))), "it ends after a minute");
}

async function testRechecksOnSubmit() {
  const user = reporter(1);
  const refused = async (setup, expected, change) => {
    reset(setup);
    const props = { roles: [ROLE] };
    const card = await preview(user, "leak", props);
    assert(card.button("Send report"), `${expected}: the preview opens`);
    change();
    const result = await send(user, card, props);
    assert(result.content.includes(expected), `expected "${expected}", got "${result.content}"`);
    assert(result.content.includes(`<@${BOT}>`), `${expected}: points to modmail`);
    assert(db.writes === 0, `${expected}: nothing is saved`);
  };
  await refused({}, "isn't turned on", () => configure({ enabled: false }));
  // Turned off while the bot is asking Discord about the message.
  await refused({}, "isn't turned on", () => (discord.onFetch = () => configure({ enabled: false })));
  await refused({}, "do not have permission", () => configure({ roles: { [NAME]: ["gone"] } }));
  await refused({}, "can't see that channel", () => discord.hiddenFrom.add(user));
  await refused({}, "isn't there", () => discord.messages.clear());
  await refused({}, "can't check that message", () => (discord.fetchError = discordError(50001)));

  reset({ roles: { [NAME]: ["helper"] } });
  const card = await preview(user, "leak", { roles: [ROLE] });
  assert((await send(user, card)).content.includes("do not have permission"), "a lost role is noticed on submit");
  assert(db.writes === 0, "and nothing is saved");
}

async function testOpening() {
  const user = reporter(1);
  reset({ enabled: false });
  const off = await open(user);
  assert(off.content.includes("isn't turned on") && off.content.includes(`<@${BOT}>`), "off by default, with a way to modmail");
  reset();
  assert((await open(AUTHOR)).content.includes("your own message"), "no reports about yourself");
  assert((await open(user, { targetId: "600000000000000998" })).content.includes("isn't there"), "a deleted message");

  assert((await open(user, { channelId: PRIVATE_THREAD })).content.includes("can't see"), "a private thread they aren't in");
  discord.threadMembers.add(user);
  assert((await open(user, { channelId: PRIVATE_THREAD })).options, "a private thread they are in");
}

async function testStorageFailure() {
  reset();
  const user = reporter(1);
  let card = await preview(user);
  db.fail = Object.assign(new Error(`no primary for ${user}`), { name: "MongoServerSelectionError" });
  const failed = await send(user, card);
  assert(failed.content.startsWith("❌") && failed.content.includes("couldn't confirm"), "no receipt when saving fails");
  assert(failed.content.includes(`<@${BOT}>`), "it points to modmail");
  assert(failed.button("Try again") && !failed.button("Cancel"), "it can be tried again");
  assert((await open(user)).content.includes("can't take reports"), "opening says so too");
  db.fail = null;
  assert(isReceipt(await click(user, failed, failed.button("Try again"))), "and works once storage is back");
  assert(aCase().reportCount === 1, "with one report");

  // The save goes through but the answer is lost.
  reset();
  card = await preview(user);
  const { updateOne } = ReportCase;
  ReportCase.updateOne = async (...args) => {
    const result = await updateOne(...args);
    if (result.upsertedCount) throw Object.assign(new Error("socket closed"), { name: "MongoNetworkError" });
    return result;
  };
  const unsure = await send(user, card);
  assert(unsure.content.includes("couldn't confirm"), "a lost answer is never shown as sent");
  const retry = await click(user, unsure, unsure.button("Try again"));
  assert(retry.content.includes("already reported") && aCase().reportCount === 1, "trying again can't count twice");
}

async function testDiscordFailures() {
  reset();
  const user = reporter(1);
  const card = await preview(user);
  const expired = Object.assign(discordError(10062), { requestBody: { json: { custom_id: user } } });
  assert((await dispatch("button", user, {
    customId: card.button("Send report"), message: { id: card.replyId }, fail: { deferUpdate: expired, reply: expired },
  })).length === 0, "an expired click gets no answer");
  assert(db.writes === 0, "and saves nothing");

  await dispatch("command", user, { fail: { deferReply: expired, reply: expired } });
  const lost = await dispatch("button", user, {
    customId: card.button("Send report"), message: { id: card.replyId }, fail: { editReply: expired },
  });
  assert(aCase().reportCount === 1, "the report is saved even if the receipt can't be shown");
  assert(lost.at(-1).method === "followUp" && lost.at(-1).payload.ephemeral === true, "the member is told privately");
  assert(lost.at(-1).payload.content.includes("can't confirm"), "without claiming it failed");
}

async function testAlwaysPrivate() {
  // The dashboard says public: `shown` checks every reply is private.
  reset({ ephemeral: { [NAME]: false } });
  const user = reporter(1);
  assert(isReceipt(await send(user, await preview(user))), "the receipt stays private when the dashboard says public");
  const calls = await dispatch("command", user);
  assert(calls[0].payload.ephemeral === true, "so does the first reply");
  configure({ enabled: false, ephemeral: { [NAME]: false } });
  shown(await dispatch("command", user));
}

/* ================= STAFF ================= */

const moderator = { id: "user_mod", email: "mod@example.com", name: "Mod" };
const STAFF_NOTE = "STAFF NOTE";
const act = (action, revision, now) =>
  applyReportAction({
    guildId: GUILD, caseId: aCase()._id, action, revision, reason: STAFF_NOTE, actor: moderator, now,
  });

/** A staff channel that keeps what is posted in it. */
function staffClient({ everyoneSees = false, missing = false, ready = true } = {}) {
  const sent = [];
  const channel = {
    permissionsFor: () => new PermissionsBitField(everyoneSees ? PermissionFlagsBits.ViewChannel : 0n),
    send: async (payload) => {
      if (channel.fail) throw channel.fail;
      await new Promise((resolve) => setTimeout(resolve, 5));
      sent.push(payload);
    },
  };
  const guild = {
    roles: { everyone: { id: GUILD } },
    channels: {
      fetch: async (id) => {
        if (missing || id !== STAFF_CHANNEL) throw discordError(10003);
        return channel;
      },
    },
  };
  return { sent, channel, isReady: () => ready, guilds: { cache: new Map([[GUILD, guild]]) } };
}

async function testNotices() {
  const report = (n, category = "leak") =>
    fileReport({
      guildId: GUILD, channelId: CHANNEL, messageId: MESSAGE, authorId: AUTHOR, reporterId: reporter(n), category,
    });

  // No channel set: nothing is posted.
  reset();
  await report(1);
  const quiet = staffClient();
  await postNotices(quiet);
  assert(quiet.sent.length === 0, "no channel means no messages");

  configure({ reportChannelId: STAFF_CHANNEL });
  const starting = staffClient({ ready: false });
  await postNotices(starting);
  assert(starting.sent.length === 0 && aCase().notice, "it waits until Discord is ready");
  for (const options of [{ everyoneSees: true }, { missing: true }]) {
    const wrong = staffClient(options);
    await postNotices(wrong);
    assert(wrong.sent.length === 0 && aCase().notice, `never posted when ${JSON.stringify(options)}`);
  }

  // The notice is on the case, so one from before a restart is still posted, once.
  await report(2);
  await report(3, "scam");
  const staff = staffClient();
  await Promise.all([postNotices(staff), postNotices(staff)]);
  await postNotices(staff);
  assert(staff.sent.length === 1, `one message for the case, not one per report: ${staff.sent.length}`);
  const [first] = staff.sent;
  assert(first.content.includes("Suspected leak") && first.content.includes(MESSAGE), "category and message link");
  assert(first.allowedMentions.parse.length === 0 && first.allowedMentions.roles.length === 0, "a new case pings nobody");

  // Escalating works, and pings admins, while members can't send new reports.
  configure({ enabled: false, reportChannelId: STAFF_CHANNEL });
  assert((await open(reporter(4))).content.includes("isn't turned on"), "reporting is off");
  assert((await listReportCases({ guildId: GUILD })).total === 1, "staff still see the case");
  assert((await act("claim", 1)).ok, "and can claim it");
  await postNotices(staff);
  assert(staff.sent.length === 1, "claiming posts nothing");
  assert((await act("escalate", 2)).ok, "and escalate it");

  staff.channel.fail = discordError(50013);
  await postNotices(staff);
  assert(aCase().notice?.kind === "escalated", "a notice that couldn't be posted is kept");
  staff.channel.fail = null;
  // Posted, but the database doesn't answer when it's ticked off.
  db.before = (name) => {
    if (name === "updateOne") throw new Error("storage is down");
  };
  await postNotices(staff);
  db.before = null;
  await postNotices(staff);
  assert(staff.sent.length === 2 && aCase().notice === null, `posted once all the same: ${staff.sent.length}`);
  const escalated = staff.sent[1];
  assert(escalated.content.startsWith(`<@&${ADMIN_ROLE}>`), "escalating pings the admin role");
  assert(String(escalated.allowedMentions.roles) === ADMIN_ROLE && !escalated.allowedMentions.parse.length, "and nobody else");

  assert((await act("resolve", 3)).ok, "and resolve it");
  await postNotices(staff);
  assert(staff.sent.length === 2, "closing posts nothing");
  configure({ reportChannelId: STAFF_CHANNEL });
  await report(5);
  await postNotices(staff);
  assert(staff.sent.length === 3 && staff.sent[2].content.includes("reported again"), "a reopened case is announced");

  for (const { content } of staff.sent) {
    assert(!/2000000000000000\d\d/.test(content) && !content.includes(AUTHOR), "no member is named");
    assert(!content.includes(STAFF_NOTE) && !/\b\d+ reports?\b/.test(content), "no notes or counts");
  }

  // Closed before it was posted, or older than an hour when a channel is chosen.
  reset({ reportChannelId: STAFF_CHANNEL });
  await report(1);
  await act("dismiss", 1);
  const late = staffClient();
  await postNotices(late);
  reset({ reportChannelId: STAFF_CHANNEL });
  await report(1);
  await postNotices(late, new Date(Date.now() + 2 * 60 * 60 * 1000));
  assert(late.sent.length === 0, "closed and old cases aren't announced");
}

/** Staff notes and names stay out of everything a member can see. */
async function testStaffNotesStayPrivate() {
  reset();
  assert(isReceipt(await send(reporter(1), await preview(reporter(1)))), "a case to work on");
  await act("claim", 1);
  await act("resolve", 2);
  const replies = [
    await open(reporter(1)),
    await send(reporter(2), await preview(reporter(2))),
  ];
  for (const { content } of replies) {
    assert(!content.includes(STAFF_NOTE) && !content.includes(moderator.name), "members never see staff notes or names");
    assert(!/resolved|claimed|dismissed/i.test(content), "or what staff decided");
  }
}

function testSettings() {
  const save = (reportChannelId) => normalizeStudyConfig({ ...buildDefaultStudy(), reportChannelId });
  assert(buildDefaultStudy().reportChannelId === "", "no staff channel by default");
  assert(save(STAFF_CHANNEL).study.reportChannelId === STAFF_CHANNEL, "a channel ID is saved");
  assert(save(undefined).study.reportChannelId === "", "older settings without one still save");
  assert(!save("general").ok, "anything else is refused");
}

function testLogs() {
  const all = logs.join("\n");
  assert(all.includes("[reports]"), "failures are logged");
  assert(!/2000000000000000\d\d/.test(all), `reporter IDs never reach the logs: ${all}`);
}

async function testStatusRoute() {
  const { buildStatusMessage } = require("../utils/studyStatus");
  const field = () =>
    buildStatusMessage(
      { state: "unavailable", displayReason: "x", subject: null, checkedAt: new Date() }, client,
    ).embeds[0].toJSON().fields.find((f) => f.name === "Report something").value;
  reset();
  assert(field().includes("Report privately") && field().includes(`<@${BOT}>`), "/study status explains both routes");
  reset({ enabled: false });
  assert(!field().includes("Report privately") && field().includes(`<@${BOT}>`), "only modmail while reporting is off");
}

async function main() {
  const restore = [];
  for (const level of ["log", "warn", "error"]) {
    const original = console[level];
    console[level] = (...args) => {
      logs.push(args.map((a) => inspect(a, { depth: 9 })).join(" "));
    };
    restore.push(() => (console[level] = original));
  }
  try {
    require("../systems/commands.js")(client);
    require("../systems/reports.js")(client);

    testRegistration();
    await testHappyPath();
    await testFiveReporters();
    await testRepeatedClicks();
    await testAtomicStore();
    await testCancel();
    await testForgedIds();
    await testCooldown();
    await testRechecksOnSubmit();
    await testOpening();
    await testAlwaysPrivate();
    await testStatusRoute();
    await testStorageFailure();
    await testDiscordFailures();
    await testNotices();
    await testStaffNotesStayPrivate();
    testSettings();
    testLogs();
  } finally {
    restore.forEach((fn) => fn());
  }
  console.log("verify-reports: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-reports failed:", err.message);
  process.exit(1);
});
