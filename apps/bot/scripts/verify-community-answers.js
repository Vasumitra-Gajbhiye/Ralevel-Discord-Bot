/**
 * Offline checks for reviewed answers: suggesting them from the help queue, the
 * review rules, what /resource shows, the topic totals and data deletion.
 * Uses stubs and made-up IDs only — never connects to Mongo, Redis or Discord.
 * The dashboard's own checks are in apps/web/scripts/verify-answers-api.js.
 */
const {
  HOUR, GUILD, PHYSICS, SHARED, CHEMISTRY, HELPERS, MODS, STUDENT,
  assert, world, client, configure, reset, setExams,
  interact, press, choose, submit,
} = require("./helpers/fakeHelpServer");
const {
  ANSWER_MAX_WAITING, ANSWER_RETENTION_DAYS, CommunityAnswer, TopicGap,
  addMonths, applyAnswerAction, buildDefaultStudy, deleteAnswerData, isStudyFeatureEnabled,
  listAnswers, nominateAnswer, normalizeAnswerContent, normalizeAnswerUrl, parseRedditUrl, solveQuestion,
} = require("@ralevel/db");
const { RESOURCES } = require("@ralevel/shared/resourceCatalogue");
const { mentionsUnreleasedPaper } = require("@ralevel/shared/cambridgePapers");
const { STUDY_TOPICS, getTopic } = require("@ralevel/shared/studyTopics");
const { communityAnswersSystem } = require("../systems/communityAnswers");
const { helpQueueSystem } = require("../systems/helpQueue");
const studySystem = require("../systems/study");
const { ANSWER_CACHE_MS, clearAnswerCache, getPublishedAnswers } = require("../utils/publishedAnswers");
const { getQuestionTopicId } = require("../utils/topicGaps");
const { parseAnswerId } = require("../utils/answerMessages");

const AMY = "300000000000000001";
const BEN = "300000000000000002";
const amy = { user: AMY, roles: [HELPERS] };
const ben = { user: BEN, roles: [HELPERS] };
const DAY = 24 * HOUR;
const URL_1 = "https://ralevel.com/answers/zorbles";
const TEXT = {
  title: "Why zorbles fall together",
  explanation: "SECRETEXPLANATION A heavier zorble needs more force, and it has more.",
  misconception: "SECRETMISTAKE Heavier things fall faster.",
  source: "9702 syllabus 2.1",
};
const CONTENT = { ...TEXT, topicId: "9702-2", years: "2025–2027", reviewBy: addMonths(new Date(), 6) };
const errors = [];

const on = (options) => ({ answers: true, ...options });
const start = (options) => reset(on(options));
const saved = (no = 1) => world.answers.docs.find((a) => a.answerNo === no);
const optionValues = (view) => view.menu.options.map((o) => o.value);
/** The preview's nth menu: 0 topic, 1 years, 2 review date. */
const chooseNth = (view, n, value, props) => {
  const menu = view.controls.filter((c) => c.options)[n];
  return interact("menu", { on: view, customId: menu.custom_id, values: [value], ...props });
};

async function rejects(promise, message) {
  try {
    await promise;
  } catch {
    return;
  }
  throw new Error(message);
}

/* ================= SUGGESTING ================= */

async function addSolvedQuestion({ on: channelId = PHYSICS, no = 1 } = {}) {
  const subjectId = { [PHYSICS]: "physics", [CHEMISTRY]: "chemistry", [SHARED]: "maths" }[channelId];
  world.questions.docs.push({
    _id: `q${no}`,
    questionNo: no,
    previewId: `p${no}`,
    guildId: GUILD,
    channelId,
    subjectId,
    askerId: STUDENT,
    status: "open",
    threadId: `71000000000000000${no}`,
    createdAt: new Date(),
    waitingSince: new Date(),
    revision: 1,
  });
  await solveQuestion({ threadId: `71000000000000000${no}`, askerId: STUDENT, replyId: "9", repliedAt: new Date() });
}

const openQueue = (props) => interact("command", { commandName: "helper", ...props });

async function openHub(props = amy) {
  const queue = await openQueue(props);
  return press(queue, "Reviewed answers", props);
}

