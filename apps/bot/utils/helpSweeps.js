/**
 * Work on the help queue that is due: unfinished postings, lapsed claims,
 * unanswered questions and exam locks. It all comes from the database, so a
 * restart only delays it, and it goes on after the queue is turned off.
 */
const {
  HELP_CLAIM_MS,
  countUnanswered,
  expireClaim,
  holdLockedRecords,
  listFinishedThreads,
  listHelpSubjects,
  listLapsedClaims,
  listOpenThreads,
  listUnanswered,
} = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { recoverPostings } = require("./helpPosting");
const { catchUpReply, lockThread, refreshCard, unlockThread } = require("./helpThreads");
const { STUDY_STATES, checkStudyAccess } = require("./studyPolicy");

// Threads locked or unlocked at the same time
const LOCK_CONCURRENCY = 5;
// Threads of finished questions per sweep, for each kind of work. There can be a
// month of them, and the other sweeps have to wait.
const FINISHED_BATCH = 100;

/** One question that can't be handled must not stop the others. */
async function forEachQuestion(questions, step, handle, concurrency = 1) {
  // The workers share one iterator, so each question is handled once.
  const waiting = questions.values();
  const work = async () => {
    for (const question of waiting) {
      try {
        await handle(question);
      } catch (err) {
        console.error(`[help] ${step} failed for question ${question.questionNo}:`, err.message);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, work));
}

async function sweepClaims(client, guildId, now) {
  const lapsed = await listLapsedClaims({ guildId, now });
  await forEachQuestion(lapsed, "Ending a claim", async (question) => {
    const { questionNo, assigneeId, claimExpiresAt } = question;
    const replied = await catchUpReply(client, question, {
      since: claimExpiresAt.getTime() - HELP_CLAIM_MS,
      isFrom: (id) => id === assigneeId,
    });
    if (!replied && (await expireClaim({ questionNo, now })).ok) {
      await refreshCard(client, questionNo);
    }
  });
}

async function sweepUnanswered(client, guildId, now) {
  const waiting = await listUnanswered({ guildId, now });
  await forEachQuestion(waiting, "Counting an unanswered question", async (question) => {
    const replied = await catchUpReply(client, question, {
      since: question.createdAt.getTime(),
      isFrom: (id) => id !== question.askerId,
    });
    if (!replied) await countUnanswered(question);
  });
}

// Kind of work -> last question of its previous batch. Going on from there keeps
// threads that can't be changed from blocking the ones after them.
const batchEnds = new Map();

async function nextFinished(kind, request) {
  const questions = await listFinishedThreads({
    ...request,
    before: batchEnds.get(kind),
    limit: FINISHED_BATCH,
  });
  if (questions.length < FINISHED_BATCH) batchEnds.delete(kind);
  else batchEnds.set(kind, questions.at(-1).questionNo);
  return questions;
}

/** Exam locks don't reach threads, so question threads are locked here. */
async function sweepLocks(client, guildId, now) {
  await holdLockedRecords({ guildId });
  const guild = client.guilds.cache.get(guildId) ?? null;
  const states = new Map();
  for (const subjectId of await listHelpSubjects({ guildId })) {
    // null: a restriction counts whether or not the queue is on.
    const { state } = await checkStudyAccess({ feature: null, subject: subjectId, guild, now });
    states.set(subjectId, state);
  }
  // "Can't confirm" is neither: the restriction may still be there.
  const subjectsIn = (state) => [...states.keys()].filter((id) => states.get(id) === state);
  const restricted = subjectsIn(STUDY_STATES.restricted);
  const unrestricted = subjectsIn(STUDY_STATES.unrestricted);

  const follow = (questions) =>
    forEachQuestion(
      questions,
      "Locking a thread",
      async (question) => {
        const { subjectId, threadLocked } = question;
        if (restricted.includes(subjectId)) await lockThread(client, question);
        else if (threadLocked && unrestricted.includes(subjectId)) {
          await unlockThread(client, question, now);
        }
      },
      LOCK_CONCURRENCY,
    );

  // Open questions first: that's where people are talking.
  await follow(await listOpenThreads({ guildId }));
  for (const [kind, subjectIds, threadLocked] of [
    ["lock", restricted, false],
    ["unlock", unrestricted, true],
    // Cut off last time, or unlocked too early
    ["check", restricted, true],
  ]) {
    await follow(await nextFinished(kind, { guildId, subjectIds, threadLocked }));
  }
}

const SWEEPS = [
  ["Recovering postings", (client, guildId, now) => recoverPostings(client, now)],
  ["Exam locks", sweepLocks],
  ["Claims", sweepClaims],
  ["Unanswered questions", sweepUnanswered],
];

let sweeping = false;

async function sweepHelpQueue(client, now = new Date()) {
  const guildId = tryGetGuildConfig()?.guildId;
  if (sweeping || !guildId || !client.isReady()) return;
  sweeping = true;
  try {
    for (const [name, sweep] of SWEEPS) {
      try {
        await sweep(client, guildId, now);
      } catch (err) {
        console.error(`[help] ${name} failed:`, err.message);
      }
    }
  } finally {
    sweeping = false;
  }
}

module.exports = { sweepHelpQueue };
