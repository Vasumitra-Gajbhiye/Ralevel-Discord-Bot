/**
 * Offline checks for working through the help queue: claims, asking for detail,
 * Mark solved, closing, reopening, exam locks, totals and data deletion.
 * Uses stubs and made-up IDs only — never connects to Mongo, Redis or Discord.
 */
const {
  HOUR, GUILD, PHYSICS, SHARED, PLAIN, CHEMISTRY, HELPERS, MODS, BOT, STUDENT,
  assert, discordError, world, client, emit, configure, reset, setExams, addMessage,
  interact, press, choose, submit,
} = require("./helpers/fakeHelpServer");
const { ApplicationCommandType } = require("discord.js");
const {
  DEFAULT_COMMAND_DISCORD_PERMISSIONS, DEFAULT_COMMAND_EPHEMERAL, DEFAULT_COMMAND_PERMISSIONS,
  HELP_CLAIM_MS, HELP_RETENTION_DAYS, HelpQuestion, HelpStat, RepGrant, Reputation, User,
  claimQuestion, closeQuestion, deleteHelpData, listHelpQueue, recordReply, reopenQuestion, solveQuestion,
} = require("@ralevel/db");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { handleHelpReply, helpQueueSystem } = require("../systems/helpQueue");
const { sweepHelpQueue } = require("../utils/helpSweeps");

const STUCK = "Why does my gradient have the wrong units?";
const AMY = "300000000000000001";
const BEN = "300000000000000002";
const MOD = "300000000000000003";
const VISITOR = "300000000000000004";
const asHelper = (user) => ({ user, roles: [HELPERS] });
const amy = asHelper(AMY);
const ben = asHelper(BEN);
const mod = { user: MOD, roles: [MODS] };
const student = { user: STUDENT };
const MINUTE = 60_000;

const later = (minutes) => new Date(Date.now() + minutes * MINUTE);
const channel = (id) => world.guild.channels.cache.get(id);
const saved = (no = 1) => world.questions.docs.find((q) => q.questionNo === no);
const threadOf = (no = 1) => world.threads.get(saved(no).threadId);
const totals = () => world.stats.docs[0];
const helper = (props) => interact("command", { commandName: "helper", ...props });
const allSent = () => [...world.threads.values()].flatMap((t) => t.sent);
const rolePings = () => allSent().filter((m) => m.pingedRoles.length).length;

async function ask({ on = PHYSICS, user = STUDENT, subject } = {}) {
  let form = await helper({ user, channel: channel(on) });
  if (form.menu) form = await choose(form, subject, { user });
  const preview = await submit(form, { stuck: STUCK }, { user });
  const receipt = await press(preview, "Post question", { user });
  assert(receipt.content.includes("Posted"), receipt.content);
  return world.questions.docs.at(-1).questionNo;
}

/** The card in the thread, as something that can be clicked. */
function card(no = 1) {
  const message = threadOf(no).sent.find((m) => m.id === saved(no).cardId);
  const controls = message.components.flatMap((r) => r.toJSON().components);
  return {
    ...message,
    controls,
    labels: controls.map((c) => c.label).join(),
    button: (label) => controls.find((c) => c.label === label)?.custom_id ?? null,
  };
}

/** Someone writes in the thread, seen by the bot unless `missed`. */
async function write(user, { no = 1, missed = false, at, bot = false, ...fields } = {}) {
  const message = addMessage(threadOf(no), { author: { id: user, bot }, ...fields, content: "hidden text", at });
  Object.defineProperty(message, "content", {
    enumerable: false,
    get: () => {
      throw new Error("The bot read a member's message");
    },
  });
  message.client = client;
  if (!missed && !bot) await handleHelpReply(message);
  return message;
}

const solve = (reply, props = {}) =>
  interact("context", {
    commandName: "Mark solved",
    channel: reply.channel,
    targetId: reply.id,
    ...student,
    ...props,
  });

/* ================= CLAIMS ================= */

function testRegistration() {
  const entry = getCommandCatalog().find((c) => c.name === "Mark solved");
  assert(entry?.payload.type === ApplicationCommandType.Message && entry.alwaysPrivate, "a private message action");
  assert(DEFAULT_COMMAND_PERMISSIONS["Mark solved"].length === 0, "anyone can open it");
  assert(DEFAULT_COMMAND_DISCORD_PERMISSIONS["Mark solved"] === "" && DEFAULT_COMMAND_EPHEMERAL["Mark solved"], "private and visible by default");
}

