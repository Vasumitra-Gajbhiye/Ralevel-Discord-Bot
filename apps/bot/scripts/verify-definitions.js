const redisPath = require.resolve("../redis");
require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: {} };

const {
  Counter,
  Definition,
  DefinitionRequest,
  ExamPaper,
  buildDefaultStudy,
  deleteDefinitionCredits,
  normalizeTermKey,
  normalizeDefinitionExtras,
  normalizeDefinitionsConfig,
} = require("@ralevel/db");
const definitions = require("../utils/definitions");
const actions = require("../utils/definitionActions");
const definitionsSystem = require("../systems/definitions");
const { setGuildConfig, tryGetGuildConfig } = require("../utils/guildConfigStore");
const { clearPaperCache } = require("../utils/studyPolicy");
const { fakeCollection } = require("./helpers/fakeCollection");

const ROLE = {
  admin: "100000000000000001",
  hlpHead: "100000000000000002",
  physicsHelper: "100000000000000003",
  chemHelper: "100000000000000004",
};
const USER = {
  helper: "200000000000000001",
  otherHelper: "200000000000000002",
  member: "200000000000000003",
  head: "200000000000000004",
};
const REVIEW_CHANNEL = "300000000000000001";
const LOG_CHANNEL = "300000000000000002";

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