async function openPreview(props = amy, text = TEXT) {
  const levels = await choose(await openHub(props), "1", props);
  const topics = await choose(levels, "9702.AS", props);
  const form = await choose(topics, "9702-2", props);
  return submit(form, text, props);
}

async function testNominate() {
  start();
  await addSolvedQuestion();
  await addSolvedQuestion({ on: SHARED, no: 2 });
  const hub = await openHub();
  assert(hub.content.includes("<#710000000000000001>") && !hub.content.includes("Q2"), "solved questions with a topic list");
  const levels = await choose(hub, "1", amy);
  assert(optionValues(levels).join() === "9702.AS,9702.A2", "only the question's course");
  const topics = await choose(levels, "9702.AS", amy);
  assert(/from scratch.*names.*unreleased/.test(topics.content), "it says what must not be in it");
  const form = await choose(topics, "9702-2", amy);
  assert(form.inputs.length === 4 && form.inputs.every((i) => !i.value), "nothing is copied into the form");
  assert(form.inputs.some((i) => /No names, student messages or unreleased/.test(i.placeholder)), "the form says so too");

  let preview = await submit(form, TEXT, amy);
  assert(preview.content.includes("Nothing is sent yet") && !world.answers.docs.length, "a preview saves nothing");
  assert(preview.embeds[0].description === TEXT.explanation, "it shows the text");
  preview = await chooseNth(preview, 1, "2028", amy);
  preview = await chooseNth(preview, 0, "9702-3", amy);
  const date = addMonths(new Date(), 3);
  preview = await chooseNth(preview, 2, date.replaceAll("-", ""), amy);
  const edit = await press(preview, "Edit", amy);
  assert(edit.inputs.map((i) => i.value).join() === Object.values(TEXT).join(), "Edit keeps what was typed");
  preview = await submit(edit, { ...TEXT, title: "Why zorbles land together" }, amy);
  assert(preview.embeds[0].footer.text.includes("Topic 3") && preview.embeds[0].footer.text.includes("2028–2030"), "and the choices");

  // A double click, and two at once
  const results = await Promise.all([press(preview, "Send for review", amy), press(preview, "Send for review", amy)]);
  assert(results.filter(Boolean).length === 1 && results.find(Boolean).content.includes("Sent for review"), "one answer");
  assert((await press(preview, "Send for review", amy)).content.includes("as A1"), "a repeat says the same");
  assert(!(await press(preview, "Cancel", amy)).content.includes("Nothing was sent"), "a late Cancel doesn't claim otherwise");
  assert(world.answers.docs.length === 1, "saved once");
  const answer = saved();
  assert(answer.status === "review" && answer.origin === "question" && !answer.redditUrl, "it waits for review");
  assert(answer.topicId === "9702-3" && answer.years === "2028–2030" && answer.reviewBy === date, "as previewed");
  assert(!JSON.stringify(answer).includes(STUDENT) && !JSON.stringify(answer).includes("71000000"), "no link to the student");
}

async function testReddit() {
  start();
  const hub = await openHub();
  const form = await press(hub, "From Reddit", amy);
  for (const bad of [
    "https://www.reddit.com/user/someone", "http://www.reddit.com/r/alevel/comments/abc123/",
    "https://reddit.com.evil.com/r/alevel/comments/abc123/", "https://www.reddit.com/r/u_name/comments/abc123/",
    "https://www.reddit.com/r/alevel/", "https://name:pw@www.reddit.com/r/alevel/comments/abc123/", "javascript:alert(1)",
  ]) {
    const again = await submit(form, { url: bad }, amy);
    assert(again.content.includes("isn't a link to a public Reddit post") && again.content.includes(bad), `refused, and shown: ${bad}`);
  }
  const link = "https://old.reddit.com/r/alevel/comments/abc123/student_name_needs_help/?share=1";
  const levels = await submit(form, { url: link }, amy);
  const topics = await choose(levels, "9702.AS", amy);
  const preview = await submit(await choose(topics, "9702-2", amy), TEXT, amy);
  await press(preview, "Send for review", amy);
  assert(saved().origin === "reddit" && saved().redditUrl === "https://www.reddit.com/r/alevel/comments/abc123/", "stored without the title");
  assert(parseRedditUrl(link).postId === "abc123", "and parsed the same");
}