async function testClaim() {
  reset();
  await ask();
  assert(card().labels === "Take question,Needs detail,Close", `an open card's buttons: ${card().labels}`);
  assert(card().content.includes("Waiting for a helper") && card().content.includes("Mark solved"), "the card says what happens next");

  for (const [who, props] of [["a visitor", { user: VISITOR }], ["the student", student]]) {
    assert((await press(card(), "Take question", props)).content.includes("Only this subject's helpers"), `${who} can't take it`);
  }
  assert((await press(card(), "Take question", asHelper(STUDENT))).content.includes("your own question"), "nor a helper who asked it");

  const [a, b] = await Promise.all([press(card(), "Take question", amy), press(card(), "Take question", ben)]);
  const winners = [a, b].filter((r) => r.content.includes("You're helping"));
  assert(winners.length === 1, "of two helpers at once, one gets it");
  assert([a, b].some((r) => r.content.includes("Someone else has just taken")), "and the other is told");
  assert([AMY, BEN].includes(saved().assigneeId) && saved().revision === 3, "with one change saved");
  assert(card().content.includes(`<@${saved().assigneeId}> **is helping`), "the card names the winner");
  assert(card().embeds[0].description === STUCK, "and keeps the question");
  assert(card().allowedMentions.parse.length === 0 && !card().allowedMentions.roles, "without pinging anyone");

  const [mine, other] = saved().assigneeId === AMY ? [amy, ben] : [ben, amy];
  // Their card is out of date and still has the button.
  const take = "hq:card:take:1";
  assert((await interact("button", { on: card(), customId: take, ...mine })).content.includes("already helping"), "taking it twice changes nothing");
  assert((await press(card(), "Release", other)).content.includes("Only the helper who took it"), "others can't release it");
  await press(card(), "Release", mine);
  assert(!saved().assigneeId && card().button("Take question"), "releasing puts it back");
  await press(card(), "Take question", ben);
  assert((await press(card(), "Release", mod)).content.includes("back in the queue"), "staff can release anyone's");
  assert(rolePings() === 1, "none of this pings the role again");
}

/** Lost roles, lost sight of the channel, settings and locks, on every click. */
async function testAccess() {
  const changes = {
    "the helper role": [() => {}, { user: AMY }, "Only this subject's helpers"],
    "sight of the channel": [() => (world.denied[`${PHYSICS}:${AMY}`] = ["ViewChannel"]), amy, "Only this subject's helpers"],
    "the mapping": [() => world.mappings.set(PHYSICS, MODS), amy, "Only this subject's helpers"],
    "the switch": [() => configure({ enabled: false }), amy, "turned off"],
    "an exam": [() => setExams([PHYSICS]), amy, "restricted right now"],
    "a readable schedule": [() => setExams(new Error("mongo down")), amy, "can't confirm"],
  };
  for (const [what, [change, props, reply]] of Object.entries(changes)) {
    reset();
    await ask();
    const [take, detail] = [card().button("Take question"), card().button("Needs detail")];
    change();
    for (const customId of [take, detail]) {
      const answer = await interact("button", { on: card(), customId, ...props });
      assert(answer.content.includes(reply), `without ${what}: ${answer.content}`);
    }
    assert(!saved().assigneeId && !saved().needsDetail && allSent().length === 1, `nothing changes without ${what}`);
  }

  reset();
  await ask();
  for (const customId of ["hq:card:take:999", "hq:list:take:999", "hq:card:ban:1", "hq:reason:x", "hq:card:take:1:2"]) {
    const answer = await interact("button", { on: card(), customId, ...amy });
    assert(answer.content.includes("❌"), `${customId} is refused`);
  }
  saved().guildId = "400000000000000002";
  assert((await press(card(), "Take question", amy)).content.includes("isn't tracked"), "another server's question can't be touched");
}

async function testClaimExpiry() {
  reset();
  await ask();
  await press(card(), "Take question", amy);
  await sweepHelpQueue(client, later(19));
  assert(saved().assigneeId === AMY, "a claim lasts 20 minutes");
  await sweepHelpQueue(client, later(21));
  assert(!saved().assigneeId && card().button("Take question"), "then it goes back in the queue");
  assert(allSent().length === 1 && rolePings() === 1, "quietly");

  // Someone else can take a lapsed claim even before the sweep.
  await press(card(), "Take question", amy);
  saved().claimExpiresAt = new Date(Date.now() - 1);
  const taken = await claimQuestion({ questionNo: 1, helperId: BEN });
  assert(taken.ok && saved().assigneeId === BEN, "a lapsed claim is free");

  // A reply keeps it.
  await write(BEN);
  assert(saved().claimExpiresAt === null && totals().replied === 1, "a reply stops the clock and counts");
  await sweepHelpQueue(client, later(600));
  assert(saved().assigneeId === BEN, "so the claim stays");

  // The bot was restarting when they replied.
  reset();
  await ask();
  await press(card(), "Take question", amy);
  await write(VISITOR, { missed: true });
  await write(AMY, { missed: true });
  await sweepHelpQueue(client, later(21));
  assert(saved().assigneeId === AMY && saved().claimExpiresAt === null, "a missed reply is found before a claim ends");

  // Discord can't say, so nothing is decided.
  reset();
  await ask();
  await press(card(), "Take question", amy);
  world.onCall = (name) => {
    if (name === "messages.fetch") throw new Error("Discord is down");
  };
  await sweepHelpQueue(client, later(21));
  assert(saved().assigneeId === AMY, "a claim doesn't end on a guess");
}

