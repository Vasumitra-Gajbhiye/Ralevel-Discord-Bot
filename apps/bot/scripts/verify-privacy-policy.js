/**
 * Offline checks that the retention periods in docs/privacy-policy-update.md match
 * the code. The periods are read from the draft wording and compared with what the
 * real store functions save.
 * Uses stubs and made-up IDs only: never connects to Mongo, Redis or Discord.
 */
const fs = require("node:fs");
const path = require("node:path");
const {
  CommunityAnswer, Counter, ExamReminder, HelpQuestion, HelpStat, ManualLock, ReportCase, XpFlushGrant,
  applyAnswerAction, applyReportAction, closeQuestion, createReminder, fileReport,
  markPosted, reserveQuestion, setThreadLocked,
} = require("@ralevel/db");
const { fakeCollection } = require("./helpers/fakeCollection");
const { PENDING_KEY_TTL_SEC } = require("../utils/xpKeys");

const POLICY = path.join(__dirname, "../../../docs/privacy-policy-update.md");
const DAY = 24 * 60 * 60 * 1000;
const GUILD = "100000000000000001";
const CHANNEL = "100000000000000002";
const THREAD = "100000000000000003";
const MEMBER = "200000000000000001";
const AUTHOR = "200000000000000002";
const NOW = new Date("2027-01-10T12:00:00Z");
const STAFF = { id: "user_1", email: "staff@example.com", name: "Staff", discordUserId: AUTHOR };

const after = (days, from = NOW) => new Date(from.getTime() + days * DAY);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertTime(actual, expected, what) {
  assert(
    actual?.getTime() === expected.getTime(),
    `${what}: the policy says ${expected.toISOString()}, the code ${actual?.toISOString?.() ?? actual}`,
  );
}

/* ================= THE POLICY ================= */

// Where each period is stated. The number is what gets compared with the code.
const STATEMENTS = {
  xp: /deleted (\d+) days after the last message counted in the server/g,
  reports: /deleted (\d+) days after the case is closed/g,
  help: /deleted (\d+) days after the question is solved or closed/g,
  answers: /deleted (\d+) days after they are rejected or withdrawn/g,
  reminders: /otherwise (\d+) days? after the start time you entered/g,
};
const UNIT = "(?:second|minute|hour|day|week|month|year)s?";
const ANY_PERIOD = new RegExp(`\\d+[\\s-]${UNIT}\\b`, "i");
// "ninety days" or "a day after" would get past the checks above.
const IN_WORDS = new RegExp(
  `\\b(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen|twenty|thirty|sixty|ninety)[\\s-]${UNIT}\\b`,
  "i",
);

function readPolicy() {
  const [, rest] = fs.readFileSync(POLICY, "utf8").split("<!-- policy:start -->");
  const [draft, end] = rest?.split("<!-- policy:end -->") ?? [];
  assert(draft && end !== undefined, "the draft wording is between its two markers");
  return draft;
}

/** The days stated for each kind of data. Every period in the wording has to be one of them. */
function readPeriods(draft) {
  let rest = draft;
  const periods = {};
  for (const [name, pattern] of Object.entries(STATEMENTS)) {
    const found = [...draft.matchAll(pattern)];
    assert(found.length === 1, `the policy states the period for ${name} once, found ${found.length}`);
    periods[name] = Number(found[0][1]);
    rest = rest.replace(pattern, "");
  }
  for (const pattern of [ANY_PERIOD, IN_WORDS]) {
    const unchecked = pattern.exec(rest)?.[0];
    assert(!unchecked, `"${unchecked}" isn't compared with the code: add it to STATEMENTS`);
  }
  return periods;
}

/* ================= THE CODE ================= */

/** MongoDB has to delete at `expiresAt` itself, with no time added. */
function checkExpiryIndex(model) {
  const index = model.schema
    .indexes()
    .find(([keys, options]) => Object.keys(keys).join() === "expiresAt" && "expireAfterSeconds" in options);
  assert(index?.[1].expireAfterSeconds === 0, `${model.modelName} is deleted at expiresAt`);
}