async function testAccess() {
  start();
  await addSolvedQuestion();
  const visitor = { user: STUDENT };
  assert(!(await openQueue(visitor))?.button?.("Reviewed answers"), "students don't get the button");

  const hub = await openHub();
  const preview = await openPreview();
  assert((await press(hub, "Your suggestions", ben)).content.includes("someone else"), "nobody else can use the buttons");
  for (const [why, props, expected] of [
    ["a lost role", { user: AMY }, "Only helpers"],
    ["a lost command", amy, "Only helpers"],
    ["another server", { ...amy, guild: { id: "1", channels: world.guild.channels } }, "Only helpers"],
  ]) {
    if (why === "a lost command") configure(on({ roles: { helper: ["mods"] } }));
    const refused = await press(preview, "Send for review", props);
    assert(refused.content.includes(expected) && refused.embeds[0].description === TEXT.explanation, `${why} is refused and keeps the text`);
    assert((await press(hub, "Your suggestions", props)).content.includes(expected), `${why} closes the list`);
    configure(on());
  }

  configure(on({ answers: false }));
  assert((await press(preview, "Send for review", amy)).content.includes("turned off"), "turned off midway");
  assert((await press(preview, "Edit", amy)).content.includes("turned off"), "for editing too");
  assert(!(await openQueue(amy)).button("Reviewed answers"), "and the button is gone");
  configure(on({ enabled: false }));
  assert((await press(preview, "Send for review", amy)).content.includes("turned off"), "it needs the help queue");
  configure(on());
  assert(!world.answers.docs.length, "nothing was saved");
  assert((await press(preview, "Send for review", amy)).content.includes("Sent"), "the same preview works again later");
}

async function testChecks() {
  start();
  await addSolvedQuestion();
  const preview = await openPreview();
  const send = async (view = preview) => {
    const result = await press(view, "Send for review", amy);
    assert(!world.answers.docs.length, `nothing is saved: ${result.content}`);
    assert(result.embeds[0].title === view.embeds[0].title && result.button("Send for review"), "the text and buttons stay");
    return result.content;
  };

  setExams([PHYSICS]);
  assert((await send()).includes("restricted"), "an exam that started after the preview");
  assert((await press(preview, "Edit", amy)).content.includes("restricted"), "Edit is closed too");
  setExams([CHEMISTRY]);
  const other = await openPreview(amy, { ...TEXT, explanation: "This is really about 9701." });
  assert(other.content.includes("Chemistry") && other.embeds[0].description.includes("9701"), "a restricted subject named in the text");
  assert((await send(other)).includes("restricted"), "is refused when sent too");
  setExams(new Error("down"));
  assert((await send()).includes("can't confirm"), "unknown counts as restricted");
  setExams([]);

  const year = new Date().getUTCFullYear() + 1;
  const unreleased = await openPreview(amy, { ...TEXT, source: `9702/22 May/June ${year} Q3` });
  assert(unreleased.content.includes("series isn't over"), "unreleased papers");
  assert((await send(unreleased)).includes("series isn't over"), "are refused when sent too");
  assert(mentionsUnreleasedPaper(`see 9702/22 May/June 2024 and 9702/22 May/June ${year}`), "also after a released one");
  for (const [field, value, expected] of [
    ["explanation", "as <@200000000000000001> said", "mentions"],
    ["explanation", "see https://discord.com/channels/1/2", "links to Discord"],
    ["source", "https://www.reddit.com/r/alevel/comments/abc", "links to Reddit"],
    ["source", "ask me@example.com", "email"],
    ["title", "[click](https://evil.example)", "title"],
  ]) {
    assert((await send(await openPreview(amy, { ...TEXT, [field]: value }))).includes(expected), `refused: ${value}`);
  }

  world.questions.docs[0].status = "open";
  assert((await send()).includes("isn't solved anymore"), "a reopened question");
  world.questions.docs.length = 0;
  world.answers.fail = Object.assign(new Error(TEXT.explanation), { name: "MongoError" });
  const failed = await press(preview, "Send for review", amy);
  assert(failed.content.includes("couldn't confirm") && failed.embeds[0].description === TEXT.explanation, "a failed save keeps the text");
  world.answers.fail = null;
  assert((await press(failed, "Send for review", amy)).content.includes("Sent"), "a deleted question doesn't matter, and a retry works");

  // An outage while the form is submitted
  start();
  await addSolvedQuestion();
  const form = await press(await openPreview(), "Edit", amy);
  world.questions.fail = new Error("down");
  const kept = await submit(form, TEXT, amy);
  world.questions.fail = null;
  assert(kept.content.includes("couldn't check") && kept.embeds[0].title === TEXT.title, "typed text survives an outage");
  await rejects(nominateAnswer({ guildId: GUILD, previewId: "x", nominatorId: AMY, origin: "question", content: { ...CONTENT, title: "" } }), "the store checks content too");
}

