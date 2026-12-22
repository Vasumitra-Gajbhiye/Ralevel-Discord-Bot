/**
 * Offline checks for the report queue API and the help queue totals: the real routes, sign-in checks and
 * case logic, with a pretend Clerk and in-memory collections. Made-up IDs only —
 * never connects to Mongo, Clerk or Discord.
 */
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { inspect } = require("node:util");
const ts = require("typescript");
const { DashboardAccess, HelpStat, applyReportAction, fileReport } = require("@ralevel/db");
const { fakeCollection } = require("../../bot/scripts/helpers/fakeCollection");
const { fakeReportCases } = require("../../bot/scripts/helpers/fakeReportCases");

const SRC = path.join(__dirname, "../src");
const GUILD = "400000000000000001";
const OTHER_GUILD = "400000000000000002";
const reporter = (n) => `20000000000000000${n}`;
const REPORTER_RE = /2000000000000000\d\d/;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ================= HARNESS ================= */

let signedIn = null;
let db;
let access;
const logs = [];
const bodies = [];

const stubs = {
  "server-only": {},
  "@clerk/nextjs/server": {
    auth: async () => ({ userId: signedIn?.id ?? null }),
    currentUser: async () =>
      signedIn && {
        primaryEmailAddressId: "main",
        emailAddresses: [{ id: "main", emailAddress: signedIn.email }],
      },
    clerkClient: async () => {
      throw Object.assign(new Error("no allowlist"), { status: 402 });
    },
  },
  "@/lib/db": { ensureDb: async () => ({ DashboardAccess, HelpStat }) },
};

/** Run the TypeScript sources as they are, with only `stubs` replaced. */
function loadRoutes() {
  const load = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (Object.hasOwn(stubs, request)) return stubs[request];
    const file = request.startsWith("@/") ? path.join(SRC, request.slice(2)) : request;
    return load.call(this, file, parent, isMain);
  };
  Module._extensions[".ts"] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
  return {
    reports: require(path.join(SRC, "app/api/reports/route.ts")),
    report: require(path.join(SRC, "app/api/reports/[id]/route.ts")),
    access: require(path.join(SRC, "app/api/access/route.ts")),
    helpStats: require(path.join(SRC, "app/api/study/help-stats/route.ts")),
    accessEntry: require(path.join(SRC, "app/api/access/[id]/route.ts")),
  };
}
let routes;

/** The dashboardaccess collection, one document per email. */
function fakeAccess() {
  access = [];
  const query = (doc) => ({ lean: async () => (doc ? { ...doc } : null) });
  const byId = (id) => access.find((d) => d._id === id);
  const byEmail = ({ email }) => access.find((d) => d.email === email);
  Object.assign(DashboardAccess, {
    find: () => ({ sort: () => ({ lean: async () => access.map((d) => ({ ...d })) }) }),
    findOne: (filter) => query(byEmail(filter)),
    findById: (id) => query(byId(id)),
    findByIdAndDelete: (id) => {
      const doc = byId(id);
      access = access.filter((d) => d !== doc);
      return query(doc);
    },
    updateOne: async ({ _id }, { $set }) => Object.assign(byId(_id), $set),
    findOneAndUpdate: async (filter, fields) => {
      if (byEmail(filter)) Object.assign(byEmail(filter), fields);
      else addPerson(fields);
    },
    create: async (fields) => addPerson(fields),
  });
}

let nextPerson = 1;
function addPerson(fields) {
  const doc = { _id: `access-${nextPerson++}`, name: "", createdAt: new Date(), ...fields };
  access.push(doc);
  return doc;
}

const AMY = { id: "user_amy", email: "amy@example.com" };
const BEN = { id: "user_ben", email: "ben@example.com" };
const STAFF = { id: "user_staff", email: "staff@example.com" };
const ADMIN = { id: "user_admin", email: "admin@example.com" };
const OUTSIDER = { id: "user_out", email: "outsider@example.com" };

