/**
 * Exam reminders: what a member can do with their own, and claiming each delivery.
 *
 * - Every change by a member matches their own user ID and server, so a forged or
 *   old button can't reach anyone else's reminder.
 * - Nothing here upserts except createReminder, which only runs when a member
 *   presses "Turn on". A deleted reminder can't come back.
 */
const { randomBytes } = require("node:crypto");
const ExamReminder = require("./models/examReminder");
const {
  REMINDER_KEEP_MS,
  REMINDER_LIMIT,
  getUpcomingAlerts,
} = require("./reminderConfig");

// How long a sweep has to send what it claimed before another may take over.
const CLAIM_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const NOT_CLAIMED = { claimToken: "", claimedAt: null, attemptedAt: null };

const isDuplicate = (err) => err?.code === 11000;

/** The fields that follow from when the exam is and which alerts were chosen. */
function buildSchedule({ startsAt, alerts }, now) {
  const [next] = getUpcomingAlerts({ startsAt, alerts }, now);
  return {
    nextAlert: next?.alert ?? null,
    nextAt: next?.at ?? null,
    ...NOT_CLAIMED,
  };
}

/* ================= THE MEMBER'S OWN REMINDERS ================= */

const listReminders = ({ guildId, userId }) =>
  ExamReminder.find({ guildId, userId }).sort({ startsAt: 1 }).lean();

const getReminder = ({ guildId, userId, reminderId }) =>
  ExamReminder.findOne({ _id: reminderId, guildId, userId }).lean();

/**
 * Save a reminder the member confirmed. Safe to repeat: a second click finds the
 * first one's reminder.
 * @returns {Promise<{ status: "created" | "exists" | "limit", reminder?: object }>}
 */
async function createReminder({
  guildId,
  userId,
  startsAt,
  timeZone,
  subjectId,
  alerts,
  now = new Date(),
}) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const own = await listReminders({ guildId, userId });
    const same = own.find((r) => r.startsAt.getTime() === startsAt.getTime());
    if (same) return { status: "exists", reminder: same };

    const taken = new Set(own.map((r) => r.slot));
    const slot = Array.from({ length: REMINDER_LIMIT }, (_, i) => i + 1).find((n) => !taken.has(n));
    if (!slot) return { status: "limit" };
    try {
      const reminder = await ExamReminder.create({
        _id: randomBytes(6).toString("hex"),
        guildId,
        userId,
        slot,
        startsAt,
        timeZone,
        subjectId,
        alerts,
        ...buildSchedule({ startsAt, alerts }, now),
        expiresAt: new Date(startsAt.getTime() + REMINDER_KEEP_MS),
      });
      return { status: "created", reminder };
    } catch (err) {
      // Another click took the slot or saved the same exam first.
      if (!isDuplicate(err)) throw err;
    }
  }
  throw new Error("Reminders kept changing");
}

/** Why a change to `revision` of a reminder didn't match anything. */
const explainMiss = async (target) =>
  (await getReminder(target)) ? { status: "changed" } : { status: "missing" };

/**
 * Replace a reminder's details. Alerts start again from now, so one that was
 * already sent for the old time never blocks or repeats one for the new time.
 * @returns {Promise<{ status: "saved" | "changed" | "missing" | "exists", reminder?: object }>}
 */
async function updateReminder({
  guildId,
  userId,
  reminderId,
  revision,
  startsAt,
  timeZone,
  subjectId,
  alerts,
  now = new Date(),
}) {
  const target = { guildId, userId, reminderId };
  try {
    const reminder = await ExamReminder.findOneAndUpdate(
      { _id: reminderId, guildId, userId, revision },
      {
        $set: {
          startsAt,
          timeZone,
          subjectId,
          alerts,
          paused: false,
          lastResult: "",
          expiresAt: new Date(startsAt.getTime() + REMINDER_KEEP_MS),
          ...buildSchedule({ startsAt, alerts }, now),
        },
        $inc: { revision: 1 },
      },
      { new: true },
    ).lean();
    return reminder ? { status: "saved", reminder } : explainMiss(target);
  } catch (err) {
    if (isDuplicate(err)) return { status: "exists" };
    throw err;
  }
}