async function testOwn() {
  start();
  await addSolvedQuestion();
  const preview = await openPreview();
  await press(preview, "Send for review", amy);
  const retry = await press({ ...preview, embeds: [{ ...preview.embeds[0], title: "Other" }], id: preview.id }, "Send for review", amy);
  assert(retry.content.includes("already sent this one") && retry.embeds[0].title === "Other", "a changed preview never silently counts as sent");
  assert(world.answers.docs.length === 1 && saved().title === TEXT.title, "and is not saved twice");
  const other = await openPreview();
  assert((await press(other, "Cancel", amy)).content.includes("Nothing was sent"), "Cancel");
  assert((await press(other, "Send for review", amy)) === null && world.answers.docs.length === 1, "nothing is sent after that");

  await act(saved(), "request", REVIEWER, { reason: "Name the forces." });
  const openOwn = async (props = amy) => {
    const list = await press(await openHub(props), "Your suggestions", props);
    return list.menu ? choose(list, "1", props) : list;
  };
  const own = await openOwn();
  assert(own.content.includes("Name the forces.") && !own.content.includes("reviewer@"), "the reason, not who gave it");
  assert((await openOwn(ben)).content.includes("haven't suggested"), "only your own");
  const form = await press(own, "Edit", amy);
  const changed = await submit(form, { ...TEXT, title: "Forces on zorbles" }, amy);
  assert((await press(changed, "Send for review", amy)).content.includes("A1"), "sent again");
  assert(saved().status === "review" && saved().title === "Forces on zorbles" && world.answers.docs.length === 1, "as the same entry");

  // Changed by a reviewer after it was opened
  const open = await openOwn();
  const mine = await submit(await press(open, "Edit", amy), { ...TEXT, title: "Mine" }, amy);
  await act(saved(), "edit", REVIEWER, { content: { ...CONTENT, title: "Theirs" } });
  const stale = await press(mine, "Send for review", amy);
  assert(stale.content.includes("changed after you opened it") && stale.embeds[0].title === "Mine", "nothing is overwritten or lost");
  assert(saved().title === "Theirs", "the newer text stays");
  await act(saved(), "approve", OTHER);
  assert(!(await openOwn()).button("Edit"), "an approved answer can't be edited in Discord");
  assert((await press(mine, "Send for review", amy)).content.includes("can't be changed"), "not with an old form either");

  start();
  for (let i = 0; i < ANSWER_MAX_WAITING; i += 1) await add({ previewId: `p${i}`, publish: false });
  await addSolvedQuestion();
  const sixth = await openPreview();
  assert((await press(sixth, "Send for review", amy)).content.includes(`${ANSWER_MAX_WAITING} suggestions waiting`), "a limit on waiting ones");
  Object.assign(saved(), { everApproved: true });
  assert((await press(sixth, "Send for review", amy)).content.includes("Sent"), "ones staff are correcting don't count");
  world.answers.docs.pop();
  assert(optionValues(await press(await openHub(), "Your suggestions", amy)).length === ANSWER_MAX_WAITING, "all listed");
}

/* ================= REVIEW ================= */

const staff = (id, discordUserId = "") => ({ id, email: `${id}@example.com`, name: "", discordUserId });
const REVIEWER = staff("reviewer", "310000000000000001");
const OTHER = staff("other", "310000000000000002");
const AMY_STAFF = staff("amy", AMY);

const act = (answer, action, actor, fields = {}) =>
  applyAnswerAction({
    guildId: GUILD,
    answerId: answer._id,
    action,
    revision: answer.revision,
    reason: "Checked against the syllabus.",
    actor,
    ...fields,
  });