function reset() {
  db = fakeReportCases();
  fakeAccess();
  // An older entry has no canReviewReports field at all.
  addPerson({ email: STAFF.email, name: "Staff" });
  addPerson({ email: AMY.email, name: "Amy", canReviewReports: true });
  addPerson({ email: BEN.email, name: "Ben", canReviewReports: true });
  require(path.join(SRC, "lib/access.ts")).invalidateAllowlistCache();
}

async function read(response) {
  const text = await response.text();
  bodies.push(text);
  return { status: response.status, ...JSON.parse(text) };
}
async function list(user, query = "") {
  signedIn = user;
  return read(await routes.reports.GET(new Request(`http://test/api/reports${query}`)));
}
async function act(user, id, body) {
  signedIn = user;
  const request = new Request(`http://test/api/reports/${id}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return read(await routes.report.POST(request, { params: Promise.resolve({ id }) }));
}
async function patchAccess(user, id, body) {
  signedIn = user;
  const request = new Request(`http://test/api/access/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  return read(await routes.accessEntry.PATCH(request, { params: Promise.resolve({ id }) }));
}

/** A case for message `n`, reported by `count` people. */
async function addCase({ n = 1, count = 1, guildId = GUILD, category = "leak", now } = {}) {
  for (let i = 1; i <= count; i += 1) {
    await fileReport({
      guildId,
      channelId: "500000000000000001",
      messageId: `60000000000000000${n}`,
      authorId: "210000000000000001",
      reporterId: reporter(i),
      category,
      now,
    });
  }
  return db.cases.at(-1);
}

/* ================= CHECKS ================= */

async function testAccess() {
  reset();
  const { _id: id } = await addCase();
  const action = { action: "claim", revision: 1, reason: "Looking" };
  for (const [user, status, who] of [
    [null, 401, "someone signed out"],
    [OUTSIDER, 403, "someone not on the allowlist"],
    [STAFF, 403, "dashboard staff without report access"],
  ]) {
    const seen = await list(user);
    assert(seen.status === status && !seen.items, `${who} can't read cases: ${seen.status}`);
    const done = await act(user, id, action);
    assert(done.status === status && !done.item, `${who} can't change cases: ${done.status}`);
  }
  assert(db.cases[0].revision === 1 && !db.cases[0].history.length, "nothing changed");

  assert((await list(AMY)).items.length === 1, "someone with report access sees the case");
  assert((await list(ADMIN)).status === 200, "permanent admins don't need an entry");

  // Lost while the page is open: the next request is refused, no waiting for a cache.
  access.find((d) => d.email === AMY.email).canReviewReports = false;
  assert((await act(AMY, id, action)).status === 403, "losing report access works at once");
  access = access.filter((d) => d.email !== BEN.email);
  assert((await list(BEN)).status === 403, "so does being removed from the dashboard");
  assert(db.cases[0].revision === 1, "still nothing changed");
}

async function testGranting() {
  reset();
  const staffId = access.find((d) => d.email === STAFF.email)._id;
  const entry = () => access.find((d) => d._id === staffId);
  const refused = await patchAccess(STAFF, staffId, { canReviewReports: true });
  assert(refused.status === 403 && !entry().canReviewReports, "nobody can give themselves access");
  const sneaky = await patchAccess(STAFF, staffId, { name: "Sam", canReviewReports: true });
  assert(sneaky.status === 403 && entry().name === "Staff", "nor alongside a rename");
  assert((await patchAccess(STAFF, staffId, { name: "Sam" })).status === 200, "renaming still works");
  assert(entry().name === "Sam" && !entry().canReviewReports, "and only changes the name");
  assert((await patchAccess(STAFF, staffId, {})).status === 400, "an empty change is refused");
  assert((await patchAccess(AMY, staffId, { canReviewReports: "yes" })).status === 400, "only true or false");

  assert((await patchAccess(AMY, staffId, { canReviewReports: true })).status === 200, "a reviewer can give it");
  assert((await list(STAFF)).status === 200, "and it works");
  await patchAccess(AMY, staffId, { name: "Sam B" });
  assert(entry().canReviewReports === true, "a rename keeps it");
  await patchAccess(AMY, staffId, { canReviewReports: false });
  assert((await list(STAFF)).status === 403, "and it can be taken away");

  const admin = addPerson({ email: ADMIN.email });
  assert((await patchAccess(AMY, admin._id, { canReviewReports: false })).status === 400, "permanent admins keep it");

  signedIn = STAFF;
  const added = await read(await routes.access.POST(new Request("http://test/api/access", {
    method: "POST",
    body: JSON.stringify({ email: "new@example.com", canReviewReports: true }),
  })));
  assert(added.status === 200 && added.entry.canReviewReports === false, "a new person never starts with it");
  signedIn = STAFF;
  assert((await read(await routes.access.GET())).canGrantReports === false, "the page knows who can't give it");
  signedIn = AMY;
  assert((await read(await routes.access.GET())).canGrantReports === true, "and who can");
}

async function testList() {
  reset();
  const at = (minutes) => new Date(Date.UTC(2026, 0, 1, 0, minutes));
  await addCase({ n: 1, count: 5, category: "scam", now: at(1) });
  await addCase({ n: 2, now: at(2) });
  await addCase({ n: 3, now: at(3) });
  await addCase({ n: 4, guildId: OTHER_GUILD });

  const { items, total, viewerId } = await list(AMY);
  assert(total === 3 && items.length === 3, "another server's cases aren't listed");
  assert(viewerId === AMY.id, "the page knows which cases are yours");
  const [first] = items;
  assert(first.reportCount === 5 && first.category === "scam" && first.status === "open", "count, category and status");
  assert(first.assignee === null && first.createdAt === at(1).toISOString(), "assignee and age, oldest first");
  assert(first.messageUrl === `https://discord.com/channels/${GUILD}/500000000000000001/600000000000000001`, "message link");
  assert(!("reporters" in first), "no reporters");

  await act(AMY, items[2].id, { action: "escalate", revision: 1, reason: "Admins please" });
  assert((await list(AMY)).items[0].id === items[2].id, "escalated cases come first");
  await act(AMY, items[1].id, { action: "dismiss", revision: 1, reason: "Old paper" });
  const closed = await list(AMY, "?view=closed");
  assert(closed.total === 1 && closed.items[0].id === items[1].id, "closed cases have their own list");
  assert((await list(AMY)).total === 2, "and leave the queue");

  for (const query of ["?view=all", "?page=0", "?page=x", "?page=1.5"]) {
    assert((await list(AMY, query)).status === 400, `${query} is refused`);
  }
  assert((await list(AMY, `?guildId=${OTHER_GUILD}`)).total === 2, "the server can't be chosen by the caller");
  assert((await list(AMY, "?page=2")).items.length === 0, "pages work");
}

async function testActions() {
  reset();
  const { _id: id } = await addCase({ count: 2 });
  const stored = () => db.cases[0];

  const claimed = await act(AMY, id, { action: "claim", revision: 1, reason: "  Looking  " });
  assert(claimed.status === 200 && claimed.item.status === "claimed", "claim");
  assert(claimed.item.assignee.id === AMY.id && claimed.item.assignee.name === "Amy", "it's assigned to the signed-in person");
  const [entry] = claimed.item.history;
  assert(entry.action === "claim" && entry.reason === "Looking" && entry.by.id === AMY.id && entry.at, "what, why, who and when are recorded");

  const again = await act(AMY, id, { action: "claim", revision: 1, reason: "Looking" });
  assert(again.status === 409 && again.item.revision === 2, "a double click changes nothing and returns the case");
  for (const action of ["dismiss", "resolve", "escalate"]) {
    const blocked = await act(BEN, id, { action, revision: 2, reason: "Mine" });
    assert(blocked.status === 409 && blocked.error.includes("Someone else"), `${action} waits for the person on it`);
  }
  const released = await act(BEN, id, { action: "release", revision: 2, reason: "Amy is away" });
  assert(released.item.status === "open" && released.item.assignee === null, "anyone can release");

  const escalated = await act(BEN, id, { action: "escalate", revision: 3, reason: "Needs an admin" });
  assert(escalated.item.status === "escalated" && stored().notice.kind === "escalated", "escalate asks for a staff notice");
  const taken = await act(AMY, id, { action: "claim", revision: 4, reason: "On it" });
  assert(taken.item.status === "escalated" && taken.item.assignee.id === AMY.id, "a claimed escalation stays escalated");

  const resolved = await act(AMY, id, { action: "resolve", revision: 5, reason: "Removed and warned" });
  assert(resolved.item.status === "resolved" && resolved.item.closedAt, "resolve closes it");
  const days = (stored().expiresAt - stored().closedAt) / 86_400_000;
  assert(days === 90, `a closed case is deleted after 90 days, not ${days}`);
  for (const action of ["claim", "release", "escalate", "dismiss", "resolve"]) {
    assert((await act(AMY, id, { action, revision: 6, reason: "Again" })).status === 409, `${action} can't be repeated on a closed case`);
  }
  assert(stored().history.length === 5 && stored().revision === 6, "one history entry for each change");
  assert(stored().reporters.length === 2 && stored().reportCount === 2, "staff actions leave the count alone");

  await fileReport({ ...stored(), reporterId: reporter(9), category: "leak" });
  assert(stored().status === "open" && stored().expiresAt === null, "a new report reopens it and stops the deletion");
  assert((await act(AMY, id, { action: "dismiss", revision: 6, reason: "x" })).status === 409, "a page from before that is stale");
}

async function testRaces() {
  reset();
  const { _id: id } = await addCase();
  const claims = await Promise.all(
    [AMY, BEN].map((user) =>
      applyReportAction({
        guildId: GUILD, caseId: id, action: "claim", revision: 1, reason: "Me",
        actor: { ...user, name: "" },
      }),
    ),
  );
  assert(claims.filter((c) => c.ok).length === 1, "only one of two people claiming at once wins");
  const lost = claims.find((c) => !c.ok);
  const winner = db.cases[0].assignee.id;
  assert(lost.status === 409 && lost.reportCase.assignee.id === winner, "the other sees who has it");
  assert(db.cases[0].history.length === 1, "with one history entry");

  // Ben changes the case between Amy's read and write.
  reset();
  const next = await addCase();
  let changed = false;
  db.before = async (name) => {
    if (name !== "findOneAndUpdate" || changed) return;
    changed = true;
    Object.assign(next, { status: "claimed", revision: 2, assignee: { ...BEN, name: "Ben" } });
  };
  const late = await act(AMY, next._id, { action: "dismiss", revision: 1, reason: "Nothing here" });
  assert(late.status === 409 && late.item.assignee.id === BEN.id, "a change in between is never overwritten");
  assert(next.status === "claimed" && !next.history.length, "and nothing of the late one is saved");
}

async function testBadRequests() {
  reset();
  const { _id: id } = await addCase();
  const other = await addCase({ n: 2, guildId: OTHER_GUILD });
  const good = { action: "claim", revision: 1, reason: "Looking" };

  assert((await act(AMY, other._id, good)).status === 404, "another server's case can't be changed");
  assert(other.revision === 1, "and wasn't");
  for (const badId of ["f".repeat(24), "nope", "[object Object]"]) {
    assert((await act(AMY, badId, good)).status === 404, `${badId} isn't a case`);
  }
  for (const body of [
    "not json",
    null,
    { ...good, action: "ban" },
    { ...good, action: "constructor" },
    { ...good, action: { $ne: "" } },
    { ...good, revision: undefined },
    { ...good, revision: "1" },
    { ...good, revision: { $gt: 0 } },
    { ...good, reason: undefined },
    { ...good, reason: "   " },
    { ...good, reason: "x".repeat(501) },
  ]) {
    const answer = await act(AMY, id, body);
    assert(answer.status === 400 && answer.error, `refused: ${JSON.stringify(body)} (${answer.status})`);
  }
  await act(AMY, id, { ...good, status: "resolved", actor: BEN, guildId: OTHER_GUILD });
  assert(db.cases[0].status === "claimed" && db.cases[0].assignee.id === AMY.id, "extra fields are ignored");
}

async function testFailures() {
  reset();
  const { _id: id } = await addCase();
  db.fail = Object.assign(new Error("storage is down"), { name: "MongoNetworkError" });
  const seen = await list(AMY);
  assert(seen.status === 500 && !seen.error.includes("storage"), "a failed read is a plain error");
  const done = await act(AMY, id, { action: "claim", revision: 1, reason: "Looking" });
  assert(done.status === 500 && !done.error.includes("storage"), "so is a failed change");
  db.fail = null;
  assert(db.cases[0].status === "open", "and nothing is half saved");
}

function testPrivacy() {
  assert(bodies.length > 40, "responses were checked");
  for (const body of bodies) {
    assert(!REPORTER_RE.test(body) && !body.includes("reporters"), `no response names a reporter: ${body}`);
  }
  assert(!REPORTER_RE.test(logs.join("\n")), "neither do the logs");

  const generic = fs.readdirSync(path.join(SRC, "app/api/ops"), { recursive: true })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => fs.readFileSync(path.join(SRC, "app/api/ops", file), "utf8"))
    .join("\n");
  assert(generic && !/ReportCase/i.test(generic), "cases aren't in the generic collection routes");
}