/** Mongoose-style query stub: awaitable directly or via chained helpers. */
function query(value) {
  const q = {
    lean: () => q,
    select: () => q,
    sort: () => q,
    limit: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

async function withStubs(stubs, fn) {
  const originals = [];
  for (const [target, key, value] of stubs) {
    originals.push([target, key, target[key]]);
    target[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [target, key, value] of originals.reverse()) target[key] = value;
  }
}

function testConfig() {
  return {
    roles: [
      { key: "admin", label: "Admin", roleId: ROLE.admin },
      { key: "hlpHead", label: "Helper Head", roleId: ROLE.hlpHead },
      { key: "physicsHelper", label: "Physics Helper", roleId: ROLE.physicsHelper },
      { key: "chemHelper", label: "Chemistry Helper", roleId: ROLE.chemHelper },
    ],
    features: { definitions: true },
    definitions: {
      subjects: [
        { id: "physics", label: "Physics", helperRoleKeys: ["physicsHelper"], enabled: true },
        { id: "chemistry", label: "Chemistry", helperRoleKeys: ["chemHelper"], enabled: true },
        { id: "latin", label: "Latin", helperRoleKeys: [], enabled: false },
      ],
      boards: [
        { id: "caie", label: "Cambridge (CAIE)", enabled: true },
        { id: "edexcel", label: "Edexcel", enabled: true },
      ],
      reviewChannelId: REVIEW_CHANNEL,
      logChannelId: LOG_CHANNEL,
      approverRoleKeys: ["admin", "hlpHead"],
      pingRoleKeys: ["hlpHead"],
      maxPendingPerUser: 2,
    },
  };
}

function member(...roleIds) {
  return { roles: roleIds };
}

function physicsDef(overrides = {}) {
  return {
    definitionId: 7,
    subjectId: "physics",
    boardId: "",
    term: "Specific heat capacity",
    termKey: "specific heat capacity",
    definition: "Energy per unit mass per kelvin.",
    chapter: "Thermal physics",
    topic: "",
    authorId: USER.helper,
    authorTag: "helper",
    contributors: [],
    revision: 3,
    views: 0,
    ...overrides,
  };
}

function makeChannel(channelId) {
  const sent = [];
  return {
    id: channelId,
    sent,
    isTextBased: () => true,
    send: async (payload) => {
      sent.push(payload);
      return { id: `msg-${sent.length}` };
    },
  };
}

function makeClient(channels) {
  const listeners = [];
  const dms = [];
  return {
    listeners,
    dms,
    on: (event, handler) => listeners.push({ event, handler }),
    channels: {
      fetch: async (channelId) => {
        if (channels[channelId]) return channels[channelId];
        throw new Error("Unknown Channel");
      },
    },
    users: {
      fetch: async (userId) => ({
        id: userId,
        send: async (payload) => dms.push({ userId, payload }),
      }),
    },
  };
}

function makeModalInteraction({ client, customId, userId, roles, fields }) {
  const replies = [];
  return {
    replies,
    client,
    customId,
    user: { id: userId, tag: `user-${userId.slice(-2)}` },
    member: member(...roles),
    replied: false,
    deferred: false,
    isStringSelectMenu: () => false,
    isButton: () => false,
    isModalSubmit: () => true,
    fields: {
      getTextInputValue: (id) => {
        if (!(id in fields)) throw new Error(`missing field ${id}`);
        return fields[id];
      },
    },
    async deferReply() {
      this.deferred = true;
    },
    async editReply(payload) {
      replies.push(payload);
    },
    async reply(payload) {
      this.replied = true;
      replies.push(payload);
    },
    async followUp(payload) {
      replies.push(payload);
    },
  };
}

// ---------------------------------------------------------------------------

function testNormalisationAndConfig() {
  assert(
    normalizeTermKey("  Specific   HEAT\tcapacity ") === "specific heat capacity",
    "termKey lowercases and collapses whitespace",
  );

  const tooLong = definitions.cleanContent({
    term: "x".repeat(101),
    definition: "ok",
  });
  assert(!tooLong.ok, "terms over 100 characters are rejected");

  const tidy = definitions.cleanContent({
    term: "  Moment  ",
    definition: "Force ×\r\n\r\n\r\n\r\nperpendicular distance  ",
    chapter: null,
  });
  assert(tidy.ok && tidy.content.term === "Moment", "term is trimmed");
  assert(
    tidy.content.definition === "Force ×\n\nperpendicular distance",
    "definition newlines are normalised",
  );

  const cfg = normalizeDefinitionsConfig({
    subjects: [{ label: "Further Maths" }, { id: "further-maths", label: "Dup" }],
    approverRoleKeys: ["admin"],
  });
  assert(!cfg.ok, "duplicate subject IDs are rejected");

  const ok = normalizeDefinitionsConfig({
    subjects: [{ label: "Further Maths", helperRoleKeys: ["a", "a", ""] }],
    boards: [{ id: "caie", label: "CAIE", enabled: false }],
    approverRoleKeys: ["admin"],
    maxPendingPerUser: 3,
  });
  assert(ok.ok, "valid config passes");
  assert(ok.definitions.subjects[0].id === "further-maths", "IDs are slugified from names");
  assert(
    ok.definitions.subjects[0].helperRoleKeys.length === 1,
    "helper role keys are de-duplicated",
  );
  assert(ok.definitions.boards[0].enabled === false, "disabled boards stay disabled");
}

function testPermissions() {
  const def = physicsDef();
  const helper = member(ROLE.physicsHelper);
  const chemHelper = member(ROLE.chemHelper);
  const head = member(ROLE.hlpHead);
  const regular = member();

  assert(definitions.canAddDirectly(helper, "physics"), "physics helper adds physics directly");
  assert(!definitions.canAddDirectly(chemHelper, "physics"), "chemistry helper can't add physics directly");
  assert(definitions.canAddDirectly(head, "chemistry"), "helper head adds anything directly");
  assert(!definitions.canAddDirectly(regular, "physics"), "members go through review");

  assert(
    definitions.canModifyDirectly(helper, USER.helper, def),
    "helper edits their own definition directly",
  );
  assert(
    !definitions.canModifyDirectly(member(ROLE.physicsHelper), USER.otherHelper, def),
    "helper can't directly edit another helper's definition",
  );
  assert(
    definitions.canModifyDirectly(head, USER.head, def),
    "approvers edit any definition directly",
  );
  assert(
    !definitions.canModifyDirectly(regular, USER.helper, def),
    "authors who lost the helper role go through review",
  );
  assert(definitions.isApprover({ roles: { cache: new Map([[ROLE.admin, {}]]) } }), "GuildMember role cache works");
}

function testRefsAndChoices() {
  assert(definitions.parseDefinitionRef("id:42").definitionId === 42, "autocomplete refs parse");
  assert(definitions.parseDefinitionRef("velocity").text === "velocity", "typed text is kept");

  const subjects = definitions.subjectChoices("");
  assert(
    subjects.length === 2 && !subjects.some((c) => c.value === "latin"),
    "disabled subjects are hidden from /definition add",
  );
  assert(
    definitions.subjectChoices("", { enabledOnly: false }).length === 3,
    "/define can still filter by a disabled subject",
  );
  assert(definitions.subjectChoices("chem")[0].value === "chemistry", "subject search matches labels");

  const choice = definitions.definitionChoice(physicsDef({ boardId: "caie" }));
  assert(choice.value === "id:7", "choice value points at the definition ID");
  assert(choice.name === "Specific heat capacity · Physics · Cambridge (CAIE)", "choice shows subject and board");
}

async function testSearchRanking() {
  const docs = [
    { definitionId: 1, term: "Heat of fusion", termKey: "latent heat of fusion x", subjectId: "physics", boardId: "" },
    { definitionId: 2, term: "Heat", termKey: "heat", subjectId: "physics", boardId: "" },
    { definitionId: 3, term: "Heating", termKey: "heating effect", subjectId: "physics", boardId: "" },
    { definitionId: 4, term: "Wheat", termKey: "wheat", subjectId: "biology", boardId: "" },
    { definitionId: 5, term: "Specific heat", termKey: "specific heat", subjectId: "physics", boardId: "" },
  ];
  let seenFilter;
  await withStubs(
    [[Definition, "find", (filter) => ((seenFilter = filter), query(docs))]],
    async () => {
      const results = await definitions.searchDefinitions("Heat", {
        subjectId: "physics",
        boardId: "caie",
      });
      assert(
        results.map((d) => d.definitionId).join(",") === "2,3,1,5,4",
        `results rank exact → prefix → word → anywhere, got ${results.map((d) => d.definitionId)}`,
      );
      assert(seenFilter.subjectId === "physics", "known subject filters the search");
      assert(
        JSON.stringify(seenFilter.boardId) === JSON.stringify({ $in: ["caie", ""] }),
        "board filter includes all-board definitions",
      );

      await definitions.searchDefinitions("x", { subjectId: "not-a-subject" });
      assert(!("subjectId" in seenFilter), "unknown subject text is ignored");

      await definitions.searchDefinitions("a.b(c");
      assert(seenFilter.termKey.$regex === "a\\.b\\(c", "regex characters are escaped");
    },
  );
}

function testEmbeds() {
  const def = physicsDef({
    contributors: [
      { userId: USER.helper, userTag: "helper" },
      { userId: USER.member, userTag: "member" },
      { userId: USER.head, userTag: "head" },
    ],
  });
  const credits = definitions.formatCredits(def);
  assert(credits.startsWith(`Added by <@${USER.helper}>`), "author is credited first");
  assert(
    credits.includes(`Improved by <@${USER.member}>, <@${USER.head}>`),
    "improvers are credited",
  );
  assert(
    (credits.match(new RegExp(USER.helper, "g")) || []).length === 1,
    "author is not repeated as an improver",
  );

  const review = definitions
    .buildReviewEmbed({
      requestId: 9,
      type: "edit",
      status: "pending",
      definitionId: 7,
      subjectId: "physics",
      boardId: "",
      requesterId: USER.member,
      original: { term: "Moment", definition: "old", chapter: "Forces", topic: "" },
      proposed: { term: "Moment", definition: "new", chapter: "Turning effects", topic: "" },
      note: "Used the mark-scheme wording",
    })
    .toJSON();
  const names = review.fields.map((f) => f.name);
  assert(!names.includes("Term"), "unchanged fields are not shown as changes");
  assert(names.includes("Chapter"), "changed chapter is shown");
  assert(
    names.includes("Current definition") && names.includes("Suggested definition"),
    "definition change shows before and after",
  );
  assert(names.includes("What changed"), "requester note is shown");

  const row = definitions.buildReviewRow({ requestId: 9, type: "delete" }).toJSON();
  assert(
    row.components.map((c) => c.custom_id).join(",") ===
      "definition:approve:9,definition:reject:9",
    "deletion requests have no Edit & approve button",
  );

  const modal = definitions.buildEditModal(physicsDef()).toJSON();
  assert(modal.custom_id === "definition:edit-modal:7:3", "edit modal carries the revision");
  assert(modal.components.length === 5, "edit modal has 4 content fields and a note");
}

async function testApproveEditCreditsRequester() {
  const request = {
    requestId: 11,
    type: "edit",
    status: "approved",
    definitionId: 7,
    baseRevision: 3,
    subjectId: "physics",
    boardId: "",
    requesterId: USER.member,
    requesterTag: "member",
    proposed: { term: "Specific heat capacity", definition: "Better.", chapter: "", topic: "" },
  };
  let appliedUpdate;
  await withStubs(
    [
      [DefinitionRequest, "findOneAndUpdate", (filter) => query(filter.status === "pending" ? request : { ...request })],
      [Definition, "findOne", () => query(physicsDef())],
      [
        Definition,
        "findOneAndUpdate",
        (filter, update) => {
          appliedUpdate = { filter, update };
          return query({ ...physicsDef(), definition: "Better.", revision: 4 });
        },
      ],
    ],
    async () => {
      const result = await actions.approveRequest(11, { id: USER.head, tag: "head" });
      assert(result.ok, "approval succeeds");
      assert(appliedUpdate.filter.revision === 3, "update is guarded by the current revision");
      assert(
        appliedUpdate.update.$push.contributors.userId === USER.member,
        "the requester is credited as an improver",
      );
      assert(appliedUpdate.update.$inc.revision === 1, "revision is bumped");
      assert(appliedUpdate.update.$set.lastEditedById === USER.member, "requester recorded as editor");
    },
  );
}

async function testApproveStaleEditIsReleased() {
  const updates = [];
  await withStubs(
    [
      [
        DefinitionRequest,
        "findOneAndUpdate",
        () =>
          query({
            requestId: 12,
            type: "edit",
            definitionId: 7,
            baseRevision: 2,
            requesterId: USER.member,
            proposed: { term: "x", definition: "y" },
          }),
      ],
      [DefinitionRequest, "updateOne", async (filter, update) => updates.push(update)],
      [Definition, "findOne", () => query(physicsDef({ revision: 3 }))],
      [Definition, "findOneAndUpdate", () => { throw new Error("must not write a stale edit"); }],
    ],
    async () => {
      const result = await actions.approveRequest(12, { id: USER.head, tag: "head" });
      assert(!result.ok && result.message.includes("changed after"), "stale edits are refused");
      assert(updates[0].$set.status === "pending", "request goes back to pending");
    },
  );
}

async function testApproveEditOfDeletedDefinitionCloses() {
  let closed;
  await withStubs(
    [
      [
        DefinitionRequest,
        "findOneAndUpdate",
        (filter, update) => {
          if (filter.status === "pending") {
            return query({ requestId: 13, type: "edit", definitionId: 99, baseRevision: 1, requesterId: USER.member, proposed: {} });
          }
          closed = update.$set;
          return query({ requestId: 13, type: "edit", status: "rejected", ...update.$set });
        },
      ],
      [Definition, "findOne", () => query(null)],
    ],
    async () => {
      const result = await actions.approveRequest(13, { id: USER.head, tag: "head" });
      assert(result.ok && result.request.status === "rejected", "request is closed as rejected");
      assert(closed.rejectReason.includes("no longer exists"), "reason explains the definition is gone");
    },
  );
}

async function testApproveCreateDuplicateIsReleased() {
  const updates = [];
  await withStubs(
    [
      [
        DefinitionRequest,
        "findOneAndUpdate",
        () =>
          query({
            requestId: 14,
            type: "create",
            subjectId: "physics",
            boardId: "",
            requesterId: USER.member,
            requesterTag: "member",
            proposed: { term: "Heat", definition: "Energy transfer." },
          }),
      ],
      [DefinitionRequest, "updateOne", async (filter, update) => updates.push(update)],
      [Counter, "findOneAndUpdate", async () => ({ seq: 50 })],
      [
        Definition,
        "create",
        async () => {
          const err = new Error("E11000 duplicate key");
          err.code = 11000;
          throw err;
        },
      ],
    ],
    async () => {
      const result = await actions.approveRequest(14, { id: USER.head, tag: "head" });
      assert(!result.ok && result.message.includes("already uses that term"), "duplicate create is refused");
      assert(updates[0].$set.status === "pending", "request goes back to pending");
    },
  );
}

async function testAlreadyHandledRequest() {
  await withStubs(
    [[DefinitionRequest, "findOneAndUpdate", () => query(null)]],
    async () => {
      const approve = await actions.approveRequest(15, { id: USER.head, tag: "head" });
      const reject = await actions.rejectRequest(15, { id: USER.head, tag: "head" }, "no");
      assert(!approve.ok && !reject.ok, "a second reviewer can't handle the same request");
    },
  );
}

async function runEditModal({ userId, roles, definition, fields }) {
  const review = makeChannel(REVIEW_CHANNEL);
  const log = makeChannel(LOG_CHANNEL);
  const client = makeClient({ [REVIEW_CHANNEL]: review, [LOG_CHANNEL]: log });
  definitionsSystem(client);
  const handler = client.listeners[0].handler;

  const interaction = makeModalInteraction({
    client,
    customId: `definition:edit-modal:${definition.definitionId}:${definition.revision}`,
    userId,
    roles,
    fields: { note: "", chapter: "", topic: "", ...fields },
  });

  const writes = { edits: [], requests: [] };
  await withStubs(
    [
      [Definition, "findOne", (filter) => query(filter.definitionId ? definition : null)],
      [
        Definition,
        "findOneAndUpdate",
        (filter, update) => {
          writes.edits.push(update);
          return query({ ...definition, ...update.$set, revision: definition.revision + 1 });
        },
      ],
      [DefinitionRequest, "findOne", () => query(null)],
      [DefinitionRequest, "countDocuments", async () => 0],
      [
        DefinitionRequest,
        "create",
        async (doc) => {
          writes.requests.push(doc);
          return { ...doc, _id: "req", toObject: () => ({ ...doc }) };
        },
      ],
      [DefinitionRequest, "updateOne", async () => ({})],
      [Counter, "findOneAndUpdate", async () => ({ seq: 21 })],
    ],
    () => handler(interaction),
  );

  return { interaction, review, log, writes };
}

async function testHelperEditsOwnDefinitionDirectly() {
  const { interaction, review, log, writes } = await runEditModal({
    userId: USER.helper,
    roles: [ROLE.physicsHelper],
    definition: physicsDef(),
    fields: { term: "Specific heat capacity", definition: "Improved text.", chapter: "Thermal physics" },
  });
  assert(writes.edits.length === 1 && writes.requests.length === 0, "own definition is edited directly");
  assert(!writes.edits[0].$push, "the author is not added as an improver");
  assert(log.sent.length === 1 && review.sent.length === 0, "direct edit is logged, not reviewed");
  assert(interaction.replies[0].content.includes("updated"), "helper sees confirmation");
}

async function testHelperEditOfOthersGoesToReview() {
  const { interaction, review, writes } = await runEditModal({
    userId: USER.otherHelper,
    roles: [ROLE.physicsHelper],
    definition: physicsDef(),
    fields: { term: "Specific heat capacity", definition: "Their version.", chapter: "Thermal physics" },
  });
  assert(writes.edits.length === 0, "another helper's definition is not edited directly");
  assert(writes.requests[0].type === "edit", "an edit request is created");
  assert(writes.requests[0].baseRevision === 3, "request records the revision it was based on");
  assert(review.sent.length === 1, "request is posted for review");
  assert(
    review.sent[0].content === `<@&${ROLE.hlpHead}>` &&
      review.sent[0].allowedMentions.roles[0] === ROLE.hlpHead,
    "Helper Head is pinged",
  );
  assert(String(interaction.replies[0]).includes("request **#21**"), "requester gets the request number");
}

async function testUnchangedEditIsIgnored() {
  const def = physicsDef();
  const { interaction, writes, review } = await runEditModal({
    userId: USER.member,
    roles: [],
    definition: def,
    fields: { term: def.term, definition: def.definition, chapter: def.chapter },
  });
  assert(writes.requests.length === 0 && review.sent.length === 0, "no request for an unchanged form");
  assert(String(interaction.replies[0]).includes("Nothing changed"), "user is told nothing changed");
}

// ---------------------------------------------------------------------------
// "Definition cards" study feature, through the real dispatcher
// ---------------------------------------------------------------------------

const GUILD = "400000000000000001";
const EXAM_CHANNELS = {
  physics: "500000000000000001",
  chemistry: "500000000000000002",
  biology: "500000000000000003",
};

function def(definitionId, subjectId, term, overrides = {}) {
  return physicsDef({
    definitionId,
    subjectId,
    term,
    termKey: normalizeTermKey(term),
    definition: `${term} in ${subjectId}.`,
    chapter: "",
    authorId: USER.otherHelper,
    revision: 1,
    ...overrides,
  });
}

const HALF_LIFE = [
  def(1, "physics", "Half-life", { views: 5, chapter: "Radioactivity" }),
  def(2, "chemistry", "Half-life", { views: 3, chapter: "Kinetics" }),
];
const EXTRAS = {
  example: "80 Bq falls to 40 Bq after one half-life.",
  confusedTerm: "Decay constant",
  confusedNote: "The probability of decay per unit time.",
  resourceId: "9702-flashcards-23",
  forRevision: 1,
  reviewedBy: "reviewer@example.test",
  reviewedAt: new Date(),
};

function cardsConfig({
  on = true,
  resources = true,
  withdrawn = [],
  roles = {},
  disabledExamSubject = null,
} = {}) {
  const config = testConfig();
  config.definitions.subjects.push({ id: "botany", label: "Botany", enabled: true });
  clearPaperCache();
  setGuildConfig({
    ...config,
    guildId: GUILD,
    commandPermissions: roles,
    examLocking: {
      subjects: Object.entries(EXAM_CHANNELS).map(([id, channelId]) => ({
        // Matched by name when the IDs differ.
        id: id === "chemistry" ? "chem-9701" : id,
        label: id[0].toUpperCase() + id.slice(1),
        syllabusCodes: { physics: ["9702"], chemistry: ["9701"] }[id] ?? [],
        channels: [{ id: channelId }],
        enabled: id !== disabledExamSubject,
      })),
    },
    study: {
      features: { definitions: on, resources },
      scheduleConfirmedUntil: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
      withdrawnResources: withdrawn,
    },
  });
}

/** Just enough of Mongo's matching for the filters definitions use. */
function matches(doc, filter) {
  return Object.entries(filter).every(([key, want]) => {
    const value = doc[key];
    if (want === null || typeof want !== "object") return value === want;
    if (want.$in) return want.$in.includes(value);
    if (want.$regex) return new RegExp(want.$regex).test(value);
    if ("$ne" in want) return value !== want.$ne;
    throw new Error(`unsupported filter ${JSON.stringify(want)}`);
  });
}

async function withDefinitions(docs, { restricted = [] } = {}, fn) {
  clearPaperCache();
  const views = [];
  const byViews = (list) => [...list].sort((a, b) => b.views - a.views);
  const papers = restricted.map((id) => ({
    channelIds: [EXAM_CHANNELS[id]],
    status: "locked",
    lockAt: new Date(0),
    unlockAt: new Date(Date.now() + 3_600_000),
  }));
  await withStubs(
    [
      [ExamPaper, "find", () => query(papers)],
      [Definition, "find", (filter) => query(byViews(docs.filter((d) => matches(d, filter))))],
      [Definition, "findOne", (filter) => query(docs.find((d) => matches(d, filter)) ?? null)],
      [
        Definition,
        "distinct",
        async (field, filter) => [
          ...new Set(docs.filter((d) => matches(d, filter)).map((d) => d[field])),
        ],
      ],
      [Definition, "updateOne", async ({ definitionId }) => views.push(definitionId)],
      [DefinitionRequest, "findOne", () => query(null)],
    ],
    () => fn(views),
  );
}

const cardListeners = [];

async function send(kind, props) {
  const calls = [];
  const interaction = {
    guild: {
      id: GUILD,
      channels: {
        cache: new Map(
          Object.values(EXAM_CHANNELS).map((id) => [
            id,
            { id, permissionOverwrites: { cache: new Map() } },
          ]),
        ),
      },
    },
    user: { id: USER.member, tag: "member" },
    commandName: "define",
    isAutocomplete: () => kind === "autocomplete",
    isChatInputCommand: () => kind === "command",
    isContextMenuCommand: () => false,
    isStringSelectMenu: () => kind === "menu",
    isButton: () => kind === "button",
    isModalSubmit: () => kind === "modal",
    ...props,
  };
  const roles = new Map((props.roles ?? []).map((id) => [id, { id }]));
  roles.some = (fn) => [...roles.values()].some(fn);
  interaction.member = { roles: { cache: roles } };
  for (const method of [
    "reply",
    "deferReply",
    "deferUpdate",
    "editReply",
    "followUp",
    "respond",
    "showModal",
  ]) {
    interaction[method] = async (payload) => {
      calls.push({ method, payload });
      if (method.startsWith("defer")) interaction.deferred = true;
      if (method === "reply") interaction.replied = true;
    };
  }
  for (const listener of cardListeners) await listener(interaction);
  return calls;
}

const strings = (values, subcommand) => ({
  getSubcommand: () => subcommand,
  getString: (name) => values[name] ?? null,
  getFocused: (full) => (full ? values.focused : values.focused.value),
});

/** Last reply, flattened for checks. */
function shown(calls) {
  const { method, payload: raw } = calls[calls.length - 1];
  const payload = typeof raw === "string" ? { content: raw } : raw;
  const embed = payload.embeds?.[0]?.toJSON() ?? null;
  const component = payload.components?.[0]?.toJSON().components[0] ?? null;
  return {
    method,
    content: payload.content ?? "",
    embed,
    options: component?.options ?? null,
    menuId: component?.options ? component.custom_id : null,
    fields: Object.fromEntries((embed?.fields ?? []).map((f) => [f.name, f.value])),
    text: JSON.stringify([payload.content, embed, component]),
  };
}

const define = async (term, options = {}, props = {}) =>
  shown(await send("command", { options: strings({ term, ...options }), ...props }));
const pickMeaning = async (value, props = {}) =>
  shown(await send("menu", { customId: `definition:pick:${USER.member}`, values: [value], ...props }));
const suggest = async (commandName, focused, { subcommand, roles, ...values } = {}) =>
  (
    await send("autocomplete", {
      commandName,
      roles,
      options: strings({ focused: { name: "term", value: focused }, ...values }, subcommand),
    })
  )[0].payload.map((c) => c.value);

async function testCardsOffKeepsOldBehaviour() {
  assert(buildDefaultStudy().features.definitions === false, "off by default");
  cardsConfig({ on: false });
  const old = [{ ...HALF_LIFE[0], extras: EXTRAS }, HALF_LIFE[1]];
  await withDefinitions(old, { restricted: ["physics"] }, async (views) => {
    const calls = await send("command", { options: strings({ term: "half-life" }) });
    const result = shown(calls);
    assert(calls.length === 1 && result.method === "reply", "still replies once, without deferring");
    assert(result.content.includes("Also defined in: Chemistry"), "still shows the most viewed");
    assert(result.fields.Subject === "Physics" && !result.embed.author, "same card as before");
    assert(!result.fields.Example, "no extras");
    assert(views.join() === "1", "still counts views");
    assert((await define("half life")).content.includes("No definition found"), "same matching");
    assert((await suggest("define", "half")).length === 2, "same suggestions");
    assert((await pickMeaning("id:2")).embed.title.includes("Half-life"), "old menus still open a card");
  });
}

async function testSeveralMeanings() {
  cardsConfig();
  await withDefinitions(HALF_LIFE, {}, async (views) => {
    for (const term of ["half-life", "Half life", " HALF-LIFE "]) {
      const menu = await define(term);
      assert(menu.options?.length === 2 && !menu.embed, `"${term}" asks which meaning`);
      assert(menu.options[0].label === "Half-life · Physics", "labelled by subject");
      assert(menu.options[1].description === "Half-life in chemistry.", "previews the text");
      assert(menu.menuId === `definition:pick:${USER.member}`, "belongs to the member");
    }
    assert(views.length === 0, "a menu isn't a view");

    const card = await pickMeaning("id:2");
    assert(card.embed.author.name === "Chemistry · All boards", "labels subject and board");
    assert(card.fields.Chapter === "Kinetics" && !card.fields.Subject, "no repeated subject");
    assert(card.fields.Credits.includes(USER.otherHelper), "credits stay");
    assert(views.join() === "2", "counts the one opened");

    assert((await define("half-life", { subject: "chemistry" })).embed, "a subject skips the menu");
    const other = await send("menu", {
      customId: `definition:pick:${USER.head}`,
      values: ["id:2"],
    });
    assert(other[0].method === "reply" && other[0].payload.ephemeral, "someone else's menu");
    assert((await pickMeaning("id:99")).content.includes("no longer exists"), "deleted since");
  });

  const emf = [
    def(3, "physics", "Electromotive force"),
    def(4, "physics", "Potential difference"),
  ];
  await withDefinitions(emf, {}, async () => {
    const card = await define("electromotive force");
    assert(card.embed.title.includes("Electromotive force"), "similar terms stay separate");
    const miss = await define("potential");
    assert(miss.content.includes("Did you mean: **Potential difference** (Physics)"), "offers near matches");
  });
}

async function testBoards() {
  cardsConfig();
  const docs = [
    def(1, "physics", "Moment"),
    def(2, "physics", "Moment", { boardId: "caie" }),
    def(3, "chemistry", "Moment"),
  ];
  await withDefinitions(docs, {}, async () => {
    const all = await define("moment");
    assert(all.options.length === 3, "without a board, every version is offered");
    assert(all.options.some((o) => o.label === "Moment · Physics · Cambridge (CAIE)"), "board shown");
    const caie = await define("moment", { board: "caie" });
    assert(caie.options.map((o) => o.value).sort().join() === "id:2,id:3", "the board's version wins");
    const one = await define("moment", { board: "caie", subject: "physics" });
    assert(one.embed.author.name === "Physics · Cambridge (CAIE)", "board label");
  });
}

async function testExtras() {
  cardsConfig();
  const reviewed = { ...HALF_LIFE[0], extras: EXTRAS };
  const show = async (doc) => {
    let card;
    await withDefinitions([doc], {}, async () => {
      card = await define("half-life");
    });
    return card;
  };

  const card = await show(reviewed);
  assert(card.fields.Example === EXTRAS.example, "example");
  assert(card.fields["Don't confuse it with: Decay constant"] === EXTRAS.confusedNote, "confused term");
  assert(card.fields["Learn more"].includes("https://ralevel.com/flashcards/"), "study link");
  assert(!card.text.includes("reviewer@"), "the reviewer isn't shown");

  const edited = await show({ ...reviewed, revision: 2 });
  assert(edited.embed && Object.keys(edited.fields).join() === "Chapter,Credits", "an edit hides them");

  // Records from before revisions and extras existed.
  const { revision, contributors, topic, chapter, ...old } = HALF_LIFE[0];
  assert((await show(old)).fields.Credits, "old records open");
  assert((await show({ ...old, extras: EXTRAS })).fields.Example, "a missing revision counts as 1");
  const partial = await show({ ...reviewed, extras: { ...EXTRAS, example: "", resourceId: "" } });
  assert(!partial.fields.Example && !partial.fields["Learn more"], "missing parts are left out");

  for (const options of [{ withdrawn: [EXTRAS.resourceId] }, { resources: false }]) {
    cardsConfig(options);
    const result = await show(reviewed);
    assert(result.fields.Example && !result.fields["Learn more"], "only links /resource may show");
  }
  cardsConfig();
  const unknown = await show({ ...reviewed, extras: { ...EXTRAS, resourceId: "gone" } });
  assert(!unknown.fields["Learn more"], "a removed link is dropped");

  const ok = normalizeDefinitionExtras({ example: "  x ", reviewedBy: "me" });
  assert(ok.ok && ok.extras.example === "x" && !("reviewedBy" in ok.extras), "tidied");
  for (const bad of [null, {}, { example: "  " }, { confusedTerm: "x" }, { confusedNote: "x" }, { example: "x".repeat(501) }, { example: { $gt: "" } }]) {
    assert(!normalizeDefinitionExtras(bad).ok, `${JSON.stringify(bad)?.slice(0, 40)} is refused`);
  }

  const doc = new Definition({ ...HALF_LIFE[0], extras: undefined });
  assert(!doc.validateSync() && doc.toObject().extras === undefined, "extras are optional");
}

async function testRestrictedSubjects() {
  cardsConfig();
  const docs = [...HALF_LIFE, def(5, "physics", "Momentum"), def(6, "botany", "Xylem")];
  await withDefinitions(docs, { restricted: ["physics"] }, async (views) => {
    const blocked = await define("momentum");
    assert(blocked.content.startsWith("🔴") && !blocked.embed, "hidden");
    assert((await define("id:5")).content.startsWith("🔴"), "hidden by ID too");
    assert((await pickMeaning("id:1")).content.startsWith("🔴"), "old menus too");
    assert((await define("momentu", { subject: "physics" })).content.startsWith("🔴"), "chosen subject");
    assert(!(await define("momentu")).content.includes("Momentum"), "not offered as a near match");
    assert((await define("half-life")).embed.author.name.startsWith("Chemistry"), "other meanings stay");
    assert(views.join() === "2", "hidden cards aren't views");
    assert((await define("xylem")).content.startsWith("🟡"), "no exam subject means unknown");

    assert(!(await suggest("define", "momentum")).length, "no /define suggestions");
    assert((await suggest("define", "half")).join() === "id:2", "allowed subjects only");
    for (const subcommand of ["edit", "delete"]) {
      assert(!(await suggest("definition", "momentum", { subcommand })).length, `no ${subcommand} suggestions`);
      assert(
        (await suggest("definition", "momentum", { subcommand, roles: [ROLE.hlpHead] })).length === 1,
        `approvers can still ${subcommand}`,
      );
    }
    const chapters = await send("autocomplete", {
      commandName: "definition",
      options: strings({ focused: { name: "chapter", value: "" }, subject: "physics" }, "add"),
    });
    assert(chapters[0].payload.length === 0, "no chapter suggestions");
  });

  cardsConfig({ disabledExamSubject: "physics" });
  await withDefinitions(docs, {}, async () => {
    assert((await define("momentum")).content.startsWith("🟡"), "a disabled exam subject is hidden");
  });
}

async function testRestrictedChanges() {
  cardsConfig();
  const docs = [def(5, "physics", "Momentum")];
  const button = (roles) => send("button", { customId: "definition:suggest:5", roles });
  const command = (subcommand, roles) =>
    send("command", {
      commandName: "definition",
      roles,
      options: strings(
        { term: subcommand === "add" ? "Impulse" : "id:5", subject: "physics", definition: "x", reason: "x" },
        subcommand,
      ),
    });

  await withDefinitions(docs, { restricted: ["physics"] }, async () => {
    const [pressed] = await button([]);
    assert(pressed.method === "reply" && pressed.payload.ephemeral, "Suggest improvement is blocked");
    assert(pressed.payload.content.startsWith("🔴"), "with the reason");
    for (const subcommand of ["add", "edit", "delete"]) {
      const result = shown(await command(subcommand, [ROLE.physicsHelper]));
      assert(result.content.startsWith("🔴"), `/definition ${subcommand} is blocked`);
    }
    const modal = await send("modal", {
      customId: "definition:edit-modal:5:1",
      fields: { getTextInputValue: () => "x" },
    });
    assert(shown(modal).content.startsWith("🔴"), "a form opened earlier is blocked");

    assert((await button([ROLE.hlpHead]))[0].method === "showModal", "approvers can edit");
    assert((await command("edit", [ROLE.hlpHead]))[0].method === "showModal", "with the command too");

    const pending = { requestId: 9, type: "create", status: "pending", subjectId: "physics", proposed: docs[0] };
    await withStubs([[DefinitionRequest, "findOne", () => query(pending)]], async () => {
      const review = (roles) => send("button", { customId: "definition:review-edit:9", roles });
      assert((await review([ROLE.hlpHead]))[0].method === "showModal", "review isn't restricted");
      assert((await review([]))[0].payload.content.includes("Only definition approvers"), "or opened up");
    });
  });
  await withDefinitions(docs, {}, async () => {
    assert((await button([]))[0].method === "showModal", "members can suggest when unrestricted");
  });
}

async function testCardAccess() {
  cardsConfig({ roles: { define: ["admin"], "definition edit": ["admin"] } });
  await withDefinitions(HALF_LIFE, {}, async () => {
    assert(!(await suggest("define", "half")).length, "autocomplete follows the role gate");
    assert(!(await suggest("definition", "half", { subcommand: "edit" })).length, "for edits too");
    const [denied] = await send("menu", {
      customId: `definition:pick:${USER.member}`,
      values: ["id:1"],
    });
    assert(denied.payload.content.includes("permission"), "so does the menu");
    assert((await suggest("define", "half", { roles: [ROLE.admin] })).length === 2, "allowed roles");
  });
}

/** Last, because it replaces both collections. */
async function testDeletedMembersLoseTheirCredits() {
  const live = fakeCollection(Definition, { unique: [["definitionId"]] });
  const requests = fakeCollection(DefinitionRequest, { unique: [["requestId"]] });
  const others = [{ userId: USER.head, userTag: "head" }];
  const me = { userId: USER.member, userTag: "member" };
  await Definition.create(physicsDef({ definitionId: 1, authorId: USER.member, authorTag: "member", contributors: others }));
  await Definition.create(physicsDef({ definitionId: 2, contributors: [me, ...others], lastEditedById: USER.member }));
  await Definition.create(physicsDef({ definitionId: 3, contributors: others, lastEditedById: USER.head }));
  const untouched = structuredClone(live.docs[2]);
  const request = (requestId, type, extra) =>
    DefinitionRequest.create({
      requestId, type, subjectId: "physics", requesterId: USER.member, requesterTag: "member",
      proposed: { term: `Term ${requestId}`, definition: "Text.", chapter: "", topic: "" }, ...extra,
    });
  await request(1, "create");
  await request(2, "edit", { definitionId: 3, baseRevision: 3 });
  await request(3, "create", { status: "approved", requesterId: USER.helper, requesterTag: "helper", reviewerId: USER.member, reviewerTag: "member" });

  await deleteDefinitionCredits(USER.member);
  const [first, second, third] = live.docs;
  assert(first.authorId === "" && first.authorTag === "", "the author's ID and name go");
  assert(first.definition === physicsDef().definition && first.revision === 3, "the definition stays as it was");
  assert(second.authorId === USER.helper && second.lastEditedById === null, "only their own ID goes");
  assert(second.contributors.length === 1 && second.contributors[0].userId === USER.head, "other names stay");
  assert(JSON.stringify(third) === JSON.stringify(untouched), "other people's definitions aren't touched");
  assert(requests.docs.slice(0, 2).every((r) => r.requesterId === "" && r.requesterTag === ""), "suggestions lose the name too");
  assert(requests.docs[2].requesterId === USER.helper && requests.docs[2].reviewerTag === "member", "reviews are staff work");
  assert(definitions.formatCredits(first) === `Added by a member\nImproved by <@${USER.head}>`, "the card still reads well");
  assert(JSON.stringify(definitions.buildReviewEmbed(requests.docs[0])).includes("deleted their data"), "so does the review");

  // Their waiting suggestions can still be approved, without crediting anyone.
  const reviewer = { id: USER.head, tag: "head" };
  const { create } = Definition;
  const asDocument = async (fields) => {
    const saved = await create(fields);
    return { toObject: () => saved };
  };
  const stubs = [
    [Counter, "findOneAndUpdate", async () => ({ seq: 4 })],
    [Definition, "create", asDocument],
  ];
  await withStubs(stubs, async () => {
    assert((await actions.approveRequest(1, reviewer)).ok, "a new definition can be approved");
  });
  assert(live.docs[3].authorId === "" && live.docs[3].term === "Term 1", "it is added without an author");
  assert((await actions.approveRequest(2, reviewer)).ok, "an edit can be approved");
  assert(third.revision === 4 && third.contributors.length === 1 && third.lastEditedById === null, "and credits nobody");
  let lookups = 0;
  await actions.notifyRequester({ users: { fetch: async () => (lookups += 1) } }, requests.docs[0]);
  assert(lookups === 0, "there is nobody to message");
}

async function main() {
  const original = tryGetGuildConfig();
  setGuildConfig(testConfig());

  try {
    testNormalisationAndConfig();
    testPermissions();
    testRefsAndChoices();
    await testSearchRanking();
    testEmbeds();
    await testApproveEditCreditsRequester();
    await testApproveStaleEditIsReleased();
    await testApproveEditOfDeletedDefinitionCloses();
    await testApproveCreateDuplicateIsReleased();
    await testAlreadyHandledRequest();
    await testHelperEditsOwnDefinitionDirectly();
    await testHelperEditOfOthersGoesToReview();
    await testUnchangedEditIsIgnored();

    const client = { on: (_event, handler) => cardListeners.push(handler) };
    require("../systems/commands.js")(client);
    definitionsSystem(client);
    // The study policy logs each subject it can't confirm.
    console.warn = () => {};
    await testCardsOffKeepsOldBehaviour();
    await testSeveralMeanings();
    await testBoards();
    await testExtras();
    await testRestrictedSubjects();
    await testRestrictedChanges();
    await testCardAccess();
    await testDeletedMembersLoseTheirCredits();
  } finally {
    setGuildConfig(original);
  }

  console.log("verify-definitions: all checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