/** An answer in the store, published unless told otherwise. */
async function add({ previewId = "p", nominatorId = AMY, publish = true, url = URL_1, ...content } = {}) {
  const { answerNo } = await nominateAnswer({
    guildId: GUILD, previewId, nominatorId, origin: "question", content: { ...CONTENT, ...content },
  });
  if (publish) {
    assert((await act(saved(answerNo), "approve", REVIEWER)).ok, "approved");
    assert((await act(saved(answerNo), "publish", REVIEWER, { url })).ok, "published");
  }
  clearAnswerCache();
  return answerNo;
}

async function testReview() {
  start();
  await add({ publish: false });
  const before = structuredClone(saved());
  for (const [who, actor, action] of [
    ["the helper", AMY_STAFF, "approve"], ["the helper", AMY_STAFF, "reject"], ["the helper", AMY_STAFF, "request"],
    ["an unidentified reviewer", staff("nobody"), "approve"], ["an unidentified reviewer", staff("nobody"), "edit"],
  ]) {
    const refused = await act(saved(), action, actor, { content: { ...CONTENT, title: "New" } });
    assert(!refused.ok && refused.status === 409, `${who} can't ${action}`);
  }
  assert(JSON.stringify(saved()) === JSON.stringify(before), "and nothing changed");
  assert((await act(saved(), "approve", REVIEWER, { reason: " " })).status === 400, "a reason is needed");
  assert((await act(saved(), "publish", REVIEWER, { url: URL_1 })).status === 409, "publishing needs approval");
  assert((await act(saved(), "constructor", REVIEWER)).status === 400, "unknown actions");
  assert((await act(saved(), "approve", REVIEWER, { guildId: "1" })).status === 404, "another server's entry");

  // Two reviewers at once, and a repeated click
  const old = structuredClone(saved());
  const both = await Promise.all([act(old, "approve", REVIEWER), act(old, "reject", OTHER)]);
  assert(both.filter((r) => r.ok).length === 1 && saved().history.length === 2, "only one counts");
  assert(both.find((r) => !r.ok).answer.revision === 2, "the other gets the current version");
  assert((await act(old, "approve", REVIEWER)).status === 409, "a repeat changes nothing");

  // Edits need someone else, whoever suggested it
  start();
  await add({ publish: false });
  assert((await act(saved(), "edit", REVIEWER, { content: { ...CONTENT, title: "Edited" } })).ok, "a reviewer can edit");
  assert(!(await act(saved(), "approve", REVIEWER)).ok, "but not approve their own edit");
  assert(!(await act(saved(), "approve", AMY_STAFF)).ok, "nor can the helper");
  assert((await act(saved(), "approve", OTHER)).ok, "someone else can");
  assert((await act(saved(), "edit", REVIEWER, { content: { ...CONTENT, title: "Again" } })).ok && saved().status === "review", "an edit after approval needs a new review");
  assert(!(await act(saved(), "approve", REVIEWER)).ok, "again by someone else");

  const { items } = await listAnswers({ guildId: GUILD, view: "review", viewer: AMY_STAFF });
  assert(items[0].isOwn && !JSON.stringify(items).includes(AMY), "reviewers don't see who suggested it");
  assert(!(await listAnswers({ guildId: "1", viewer: OTHER })).items.length, "nor another server's");

  await act(saved(), "reject", OTHER);
  assert(Math.round((saved().expiresAt - Date.now()) / DAY) === ANSWER_RETENTION_DAYS, "a rejected one is deleted later");
}

function testUrls() {
  for (const bad of [
    "http://ralevel.com/a", "https://www.ralevel.com/a", "https://ralevel.com.evil.com/a", "https://evil.com/ralevel.com",
    "https://ralevel.com@evil.com/a", "https://user:pw@ralevel.com/a", "https://ralevel.com:8443/a", "https://ralevel.com:443/a",
    "https://ralevel.com\\@evil.com/a", "https://rаlevel.com/a", "https://ralevel.com./a", "https:/ralevel.com/a", "//ralevel.com/a",
    "https://ralevel.com", "https://ralevel.com/", "https://ralevel.com/a b", "https://xn--ralevel.com/a", "javascript:alert(1)",
    "ralevel.com/a", "", null, 5, {}, `https://ralevel.com/${"a".repeat(400)}`, "https://ralevel.com/a\nhttps://evil.com",
  ]) {
    assert(normalizeAnswerUrl(bad) === null, `refused: ${bad}`);
  }
  assert(normalizeAnswerUrl(` ${URL_1} `) === URL_1, "a normal page");
  assert(normalizeAnswerUrl("https://ralevel.com/a(b)") === "https://ralevel.com/a%28b%29", "brackets can't end a link");
}