async function testDetail() {
  reset();
  await ask();
  await press(card(), "Take question", amy);
  const [first, second] = await Promise.all([press(card(), "Needs detail", amy), press(card(), "Needs detail", ben)]);
  assert([first, second].filter((r) => r.content.includes("has been asked")).length === 1, "the student is asked once");
  const asks = threadOf().sent.filter((m) => m.content?.includes("a helper needs a bit more"));
  assert(asks.length === 1 && asks[0].allowedMentions.users.join() === STUDENT && !asks[0].allowedMentions.roles, "and only they are pinged");
  assert(card().content.includes("Waiting for more detail") && !card().button("Needs detail"), "the card shows it");

  await write(STUDENT);
  assert(!saved().needsDetail && saved().claimExpiresAt > new Date(), "their answer starts the helper's time again");
  assert(card().content.includes("is helping") && !totals().replied, "and isn't counted as a reply");

  reset();
  await ask();
  world.onCall = (name) => {
    if (name === "send") throw new Error("Discord is down");
  };
  assert((await press(card(), "Needs detail", amy)).content.includes("couldn't post"), "a failed message says so");
  assert(!saved().needsDetail, "and can be tried again");
}

/* ================= THE QUEUE ================= */

async function testQueue() {
  reset({ ephemeral: { helper: false } });
  const first = await ask();
  await ask({ on: SHARED, subject: "maths" });
  await ask({ on: SHARED, subject: "further-maths", user: VISITOR });
  saved(first).waitingSince = new Date(Date.now() - 3 * HOUR);
  world.mappings.set(SHARED, MODS);

  const mine = await helper(amy);
  assert(mine.content.includes("1 question,") && mine.content.includes("**Q1**") && !mine.content.includes("Q2"), `helpers see their own channels: ${mine.content}`);
  assert(mine.content.includes("⏰ 1 unclaimed for over 2 hours") && mine.content.includes("⏰ <t:"), "old ones stand out");
  assert(!mine.content.includes(STUCK), "the queue holds none of the student's words");
  assert(mine.button("Ask a question"), "helpers can still ask");
  assert((await press(mine, "Ask a question", amy)).form, "with the normal form");

  const all = await helper(mod);
  assert(["Q1", "Q2", "Q3"].every((q) => all.content.includes(`**${q}**`)), "staff see every subject");
  assert(all.content.indexOf("Q1") < all.content.indexOf("Q2") && all.content.indexOf("Q2") < all.content.indexOf("Q3"), "oldest first");
  const [filters] = all.controls.filter((c) => c.options);
  assert(filters.options.map((o) => o.value).join() === "_all,_late,physics,maths,further-maths", `with a filter per subject: ${filters.options.map((o) => o.value)}`);
  const only = (value) => interact("menu", { on: all, customId: filters.custom_id, values: [value], ...mod });
  assert((await only("maths")).content.includes("Q2") && !(await only("maths")).content.includes("Q3"), "subjects filter");
  assert((await only("_late")).content.includes("Q1") && !(await only("_late")).content.includes("Q2"), "and so does waiting");
  assert((await only("chemistry")).content.includes("Nothing is waiting"), "an empty filter says so");

  // Take one from the queue.
  const picker = all.controls.filter((c) => c.options)[1];
  const item = await interact("menu", { on: all, customId: picker.custom_id, values: ["1"], ...mod });
  assert(item.button("Take question") && item.button("Back to queue"), "a question opens in the same message");
  const taken = await press(item, "Take question", mod);
  assert(taken.content.includes("You're helping") && taken.button("Release"), "and can be taken there");
  assert(card(1).content.includes(`<@${MOD}>`), "which updates its card");
  assert(!(await press(taken, "Back to queue", mod)).content.includes("⏰ 1"), "a taken question isn't overdue");

  assert((await press(all, "Refresh", amy)).content.includes("someone else"), "someone else's queue can't be used");
  const lost = await press(mine, "Refresh", { user: AMY });
  assert(lost.content.includes("only for helpers") && !lost.controls.length, "losing the role closes it");
  const peek = await interact("menu", { on: mine, customId: `hq:open:${AMY}:_all:1`, values: ["2"], ...amy });
  assert(peek.content.includes("only for helpers"), "other channels' questions can't be opened by number");
  assert((await helper(student)).form, "students get the form, not the queue");

  // Long queues have pages.
  reset();
  await ask();
  const base = saved();
  for (let i = 2; i <= 20; i += 1) {
    world.questions.docs.push({ ...base, questionNo: i, previewId: `p${i}`, waitingSince: later(i) });
  }
  const page = await helper(amy);
  assert(page.content.includes("page 1 of 3") && page.content.includes("**Q8**") && !page.content.includes("**Q9**"), "eight at a time");
  const next = await press(page, "Next", amy);
  assert(next.content.includes("**Q9**") && next.content.includes("page 2 of 3"), "next works");
  world.questions.docs.splice(3);
  assert((await press(next, "Next", amy)).content.includes("**Q1**"), "a page that emptied falls back to the last one");
}

