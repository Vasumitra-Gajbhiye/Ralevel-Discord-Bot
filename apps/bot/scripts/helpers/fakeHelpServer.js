/**
 * A pretend Discord server and database for the help queue and /study tests. Interactions
 * go through the real dispatcher and component handlers. Made-up IDs only.
 */
const redisPath = require.resolve("../../redis");
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: {} };

const { ChannelType, PermissionsBitField } = require("discord.js");
const {
  CommunityAnswer,
  Counter,
  ExamPaper,
  HelpQuestion,
  HelpStat,
  HelperRole,
  ResourceStat,
  TopicGap,
} = require("@ralevel/db");
const { fakeCollection } = require("./fakeCollection");
const { setGuildConfig } = require("../../utils/guildConfigStore");
const { clearAnswerCache } = require("../../utils/publishedAnswers");
const { clearPaperCache } = require("../../utils/studyPolicy");

const HOUR = 3_600_000;
const GUILD = "400000000000000001";
const BOT = "220000000000000001";
const PHYSICS = "500000000000000001";
const SHARED = "500000000000000002";
const PLAIN = "500000000000000003";
const CHEMISTRY = "500000000000000004";
const HELPERS = "100000000000000001";
const MODS = "100000000000000002";
const STUDENT = "200000000000000001";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const discordError = (code) =>
  Object.assign(new Error(`Discord error ${code}`), { code, name: "DiscordAPIError" });

/* ================= STATE ================= */

const world = {};

function configure({
  enabled = true,
  resources = true,
  answers = false,
  // Other study features to turn on, e.g. { results: true }
  features = {},
  withdrawn = [],
  channels = [PHYSICS, SHARED],
  roles = {},
  ephemeral = {},
  subjects,
  staff = ["mods"],
  confirmedUntil = new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10),
} = {}) {
  const subject = (id, label, syllabusCodes, ...ids) => ({
    id,
    label,
    syllabusCodes,
    channels: ids.map((channelId) => ({ id: channelId, label: "" })),
    enabled: true,
  });
  clearPaperCache();
  setGuildConfig({
    guildId: GUILD,
    roles: [
      { key: "helpers", label: "Helpers", roleId: HELPERS },
      { key: "mods", label: "Mods", roleId: MODS },
    ],
    commandPermissions: roles,
    commandEphemeral: ephemeral,
    helper: { pingDelayMs: 1 },
    examLocking: {
      subjects: subjects ?? [
        subject("physics", "Physics", ["9702"], PHYSICS),
        subject("maths", "Maths", ["9709"], SHARED),
        subject("further-maths", "Further Maths", ["9231"], SHARED),
        subject("chemistry", "Chemistry", ["9701"], CHEMISTRY),
      ],
    },
    study: {
      features: { helpQueue: enabled, resources, answers, ...features },
      withdrawnResources: withdrawn,
      scheduleConfirmedUntil: confirmedUntil,
      helpChannelIds: channels,
      helpStaffRoleKeys: staff,
    },
  });
}

