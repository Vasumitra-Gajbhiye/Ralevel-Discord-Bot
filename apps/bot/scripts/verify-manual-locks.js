/**
 * Offline checks that manual and exam locks on one channel don't undo each other:
 * the real /lock, /unlock, exam sweeper and /study status decision, with in-memory
 * stand-ins for Mongo and Discord. Never connects to either.
 */
const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const { ExamPaper, ManualLock, ModLog } = require("@ralevel/db");
const { fakeCollection } = require("./helpers/fakeCollection");

const GUILD = "400000000000000001";
const PHYSICS = "500000000000000001";
const CHEMISTRY = "500000000000000002";
const MOD_LOG = "500000000000000003";
const MINUTE = 60_000;
const BOT_FILES = /\/apps\/bot\/(systems|utils|commands)\//;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ================= DATABASE AND DISCORD, KEPT ACROSS RESTARTS ================= */

const papers = fakeCollection(ExamPaper);
const manualLocks = fakeCollection(ManualLock, { unique: [["_id"]] });
const modLogs = fakeCollection(ModLog);

// The sweeper awaits find() without lean() and saves the documents it gets back.
const findPapers = ExamPaper.find;
ExamPaper.find = (filter) => {
  const chain = findPapers(filter);
  chain.then = (resolve, reject) =>
    chain
      .lean()
      .then((docs) =>
        docs.map((doc) => ({
          ...doc,
          save() {
            const { save, ...fields } = this;
            Object.assign(papers.docs.find((p) => p._id === doc._id), fields);
          },
        })),
      )
      .then(resolve, reject);
  return chain;
};

const guild = { id: GUILD, roles: { everyone: { id: GUILD } }, channels: { cache: new Map() } };

function addChannel(id, name) {
  const overwrites = new Map();
  const channel = {
    id,
    name,
    guild,
    sent: [],
    isTextBased: () => true,
    send: async ({ embeds }) => channel.sent.push(embeds[0].data),
    permissionOverwrites: {
      cache: overwrites,
      edit: async (role, { SendMessages }) => {
        await new Promise(setImmediate);
        const deny = SendMessages === false ? PermissionFlagsBits.SendMessages : 0n;
        overwrites.set(role.id, { deny: new PermissionsBitField(deny) });
      },
    },
  };
  guild.channels.cache.set(id, channel);
  return channel;
}

const physics = addChannel(PHYSICS, "physics");
const chemistry = addChannel(CHEMISTRY, "chemistry");
addChannel(MOD_LOG, "mod-log");

const client = {
  user: { id: "1", tag: "bot#0" },
  channels: { fetch: async (id) => guild.channels.cache.get(id) ?? null },
};

/* ================= BOT PROCESS ================= */

let bot;

/** Load the bot's modules afresh, so nothing held in memory survives. */
function restart() {
  for (const file of Object.keys(require.cache)) {
    if (BOT_FILES.test(file)) delete require.cache[file];
  }
  bot = {
    lock: require("../commands/moderation/lock"),
    unlock: require("../commands/moderation/unlock"),
    exam: require("../systems/examLockSystem"),
    policy: require("../utils/studyPolicy"),
  };
  const subject = (id, label, channelId) => ({
    id,
    label,
    syllabusCodes: [],
    channels: [{ id: channelId, label: "#channel" }],
    enabled: true,
  });
  require("../utils/guildConfigStore").setGuildConfig({
    guildId: GUILD,
    channels: { modLog: { id: MOD_LOG, label: "mod-log" } },
    examLocking: {
      subjects: [subject("physics", "Physics", PHYSICS), subject("chemistry", "Chemistry", CHEMISTRY)],
    },
    study: {
      features: { status: true },
      scheduleConfirmedUntil: new Date(Date.now() + 7 * 24 * 60 * MINUTE).toISOString().slice(0, 10),
    },
  });
}

function reset() {
  for (const store of [papers, manualLocks, modLogs]) {
    store.docs.length = 0;
    store.fail = null;
    store.before = null;
  }
  for (const channel of guild.channels.cache.values()) {
    channel.permissionOverwrites.cache.clear();
    channel.sent.length = 0;
  }
  restart();
}

async function run(command, channel = physics) {
  let reply;
  await command.execute({
    client,
    guild,
    user: { id: "2", tag: "mod#0" },
    options: { getChannel: () => channel, getString: () => "test" },
    reply: async (message) => (reply = message.embeds[0].data),
  });
  return reply;
}
const lock = (channel) => run(bot.lock, channel);
const unlock = (channel) => run(bot.unlock, channel);
const sweep = () => bot.exam.sweepExamLocks(client);