/* ================= SOLVED ================= */

/** Mark solved must never touch rep or XP. */
function forbidRewards() {
  for (const model of [Reputation, RepGrant, User]) {
    for (const method of ["create", "updateOne", "findOneAndUpdate", "bulkWrite"]) {
      model[method] = () => {
        throw new Error(`${model.modelName}.${method} was called`);
      };
    }
  }
}

async function testSolve() {
  forbidRewards();
  reset();
  await ask();
  await press(card(), "Take question", amy);
  const reply = await write(AMY);
  const own = await write(STUDENT);
  const robot = await write(BOT, { bot: true });
  const joined = await write(BEN, { system: true });
  const hook = await write(BEN, { webhookId: "1" });

  assert((await solve(reply, { user: BEN })).content.includes("Only the student"), "only the student can choose");
  assert((await solve(reply, mod)).content.includes("Only the student"), "not even staff");
  assert((await solve(own)).content.includes("not your own message"), "not their own message");
  for (const message of [robot, joined, hook]) {
    assert((await solve(message)).content.includes("from a person"), "nor a bot's or a system message");
  }
  assert((await solve({ ...reply, id: "999999999999999999" })).content.includes("was deleted"), "nor a deleted one");
  assert((await solve({ ...reply, channel: channel(PHYSICS) })).content.includes("in the thread"), "nor one outside a thread");
  assert(saved().status === "open", "none of these solve it");

  const results = await Promise.all([solve(reply), solve(reply), solve(reply)]);
  assert(results.filter((r) => r.content.startsWith("✅ **Solved")).length === 1, "three taps solve it once");
  assert(results[0].content.includes("Give Rep"), "and point to Give Rep, which stays voluntary");
  const question = saved();
  assert(question.status === "solved" && question.solvedReplyId === reply.id && !question.assigneeId, "the answer is kept");
  const days = (question.expiresAt - Date.now()) / (24 * HOUR);
  assert(Math.round(days) === HELP_RETENTION_DAYS, "and the record is deleted after 30 days");
  assert(card().content.includes(`/${question.threadId}/${reply.id}`) && card().labels === "Reopen", "the card links the answer");
  assert(totals().solved === 1 && totals().replied === 1, "counted once");

  const another = await write(BEN);
  assert((await solve(another)).content.includes("Another reply"), "the answer can't be swapped by accident");
  assert((await press(card(), "Reopen", ben)).content.includes("can't do that"), "others can't reopen");
  await press(card(), "Reopen", student);
  assert(saved().status === "open" && !saved().solvedReplyId && saved().expiresAt === null, "the student can");
  assert(world.questions.docs.length === 1 && rolePings() === 1, "as the same question, without a new ping");
  await solve(another);
  assert(saved().solvedReplyId === another.id && totals().solved === 1, "solving again isn't counted twice");

  // Someone else's thread, and a thread that isn't a question.
  await ask({ user: VISITOR });
  const theirs = await write(AMY, { no: 2 });
  assert((await solve(theirs)).content.includes("Only the student who asked"), "not in someone else's question");
  world.questions.docs.pop();
  assert((await solve(theirs, { user: VISITOR })).content.includes("in the thread of a question"), "nor where no question is tracked");
}