/** Subjects with an exam on these channels, or an Error to make the read fail. */
function setExams(channelIds) {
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

/** Everything the bot asks Discord for goes through here, so tests can break it. */
async function call(operation, thread) {
  await new Promise(setImmediate);
  world.calls.push(operation);
  await world.onCall?.(operation, thread);
}

function permissionsFor(channelId, subject) {
  const id = subject.id;
  const roleIds = subject.roles ? [...subject.roles.cache.keys()] : [];
  const denied = [id, ...roleIds].flatMap((who) => world.denied[`${channelId}:${who}`] ?? []);
  // Administrators would pass every check.
  return new PermissionsBitField(PermissionsBitField.All).remove("Administrator", ...denied);
}

function makeThread(parent, name) {
  const thread = {
    id: `7${String(world.nextId++).padStart(17, "0")}`,
    name,
    parentId: parent.id,
    ownerId: BOT,
    guild: parent.guild,
    type: ChannelType.PublicThread,
    archived: false,
    locked: false,
    sent: [],
    isThread: () => true,
    permissionsFor: (subject) => permissionsFor(parent.id, subject),
    messages: {
      fetch: async (options) => {
        const { message: one, after, limit = 50 } =
          typeof options === "string" ? { message: options } : options;
        await call("messages.fetch", thread);
        if (one) {
          const found = thread.sent.find((m) => m.id === one);
          if (!found) throw discordError(10008);
          return found;
        }
        const later = thread.sent.filter((m) => !after || BigInt(m.id) > BigInt(after));
        // Newest first, as Discord returns them
        return new Map(later.slice(0, limit).reverse().map((m) => [m.id, m]));
      },
    },
    send: async (payload) => {
      await call("send", thread);
      return addMessage(thread, { author: { id: BOT, bot: true }, ...payload });
    },
    edit: async (changes) => {
      await call("thread.edit", thread);
      assert(!thread.archived || changes.archived === false, "archived threads can't be changed");
      return Object.assign(thread, changes);
    },
    delete: async () => {
      await call("thread.delete", thread);
      world.threads.delete(thread.id);
    },
  };
  world.threads.set(thread.id, thread);
  return thread;
}

/** Put a message in a thread. `at` sets its age, as real message IDs do. */
function addMessage(thread, { author, embeds = [], at = new Date(), ...fields }) {
  const id = String((BigInt(at.getTime() - 1_420_070_400_000) << 22n) + BigInt(world.nextId++));
  const message = {
    id,
    channelId: thread.id,
    channel: thread,
    guild: thread.guild,
    guildId: thread.guild.id,
    author,
    system: false,
    createdAt: at,
    createdTimestamp: at.getTime(),
    components: [],
    // Kept from when it was sent: edits don't notify anyone
    pingedRoles: fields.allowedMentions?.roles ?? [],
    ...fields,
    embeds: embeds.map((e) => (e.toJSON ? e.toJSON() : e)),
    edit: async (payload) => {
      await call("message.edit", thread);
      assert(!thread.archived, "archived threads can't be edited");
      const { embeds: changed, ...rest } = payload;
      Object.assign(message, rest);
      if (changed) message.embeds = changed.map((e) => (e.toJSON ? e.toJSON() : e));
      return message;
    },
  };
  thread.sent.push(message);
  return message;
}

function makeGuild() {
  const guild = { id: GUILD };
  const channel = (id, type = ChannelType.GuildText) => {
    const made = {
      id,
      type,
      guild,
      isThread: () => false,
      permissionsFor: (subject) => permissionsFor(id, subject),
      permissionOverwrites: { cache: new Map() },
      sent: [],
      send: async (payload) => made.sent.push(payload),
      threads: {
        create: async ({ name }) => {
          await call("threads.create");
          const thread = makeThread(made, name);
          // Discord made the thread, but the answer got lost.
          if (world.loseThreadReply) throw new Error("socket hang up");
          return thread;
        },
        fetchActive: async () => {
          await call("threads.fetchActive");
          const own = [...world.threads].filter(([, t]) => t.parentId === id && !t.archived);
          return { threads: new Map(own) };
        },
      },
    };
    return made;
  };
  const cache = new Map([PHYSICS, SHARED, PLAIN, CHEMISTRY].map((id) => [id, channel(id)]));
  guild.channels = {
    cache,
    fetch: async (id) => {
      const found = cache.get(id) ?? world.threads.get(id);
      if (!found) throw discordError(10003);
      return found;
    },
  };
  guild.roles = { cache: new Map([HELPERS, MODS].map((id) => [id, { id }])) };
  guild.members = { me: { id: BOT } };
  return guild;
}

/** A working server with an empty database. */
function reset(options) {
  Object.assign(world, {
    nextId: 1,
    calls: [],
    threads: new Map(),
    // `${channelId}:${userOrRoleId}` -> permission names
    denied: {},
    // (operation, thread) => void, may throw
    onCall: null,
    loseThreadReply: false,
    mappings: new Map([PHYSICS, SHARED, PLAIN].map((id) => [id, HELPERS])),
    questions: fakeCollection(HelpQuestion, { unique: [["questionNo"], ["previewId"]] }),
    stats: fakeCollection(HelpStat, { unique: [["guildId", "month", "subjectId"]] }),
    answers: fakeCollection(CommunityAnswer, { unique: [["answerNo"], ["previewId"]] }),
    gaps: fakeCollection(TopicGap, { unique: [["guildId", "month", "topicId"]] }),
  });
  clearAnswerCache();
  fakeCollection(Counter);
  fakeCollection(ResourceStat);
  world.guild = makeGuild();
  HelperRole.findOne = async ({ channelId }) => {
    if (world.questions.fail) throw world.questions.fail;
    const roleId = world.mappings.get(channelId);
    return roleId ? { channelId, roleId } : null;
  };
  HelperRole.find = () => ({
    lean: async () => [...world.mappings].map(([channelId, roleId]) => ({ channelId, roleId })),
  });
  configure(options);
  setExams([]);
}

/* ================= INTERACTIONS ================= */

const listeners = {};
const client = {
  user: { id: BOT },
  isReady: () => true,
  guilds: { cache: { get: (id) => (id === GUILD ? world.guild : undefined) } },
  channels: { fetch: (id) => world.guild.channels.fetch(id) },
  on: (event, handler) => (listeners[event] ??= []).push(handler),
  // Discord's own events, by their gateway names
  ws: { on: (event, handler) => (listeners[event] ??= []).push(handler) },
};
const emit = (event, ...args) => Promise.all((listeners[event] ?? []).map((fn) => fn(...args)));

const member = (userId, roleIds = []) => {
  const cache = new Map(roleIds.map((id) => [id, { id }]));
  cache.some = (fn) => [...cache.values()].some(fn);
  return { id: userId, roles: { cache } };
};

let nextReply = 1;

/**
 * Send an interaction and return what the member sees: a private message, a form,
 * or null when nothing changed.
 * @param {"command" | "context" | "button" | "menu" | "modal"} kind
 * @param {boolean} [props.mayBePublic]  for commands whose visibility is a dashboard setting
 */
async function interact(kind, { user = STUDENT, roles = [], on = null, fail = {}, mayBePublic = false, ...props }) {
  const calls = [];
  const record = (method) => async (payload) => {
    if (fail[method]) throw fail[method];
    calls.push({ method, payload: payload ?? {} });
    if (method.startsWith("defer")) interaction.deferred = true;
    if (["reply", "update", "showModal"].includes(method)) interaction.replied = true;
    return { awaitMessageComponent: props.wait };
  };
  const interaction = {
    client,
    guild: world.guild,
    channel: world.guild.channels.cache.get(PHYSICS),
    user: { id: user },
    member: member(user, roles),
    message: on && { id: on.id, embeds: on.embeds, components: on.components },
    isAutocomplete: () => false,
    isChatInputCommand: () => kind === "command",
    isContextMenuCommand: () => kind === "context",
    isStringSelectMenu: () => kind === "menu",
    isButton: () => kind === "button",
    isModalSubmit: () => kind === "modal",
    isFromMessage: () => Boolean(on),
    ...Object.fromEntries(
      ["reply", "deferReply", "deferUpdate", "editReply", "followUp", "update", "showModal", "deleteReply"].map(
        (method) => [method, record(method)],
      ),
    ),
    ...props,
  };
  await emit("interactionCreate", interaction);

  assert(
    mayBePublic || calls.every(({ method, payload }) => !["reply", "deferReply", "followUp"].includes(method) || payload.ephemeral === true),
    `every new reply is private: ${JSON.stringify(calls)}`,
  );
  const last = calls[calls.length - 1];
  if (!last || last.method === "deferUpdate") return null;
  if (last.method === "showModal") {
    const form = last.payload.toJSON();
    const inputs = form.components.flatMap((r) => r.components);
    return { form: form.custom_id, title: form.title, inputs, on };
  }
  return { ...view(last.payload, on?.id), isPrivate: calls[0].payload.ephemeral === true };
}

/** A message as the member sees it, checked against Discord's limits. */
function view(payload, id) {
  const { content = "", embeds = [], components = [], allowedMentions } = payload;
  assert(content.length <= 2000, "content fits");
  const controls = components.flatMap((r) => (r.toJSON?.() ?? r).components);
  assert(controls.every((c) => !c.custom_id || c.custom_id.length <= 100), "custom IDs fit");
  return {
    id: id ?? `80000000000000${String(nextReply++).padStart(4, "0")}`,
    content,
    embeds: embeds.map((e) => e.toJSON?.() ?? e),
    components,
    allowedMentions,
    controls,
    menu: controls.find((c) => c.options) ?? null,
    button: (label) => controls.find((c) => c.label === label)?.custom_id ?? null,
  };
}

const press = (on, label, props) => {
  const customId = on.button(label);
  assert(customId, `there is a "${label}" button in: ${on.content}`);
  return interact("button", { on, customId, ...props });
};
const choose = (on, value, props) =>
  interact("menu", { on, customId: on.menu.custom_id, values: [value], ...props });
const submit = (form, values, props) =>
  interact("modal", {
    // A form opened from a message belongs to it; one from a command doesn't.
    on: form.on ?? null,
    customId: form.form,
    fields: { getTextInputValue: (key) => values[key] ?? "" },
    ...props,
  });

module.exports = {
  HOUR,
  GUILD,
  BOT,
  PHYSICS,
  SHARED,
  PLAIN,
  CHEMISTRY,
  HELPERS,
  MODS,
  STUDENT,
  assert,
  discordError,
  world,
  client,
  emit,
  configure,
  reset,
  setExams,
  addMessage,
  member,
  interact,
  view,
  press,
  choose,
  submit,
};
