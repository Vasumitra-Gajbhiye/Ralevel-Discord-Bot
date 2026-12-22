/**
 * Offline checks for saving Settings > Study tools: an outdated or simultaneous
 * save is refused instead of overwriting newer settings. Runs the real route,
 * lib/db.ts and Mongoose model on one in-memory document. Made-up IDs only.
 */
const { isDeepStrictEqual } = require("node:util");
const db = require("@ralevel/db");
const { captureLogs, fakeAccess, loadRoutes, session } = require("./helpers/dashboard");

const { GuildConfig, buildDefaultGuildConfig, buildDefaultStudy } = db;
const { BSON } = GuildConfig.base.mongo;
const GUILD = "400000000000000001";
const STAFF = { id: "user_staff", email: "staff@example.com" };
const OUTSIDER = { id: "user_out", email: "outsider@example.com" };
const DATE = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ================= HARNESS ================= */

let route;
/** The stored document, the writes to it, and a function called before each write. */
let store;

const copy = (doc) => BSON.deserialize(BSON.serialize(doc));

/** Only equality, where null also matches a missing field, as in MongoDB. */
function matches(doc, filter) {
  return Object.entries(filter).every(([key, want]) => {
    if (key.includes(".") || (want && Object.getPrototypeOf(want) === Object.prototype)) {
      throw new Error(`Unsupported filter: ${key}`);
    }
    return String(doc[key] ?? null) === String(want);
  });
}

function applyUpdate(doc, update) {
  for (const [op, fields] of Object.entries(update)) {
    if (!["$set", "$inc"].includes(op)) throw new Error(`Unsupported update: ${op}`);
    for (const [path, value] of Object.entries(fields)) {
      const keys = path.split(".");
      const last = keys.pop();
      const parent = keys.reduce((node, key) => (node[key] ??= {}), doc);
      parent[last] = op === "$inc" ? (parent[last] ?? 0) + value : value;
    }
  }
}

/** Replaces the driver calls below Mongoose. Each write is one atomic step, as in MongoDB. */
function fakeStorage() {
  Object.assign(GuildConfig.collection, {
    findOne: async (filter) => (matches(store.doc, filter) ? copy(store.doc) : null),
    updateOne: async (filter, update) => {
      await store.beforeWrite?.(update);
      if (!matches(store.doc, filter)) return { matchedCount: 0, modifiedCount: 0 };
      const next = copy(store.doc);
      applyUpdate(next, update);
      store.doc = copy(next);
      store.writes += 1;
      return { matchedCount: 1, modifiedCount: 1 };
    },
  });
}

async function reset(study, { legacy = false } = {}) {
  const doc = { _id: new BSON.ObjectId(), ...buildDefaultGuildConfig(GUILD) };
  if (legacy) delete doc.study;
  else doc.study = { ...buildDefaultStudy(), ...study };
  store = { doc: copy(doc), writes: 0, beforeWrite: null };
  session.signedIn = STAFF;
  // Loading once applies the older automatic migrations, so `writes` counts only saves.
  await open();
  store.writes = 0;
}

async function read(response) {
  return { status: response.status, body: await response.json() };
}
/** What a tab holds after loading the page. */
async function open() {
  const { status, body } = await read(await route.GET());
  assert(status === 200, `the settings load: ${status}`);
  return body;
}
const put = async (body) =>
  read(await route.PUT(new Request("http://test/api/config", { method: "PUT", body: JSON.stringify(body) })));
/** What the page sends: its whole study section with some fields edited. */
const saveStudy = (tab, edits, rest = {}) =>
  put({ study: { ...tab.study, ...edits }, studyRevision: tab.studyRevision ?? 0, ...rest });
const withFeatures = (tab, features) => ({ features: { ...tab.study.features, ...features } });

/** Holds writes back until `count` of them are waiting, so every request has read the same version. */
function holdWrites(count) {
  let waiting = 0;
  let release;
  const all = new Promise((resolve) => (release = resolve));
  store.beforeWrite = () => {
    waiting += 1;
    if (waiting === count) release();
    return all;
  };
}

function assertRefused(result, message) {
  assert(result.status === 409, `${message}: ${result.status}`);
  assert(/^Nothing was saved because this page is out of date/.test(result.body.error), `with a clear message: ${result.body.error}`);
}

/* ================= CHECKS ================= */

async function testStaleSave() {
  await reset({ features: { ...buildDefaultStudy().features, status: true, resources: true } });
  const a = await open();
  const b = await open();
  const saved = await saveStudy(b, {
    ...withFeatures(b, { status: false, resources: false }),
    withdrawnResources: ["zorble-notes"],
  });
  assert(saved.status === 200 && store.doc.studyRevision === 1, `the newer tab saves: ${saved.status}`);

  const before = copy(store.doc);
  assertRefused(await saveStudy(a, { scheduleConfirmedUntil: DATE }), "the old tab is refused");
  assertRefused(
    await saveStudy(a, { scheduleConfirmedUntil: DATE }, { polls: { minOptions: 5 } }),
    "also with another section in the same request",
  );
  assert(isDeepStrictEqual(copy(store.doc), before) && store.writes === 1, "and nothing at all is written");
  const { study } = store.doc;
  assert(!study.features.status && !study.features.resources, "both features stay off");
  assert(study.withdrawnResources.join() === "zorble-notes", "the link stays withdrawn");

  const latest = await open();
  assert((await saveStudy(latest, { scheduleConfirmedUntil: DATE })).status === 200, "after reloading it saves");
  assert(store.doc.study.scheduleConfirmedUntil === DATE && !store.doc.study.features.status, "on top of the newer settings");
}