async function testClose() {
  reset();
  await ask();
  assert((await press(card(), "Close", { user: VISITOR })).content.includes("Only staff or the student"), "visitors can't close");
  assert((await press(card(), "Close", amy)).content.includes("Only staff or the student"), "nor helpers");
  const forged = await interact("menu", { on: card(), customId: "hq:reason:1", values: ["spam"], ...amy });
  assert(forged.content.includes("can't do that") && saved().status === "open", "a forged reason is refused");

  const reasons = await press(card(), "Close", mod);
  assert(reasons.menu.options.length === 3 && saved().status === "open", "staff must give a reason");
  await choose(reasons, "duplicate", mod);
  assert(saved().closeReason === "duplicate" && saved().closedById === MOD, "which is saved with who closed it");
  assert(card().content.includes("**Closed:** Duplicate") && !card().content.includes(MOD), "the thread shows the reason, not who");
  assert(totals().invalid === 1 && totals().asked === 1, "it no longer counts as a valid question");
  assert((await press(card(), "Reopen", student)).content.includes("can't do that"), "the student can't undo it");
  await press(card(), "Reopen", mod);
  assert(saved().status === "open" && totals().invalid === 0, "staff can, and it counts again");

  await press(card(), "Close", student);
  assert(saved().closeReason === "withdrawn" && totals().invalid === 0, "the student can withdraw their own");
  assert(saved().status !== "solved" && !totals().solved, "which never counts as solved");
  await press(card(), "Reopen", student);
  assert(saved().status === "open", "and take that back");

  // Solving and closing at the same moment.
  const reply = await write(AMY);
  const [solved, closed] = await Promise.all([
    solveQuestion({ threadId: saved().threadId, askerId: STUDENT, replyId: reply.id, repliedAt: new Date() }),
    closeQuestion({ questionNo: 1, actorId: MOD, isStaff: true, reason: "spam" }),
  ]);
  assert(solved.ok !== closed.ok, "one of them wins");
  assert((saved().status === "solved") === solved.ok, "and is what's saved");
}

async function testDeleted() {
  reset();
  await ask();
  await emit("threadDelete", { id: saved().threadId });
  assert(saved().closeReason === "gone" && !totals().solved, "a deleted thread closes its question");
  await ask();
  await emit("channelDelete", { id: PHYSICS });
  assert(saved(2).closeReason === "gone", "so does a deleted channel");

  // Deleted while the bot was offline.
  reset();
  await ask();
  const queue = await helper(amy);
  const item = await interact("menu", { on: queue, customId: `hq:open:${AMY}:_all:1`, values: ["1"], ...amy });
  world.threads.clear();
  const answer = await press(item, "Take question", amy);
  assert(saved().closeReason === "gone" && answer.content.includes("Thread deleted"), "found out on the next click");
  assert(!answer.button("Reopen"), "and can't be reopened");
}

/* ================= EXAMS ================= */

async function testLocks() {
  reset();
  await ask();
  await ask({ on: SHARED, subject: "maths" });
  await press(card(), "Take question", amy);
  setExams([PHYSICS]);
  await sweepHelpQueue(client);
  assert(threadOf(1).locked && saved().threadLocked, "a restricted subject's thread is locked");
  assert(!threadOf(2).locked, "others stay open");
  assert(card().content.includes("**Paused** while Physics is restricted"), "the card says why");
  await sweepHelpQueue(client, later(30));
  assert(saved().assigneeId === AMY, "a claim doesn't lapse while nobody can reply");
  assert((await press(card(), "Release", amy)).content.includes("back in the queue"), "releasing still works");
  assert((await press(card(), "Take question", amy)).content.includes("restricted"), "taking doesn't");

  // Finished during the lock: the thread still opens again, and stays finished.
  await press(card(), "Close", student);
  assert((await press(card(), "Reopen", student)).content.includes("restricted"), "reopening has to wait");
  setExams(new Error("mongo down"));
  await sweepHelpQueue(client);
  assert(threadOf(1).locked, "threads stay locked while the restriction can't be checked");
  // Off for the queue, but not for safety.
  configure({ enabled: false });
  setExams([]);
  await sweepHelpQueue(client);
  assert(!threadOf(1).locked && !saved().threadLocked && saved().status === "closed", "they unlock afterwards, even with the queue off");

  // A moderator's own lock is left alone.
  reset();
  await ask();
  threadOf().locked = true;
  setExams([PHYSICS]);
  await sweepHelpQueue(client);
  setExams([]);
  await sweepHelpQueue(client);
  assert(threadOf().locked && !saved().threadLocked, "a moderator's lock isn't removed");

  // Discord refuses the lock at first, then the bot restarts.
  reset();
  await ask();
  setExams([PHYSICS]);
  world.onCall = (name) => {
    if (name === "thread.edit") throw discordError(500);
  };
  await sweepHelpQueue(client);
  assert(!threadOf().locked && saved().threadLocked, "the record remembers what was meant to happen");
  world.onCall = null;
  await sweepHelpQueue(client);
  assert(threadOf().locked, "and the next sweep finishes it");
  threadOf().archived = true;
  setExams([]);
  await sweepHelpQueue(client);
  assert(!threadOf().locked && !threadOf().archived, "an archived thread unlocks too");
}