/** A paper whose window starts and ends this many minutes from now. */
function addPaper(label, from, to, channelIds = [PHYSICS]) {
  const doc = {
    _id: `paper-${label}`,
    guildId: GUILD,
    label,
    date: "2027-06-01",
    slot: "AM",
    channelIds,
    lockAt: new Date(Date.now() + from * MINUTE),
    unlockAt: new Date(Date.now() + to * MINUTE),
    status: "scheduled",
    forceUnlock: false,
    cancelAfterUnlock: false,
  };
  papers.docs.push(doc);
  return doc;
}
const endWindow = (paper) => (paper.unlockAt = new Date(Date.now() - 1));

const isLocked = (channel = physics) =>
  Boolean(channel.permissionOverwrites.cache.get(GUILD)?.deny.has(PermissionFlagsBits.SendMessages));
const saidOpen = (channel = physics) => channel.sent.some((m) => m.title === "Channel unlocked");
const lastLog = (action) => modLogs.docs.findLast((log) => log.action === action);

async function expect(locked, message, channel = physics) {
  assert(isLocked(channel) === locked, `${message}: channel should be ${locked ? "locked" : "open"}`);
  bot.policy.clearPaperCache();
  const { state } = await bot.policy.checkStudyAccess({
    feature: "status",
    subject: channel === physics ? "physics" : "chemistry",
    guild,
  });
  const want = locked ? "restricted" : "unrestricted";
  assert(state === want, `${message}: /study status is ${state}, expected ${want}`);
}

/* ================= CHECKS ================= */

async function testEachLockAlone() {
  await lock();
  await expect(true, "manual lock");
  assert((await unlock()).title.includes("Channel Unlocked"), "/unlock says the channel is open");
  await expect(false, "manual unlock");
  assert(manualLocks.docs.length === 0, "/unlock removes the record");

  const paper = addPaper("alone", -1, 60);
  await sweep();
  await expect(true, "exam lock");
  endWindow(paper);
  await sweep();
  await expect(false, "exam over");
  assert(saidOpen(), "members are told the channel is open");
}

async function testManualLockSurvivesExam({ manualFirst, restarts, end }) {
  const step = restarts ? restart : () => {};
  let paper;
  const steps = [
    () => lock(),
    async () => {
      paper = addPaper("survives", -1, 60);
      await sweep();
    },
  ];
  for (const go of manualFirst ? steps : steps.reverse()) {
    await go();
    step();
    await expect(true, "while either lock is on");
  }

  if (end === "time") endWindow(paper);
  else Object.assign(paper, { forceUnlock: true, cancelAfterUnlock: end === "cancel" });
  await sweep();
  step();

  assert(paper.status === (end === "cancel" ? "cancelled" : "unlocked"), "the paper is finished");
  assert(isLocked(), "the manual lock is kept");
  // "force" leaves the window running, so only a finished one proves the lock alone counts.
  paper.unlockAt = new Date(Date.now() - 1);
  await expect(true, "after the exam");
  assert(!saidOpen(), "members aren't told the channel is open");
  assert(
    lastLog(end === "time" ? "exam-unlock-channel" : "exam-force-unlock-channel").reason.includes("manual lock"),
    "the log says why it stayed locked",
  );

  await sweep();
  await expect(true, "a later sweep");
  await unlock();
  await expect(false, "after /unlock");
}

async function testUnlockDuringExam({ manual, restarts, swept }) {
  const step = restarts ? restart : () => {};
  const paper = addPaper("unlock", -1, 60);
  if (swept) await sweep();
  if (manual) await lock();
  step();

  const reply = await unlock();
  step();
  if (swept || manual) await expect(true, "/unlock during an exam");
  assert(reply.title.includes("Still Locked"), "the moderator is told it stays locked");
  assert(lastLog("unlock-channel").reason.includes("exam lock active"), "the log says it stayed locked");
  assert(manualLocks.docs.length === 0, "the manual lock is released");

  await sweep();
  await expect(true, "sweep during the exam");
  endWindow(paper);
  await sweep();
  await expect(false, "nothing keeps it after the exam");
}