/* ================= /resource ================= */

const search = (query, props = {}) =>
  interact("command", {
    commandName: "resource",
    mayBePublic: true,
    options: { getString: (name) => (name === "query" ? query : null) },
    ...props,
  });
async function suggest(query) {
  let choices;
  await interact("autocomplete", {
    commandName: "resource",
    isAutocomplete: () => true,
    options: { getFocused: () => query, getString: () => null },
    respond: async (list) => (choices = list),
  });
  return choices;
}
const shows = (view) => JSON.stringify(view).includes(URL_1);

/** Everywhere an answer could still turn up. */
async function assertHidden(why, card) {
  clearAnswerCache();
  assert(!shows(await search("zorbles")), `${why}: not in search`);
  assert(!shows(await search("9702 kinematics")), `${why}: not next to its topic`);
  assert(!(await suggest("zorbles")).some((c) => c.value === "answer-1"), `${why}: not suggested`);
  const byId = await search("answer-1");
  assert(!shows(byId) && byId.content.includes("isn't available right now"), `${why}: not from an old suggestion`);
  const menu = await interact("menu", { customId: `resource:pick:${STUDENT}`, values: ["answer-1"], on: { id: "1" } });
  assert(!shows(menu), `${why}: not from an old menu`);
  for (const label of ["Helpful", "Still stuck"]) {
    const copy = { ...card, id: `${why}-${label}` };
    assert(!shows(await press(copy, label)), `${why}: ${label} removes the old card's links`);
  }
}

async function testResource() {
  start();
  assert(!shows(await search("zorbles")), "nothing yet");
  await add({ publish: false });
  clearAnswerCache();
  assert(!shows(await search("zorbles")), "a waiting answer never shows");
  await act(saved(), "approve", REVIEWER);
  clearAnswerCache();
  assert(!shows(await search("zorbles")) && !shows(await search("answer-1")), "approved but not published");
  await act(saved(), "publish", REVIEWER, { url: URL_1 });
  clearAnswerCache();

  const card = await search("zorbles");
  assert(shows(card) && JSON.stringify(card.embeds).includes("Reviewed answer"), "found once published");
  assert(shows(await search("answer-1")) && (await suggest("zorbles")).some((c) => c.value === "answer-1"), "in autocomplete too");
  const topic = await search("9702 kinematics");
  assert(shows(topic) && topic.controls[0].url !== URL_1, "next to the lesson on its topic, not instead of it");
  assert(!shows(await search("9702 kinematics flashcards")), "not when something else was asked for");
  assert(!JSON.stringify([card, topic]).includes("SECRET"), "only the title and link");
  assert(shows(await press({ ...card, id: "ok" }, "Still stuck")), "a live answer stays on the card");

  setExams([PHYSICS]);
  for (const view of [await search("zorbles"), await search("answer-1"), await press({ ...card, id: "lock" }, "Helpful")]) {
    assert(!shows(view), "restricted subjects stay hidden");
  }
  const hidden = await suggest("zorbles");
  assert(hidden.length === 1 && hidden[0].name.startsWith("🔴") && hidden[0].value === "9702", "autocomplete only says it's locked");
  assert(!/zorble|answer-1/i.test(JSON.stringify(hidden)), "without naming the answer");
  setExams([]);

  configure(on({ answers: false }));
  await assertHidden("off", card);
  configure(on());

  const { reviewBy } = saved();
  saved().reviewBy = new Date(Date.now() - DAY).toISOString().slice(0, 10);
  await assertHidden("expired", card);
  saved().reviewBy = reviewBy;

  for (const url of ["https://evil.com/x", "https://ralevel.com:444/x", ""]) {
    saved().url = url;
    clearAnswerCache();
    assert(!JSON.stringify(await search("zorbles")).includes("Why zorbles"), `a bad stored URL is never linked: ${url}`);
  }
  saved().url = URL_1;

  await act(saved(), "edit", OTHER, { content: { ...CONTENT, title: "Zorbles again" } });
  await assertHidden("edited", card);
  assert((await act(saved(), "approve", REVIEWER)).ok, "approved again");
  await assertHidden("approved again, page not confirmed", card);
  assert((await act(saved(), "publish", REVIEWER, { url: URL_1 })).ok, "confirmed again");
  clearAnswerCache();
  assert(shows(await search("zorbles")), "and back");

  await act(saved(), "withdraw", AMY_STAFF);
  await assertHidden("withdrawn", card);
}