/** MongoDB deleting what has expired by then. */
function expireRecords(now) {
  const { docs } = world.questions;
  docs.splice(0, docs.length, ...docs.filter((q) => !q.expiresAt || q.expiresAt > now));
}
const DAY = 24 * 60;

async function testFinishedLocks() {
  // Closed, then locked. Solved, then locked.
  reset();
  await ask();
  await ask({ user: VISITOR });
  await press(card(), "Close", student);
  const reply = await write(AMY, { no: 2 });
  await solve(reply, { user: VISITOR });
  threadOf(2).archived = true;
  const before = structuredClone([saved(1), saved(2)]);
  const cards = [card(1).content, card(2).content];
  setExams([PHYSICS]);
  world.calls = [];
  await sweepHelpQueue(client);
  for (const no of [1, 2]) {
    assert(threadOf(no).locked && saved(no).threadLocked, `finished question ${no} is locked`);
    assert(saved(no).status === before[no - 1].status, "and stays finished");
  }
  assert(!threadOf(1).archived && threadOf(2).archived, "an archived thread is archived again");
  assert(world.calls.join() === "thread.edit,thread.edit,thread.edit", `with nothing but the edits: ${world.calls}`);
  world.calls = [];
  await sweepHelpQueue(client);
  assert(!world.calls.length, "and nothing more while they stay locked");
  threadOf(1).locked = false;
  await sweepHelpQueue(client);
  assert(threadOf(1).locked, "unlocked too early, it's locked again");

  // Their 30 days end during the lock.
  expireRecords(later(60 * DAY));
  assert(saved(1) && saved(2), "a locked thread's record doesn't expire");
  setExams([]);
  await sweepHelpQueue(client);
  for (const no of [1, 2]) {
    const [was, is] = [before[no - 1], saved(no)];
    assert(!threadOf(no).locked && !is.threadLocked, `finished question ${no} is unlocked`);
    assert(is.status === was.status && is.solvedReplyId === was.solvedReplyId, "without being reopened");
    assert(is.expiresAt.getTime() === was.expiresAt.getTime() && !is.expiresAfterLock, "with its old expiry");
    assert(card(no).content === cards[no - 1], "and its old card");
  }
  assert(threadOf(2).archived && rolePings() === 2, "quietly");
  expireRecords(later(31 * DAY));
  assert(!world.questions.docs.length, "then they expire as usual");

  // Finished during the lock.
  reset();
  await ask();
  await ask({ user: VISITOR });
  const during = await write(AMY);
  setExams([PHYSICS]);
  await sweepHelpQueue(client);
  await solve(during);
  await press(card(2), "Close", { user: VISITOR });
  expireRecords(later(60 * DAY));
  assert(saved(1)?.status === "solved" && saved(2)?.status === "closed", "finished during the lock, they don't expire either");
  setExams([]);
  await sweepHelpQueue(client);
  assert([1, 2].every((no) => !threadOf(no).locked && saved(no).expiresAt > later(29 * DAY)), "until they're unlocked");

  // Marked by a version that let locked records expire.
  Object.assign(saved(1), { threadLocked: true, expiresAt: later(1) });
  delete saved(1).expiresAfterLock;
  threadOf(1).locked = true;
  setExams(new Error("mongo down"));
  await sweepHelpQueue(client);
  expireRecords(later(2));
  assert(saved(1) && threadOf(1).locked, "older records are kept too, even while nothing can be confirmed");
  setExams([]);
  await sweepHelpQueue(client);
  assert(!threadOf(1).locked && saved(1).expiresAt < later(2), "and unlocked");

  // The record goes between reading and locking.
  reset();
  await ask();
  await press(card(), "Close", student);
  const thread = threadOf();
  setExams([PHYSICS]);
  world.questions.before = (name) => {
    if (name === "findOne") expireRecords(later(31 * DAY));
  };
  await sweepHelpQueue(client);
  assert(!world.questions.docs.length && !thread.locked, "a thread nobody would unlock isn't locked");

  // The thread is deleted.
  reset();
  await ask();
  await ask({ user: VISITOR });
  await press(card(), "Close", student);
  await press(card(2), "Close", { user: VISITOR });
  world.threads.delete(saved(2).threadId);
  setExams([PHYSICS]);
  await sweepHelpQueue(client);
  assert(saved(2).closeReason === "gone" && !saved(2).threadLocked, "a deleted thread is found out once");
  await emit("threadDelete", { id: saved(1).threadId });
  assert(!saved(1).threadLocked && saved(1).expiresAt > later(29 * DAY), "and its record may expire again");

  // It's deleted while the bot is locking it.
  reset();
  await ask();
  await press(card(), "Close", student);
  setExams([PHYSICS]);
  world.onCall = async (name, { id }) => {
    if (name !== "thread.edit") return;
    world.onCall = null;
    world.threads.delete(id);
    await emit("threadDelete", { id });
    // Marked by a write that was already on its way
    Object.assign(saved(), { threadLocked: true, expiresAt: null });
    throw discordError(10003);
  };
  await sweepHelpQueue(client);
  await sweepHelpQueue(client);
  assert(!saved().threadLocked && saved().expiresAt, "its record doesn't stay forever");
}