async function checkReports(days) {
  const store = fakeCollection(ReportCase, { unique: [["guildId", "messageId"]] });
  const saved = () => store.docs[0];
  const report = (reporterId, now) =>
    fileReport({ guildId: GUILD, channelId: CHANNEL, messageId: THREAD, authorId: AUTHOR, reporterId, category: "scam", now });
  const close = async (action, now) => {
    const { _id: caseId, revision } = saved();
    const result = await applyReportAction({ guildId: GUILD, caseId, action, revision, reason: "Checked", actor: STAFF, now });
    assert(result.ok, result.error);
  };

  await report(MEMBER, NOW);
  assert(saved().expiresAt === null, "an open case is kept");
  await close("dismiss", NOW);
  assertTime(saved().expiresAt, after(days), "a dismissed report");
  await report("200000000000000003", after(1));
  assert(saved().expiresAt === null, "a case that is reported again is kept");
  await close("resolve", after(2));
  assertTime(saved().expiresAt, after(days, after(2)), "a report that was closed again");
}

async function checkHelpQuestions(days) {
  const store = fakeCollection(HelpQuestion, { unique: [["questionNo"], ["previewId"]] });
  fakeCollection(HelpStat);
  const saved = () => store.docs[0];
  const lock = (locked, now) => setThreadLocked({ questionNo: 1, locked, now });
  const ask = async () => {
    store.docs.length = 0;
    fakeCollection(Counter);
    await reserveQuestion({ guildId: GUILD, previewId: "1", askerId: MEMBER, channelId: CHANNEL, subjectId: "physics", now: NOW });
    await markPosted({ questionNo: 1, threadId: THREAD, cardId: "1" });
    assert(saved().expiresAt === null, "an open question is kept");
  };
  const close = () => closeQuestion({ questionNo: 1, actorId: MEMBER, reason: "withdrawn", now: NOW });

  // Locked after it was closed, and closed while it was locked
  for (const steps of [[close, () => lock(true, NOW)], [() => lock(true, NOW), close]]) {
    await ask();
    for (const step of steps) await step();
    assert(saved().expiresAt === null, "a record is kept while its thread is locked");
    await lock(false, after(days + 5));
    assertTime(saved().expiresAt, after(days), "a question whose thread was unlocked keeps its original date");
  }

  await ask();
  await close();
  assertTime(saved().expiresAt, after(days), "a closed question");
}

async function checkAnswers(days) {
  const store = fakeCollection(CommunityAnswer, { unique: [["answerNo"], ["previewId"]] });
  const act = async (status, action) => {
    store.docs.length = 0;
    const saved = await CommunityAnswer.create({
      answerNo: 1, guildId: GUILD, previewId: "1", origin: "question", nominatorId: MEMBER,
      title: "Title", explanation: "Explanation", misconception: "Mistake", source: "Source",
      topicId: "9702-2", years: "2025–2027", reviewBy: "2027-06-01",
      status, createdAt: NOW, updatedAt: NOW,
    });
    assert(saved.expiresAt === null, `an answer with the status ${status} is kept`);
    const result = await applyAnswerAction({
      guildId: GUILD, answerId: saved._id, action, revision: 1, reason: "Checked", actor: STAFF, now: NOW,
    });
    assert(result.ok, result.error);
    return store.docs[0].expiresAt;
  };
  assertTime(await act("review", "reject"), after(days), "a rejected answer");
  assertTime(await act("published", "withdraw"), after(days), "a withdrawn answer");
}

async function checkReminders(days) {
  fakeCollection(ExamReminder);
  const startsAt = after(20);
  const { reminder } = await createReminder({
    guildId: GUILD, userId: MEMBER, startsAt, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["day"], now: NOW,
  });
  assertTime(reminder.expiresAt, after(days, startsAt), "an exam reminder");
}

/** The document says that manual locks hold no user ID. */
function checkManualLocks() {
  const fields = Object.keys(ManualLock.schema.paths).filter((name) => name !== "__v").sort();
  assert(fields.join() === "_id,createdAt,guildId,updatedAt", `ManualLock has new fields: ${fields.join()}`);
}

async function main() {
  const draft = readPolicy();
  const periods = readPeriods(draft);
  assert(PENDING_KEY_TTL_SEC * 1000 === periods.xp * DAY, "pending XP counters expire when the policy says");
  for (const model of [ReportCase, HelpQuestion, CommunityAnswer, ExamReminder]) checkExpiryIndex(model);
  const hasNoLimit = XpFlushGrant.schema.indexes().every(([, options]) => !("expireAfterSeconds" in options));
  assert(
    hasNoLimit && draft.includes("**Activity records:** kept with no end date"),
    "activity records are kept with no end date, and the policy says so",
  );
  await checkReports(periods.reports);
  await checkHelpQuestions(periods.help);
  await checkAnswers(periods.answers);
  await checkReminders(periods.reminders);
  checkManualLocks();
  console.log("verify-privacy-policy: all checks passed");
}

main().catch((err) => {
  console.error("verify-privacy-policy failed:", err.message);
  process.exit(1);
});
