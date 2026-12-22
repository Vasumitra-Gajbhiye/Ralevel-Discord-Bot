/**
 * Offline checks for reviewing and publishing community answers: the real routes,
 * sign-in checks and review rules, with a pretend Clerk, website and in-memory
 * collections. Made-up IDs only — never connects to Mongo, Clerk or ralevel.com.
 * How /resource uses them is in apps/bot/scripts/verify-community-answers.js.
 */
const fs = require("node:fs");
const path = require("node:path");
const { CommunityAnswer, TopicGap, addMonths, listPublishedAnswers, nominateAnswer } = require("@ralevel/db");
const { fakeCollection } = require("../../bot/scripts/helpers/fakeCollection");
const { SRC, captureLogs, fakeAccess, loadRoutes, session } = require("./helpers/dashboard");

const GUILD = "400000000000000001";
const OTHER_GUILD = "400000000000000002";
const HELPER_ID = "300000000000000001";
const PAGE = "https://ralevel.com/answers/zorbles";
const CONTENT = {
  title: "Why zorbles fall together",
  explanation: "SECRETEXPLANATION A heavier zorble needs more force, and it has more.",
  misconception: "SECRETMISTAKE Heavier things fall faster.",
  source: "9702 syllabus 2.1",
  topicId: "9702-2",
  years: "2025–2027",
  reviewBy: addMonths(new Date(), 6),
};

const AMY = { id: "user_amy", email: "amy@example.com" };
const BEN = { id: "user_ben", email: "ben@example.com" };
// Suggested the answers in Discord, and reviews on the dashboard too
const HELPER = { id: "user_helper", email: "helper@example.com" };
const STAFF = { id: "user_staff", email: "staff@example.com" };
const ADMIN = { id: "user_admin", email: "admin@example.com" };
const OUTSIDER = { id: "user_out", email: "outsider@example.com" };

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ================= HARNESS ================= */

let db;
let access;
let logs;
let routes;
const bodies = [];
// The pretend website: address -> what it answers
let site;
let fetched;