/** Data deletion while a finished question's thread is locked. */
async function testDeletionDuringLock() {
  const lockSolved = async () => {
    reset();
    await ask();
    await solve(await write(AMY));
    setExams([PHYSICS]);
    await sweepHelpQueue(client);
    assert(threadOf().locked, "the solved question is locked");
    return threadOf();
  };
  let thread = await lockSolved();
  await deleteHelpData(STUDENT);
  assert(!JSON.stringify(world.questions.docs).includes(STUDENT), "the student's ID goes at once");
  expireRecords(later(60 * DAY));
  assert(saved()?.threadLocked, "what's needed to unlock the thread stays");
  await sweepHelpQueue(client);
  assert(thread.locked && saved(), "for as long as it's locked");
  setExams([]);
  await sweepHelpQueue(client);
  assert(!thread.locked && !world.questions.docs.length, "then the thread is unlocked and the rest deleted");

  // Unlocked between the steps of the deletion.
  await lockSolved();
  world.questions.before = (name) => {
    if (name === "updateMany" && saved()) saved().threadLocked = false;
  };
  await deleteHelpData(STUDENT);
  assert(!world.questions.docs.length, "an unlock at the same moment leaves nothing behind");

  // The database fails after unlocking.
  thread = await lockSolved();
  await deleteHelpData(STUDENT);
  setExams([]);
  world.questions.before = (name) => {
    if (name === "deleteOne") throw new Error("mongo down");
  };
  await sweepHelpQueue(client);
  assert(!thread.locked && saved().expiresAt <= new Date(), "MongoDB deletes what the bot couldn't");
}

/** A month of finished questions, locked and unlocked in bounded steps. */
async function testManyLocks() {
  reset();
  await ask();
  await press(card(), "Close", student);
  await ask({ user: VISITOR });
  const open = saved(2);
  const base = saved();
  const addFinished = async (no, locked = false) => {
    const thread = await channel(PHYSICS).threads.create({ name: `Q${no}` });
    Object.assign(thread, { archived: true, locked });
    world.questions.docs.push({ ...base, questionNo: no, previewId: `p${no}`, threadId: thread.id });
  };
  for (let no = 3; no <= 130; no += 1) await addFinished(no);
  // Newest first, so a moderator's locks fill a whole batch.
  for (let no = 131; no <= 240; no += 1) await addFinished(no, true);

  let running = 0;
  let most = 0;
  const order = [];
  world.onCall = async (name, thread) => {
    if (name === "thread.edit") order.push(thread.id);
    running += 1;
    most = Math.max(most, running);
    await new Promise(setImmediate);
    running -= 1;
  };
  const marked = () => world.questions.docs.filter((q) => q.threadLocked).length;
  setExams([PHYSICS]);
  const lockSteps = [];
  for (let i = 0; i < 4; i += 1) {
    const calls = world.calls.length;
    await sweepHelpQueue(client);
    lockSteps.push(marked());
    assert(world.calls.length - calls <= 210, `a sweep has a limit: ${world.calls.length - calls} calls`);
  }
  assert(order[0] === open.threadId, "open questions go first");
  assert(marked() === 130, `every other thread is locked in the end: ${lockSteps}`);
  assert(most > 1 && most <= 5, `a few at a time: ${most}`);
  setExams([]);
  for (let i = 0; i < 2; i += 1) await sweepHelpQueue(client);
  const locked = [...world.threads.values()].filter((t) => t.locked).length;
  assert(marked() === 0 && locked === 110, "and unlocked, except the moderator's");
}

/* ================= TOTALS AND DATA ================= */