async function testCacheAndOutage() {
  start();
  await add();
  const now = new Date();
  assert((await getPublishedAnswers(now)).length === 1, "loaded");
  await act(saved(), "withdraw", REVIEWER);
  assert(ANSWER_CACHE_MS <= 15_000, "a cached answer lasts less than 15 seconds");
  assert(!(await getPublishedAnswers(new Date(now.getTime() + ANSWER_CACHE_MS))).length, "then a withdrawal counts");
  assert(!(await getPublishedAnswers(new Date(now.getTime() - 1000))).length, "whatever the clock does");

  start();
  await add({ reviewBy: addMonths(new Date(), 1) });
  const day = (n) => new Date(`${addMonths(new Date(), 1)}T23:59:5${n}Z`);
  assert((await getPublishedAnswers(day(9))).length === 1, "shown on its last day");
  assert(!(await getPublishedAnswers(new Date(day(9).getTime() + 1500))).length, "a cached one still expires on time");

  start();
  await add();
  const card = await search("zorbles");
  world.answers.fail = new Error("SECRETEXPLANATION down");
  clearAnswerCache();
  assert((await search("9702 2.1")).controls[0].url, "the catalogue works while answers can't be read");
  assert((await search("answer-1")).content.includes("isn't available right now"), "an answer isn't guessed");
  assert(!shows(await press({ ...card, id: "down" }, "Helpful")), "nor kept on an old card");
  // A database that hangs
  world.answers.fail = null;
  world.answers.before = () => new Promise((resolve) => setTimeout(resolve, 5000).unref());
  clearAnswerCache();
  const began = Date.now();
  assert((await suggest("9702 kinematics")).length && Date.now() - began < 2000, "autocomplete answers in time");
  world.answers.before = null;

  // Cards sent before answers existed
  const old = await search("9702 2.1");
  const customId = old.button("Helpful").split(":").slice(0, -2).join(":");
  assert((await interact("button", { on: { ...old, id: "old" }, customId })).content.includes("Thanks"), "old buttons still work");
}

/* ================= TOTALS ================= */

const gaps = () => Object.fromEntries(world.gaps.docs.map((g) => [g.topicId, g]));
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function testGaps() {
  start();
  await search("9702 2.9");
  await search("gravitational fields of zorbles");
  await search("my name is Sam SECRETSEARCH");
  await search("edexcel physics");
  await settle();
  assert(gaps()["9702-2"]?.searches === 1, `a number that doesn't exist counts for its topic: ${JSON.stringify(gaps())}`);
  assert(gaps().other?.searches >= 2, "anything else is other");
  await search("9702 2.1");
  await settle();
  const total = world.gaps.docs.reduce((n, g) => n + (g.searches ?? 0), 0);
  assert(total === 4, "a search that found its page isn't a gap");
  await press(await search("9702 2.1"), "Still stuck");
  await settle();
  assert(gaps()["9702-2"].stillStuck === 1, "Still stuck counts for the page's topic");

  assert(getQuestionTopicId("I don't get kinematics SECRETQUESTION", ["9702"]) === "9702-2", "a topic named in a question");
  assert(getQuestionTopicId("help me", ["9702"]) === "other" && getQuestionTopicId("kinematics", ["9709"]) === "other", "or other");
  const form = await interact("command", { commandName: "helper" });
  const preview = await submit(form, { stuck: "I don't get kinematics SECRETQUESTION" });
  await press(preview, "Post question");
  await settle();
  assert(gaps()["9702-2"].questions === 1, "a posted question counts once");

  const stored = JSON.stringify(world.gaps.docs);
  assert(!/SECRET|Sam|zorble/.test(stored) && !stored.includes(STUDENT), "totals hold no text or names");
  assert(Object.keys(gaps()).every((id) => id === "other" || getTopic(id)), "only approved topics");
  const allowed = ["_id", "guildId", "month", "topicId", "searches", "stillStuck", "questions"];
  assert(world.gaps.docs.every((g) => Object.keys(g).every((k) => allowed.includes(k))), "and nothing else");
  assert(Object.keys(TopicGap.schema.paths).filter((k) => !allowed.includes(k)).join() === "__v", "the model has no other fields");

  const { writes } = world.gaps;
  world.gaps.fail = new Error("down");
  assert((await search("unknown thing")).content, "a failed count never breaks a search");
  await settle();
  world.gaps.fail = null;
  configure(on({ answers: false }));
  await search("unknown thing");
  await settle();
  assert(world.gaps.writes === writes, "nothing is counted while it's off");
}