const htmlPage = () => new Response("<p>page</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
const redirect = (location) => new Response(null, { status: 302, headers: { location } });

global.fetch = async (url, options) => {
  fetched.push({ url, options });
  const answer = site[url];
  if (answer instanceof Error) throw answer;
  return answer ? answer() : new Response("no", { status: 404 });
};

function reset() {
  db = fakeCollection(CommunityAnswer, { unique: [["answerNo"], ["previewId"]] });
  fakeCollection(require("@ralevel/db").Counter);
  site = { [PAGE]: htmlPage };
  fetched = [];
  access = fakeAccess();
  const person = (user, fields) => access.add({ email: user.email, name: user.id.slice(5), ...fields });
  // An older entry has none of the new fields.
  person(STAFF);
  person(AMY, { canReviewAnswers: true, discordUserId: "310000000000000001" });
  person(BEN, { canReviewAnswers: true, discordUserId: "310000000000000002" });
  person(HELPER, { canReviewAnswers: true, discordUserId: HELPER_ID });
}

async function read(response) {
  const text = await response.text();
  bodies.push(text);
  return { status: response.status, ...JSON.parse(text) };
}
async function list(user, query = "") {
  session.signedIn = user;
  return read(await routes.answers.GET(new Request(`http://test/api/answers${query}`)));
}
async function send(user, id, body) {
  session.signedIn = user;
  const request = new Request(`http://test/api/answers/${id}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return read(await routes.answer.POST(request, { params: Promise.resolve({ id }) }));
}
/** An action on the current version, unless a revision is given. */
const act = (user, answer, action, fields = {}) =>
  send(user, answer._id, { action, revision: answer.revision, reason: "Checked", ...fields });
const publish = (user, answer, url = PAGE, fields = {}) =>
  act(user, answer, "publish", { url, confirmed: true, ...fields });
const edit = (user, answer, change, fields = {}) =>
  act(user, answer, "edit", { content: { ...CONTENT, ...change }, ...fields });

let nextPreview = 1;
async function add({ guildId = GUILD, ...content } = {}) {
  const { answerNo } = await nominateAnswer({
    guildId, previewId: `preview-${nextPreview++}`, nominatorId: HELPER_ID, origin: "question",
    content: { ...CONTENT, ...content },
  });
  return db.docs.find((a) => a.answerNo === answerNo);
}
const live = () => listPublishedAnswers({ guildId: GUILD });

async function patchAccess(user, target, body) {
  session.signedIn = user;
  const { _id: id } = access.find(target.email);
  const request = new Request(`http://test/api/access/${id}`, { method: "PATCH", body: JSON.stringify(body) });
  return read(await routes.accessEntry.PATCH(request, { params: Promise.resolve({ id }) }));
}

/* ================= CHECKS ================= */

async function testAccess() {
  reset();
  const answer = await add();
  for (const [user, status, who] of [
    [null, 401, "someone signed out"],
    [OUTSIDER, 403, "someone not on the allowlist"],
    [STAFF, 403, "dashboard staff without the Answers tick"],
  ]) {
    const seen = await list(user);
    assert(seen.status === status && !seen.items, `${who} can't read answers: ${seen.status}`);
    for (const action of ["approve", "edit", "publish", "withdraw"]) {
      const done = await act(user, answer, action, { content: CONTENT, url: PAGE, confirmed: true });
      assert(done.status === status && !done.item, `${who} can't ${action}: ${done.status}`);
    }
  }
  assert(answer.revision === 1 && !fetched.length, "nothing changed and nothing was opened");
  access.add({ email: "reports@example.com", canReviewReports: true });
  assert((await list({ id: "r", email: "reports@example.com" })).status === 403, "report access isn't answer access");
  assert((await list(AMY)).items.length === 1 && (await list(ADMIN)).status === 200, "reviewers and permanent admins can");

  // Lost while the page is open: no waiting for a cache.
  access.find(AMY.email).canReviewAnswers = false;
  assert((await act(AMY, answer, "approve")).status === 403, "losing the tick works at once");
  access.docs = access.docs.filter((d) => d.email !== BEN.email);
  assert((await act(BEN, answer, "approve")).status === 403, "so does being removed");
  assert(answer.status === "review", "still nothing changed");
}

async function testGranting() {
  reset();
  const staff = () => access.find(STAFF.email);
  for (const body of [
    { canReviewAnswers: true }, { discordUserId: "310000000000000009" }, { name: "Sam", canReviewAnswers: true },
  ]) {
    assert((await patchAccess(STAFF, STAFF, body)).status === 403, `nobody can give themselves ${JSON.stringify(body)}`);
  }
  assert(staff().name === "staff" && !staff().canReviewAnswers && !staff().discordUserId, "nothing was saved");
  access.add({ email: "reports@example.com", canReviewReports: true });
  assert((await patchAccess({ id: "r", email: "reports@example.com" }, STAFF, { canReviewAnswers: true })).status === 403, "report access can't give it");
  assert((await patchAccess(AMY, STAFF, { canReviewAnswers: true, canReviewReports: true })).status === 403, "nor can answers give reports");
  assert(!staff().canReviewAnswers, "and neither half is saved");

  assert((await patchAccess(AMY, STAFF, { canReviewAnswers: true })).status === 200, "a reviewer can give it");
  assert((await patchAccess(AMY, AMY, { discordUserId: "310000000000000005" })).status === 403, "nobody sets their own Discord ID");
  assert((await patchAccess({ ...AMY, email: "Amy@Example.com" }, AMY, { discordUserId: "" })).status === 403, "however their email is written");
  assert((await patchAccess(AMY, STAFF, { discordUserId: HELPER_ID })).status === 409, "one person per Discord ID");
  for (const bad of ["123", "abc", "<@310000000000000001>", 5]) {
    assert((await patchAccess(AMY, STAFF, { discordUserId: bad })).status === 400, `not an ID: ${bad}`);
  }
  assert((await patchAccess(AMY, STAFF, { discordUserId: " 310000000000000009 " })).status === 200, "a reviewer sets someone else's");
  assert(staff().discordUserId === "310000000000000009" && !staff().canReviewReports, "and only that");
  const admin = access.add({ email: ADMIN.email });
  assert((await patchAccess(AMY, ADMIN, { canReviewAnswers: false })).status === 400 && admin, "permanent admins keep it");

  session.signedIn = AMY;
  const seen = await read(await routes.access.GET());
  assert(seen.canGrantAnswers === true && seen.canGrantReports === false, "the page knows which ticks can be given");
}

async function testSelfApproval() {
  reset();
  const answer = await add();
  for (const action of ["approve", "request", "reject"]) {
    const refused = await act(HELPER, answer, action);
    assert(refused.status === 409 && refused.error.includes("someone else"), `the helper can't ${action} through the API`);
  }
  assert((await list(HELPER)).items[0].isOwn && (await list(HELPER)).items[0].problems.approve, "the page says so");

  // Without a Discord ID nobody can tell whether it's theirs.
  access.find(HELPER.email).discordUserId = "";
  assert((await act(HELPER, answer, "approve")).status === 409, "taking the ID off doesn't help");
  assert((await edit(HELPER, answer, { title: "Mine" })).status === 409, "nor with editing");
  assert((await list(HELPER)).isIdentified === false, "the page asks for the ID");
  assert((await act(ADMIN, answer, "approve")).status === 409, "admins aren't an exception");

  assert((await edit(AMY, answer, { title: "Edited" })).status === 200, "editing someone else's");
  assert((await act(AMY, answer, "approve")).status === 409, "means not approving it");
  // Sending who you are in the request changes nothing.
  assert((await act(AMY, answer, "approve", { actor: BEN, discordUserId: "310000000000000002", editorIds: [] })).status === 409, "whatever the request says");
  await edit(BEN, answer, { title: "Edited twice" });
  assert((await act(AMY, answer, "approve")).status === 409, "also after another edit");
  assert((await act(BEN, answer, "approve")).status === 409, "for both editors");
  access.find(STAFF.email).canReviewAnswers = true;
  access.find(STAFF.email).discordUserId = "310000000000000009";
  assert((await act(STAFF, answer, "approve")).status === 200, "someone who wrote none of it can");
  const last = answer.history.at(-1);
  assert(last.by.id === STAFF.id && last.reason === "Checked" && last.at, "who, why and when are recorded");
}

async function testRevisions() {
  reset();
  const answer = await add();
  const [a, b] = await Promise.all([
    act(AMY, answer, "approve", { revision: 1 }),
    act(BEN, answer, "reject", { revision: 1 }),
  ]);
  assert([a, b].filter((r) => r.status === 200).length === 1, "of two reviewers at once, one counts");
  const lost = [a, b].find((r) => r.status !== 200);
  assert(lost.status === 409 && lost.item.revision === 2 && answer.history.length === 2, "the other sees what happened");
  assert((await act(AMY, answer, "approve", { revision: 1 })).status === 409, "a repeat changes nothing");

  reset();
  const next = await add();
  await edit(BEN, next, { title: "Ben's title" });
  const stale = await edit(AMY, next, { title: "Amy's title" }, { revision: 1 });
  assert(stale.status === 409 && stale.item.title === "Ben's title" && next.title === "Ben's title", "a stale page never overwrites");
  // Changed between the check and the write
  db.before = async (name) => {
    if (name !== "findOneAndUpdate") return;
    db.before = null;
    next.revision += 1;
  };
  assert((await act(AMY, next, "approve")).status === 409 && next.status === "review", "nor does a race");
}

async function testPublishing() {
  reset();
  const answer = await add();
  assert((await publish(AMY, answer)).status === 409, "nothing is published before approval");
  await act(AMY, answer, "approve");
  assert((await list(AMY, "?view=publish")).items[0].status === "approved" && !(await live()).length, "it waits to be published");

  fetched = [];
  for (const url of [
    "http://ralevel.com/a", "https://www.ralevel.com/a", "https://ralevel.com.evil.com/a", "https://user:pw@ralevel.com/a",
    "https://ralevel.com:8443/a", "https://ralevel.com@evil.com/a", "https://localhost/a", "https://169.254.169.254/a",
    "https://ralevel.com", "nonsense", "", null,
  ]) {
    assert((await publish(AMY, answer, url)).status === 400, `refused: ${url}`);
  }
  assert(!fetched.length, "and never opened");
  assert((await publish(AMY, answer, PAGE, { confirmed: false })).status === 400 && !fetched.length, "the text has to be compared");
  for (const [what, response] of [
    ["another host", () => redirect("https://evil.com/")], ["the same host", () => redirect("https://ralevel.com/login")],
    ["a missing page", () => new Response("", { status: 404 })], ["a broken page", () => new Response("", { status: 500 })],
    ["a file", () => new Response("{}", { headers: { "content-type": "application/json" } })], ["an outage", new Error("SECRET down")],
  ]) {
    site[PAGE] = response;
    const refused = await publish(AMY, answer);
    assert(refused.status === 400 && refused.error && !refused.error.includes("SECRET"), `refused: ${what}`);
    if (what.endsWith("host")) assert(refused.error.includes("redirects"), "it says that the address redirects");
  }
  assert(fetched.every((f) => f.options.redirect === "manual" && f.options.signal && f.url === PAGE), "redirects are never followed");
  assert(answer.status === "approved" && !(await live()).length, "still waiting");

  site[PAGE] = htmlPage;
  assert((await publish(HELPER, answer, ` ${PAGE} `)).item.url === PAGE, "any reviewer can confirm the page");
  assert((await live()).length === 1 && (await list(AMY, "?view=live")).total === 1, "then it's live");

  await edit(AMY, answer, { explanation: "Corrected." });
  assert(answer.status === "review" && !(await live()).length, "a correction takes it down until it's reviewed");
  await act(BEN, answer, "approve");
  assert(!(await live()).length, "and until the page is confirmed again");
  await publish(BEN, answer);
  assert((await live()).length === 1, "then it's back");

  assert((await act(BEN, answer, "withdraw")).status === 200 && !(await live()).length, "withdrawn");
  assert(answer.expiresAt && (await list(AMY, "?view=closed")).total === 1, "and deleted after 90 days");
  assert((await publish(BEN, answer)).status === 409, "it can't go straight back");
  await edit(AMY, answer, {});
  assert(answer.status === "review" && answer.expiresAt === null, "only through a new review");
}

async function testExpiry() {
  reset();
  const answer = await add();
  await act(AMY, answer, "approve");
  await publish(AMY, answer);
  answer.reviewBy = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { items, counts } = await list(AMY, "?view=update");
  assert(items[0].isExpired && counts.live === 0 && !(await live()).length, "an expired answer waits for an update");
  assert((await publish(AMY, answer)).status === 409, "it can't be confirmed again as it is");
  await edit(AMY, answer, { reviewBy: addMonths(new Date(), 12) });
  assert(answer.status === "review" && (await act(AMY, answer, "approve")).status === 409, "a new date needs someone else's approval");
  assert((await act(BEN, answer, "approve")).status === 200, "which can be anyone else");
}

async function testBadRequests() {
  reset();
  const answer = await add();
  const other = await add({ guildId: OTHER_GUILD });
  assert((await act(AMY, other, "approve")).status === 404 && other.status === "review", "another server's entry can't be changed");
  assert((await list(AMY, `?guildId=${OTHER_GUILD}`)).total === 1, "or listed");
  for (const id of ["f".repeat(24), "nope", "[object Object]"]) {
    assert((await send(AMY, id, { action: "approve", revision: 1, reason: "x" })).status === 404, `${id} isn't an answer`);
  }
  const good = { action: "approve", revision: 1, reason: "Fine" };
  for (const body of [
    "not json", null, { ...good, action: "publishNow" }, { ...good, action: "constructor" }, { ...good, action: { $ne: "" } },
    { ...good, revision: "1" }, { ...good, revision: { $gt: 0 } }, { ...good, reason: "  " }, { ...good, reason: "x".repeat(501) },
    { ...good, action: "edit" }, { ...good, action: "edit", content: { ...CONTENT, title: { $ne: "" } } },
  ]) {
    assert((await send(AMY, answer._id, body)).status === 400, `refused: ${JSON.stringify(body)}`);
  }
  const year = new Date().getUTCFullYear() + 1;
  for (const change of [
    { title: "" }, { title: "x".repeat(91) }, { topicId: "9702-99" }, { topicId: "constructor" }, { years: "2019–2021" },
    { reviewBy: "2020-01-01" }, { reviewBy: addMonths(new Date(), 13) }, { source: `9702/22 May/June ${year}` },
    { explanation: "Ask <@200000000000000001>" }, { explanation: "https://discord.gg/abc" },
  ]) {
    assert((await edit(AMY, answer, change)).status === 400, `refused: ${JSON.stringify(change).slice(0, 60)}`);
  }
  assert((await edit(AMY, answer, {})).status === 400, "an edit has to change something");
  await edit(AMY, answer, { title: "Fine", status: "published", nominatorId: "", url: PAGE });
  assert(answer.status === "review" && answer.nominatorId === HELPER_ID && !answer.url, "extra fields are ignored");
  for (const query of ["?view=all", "?page=0", "?page=x"]) {
    assert((await list(AMY, query)).status === 400, `${query} is refused`);
  }
}

async function testFailures() {
  reset();
  const answer = await add();
  db.fail = Object.assign(new Error(`validation failed: ${CONTENT.explanation}`), { name: "ValidationError" });
  const seen = await list(AMY);
  const done = await edit(AMY, answer, { title: "Changed" });
  db.fail = null;
  assert(seen.status === 500 && done.status === 500 && !`${seen.error}${done.error}`.includes("SECRET"), "failures are plain errors");
  assert(answer.title === CONTENT.title, "and nothing is half saved");
}

async function testGaps() {
  reset();
  const gaps = fakeCollection(TopicGap);
  const month = new Date().toISOString().slice(0, 7);
  gaps.docs.push(
    { _id: "1", guildId: GUILD, month, topicId: "9702-2", searches: 3 },
    { _id: "2", guildId: GUILD, month: "2020-01", topicId: "other", searches: 9 },
    { _id: "3", guildId: OTHER_GUILD, month, topicId: "other", searches: 9 },
  );
  for (const [user, status] of [[null, 401], [OUTSIDER, 403], [STAFF, 200]]) {
    session.signedIn = user;
    const seen = await read(await routes.gaps.GET());
    assert(seen.status === status && (status === 200 || !seen.items), `totals answer ${status}: ${seen.status}`);
    if (status === 200) {
      assert(seen.items.length === 1 && seen.items[0].searches === 3 && !("guildId" in seen.items[0]), "this server's last 12 months");
    }
  }
  gaps.fail = new Error("mongo down");
  assert((await read(await routes.gaps.GET())).status === 500, "a failed read says so");
}

function testExport() {
  const { buildWebsiteCopy } = require(path.join(SRC, "app/(dashboard)/ops/answers/answerExport.ts"));
  const text = buildWebsiteCopy({
    ...CONTENT, redditUrl: "https://www.reddit.com/r/alevel/comments/abc123/", history: [{ by: AMY }], nominatorId: HELPER_ID,
  });
  for (const part of [CONTENT.title, CONTENT.explanation, CONTENT.misconception, CONTENT.source, "Topic 2", "2025–2027"]) {
    assert(text.includes(part), `the website copy has: ${part}`);
  }
  assert(!/reddit|discord|example\.com|3000000/i.test(text), "and no links back to people");
}

function testPrivacy() {
  assert(bodies.length > 80, "responses were checked");
  const answers = bodies.filter((body) => body.includes('"answerNo"'));
  for (const body of answers) {
    assert(!body.includes(HELPER_ID) && !/nominatorId|editorIds|previewId/.test(body), `a response names the helper: ${body}`);
  }
  assert(answers.length > 20 && !/SECRET|zorble/i.test(logs.join("\n")), `logs hold no text: ${logs}`);
  const generic = fs.readdirSync(path.join(SRC, "app/api/ops"), { recursive: true })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => fs.readFileSync(path.join(SRC, "app/api/ops", file), "utf8"))
    .join("\n");
  assert(generic && !/CommunityAnswer|TopicGap|DashboardAccess/i.test(generic), "answers aren't in the generic collection routes");
}

async function main() {
  process.env.GUILD_ID = GUILD;
  process.env.DASHBOARD_ADMIN_EMAILS = ADMIN.email;
  const capture = captureLogs();
  ({ logs } = capture);
  try {
    routes = loadRoutes(
      {
        answers: "app/api/answers/route.ts",
        answer: "app/api/answers/[id]/route.ts",
        access: "app/api/access/route.ts",
        accessEntry: "app/api/access/[id]/route.ts",
        gaps: "app/api/study/topic-gaps/route.ts",
      },
      { TopicGap },
    );
    await testAccess();
    await testGranting();
    await testSelfApproval();
    await testRevisions();
    await testPublishing();
    await testExpiry();
    await testBadRequests();
    await testFailures();
    await testGaps();
    testExport();
    testPrivacy();
  } finally {
    capture.stop();
  }
  console.log("verify-answers-api: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  console.error("verify-answers-api failed:", err.stack);
  process.exit(1);
});