async function testTotals() {
  reset();
  for (const user of [STUDENT, VISITOR, BEN]) await ask({ user });
  const answered = saved(1);
  answered.createdAt = new Date(Date.now() - 30 * MINUTE);
  await write(AMY);
  await write(BEN);
  assert(totals().replied === 1 && totals().replyMinutes === 30, "the first reply counts once, with the wait");

  for (const no of [2, 3]) saved(no).createdAt = new Date(Date.now() - 25 * HOUR);
  await write(AMY, { no: 3, missed: true });
  await sweepHelpQueue(client);
  await sweepHelpQueue(client);
  assert(totals().unanswered === 1, "one unanswered after 24 hours, counted once");
  assert(totals().replied === 2, "a missed reply is found first");
  await sweepHelpQueue(client, later(60 * 24 * 40));
  assert(saved(2).status === "open", "silence never counts as solved or closed");
  assert(totals().asked === 3 && totals().pings === 3, "one ping for each question");

  const stored = JSON.stringify(world.stats.docs);
  assert(![STUDENT, VISITOR, AMY, BEN].some((id) => stored.includes(id)), "totals name nobody");
  assert(Object.keys(totals()).every((k) => k === "_id" || k in HelpStat.schema.tree), "and only use known fields");
  assert(world.questions.docs.every((q) => Object.keys(q).every((k) => k === "_id" || k in HelpQuestion.schema.tree)), "questions too");

  world.stats.fail = new Error("mongo down");
  assert((await recordReply({ threadId: saved(2).threadId, authorId: AMY })).ok, "a failed count breaks nothing");
}

async function testDeletion() {
  reset();
  await ask();
  await ask({ user: VISITOR });
  await ask({ user: VISITOR });
  await claimQuestion({ questionNo: 1, helperId: AMY });
  await closeQuestion({ questionNo: 2, actorId: AMY, isStaff: true, reason: "spam" });
  await deleteHelpData(AMY);
  assert(!JSON.stringify(world.questions.docs).includes(AMY), "a helper's ID goes from every question");
  assert(world.questions.docs.length === 3 && saved(1).status === "open", "but the questions stay");

  await ask({ on: SHARED, user: VISITOR, subject: "maths" });
  const old = card(3);
  setExams([PHYSICS]);
  await sweepHelpQueue(client);
  await deleteHelpData(VISITOR);
  assert(!JSON.stringify(world.questions.docs).includes(VISITOR), "a student's ID goes at once");
  assert(!saved(4) && [2, 3].every((no) => saved(no).status === "closed"), "with their records, except threads that are locked now");
  setExams([]);
  await sweepHelpQueue(client);
  assert(!saved(2) && !saved(3) && ![...world.threads.values()].some((t) => t.locked), "which are unlocked, then forgotten too");
  assert((await press(old, "Take question", amy)).content.includes("isn't tracked"), "old cards say so");
  assert(totals().asked === 3, "totals stay");
}

/** The real store with two writers, without the bot in front. */
async function testStore() {
  reset();
  await ask();
  const claims = await Promise.all([AMY, BEN, MOD].map((helperId) => claimQuestion({ questionNo: 1, helperId })));
  assert(claims.filter((c) => c.ok).length === 1, "one claim wins");
  assert(claims.filter((c) => c.problem === "claimed").length === 2, "the others lose cleanly");
  assert(saved().claimExpiresAt - Date.now() <= HELP_CLAIM_MS, "with a deadline");
  await Promise.all([recordReply({ threadId: saved().threadId, authorId: VISITOR }), recordReply({ threadId: saved().threadId, authorId: MOD })]);
  assert(totals().replied === 1, "two replies at once are one first reply");
  const error = await closeQuestion({ questionNo: 1, actorId: MOD, isStaff: true, reason: "constructor" }).catch((e) => e);
  assert(error instanceof TypeError, "unknown reasons are refused");
  assert((await reopenQuestion({ questionNo: 1, actorId: STUDENT })).problem === "alreadyOpen", "an open question can't be reopened");
  const { items } = await listHelpQueue({ guildId: GUILD, channelIds: [PLAIN, CHEMISTRY] });
  assert(!items.length, "the queue never leaves the channels asked for");
}

async function main() {
  const errors = [];
  const { log } = console;
  console.error = (...args) => errors.push(args.map(String).join(" "));
  console.warn = console.error;
  console.log = () => {};
  require("../systems/commands")(client);
  helpQueueSystem(client);
  try {
    testRegistration();
    for (const test of [
      testClaim, testAccess, testClaimExpiry, testDetail, testQueue, testSolve, testClose,
      testDeleted, testLocks, testFinishedLocks, testDeletionDuringLock, testManyLocks, testTotals, testDeletion, testStore,
    ]) {
      await test();
    }
  } catch (err) {
    log(errors.slice(-3).join("\n"));
    throw err;
  }
  log("verify-help-queue: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(`verify-help-queue failed: ${err.stack}\n`);
  process.exit(1);
});
