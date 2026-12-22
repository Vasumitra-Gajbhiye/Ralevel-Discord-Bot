/**
 * Work on the help queue that is due: unfinished postings, lapsed claims,
 * unanswered questions and exam locks. It all comes from the database, so a
 * restart only delays it, and it goes on after the queue is turned off.
 */
const {
  HELP_CLAIM_MS,
  countUnanswered,
  expireClaim,
  listLapsedClaims,
  listThreadsToLock,
  listUnanswered,
} = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { recoverPostings } = require("./helpPosting");
const { catchUpReply, lockThread, refreshCard, unlockThread } = require("./helpThreads");
const { STUDY_STATES, checkStudyAccess } = require("./studyPolicy");

/** One question that can't be handled must not stop the others. */
async function forEachQuestion(questions, step, handle) {
  for (const question of questions) {
    try {
      await handle(question);
    } catch (err) {
      console.error(`[help] ${step} failed for question ${question.questionNo}:`, err.message);
    }
  }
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

/** Exam locks don't reach threads, so question threads are locked here. */
async function sweepLocks(client, guildId, now) {
  const questions = await listThreadsToLock({ guildId });
  const guild = client.guilds.cache.get(guildId) ?? null;
  const states = new Map();
  await forEachQuestion(questions, "Locking a thread", async (question) => {
    const { subjectId, threadLocked } = question;
    if (!states.has(subjectId)) {
      // null: a restriction counts whether or not the queue is on.
      const { state } = await checkStudyAccess({ feature: null, subject: subjectId, guild, now });
      states.set(subjectId, state);
    }
    const state = states.get(subjectId);
    if (state === STUDY_STATES.restricted) await lockThread(client, question);
    // Not on "can't confirm": the restriction may still be there.
    else if (threadLocked && state === STUDY_STATES.unrestricted) {
      await unlockThread(client, question, now);
    }
  });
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