/** Pause or resume. Alerts that passed while it was paused are skipped. */
async function setReminderPaused({
  guildId,
  userId,
  reminderId,
  revision,
  paused,
  now = new Date(),
}) {
  const target = { guildId, userId, reminderId };
  const current = await getReminder(target);
  if (!current) return { status: "missing" };
  const reminder = await ExamReminder.findOneAndUpdate(
    { _id: reminderId, guildId, userId, revision },
    { $set: { paused, ...buildSchedule(current, now) }, $inc: { revision: 1 } },
    { new: true },
  ).lean();
  return reminder ? { status: "saved", reminder } : explainMiss(target);
}

/** Cancelling deletes the record at once. */
async function cancelReminder({ guildId, userId, reminderId }) {
  const { deletedCount } = await ExamReminder.deleteOne({ _id: reminderId, guildId, userId });
  return deletedCount > 0;
}

/** /privacy delete-my-data */
const deleteReminderData = (userId) => ExamReminder.deleteMany({ userId });

/** Someone who left the server gets no more reminders from it. */
const deleteMemberReminders = ({ guildId, userId }) =>
  ExamReminder.deleteMany({ guildId, userId });

/** The next member with a reminder after user ID `after` ("" to start), or null. */
async function findNextReminderOwner({ guildId, after }) {
  const [next] = await ExamReminder.find({ guildId, userId: { $gt: after } })
    .select("userId")
    .sort({ userId: 1 })
    .limit(1)
    .lean();
  return next?.userId ?? null;
}

/* ================= DELIVERY ================= */

/**
 * Take the next alert that is due. Two sweeps can't take the same one. One that
 * was claimed but never handed to Discord can be taken again after CLAIM_MS.
 */
const claimDueReminder = ({ guildId, now }) =>
  ExamReminder.findOneAndUpdate(
    {
      guildId,
      paused: false,
      attemptedAt: null,
      nextAt: { $lte: now },
      $or: [{ claimedAt: null }, { claimedAt: { $lte: new Date(now.getTime() - CLAIM_MS) } }],
    },
    { $set: { claimToken: randomBytes(8).toString("hex"), claimedAt: now } },
    { new: true, sort: { nextAt: 1 } },
  ).lean();

/**
 * The last check before Discord is asked: the reminder still exists, wasn't
 * changed or paused, and is still ours. From here on it's never sent again.
 */
async function startReminderAttempt({ _id, claimToken }, now) {
  const { modifiedCount } = await ExamReminder.updateOne(
    { _id, claimToken, paused: false, attemptedAt: null },
    { $set: { attemptedAt: now } },
  );
  return modifiedCount > 0;
}

/**
 * Record how an alert went and move on to the next one. Changes nothing if the
 * member changed or deleted the reminder meanwhile.
 */
async function finishReminder({ _id, claimToken, startsAt, alerts, nextAt }, lastResult) {
  await ExamReminder.updateOne(
    { _id, claimToken },
    { $set: { ...buildSchedule({ startsAt, alerts }, nextAt), lastResult } },
  );
}

const dropClaimedReminder = ({ _id, claimToken }) => ExamReminder.deleteOne({ _id, claimToken });

/**
 * Alerts that were being sent when the bot stopped. Discord may have delivered
 * them, so they are recorded as unsure and not sent again.
 */
async function settleLostAttempts({ guildId, now }) {
  const lost = await ExamReminder.find({
    guildId,
    nextAt: { $lte: now },
    attemptedAt: { $lte: new Date(now.getTime() - CLAIM_MS) },
  }).lean();
  for (const reminder of lost) await finishReminder(reminder, "unsure");
}

module.exports = {
  REMINDER_CLAIM_MS: CLAIM_MS,
  listReminders,
  getReminder,
  createReminder,
  updateReminder,
  setReminderPaused,
  cancelReminder,
  deleteReminderData,
  deleteMemberReminders,
  findNextReminderOwner,
  claimDueReminder,
  startReminderAttempt,
  finishReminder,
  dropClaimedReminder,
  settleLostAttempts,
};