async function testSavingAgain() {
  await reset();
  let tab = await open();
  for (const [index, id] of ["one", "two", "three"].entries()) {
    const { status, body } = await saveStudy(tab, { withdrawnResources: [...tab.study.withdrawnResources, id] });
    assert(status === 200 && body.studyRevision === index + 1, "one tab can keep saving without reloading");
    tab = body;
  }
  assert(store.doc.study.withdrawnResources.join() === "one,two,three", "and every save counts");

  // Changed and changed back: still not the version this tab loaded.
  const old = await open();
  const other = (await saveStudy(old, { withdrawnResources: [] })).body;
  await saveStudy(other, { withdrawnResources: old.study.withdrawnResources });
  assertRefused(await saveStudy(old, { scheduleConfirmedUntil: DATE }), "a tab from before two saves is refused");
}

async function testSimultaneousSaves() {
  for (const legacy of [false, true]) {
    await reset({}, { legacy });
    const tabs = [await open(), await open(), await open()];
    holdWrites(tabs.length);
    const results = await Promise.all(
      tabs.map((tab, i) => saveStudy(tab, { withdrawnResources: [`link-${i}`] })),
    );
    const winner = results.findIndex((r) => r.status === 200);
    assert(winner >= 0 && store.writes === 1, `of three saves at once, one is written: ${store.writes}`);
    results.forEach((r, i) => i === winner || assertRefused(r, "the others are refused"));
    assert(store.doc.study.withdrawnResources.join() === `link-${winner}`, "the winner's settings are stored");
    assert(store.doc.studyRevision === 1, "as one new version");

    store.beforeWrite = null;
    const next = await saveStudy(results[winner].body, { scheduleConfirmedUntil: DATE });
    assert(next.status === 200, "the winner can save again");
  }
}

async function testOtherSections() {
  await reset({ withdrawnResources: ["zorble-notes"] });
  const study = await open();
  const other = await open();
  await saveStudy(study, { scheduleConfirmedUntil: DATE });
  const before = copy(store.doc);

  // Other pages send no revision and are saved as before, even from an old tab.
  assert((await put({ polls: { ...other.polls, minOptions: 3 } })).status === 200, "another page still saves");
  assert(store.doc.polls.minOptions === 3, "its settings are stored");
  assert(isDeepStrictEqual(store.doc.study, before.study) && store.doc.studyRevision === 1, "the study section isn't touched");

  const tab = await open();
  holdWrites(2);
  const results = await Promise.all([
    saveStudy(tab, { withdrawnResources: ["one"] }),
    put({ polls: { ...tab.polls, minOptions: 4 } }),
  ]);
  assert(results.every((r) => r.status === 200), "a study save and another page's save don't block each other");
  assert(store.doc.polls.minOptions === 4 && store.doc.study.withdrawnResources.join() === "one", "both are stored");
}

async function testBadRequests() {
  await reset();
  const tab = await open();
  // Tabs opened before this check existed send no revision.
  for (const studyRevision of [undefined, null, "0", -1, 1, 0.5, true, [0], { $ne: null }]) {
    assertRefused(await put({ study: tab.study, studyRevision }), `revision ${JSON.stringify(studyRevision)} is refused`);
  }
  assert((await put({ studyRevision: 9 })).status === 200 && !store.doc.studyRevision, "the revision can't be set directly");

  store.writes = 0;
  const invalid = await saveStudy(tab, { scheduleConfirmedUntil: "2026-02-30" });
  assert(invalid.status === 400 && !store.writes, `invalid settings are still a 400: ${invalid.status}`);
  assert((await saveStudy(tab, {})).status === 200, "and don't use up the revision");

  for (const [user, status] of [[null, 401], [OUTSIDER, 403]]) {
    session.signedIn = user;
    store.writes = 0;
    assert((await put({ study: tab.study, studyRevision: 1 })).status === status && !store.writes, `refused with ${status}`);
  }
}

async function testFailure() {
  await reset();
  const tab = await open();
  store.beforeWrite = () => {
    throw new Error("mongo down");
  };
  const failed = await saveStudy(tab, {});
  assert(failed.status === 500, `a failed write isn't called outdated: ${failed.status}`);
  store.beforeWrite = null;
  assert((await saveStudy(tab, {})).status === 200, "and can be tried again");
}

async function main() {
  process.env.GUILD_ID = GUILD;
  process.env.DASHBOARD_ADMIN_EMAILS = "";
  const capture = captureLogs();
  try {
    db.connectDB = async () => {};
    ({ route } = loadRoutes({ route: "app/api/config/route.ts" }));
    fakeAccess().add({ email: STAFF.email });
    fakeStorage();
    await testStaleSave();
    await testSavingAgain();
    await testSimultaneousSaves();
    await testOtherSections();
    await testBadRequests();
    await testFailure();
  } finally {
    capture.stop();
  }
  console.log("verify-config-api: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-config-api failed:", err.stack);
  process.exit(1);
});