async function testOverlappingPapers({ restarts }) {
  const step = restarts ? restart : () => {};
  const first = addPaper("first", -2, 60);
  const second = addPaper("second", -1, 90);
  await sweep();
  step();
  await lock();
  step();

  endWindow(first);
  await sweep();
  step();
  await expect(true, "second paper and manual lock");
  assert(lastLog("exam-unlock-channel").reason.includes("overlapping paper"), "overlap is logged");

  await unlock();
  step();
  await expect(true, "/unlock while the second paper runs");
  await lock();
  step();
  endWindow(second);
  await sweep();
  step();
  await expect(true, "both papers over, manual lock left");
  await unlock();
  await expect(false, "/unlock after both papers");

  // Both end in one sweep, and without a manual lock the channel opens.
  const pair = [addPaper("third", -2, 60), addPaper("fourth", -1, 60)];
  await sweep();
  pair.forEach(endWindow);
  await sweep();
  await expect(false, "both papers end together");
}

async function testOtherChannelsAreIndependent() {
  const paper = addPaper("shared", -1, 60, [PHYSICS, CHEMISTRY]);
  await sweep();
  await lock(physics);
  endWindow(paper);
  await sweep();
  await expect(true, "manually locked channel", physics);
  await expect(false, "other channel of the same paper", chemistry);
  assert(saidOpen(chemistry) && !saidOpen(physics), "only the open channel gets the notice");
}

async function testDatabaseFailure() {
  const paper = addPaper("failure", -1, 60);
  await sweep();
  await lock();
  endWindow(paper);
  manualLocks.fail = new Error("database down");
  await sweep();
  assert(isLocked() && paper.status === "locked", "an unreadable manual lock opens nothing");
  manualLocks.fail = null;
  await sweep();
  assert(paper.status === "unlocked", "the next sweep finishes the paper");
  await expect(true, "after recovery");

  papers.fail = new Error("database down");
  assert(await unlock().then(() => false, () => true), "/unlock fails if exams can't be checked");
  papers.fail = null;
  assert(isLocked() && manualLocks.docs.length === 1, "a failed /unlock changes nothing");
}

async function testCommandsDuringSweep() {
  // /lock lands after the sweeper has looked for a manual lock.
  const paper = addPaper("race", -1, 60);
  await sweep();
  endWindow(paper);
  let command;
  manualLocks.before = (name) => {
    if (name === "exists") command ??= lock();
  };
  await sweep();
  await command;
  await expect(true, "/lock while the exam ends");
  manualLocks.before = null;

  // An exam starts after /unlock has looked for one.
  let started;
  papers.before = (name) => {
    if (name !== "find" || started) return;
    started = true;
    setImmediate(() => {
      started = bot.exam.applyLock(client, { ...addPaper("starts", -1, 60), save: async () => {} });
    });
  };
  await unlock();
  await started;
  papers.before = null;
  await expect(true, "exam starts during /unlock");
}

async function main() {
  const quiet = { log: console.log, error: console.error };
  let count = 0;
  const check = async (name, test, options) => {
    reset();
    console.log = console.error = () => {};
    try {
      await test(options);
    } catch (err) {
      err.message = `${name}: ${err.message}`;
      throw err;
    } finally {
      Object.assign(console, quiet);
    }
    count += 1;
    console.log(`✅ ${name}`);
  };

  await check("each lock alone", testEachLockAlone);
  for (const restarts of [false, true]) {
    const suffix = restarts ? ", restart after each step" : "";
    for (const manualFirst of [true, false]) {
      for (const end of ["time", "force", "cancel"]) {
        const order = manualFirst ? "manual then exam" : "exam then manual";
        await check(`${order}, ended by ${end}${suffix}`, testManualLockSurvivesExam, { manualFirst, restarts, end });
      }
    }
    for (const manual of [true, false]) {
      await check(`/unlock during an exam, ${manual ? "with" : "without"} a manual lock${suffix}`, testUnlockDuringExam, { manual, restarts, swept: true });
    }
    await check(`overlapping papers${suffix}`, testOverlappingPapers, { restarts });
  }
  await check("/unlock before the sweeper locks a due paper", testUnlockDuringExam, { manual: true });
  await check("channels are independent", testOtherChannelsAreIndependent);
  await check("database failure", testDatabaseFailure);
  await check("commands during a sweep", testCommandsDuringSweep);
  console.log(`\n✅ manual lock verification passed (${count} checks)`);
}

main().catch((err) => {
  console.error("\n❌ manual lock verification failed:", err);
  process.exit(1);
});