/* ================= DATA AND SETTINGS ================= */

async function testPrivacy() {
  start();
  await add({ previewId: "a", publish: false });
  await add({ previewId: "b" });
  await add({ previewId: "c", nominatorId: BEN, publish: false });
  // Approved once, now edited and waiting again
  await add({ previewId: "d" });
  await act(saved(4), "edit", OTHER, { content: { ...CONTENT, title: "Newer" } });
  await deleteAnswerData(AMY);
  assert(world.answers.docs.map((a) => a.answerNo).join() === "2,3,4", "never approved ones are deleted");
  assert(!JSON.stringify(world.answers.docs).includes(AMY), "and the ID is gone from the rest");
  assert(saved(2).status === "published" && saved(3).nominatorId === BEN, "nothing else changes");
  assert(!(await act(saved(4), "approve", OTHER)).ok, "an edit still can't be approved by its author");
}

function testSettings() {
  assert(buildDefaultStudy().features.answers === false, "off by default");
  assert(!isStudyFeatureEnabled({}, "answers") && !isStudyFeatureEnabled(undefined, "answers"), "also for existing settings");
  assert(STUDY_TOPICS.length === 73 && new Set(STUDY_TOPICS.map((t) => t.id)).size === 73, "topics are unique");
  assert(!RESOURCES.some((r) => r.id.startsWith("answer-") || r.kind === "answer"), "no catalogue link can be mistaken for one");
  const longest = `ans:retopic:${"1".repeat(20)}:r${"a".repeat(21)}.${"b".repeat(10)}:9702-25:2025:20270101`;
  assert(longest.length <= 100 && parseAnswerId(longest)?.origin.length === 33, `custom IDs fit: ${longest.length}`);
  assert(!parseAnswerId("ans:send:1:q1:9702-2:2025:20270101"), "malformed IDs are refused");
  for (const reviewBy of ["2027-02-30", "2020-01-01", addMonths(new Date(), 13), "", null]) {
    assert(!normalizeAnswerContent({ ...CONTENT, reviewBy }).ok, `review date refused: ${reviewBy}`);
  }
  assert(CommunityAnswer.schema.indexes().some(([, o]) => o.expireAfterSeconds === 0), "retention is enforced by MongoDB");
}

async function main() {
  const { log } = console;
  const describe = (arg) => (arg instanceof Error ? arg.stack : typeof arg === "string" ? arg : JSON.stringify(arg));
  console.error = (...args) => errors.push(args.map(describe).join(" "));
  console.warn = console.error;
  console.log = console.error;
  require("../systems/commands")(client);
  studySystem(client);
  helpQueueSystem(client);
  communityAnswersSystem(client);
  try {
    testSettings();
    testUrls();
    for (const test of [
      testNominate, testReddit, testAccess, testChecks, testOwn, testReview, testResource,
      testCacheAndOutage, testGaps, testPrivacy,
    ]) {
      await test();
    }
    const leaked = errors.find((line) => /SECRET|zorble|abc123/i.test(line));
    assert(!leaked, `something written was logged: ${leaked}`);
  } catch (err) {
    log(errors.slice(-4).join("\n"));
    throw err;
  }
  log("verify-community-answers: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(`verify-community-answers failed: ${err.stack}\n`);
  process.exit(1);
});