/** Totals for any dashboard user, this server and the last year only. */
async function testHelpTotals() {
  reset();
  const stats = fakeCollection(HelpStat);
  const month = new Date().toISOString().slice(0, 7);
  const row = { subjectId: "physics", asked: 3, solved: 1 };
  stats.docs.push(
    { _id: "1", guildId: GUILD, month, ...row },
    { _id: "2", guildId: GUILD, month: "2020-01", ...row },
    { _id: "3", guildId: OTHER_GUILD, month, ...row },
  );
  for (const [user, status] of [[null, 401], [OUTSIDER, 403], [STAFF, 200]]) {
    signedIn = user;
    const seen = await read(await routes.helpStats.GET());
    assert(seen.status === status && (status === 200 || !seen.items), `help totals answer ${status}: ${seen.status}`);
    if (status === 200) {
      assert(seen.items.length === 1, "only this server's last 12 months");
      assert(!("guildId" in seen.items[0]) && seen.items[0].asked === 3, "totals and nothing else");
    }
  }
  stats.fail = new Error("mongo down");
  signedIn = STAFF;
  assert((await read(await routes.helpStats.GET())).status === 500, "a failed read says so");
}

async function main() {
  process.env.GUILD_ID = GUILD;
  process.env.DASHBOARD_ADMIN_EMAILS = ADMIN.email;
  const restore = ["log", "warn", "error"].map((level) => {
    const original = console[level];
    console[level] = (...args) => logs.push(args.map((a) => inspect(a, { depth: 9 })).join(" "));
    return () => (console[level] = original);
  });
  try {
    routes = loadRoutes();
    await testAccess();
    await testGranting();
    await testList();
    await testActions();
    await testRaces();
    await testBadRequests();
    await testFailures();
    await testHelpTotals();
    testPrivacy();
  } finally {
    restore.forEach((fn) => fn());
  }
  console.log("verify-reports-api: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-reports-api failed:", err.message);
  process.exit(1);
});
