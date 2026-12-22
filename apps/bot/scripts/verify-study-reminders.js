/**
 * Offline checks for /study reminders: dates and time zones, the form and buttons
 * through the real dispatcher and handler (systems/examReminders.js), and delivery
 * (utils/reminderDelivery.js) with a pretend clock and a pretend sender.
 * Made-up data only: never connects to Mongo, Redis, Discord or the internet, and
 * never sends a DM.
 */
const { EventEmitter } = require("node:events");
const { Client, GatewayIntentBits, Partials, Status } = require("discord.js");
const {
  GUILD, PHYSICS, STUDENT, MODS,
  assert, choose, client, configure, discordError, emit, interact, member, press, reset, setExams, submit, world,
} = require("./helpers/fakeHelpServer");
const {
  ExamReminder, REMINDER_CLAIM_MS, REMINDER_LIMIT,
  createReminder, deleteReminderData, listReminders, updateReminder,
} = require("@ralevel/db");
const moment = require("moment-timezone");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { fakeCollection } = require("./helpers/fakeCollection");
const { buildChoiceId, parseReminderId } = require("../utils/reminderMessages");
const times = require("../utils/reminderTimes");
const { sendDueReminders } = require("../utils/reminderDelivery");
const { createLeaverCheck } = require("../utils/reminderLeavers");
const { examRemindersSystem } = require("../systems/examReminders");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const OTHER = "200000000000000009";
const ON = { features: { reminders: true }, confirmedUntil: "2027-12-31" };

// Physics on 12 May 2027 at 09:00 in Kolkata
const EXAM = new Date("2027-05-12T03:30:00Z");
const TYPED = { date: "2027-05-12", time: "09:00", zone: "Asia/Kolkata", subject: "Physics" };
const before = (ms) => new Date(EXAM.getTime() - ms);

/* ================= HARNESS ================= */

let now = before(10 * DAY);
const RealDate = Date;
/** The handlers read the real clock, so it's replaced for the whole run. */
global.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [now.getTime()]));
  }
  static now() {
    return now.getTime();
  }
};

let store;
const dms = [];
let people;
const logged = [];
const consoles = { ...console };
for (const method of ["log", "info", "warn", "error"]) {
  console[method] = (...args) =>
    logged.push(args.map((a) => (typeof a === "string" ? a : require("node:util").inspect(a, { depth: 9 }))).join(" "));
}

/** Someone in the server. `fail` maps "createDM" or "send" to an error. */
function join(id, { roles = [], fail = {} } = {}) {
  const person = {
    ...member(id, roles),
    createDM: async () => {
      if (fail.createDM) throw fail.createDM;
      return {
        send: async (payload) => {
          await person.onSend?.();
          if (fail.send) throw fail.send;
          dms.push({ to: id, at: new Date(), ...payload });
        },
      };
    },
  };
  people.set(id, person);
  return person;
}

function start(options = ON) {
  now = before(10 * DAY);
  reset(options);
  store = fakeCollection(ExamReminder, {
    unique: [["userId", "guildId", "slot"], ["userId", "guildId", "startsAt"]],
  });
  dms.length = 0;
  people = new Map();
  join(STUDENT);
  world.guild.name = "Test server";
  world.guild.members.fetch = async ({ user, force }) => {
    assert(force === true, "never trusts the cache");
    if (world.memberError) throw world.memberError;
    if (!people.has(user)) throw discordError(10007);
    return people.get(user);
  };
  world.memberError = null;
}

const run = (props = {}) =>
  interact("command", {
    commandName: "study",
    options: { getSubcommand: () => "reminders", getString: () => null },
    ...props,
  });

/** Fill in the form from an empty list, and return the reply. */
async function fill(typed = {}, props) {
  const form = await press(await run(props), "Add a reminder", props);
  return submit(form, { ...TYPED, ...typed }, props);
}
const saved = (at = now) => createReminder({ guildId: GUILD, userId: STUDENT, startsAt: EXAM, timeZone: "Asia/Kolkata", subjectId: "physics", alerts: ["day", "hour"], now: at });

/** Move the clock and sweep. */
async function sweepAt(date, send = sendDueReminders) {
  now = date;
  await send(client);
}
const only = () => {
  assert(store.docs.length === 1, `one reminder, got ${store.docs.length}`);
  return store.docs[0];
};
const textOf = (reply) => {
  for (const { title = "", description = "", fields = [] } of reply.embeds) {
    assert(title.length <= 256 && description.length <= 4096, "embed fits");
    assert(fields.every((f) => f.value && f.value.length <= 1024), "fields fit");
  }
  return JSON.stringify([reply.content, reply.embeds, reply.controls]);
};
const failsWith = (reply, text) => {
  assert(reply.content.startsWith("❌") && reply.content.includes(text), `expected "${text}": ${reply.content}`);
  assert(reply.content.includes("Nothing has been saved") && !store.docs.length, "nothing is saved");
};

/* ================= DATES AND ZONES ================= */

function testZones() {
  const zone = (text) => times.findTimeZone(text).zone;
  assert(zone("Asia/Kolkata") === "Asia/Kolkata" && zone(" asia/kolkata ") === "Asia/Kolkata", "any case");
  assert(zone("Asia/Calcutta") === "Asia/Kolkata" && zone("Europe/Kiev") === "Europe/Kyiv", "old names give today's");
  assert(zone("America/New York") === "America/New_York", "spaces");
  for (const bad of ["IST", "GMT", "UTC", "EST", "BST", "GMT+5", "UTC+05:30", "+05:30", "Etc/GMT+5", "US/Eastern", "India", "Asia/", "Mars/Base", "", null, "../etc"]) {
    assert(zone(bad) === null, `${bad} isn't a zone`);
  }
  assert(times.findTimeZone("london").suggestions.join() === "Europe/London", "a city is only suggested");
  assert(!times.findTimeZone("IST").suggestions.length, "an abbreviation isn't");
}

const at = (date, time, zone) =>
  times.findMoments(times.readLocalTime(date, time).local, zone).map((d) => d.toISOString().slice(0, 16));

function testMoments() {
  assert(at("2027-05-12", "09:00", "Asia/Kolkata").join() === "2027-05-12T03:30", "half-hour offset");
  assert(at("2027-05-12", "09:00", "Asia/Kathmandu").join() === "2027-05-12T03:15", "quarter-hour offset");
  assert(at("2027-06-01", "00:15", "Pacific/Auckland").join() === "2027-05-31T12:15", "another day in UTC");
  assert(at("2027-01-12", "09:00", "Europe/London").join() === "2027-01-12T09:00", "winter");
  assert(at("2027-06-12", "09:00", "Europe/London").join() === "2027-06-12T08:00", "summer");
  assert(at("2027-03-28", "01:30", "Europe/London").length === 0, "clocks forward: 01:30 doesn't exist");
  assert(at("2027-03-28", "02:00", "Europe/London").join() === "2027-03-28T01:00", "the first minute after does");
  assert(at("2027-10-31", "01:30", "Europe/London").join() === "2027-10-31T00:30,2027-10-31T01:30", "clocks back: 01:30 happens twice");
  assert(at("2027-10-31", "02:00", "Europe/London").length === 1, "and 02:00 once");
  assert(at("2027-04-04", "01:45", "Australia/Lord_Howe").length === 2, "a half-hour change");
  assert(times.formatLocal(EXAM, "Asia/Kolkata") === "Wednesday 12 May 2027, 09:00", "shown as the centre writes it");
  assert(times.formatOffset(EXAM, "Asia/Kolkata") === "UTC+5:30" && times.formatOffset(EXAM, "America/New_York") === "UTC-4", "offsets");

  for (const bad of ["12/05/2027", "2027-02-30", "2027-13-01", "tomorrow", "", null]) {
    assert(times.readLocalTime(bad, "09:00").problem === "date", `${bad} isn't a date`);
  }
  for (const bad of ["9", "9am", "24:00", "09:60", "9.00", "", null]) {
    assert(times.readLocalTime("2027-05-12", bad).problem === "time", `${bad} isn't a time`);
  }
}

/** Rules that changed in 2026. The times are from IANA 2026f. */
function testNewRules() {
  for (const [zone, date, utc, offset] of [
    ["America/Vancouver", "2027-01-12", "16:00", "UTC-7"],
    ["America/Edmonton", "2027-01-12", "15:00", "UTC-6"],
    ["America/Inuvik", "2027-01-12", "15:00", "UTC-6"],
    ["America/Winnipeg", "2027-01-12", "14:00", "UTC-5"],
    ["America/Havana", "2027-01-12", "13:00", "UTC-4"],
    ["Africa/Casablanca", "2027-05-12", "09:00", "UTC+0"],
  ]) {
    assert(times.findTimeZone(zone).zone === zone, `${zone} can be used`);
    const moments = at(date, "09:00", zone);
    assert(moments.join() === `${date}T${utc}`, `${zone}: 09:00 is ${utc} UTC, got ${moments}`);
    const exam = new Date(`${date}T${utc}Z`);
    const shown = `${times.formatLocal(exam, zone)} ${times.formatOffset(exam, zone)}`;
    assert(shown.endsWith(` 09:00 ${offset}`), `${zone} is shown as it was typed: ${shown}`);
    assert(times.toFormValues(exam, zone).time === "09:00", `${zone} goes back into the form`);
  }
  assert(!at("2027-03-28", "03:30", "Europe/Chisinau").length, "Moldova's clocks change at 03:00");
}

/** Intl picks a zone's name and moment-timezone its clock, so they have to agree. */
function testZoneNames() {
  const start = Date.UTC(2026, 11, 1);
  let checked = 0;
  for (const name of moment.tz.names()) {
    const { zone } = times.findTimeZone(name);
    if (!zone) continue;
    checked += 1;
    for (let day = 0; day < 730; day += 1) {
      const ms = start + day * DAY;
      const [typed, used] = [name, zone].map((z) => moment.tz.zone(z).utcOffset(ms));
      assert(typed === used, `${name} and ${zone} have the same clock on day ${day}`);
    }
  }
  assert(checked > 400, `nearly every zone can be used, got ${checked}`);
}

function testCustomIds() {
  const id = buildChoiceId("edit", "2".repeat(20), {
    startsAt: EXAM,
    timeZone: "America/North_Dakota/New_Salem",
    subject: { id: "s".repeat(50) },
    alerts: ["day", "hour"],
    target: "0123456789ab.99999",
  });
  assert(id.length <= 100 && parseReminderId(id)?.alertCode === "dh", "the longest custom ID fits");
  for (const bad of ["er:on:1", "er:list:abc", `er:list:${STUDENT}:x`, `er:del:${STUDENT}:zz.1`, `er:nope:${STUDENT}`]) {
    assert(parseReminderId(bad) === null, `${bad} is refused`);
  }
}

/* ================= SETTING ONE UP ================= */

async function testCreate() {
  start();
  const empty = await run();
  assert(empty.isPrivate && empty.content.includes("no exam reminders"), "starts empty");
  const form = await press(empty, "Add a reminder");
  assert(form.inputs.every((i) => !i.value), "nothing is suggested");
  assert(form.inputs.filter((i) => i.required === false).length === 1, "only the subject is optional");

  const preview = await submit(form, TYPED);
  const text = textOf(preview);
  assert(!store.docs.length && preview.content.includes("Nothing has been saved yet"), "a preview saves nothing");
  assert(text.includes("Wednesday 12 May 2027, 09:00") && text.includes("Asia/Kolkata, UTC+5:30"), "local date, time and zone");
  assert(text.includes(`<t:${EXAM / 1000}:F>`), "Discord timestamp of the same moment");
  assert(text.includes(`<t:${before(DAY) / 1000}:f>`) && text.includes(`<t:${before(HOUR) / 1000}:f>`), "when the DMs go");
  assert(text.includes("You entered this time yourself") && text.includes("follow your centre"), "self-entered, centre first");

  const done = await press(preview, "Turn on reminder");
  const { _id, slot, ...rest } = only();
  assert(done.content.includes("Reminder on") && slot === 1 && /^[0-9a-f]{12}$/.test(_id), "saved once confirmed");
  const inOrder = (record) => JSON.stringify(Object.entries(record).sort());
  assert(
    inOrder(rest) ===
      inOrder({
        subjectId: "physics", alerts: ["day", "hour"], paused: false, revision: 1,
        nextAlert: "day", nextAt: before(DAY), claimToken: "", claimedAt: null, attemptedAt: null, lastResult: "",
        guildId: GUILD, userId: STUDENT, startsAt: EXAM, timeZone: "Asia/Kolkata",
        expiresAt: new Date(EXAM.getTime() + DAY),
      }),
    `only what is needed is stored: ${JSON.stringify(rest)}`,
  );
  assert(!dms.length, "no DM until one is due");

  await Promise.all([press(preview, "Turn on reminder"), press(preview, "Turn on reminder")]);
  assert(store.docs.length === 1, "pressing again adds nothing");
  start();
  const again = await fill();
  await Promise.all([press(again, "Turn on reminder"), press(again, "Turn on reminder")]);
  assert(only(), "a double click saves one");

  start();
  const plain = await press(await fill({ subject: "" }), "Turn on reminder");
  assert(plain.content.includes("Reminder on") && only().subjectId === "", "the subject is optional");
  assert((await press(await fill(), "Don't save")).content === "Nothing was saved.", "can be dropped");
}

async function testAlerts() {
  start();
  const preview = await fill();
  const hour = await choose(preview, "h");
  assert(textOf(hour).includes("1 hour before: <t") && !textOf(hour).includes("1 day before: <t"), "one alert only");
  await press(hour, "Turn on reminder");
  assert(only().alerts.join() === "hour" && only().nextAt.getTime() === before(HOUR).getTime(), "saved like that");

  start();
  now = before(5 * HOUR);
  const soon = await fill();
  assert(textOf(soon).includes("The earlier one has already passed"), "says an alert has passed");
  await press(soon, "Turn on reminder");
  assert(only().nextAlert === "hour", "and skips it");
}

async function testProblems() {
  start();
  failsWith(await fill({ date: "12/05/2027" }), "couldn't read that date");
  failsWith(await fill({ time: "9am" }), "couldn't read that time");
  failsWith(await fill({ zone: "IST" }), "don't know that time zone");
  failsWith(await fill({ subject: "Ada Lovelace, candidate 0042" }), "isn't one of this server's exam subjects");
  failsWith(await fill({ date: "2027-01-01" }), "already passed");
  failsWith(await fill({ date: "2029-05-12" }), "more than a year away");
  failsWith(await fill({ date: "2027-10-31", time: "01:30", zone: "Europe/London", subject: "nope" }), "exam subjects");

  const wrong = await fill({ time: "9am", subject: "" });
  const retry = await press(wrong, "Fix it");
  const values = Object.fromEntries(retry.inputs.map((i) => [i.custom_id, i.value ?? ""]));
  assert(JSON.stringify(values) === JSON.stringify({ ...TYPED, time: "9am", subject: "" }), "everything typed is still there");
  assert(!(await submit(retry, { ...values, time: "09:00" })).content.startsWith("❌"), "and can be corrected");

  const city = await fill({ zone: "london" });
  failsWith(city, "Is it one of these?");
  const chosen = await choose(city, "Europe/London");
  assert(textOf(chosen).includes("Europe/London, UTC+1"), "the zone is chosen, never assumed");

  now = before(30 * MINUTE);
  failsWith(await fill(), "too soon");
}

/** The preview was fine when it was made, but not when it's confirmed. */
async function testOldPreview() {
  start();
  const preview = await fill();
  configure({ ...ON, subjects: [] });
  const gone = await press(preview, "Turn on reminder");
  failsWith(gone, "isn't available anymore");
  assert((await press(gone, "Fix it")).inputs[0].value === TYPED.date, "with the date still there");
  configure(ON);
  now = before(30 * MINUTE);
  failsWith(await press(preview, "Turn on reminder"), "too soon");
  now = new Date(EXAM.getTime() + MINUTE);
  failsWith(await press(preview, "Turn on reminder"), "already passed");
}

async function testClockChanges() {
  start();
  now = new Date("2027-03-01T00:00:00Z");
  failsWith(await fill({ date: "2027-03-28", time: "01:30", zone: "Europe/London" }), "doesn't exist");
  const twice = await fill({ date: "2027-10-31", time: "01:30", zone: "Europe/London" });
  assert(twice.content.includes("happens twice") && !store.docs.length, "asks which one");
  const second = await press(twice, "The second one");
  assert(textOf(second).includes("Europe/London, UTC+0"), "the second is after the change");
  await press(second, "Turn on reminder");
  assert(only().startsAt.toISOString() === "2027-10-31T01:30:00.000Z", "and is what is saved");
  const change = await press(await choose(await run(), `${only()._id}.1`), "Change");
  assert(change.inputs.find((i) => i.custom_id === "time").value === "01:30", "it reads back as the centre's time");
}

/** An older data release than the zone's current rules. */
async function testOutdatedData() {
  start();
  now = new Date("2026-12-22T00:00:00Z");
  const typed = { date: "2027-01-12", zone: "america/vancouver" };
  const preview = await fill(typed);
  assert(textOf(preview).includes("America/Vancouver, UTC-7"), "fine with current data");

  const { dataVersion } = moment.tz;
  try {
    moment.tz.dataVersion = "2025c";
    failsWith(await fill(typed), "clock data for America/Vancouver is out of date");
    failsWith(await press(preview, "Turn on reminder"), "isn't available anymore");
    assert(textOf(await fill()).includes("Asia/Kolkata, UTC+5:30"), "other zones still work");
    moment.tz.dataVersion = "2026b";
    assert(times.findTimeZone("America/Vancouver").zone, "Vancouver's rules came in 2026b");
    assert(times.findTimeZone("America/Winnipeg").outdated, "Winnipeg's came later");
    for (const old of ["2025a", undefined]) {
      moment.tz.dataVersion = old;
      failsWith(await fill(), "clock data for Asia/Kolkata is out of date");
    }
  } finally {
    moment.tz.dataVersion = dataVersion;
  }
}

async function testLimit() {
  start();
  const add = (n) =>
    createReminder({ guildId: GUILD, userId: STUDENT, startsAt: new Date(EXAM.getTime() + n * HOUR), timeZone: "Asia/Kolkata", subjectId: "physics", alerts: ["hour"], now });
  for (let n = 1; n < REMINDER_LIMIT; n += 1) await add(n);
  const results = await Promise.all([add(100), add(101), add(102)]);
  assert(results.map((r) => r.status).sort().join() === "created,limit,limit", "the limit holds for simultaneous clicks");
  const full = await run();
  assert(!full.button("Add a reminder") && full.menu.options.length === REMINDER_LIMIT, "no Add button when full");
  textOf(full);
  await createReminder({ guildId: GUILD, userId: OTHER, startsAt: EXAM, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["hour"], now });
  assert(store.docs.length === REMINDER_LIMIT + 1, "the limit is per person");
}

/* ================= MANAGING ================= */

async function testManage() {
  start();
  await saved();
  const list = await run();
  assert(textOf(list).includes("Physics") && textOf(list).includes("entered these times yourself"), "the list");
  const open = () => choose(list, `${only()._id}.${only().revision}`);

  const paused = await press(await open(), "Pause");
  assert(only().paused && textOf(paused).includes("Paused"), "pause");
  await sweepAt(before(DAY));
  assert(!dms.length, "nothing is sent while paused");
  now = before(DAY - HOUR);
  await press(paused, "Resume");
  await sweepAt(before(DAY - HOUR));
  assert(!dms.length && only().nextAlert === "hour", "a missed alert isn't sent after resuming");

  const form = await press(await open(), "Change");
  assert(form.inputs.map((i) => i.value).join() === "2027-05-12,09:00,Asia/Kolkata,Physics", "the form is filled in");
  const preview = await submit(form, { ...TYPED, date: "2027-05-14", time: "14:00", subject: "" });
  assert(only().startsAt.getTime() === EXAM.getTime(), "not changed until it's confirmed");
  await press(preview, "Save changes");
  const moved = new Date("2027-05-14T08:30:00Z");
  assert(only().startsAt.getTime() === moved.getTime() && only().nextAlert === "day" && only().subjectId === "", "corrected");
  assert(only().expiresAt.getTime() === moved.getTime() + DAY, "with a new expiry");
  await sweepAt(before(HOUR));
  assert(!dms.length, "nothing for the old time");
  await sweepAt(new Date(moved - DAY));
  assert(dms.length === 1 && dms[0].content.includes("Friday 14 May 2027, 14:00"), "one for the new time");

  const stale = await press(preview, "Save changes");
  assert(textOf(stale).includes("has changed since") && only().revision === 4, "an old preview can't overwrite it");

  const cancelled = await press(await open(), "Cancel reminder");
  assert(!store.docs.length && cancelled.content.includes("cancelled and deleted"), "cancelling deletes it");
  assert((await press(preview, "Save changes")).content.includes("doesn't exist anymore"), "and an old preview can't bring it back");
  assert(!store.docs.length, "no record comes back");
  await sweepAt(new Date(moved - HOUR));
  assert(dms.length === 1, "nor a DM");
}

/* ================= DELIVERY ================= */

async function testDelivery() {
  start();
  await saved();
  await sweepAt(before(DAY + MINUTE));
  assert(!dms.length, "not early");
  await sweepAt(before(DAY));
  assert(dms.length === 1 && dms[0].to === STUDENT, "on time");
  const [{ content, nonce, enforceNonce, allowedMentions }] = dms;
  assert(content.includes("**Physics exam") && content.includes("Wednesday 12 May 2027, 09:00 in Asia/Kolkata"), `says which exam: ${content}`);
  assert(content.includes("You entered") && content.includes("follow your centre") && content.includes("/study reminders"), "self-entered, and how to stop it");
  assert(content.length < 600 && nonce.length <= 25 && enforceNonce === true && allowedMentions.parse.length === 0, "short, safe to repeat, no pings");
  await sweepAt(before(DAY - MINUTE));
  assert(dms.length === 1 && only().nextAlert === "hour" && only().lastResult === "sent", "once");
  await sweepAt(before(HOUR));
  await sweepAt(before(HOUR - MINUTE));
  assert(dms.length === 2 && dms[1].nonce !== nonce && only().nextAt === null, "then the second alert, once");
  assert(textOf(await run()).includes("No more DMs"), "and it's done");
}

async function testTwoWorkers() {
  start();
  const path = require.resolve("../utils/reminderDelivery");
  const cached = require.cache[path];
  delete require.cache[path];
  const { sendDueReminders: otherBot } = require("../utils/reminderDelivery");
  require.cache[path] = cached;
  for (let n = 0; n < 12; n += 1) {
    const id = `2100000000000000${String(n).padStart(2, "0")}`;
    join(id);
    await createReminder({ guildId: GUILD, userId: id, startsAt: EXAM, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["hour"], now });
  }
  now = before(HOUR);
  await Promise.all([sendDueReminders(client), otherBot(client), sendDueReminders(client)]);
  assert(dms.length === 12 && new Set(dms.map((d) => d.to)).size === 12, "two bots send each one once");
}

async function testRestarts() {
  // Stopped after claiming, before asking Discord.
  start();
  await saved();
  world.memberError = new Error("socket hang up");
  await sweepAt(before(DAY));
  assert(!dms.length && only().claimedAt && !only().attemptedAt, "claimed, never handed to Discord");
  world.memberError = null;
  await sweepAt(before(DAY - MINUTE));
  assert(!dms.length, "the claim is respected at first");
  await sweepAt(new Date(before(DAY).getTime() + REMINDER_CLAIM_MS));
  assert(dms.length === 1, "then taken over");

  // Stopped after Discord was asked, before the result was saved.
  start();
  await saved();
  let writes = 0;
  store.before = (name) => {
    if (name === "updateOne" && (writes += 1) === 2) throw new Error("connection lost");
  };
  await sweepAt(before(DAY));
  store.before = null;
  assert(dms.length === 1 && only().attemptedAt, "sent, but not recorded");
  await sweepAt(before(DAY - MINUTE));
  await sweepAt(before(DAY - HOUR));
  assert(dms.length === 1, "never sent again");
  assert(only().lastResult === "unsure" && only().nextAlert === "hour", "recorded as unsure, and the next alert still stands");
  assert(textOf(await run()).includes("may not have arrived"), "the member can see that");
}

async function testDiscordAnswers() {
  const outcomes = [
    [Object.assign(new Error("The operation was aborted"), { name: "AbortError" }), "unsure"],
    [Object.assign(new Error("Bad gateway"), { status: 502 }), "unsure"],
    [Object.assign(discordError(50007), { status: 403 }), "closed"],
    [Object.assign(discordError(50278), { status: 403 }), "closed"],
    [Object.assign(discordError(50035), { status: 400 }), "failed"],
  ];
  for (const [error, result] of outcomes) {
    start();
    let asked = 0;
    join(STUDENT, { fail: { send: error } }).onSend = () => { asked += 1; };
    await saved();
    await sweepAt(before(DAY));
    await sweepAt(before(DAY - HOUR));
    assert(asked === 1 && only().lastResult === result, `${error.message}: asked once, ${result}`);
    assert(only().nextAlert === "hour", "the next alert is still tried");
    assert(textOf(await run()).includes("⚠️ "), "and the list says so");
  }
  start();
  join(STUDENT, { fail: { createDM: discordError(50007) } });
  await saved();
  await sweepAt(before(DAY));
  assert(only().lastResult === "closed" && !dms.length, "closed DMs are quiet, with no public fallback");
  assert(!world.guild.channels.cache.get(PHYSICS).sent.length, "nothing in a channel");
}

async function testMissedWindows() {
  start();
  await saved();
  await sweepAt(before(DAY - 7 * HOUR));
  assert(!dms.length && only().lastResult === "skipped" && only().nextAlert === "hour", "a day's notice 7 hours late is skipped");
  await sweepAt(before(HOUR - 21 * MINUTE));
  assert(!dms.length && only().nextAt === null, "an hour's notice 21 minutes late too");
  start();
  await saved();
  await sweepAt(new Date(EXAM.getTime() + MINUTE));
  assert(!dms.length, "never after the exam has started");
  start();
  await saved();
  await sweepAt(before(DAY - 5 * HOUR));
  assert(dms.length === 1, "a short delay still sends");
}

/** Change something at the last moment: after the claim, before Discord is asked. */
async function atTheLastMoment(change) {
  start();
  await saved();
  const person = people.get(STUDENT);
  const { createDM } = person;
  person.createDM = async () => {
    await change();
    return createDM();
  };
  await sweepAt(before(DAY));
}

async function testLastMoment() {
  const own = () => ({ guildId: GUILD, userId: STUDENT });
  await atTheLastMoment(async () => press(await choose(await run(), `${only()._id}.1`), "Cancel reminder"));
  assert(!dms.length && !store.docs.length, "cancelled");
  await atTheLastMoment(async () => press(await choose(await run(), `${only()._id}.1`), "Pause"));
  assert(!dms.length && only().paused, "paused");
  await atTheLastMoment(() => deleteReminderData(STUDENT));
  assert(!dms.length && !store.docs.length, "deleted with /privacy");
  await sweepAt(before(HOUR));
  assert(!dms.length && !store.docs.length, "and it doesn't come back");
  await atTheLastMoment(() => configure({ features: { reminders: false } }));
  assert(!dms.length, "turned off");
  await atTheLastMoment(() =>
    updateReminder({ ...own(), reminderId: only()._id, revision: 1, startsAt: new Date(EXAM.getTime() + DAY), timeZone: "Asia/Kolkata", subjectId: "", alerts: ["day"], now }));
  assert(!dms.length && only().nextAt.getTime() === EXAM.getTime(), "corrected: the old time isn't sent");
  await sweepAt(EXAM);
  assert(dms.length === 1, "the new one is");
}

async function testLeaving() {
  start();
  await saved();
  people.clear();
  await sweepAt(before(DAY));
  assert(!dms.length && !store.docs.length, "someone who left gets nothing, and the record goes");

  start();
  await saved();
  await createReminder({ guildId: "400000000000000009", userId: STUDENT, startsAt: EXAM, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["day"], now });
  await emit("GUILD_MEMBER_REMOVE", { guild_id: GUILD, user: { id: STUDENT } });
  assert(store.docs.length === 1 && store.docs[0].guildId !== GUILD, "leaving deletes this server's reminders at once");
  await sweepAt(before(DAY));
  assert(!dms.length, "another server's reminders are never sent from here");
}

/** Through a real discord.js client that never connects, set up as in index.js. */
async function testLeaveEvent() {
  for (const cached of [true, false]) {
    start();
    const real = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers], partials: [Partials.Channel] });
    examRemindersSystem(real);
    real.ws._ws = new EventEmitter();
    real.ws.attachEvents();
    real.ws.status = Status.Ready;
    real.ws.shards.set(0, { status: Status.Ready });
    const guild = real.guilds._add({ id: GUILD, name: "Test server", members: [], channels: [], roles: [] });
    if (cached) guild.members._add({ user: { id: STUDENT, username: "student" }, roles: [] });
    let seen = 0;
    real.on("guildMemberRemove", () => { seen += 1; });

    await saved();
    await createReminder({ guildId: GUILD, userId: OTHER, startsAt: EXAM, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["day"], now });
    real.ws._ws.emit("dispatch", { shardId: 0, data: { op: 0, t: "GUILD_MEMBER_REMOVE", d: { guild_id: GUILD, user: { id: STUDENT, username: "student" } } } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert(seen === (cached ? 1 : 0), "discord.js only reports members it has cached");
    assert(only().userId === OTHER, `${cached ? "a cached" : "an uncached"} member's reminders go, and nobody else's`);
  }
}

async function testLeftWhileOffline() {
  const ids = Array.from({ length: 12 }, (_, n) => `2100000000000000${String(n).padStart(2, "0")}`);
  const gone = [ids[0], ids[7], ids[11]];
  const lookups = [];
  const setUp = async () => {
    start();
    lookups.length = 0;
    const { fetch } = world.guild.members;
    world.guild.members.fetch = async (options) => {
      lookups.push(options.user);
      return fetch(options);
    };
    for (const userId of ids) {
      if (!gone.includes(userId)) join(userId);
      for (const startsAt of [EXAM, new Date(EXAM.getTime() + DAY)]) {
        await createReminder({ guildId: GUILD, userId, startsAt, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["day"], now });
      }
    }
  };
  const owners = () => new Set(store.docs.map((d) => d.userId));
  const check = async (sweep, times = 1) => {
    for (let i = 0; i < times; i += 1) await sweep(client);
  };

  // Everyone left while the bot was off, so the first pass after a start finds them.
  await setUp();
  await createReminder({ guildId: "400000000000000009", userId: ids[0], startsAt: EXAM, timeZone: "Asia/Kolkata", subjectId: "", alerts: ["day"], now });
  configure({ features: { reminders: false } });
  let sweep = createLeaverCheck();
  await check(sweep);
  assert(lookups.length === 5 && store.docs.length === 23, `a few lookups at a time, got ${lookups.length}`);
  await Promise.all([sweep(client), sweep(client)]);
  assert(lookups.length === 10, "never two at once");
  await check(sweep);
  assert(lookups.join() === ids.join(), "everyone once, however many reminders they have");
  assert(store.docs.length === 19 && store.docs.filter((d) => d.guildId === GUILD).every((d) => !gone.includes(d.userId)), "with the feature off too, those who left are gone and the rest stay");
  assert(store.docs.some((d) => d.userId === ids[0]), "another server's reminders aren't touched");

  await check(sweep, 3);
  assert(lookups.length === 12, "then it rests");
  people.delete(ids[3]);
  now = new Date(now.getTime() + HOUR);
  await check(sweep, 3);
  assert(lookups.length === 21 && !owners().has(ids[3]), "and looks again an hour later");

  // A restart starts over instead of waiting.
  people.delete(ids[1]);
  await check(createLeaverCheck());
  assert(!owners().has(ids[1]), "a restart checks at once");

  // Only a clear "not a member" deletes anything.
  for (const error of [
    Object.assign(new Error("Bad gateway"), { status: 502 }),
    Object.assign(new Error("The operation was aborted"), { name: "AbortError" }),
    Object.assign(discordError(50001), { status: 403 }),
    Object.assign(discordError(10004), { status: 404 }),
    Object.assign(new Error("Unauthorized"), { status: 401, code: 0 }),
  ]) {
    await setUp();
    world.memberError = error;
    sweep = createLeaverCheck();
    await check(sweep, 3);
    assert(lookups.length === 12 && store.docs.length === 24, `${error.message}: nothing is deleted`);
    world.memberError = null;
    now = new Date(now.getTime() + HOUR);
    await check(sweep, 3);
    assert(owners().size === 9, "the next pass finds them");
  }

  // One lookup that keeps failing doesn't hold up the others.
  await setUp();
  const { fetch } = world.guild.members;
  world.guild.members.fetch = async (options) => {
    if (options.user === ids[0]) throw new Error("socket hang up");
    return fetch(options);
  };
  await check(createLeaverCheck(), 3);
  assert(owners().has(ids[0]) && !owners().has(ids[7]) && !owners().has(ids[11]), "the others are still checked");

  // A failed deletion or read is tried again.
  await setUp();
  sweep = createLeaverCheck();
  store.fail = Object.assign(new Error(`userId: ${ids[0]}`), { name: "MongoServerError", code: 1 });
  await check(sweep);
  await emit("GUILD_MEMBER_REMOVE", { guild_id: GUILD, user: { id: ids[0] } });
  store.fail = null;
  assert(!lookups.length && store.docs.length === 24, "the database is down");
  await check(sweep, 3);
  assert(owners().size === 9, "and back");

  // Not connected, or the server isn't there: nothing to go on.
  await setUp();
  await createLeaverCheck()({ ...client, isReady: () => false });
  await createLeaverCheck()({ ...client, guilds: { cache: new Map() } });
  assert(!lookups.length && store.docs.length === 24, "no lookups without the server");
}

async function testSubjects() {
  start();
  await saved();
  setExams([PHYSICS]);
  await sweepAt(before(DAY));
  assert(dms.length === 1 && !dms[0].content.includes("Physics"), "a restricted subject isn't named");
  start({ ...ON, confirmedUntil: "2027-05-05" });
  await saved();
  await sweepAt(before(DAY));
  assert(dms.length === 1 && !dms[0].content.includes("Physics"), "nor one whose restrictions aren't confirmed");
  start();
  await saved();
  configure({ ...ON, subjects: [] });
  await sweepAt(before(DAY));
  assert(dms.length === 1 && dms[0].content.includes("**Exam <t:"), "nor one that was removed");
  assert(textOf(await run()).includes("**Exam**"), "the list copes too");
}

/* ================= ACCESS ================= */

async function testOwnership() {
  start();
  await saved();
  const { _id } = only();
  const list = await run();
  const detail = await choose(list, `${_id}.1`);
  for (const label of ["Change", "Pause", "Cancel reminder", "My reminders"]) {
    const reply = await press(detail, label, { user: OTHER });
    assert(reply.content.includes("belongs to someone else") && !/Kolkata|Physics/.test(textOf(reply)), `${label}: someone else's button shows nothing`);
  }
  // A custom ID with their own user ID but another member's reminder
  for (const action of ["open", "hold", "del", "show"]) {
    const reply = await interact("button", { on: detail, user: OTHER, customId: `er:${action}:${OTHER}:${_id}.1` });
    assert(!/Kolkata|Physics/.test(JSON.stringify(reply)), `forged ${action} shows nothing`);
  }
  assert(!/Kolkata/.test(textOf(await choose({ ...list, menu: { custom_id: `er:pick:${OTHER}` } }, `${_id}.1`, { user: OTHER }))), "nor a forged menu");
  const forgedSave = buildChoiceId("on", OTHER, { startsAt: new Date(EXAM.getTime() + HOUR), timeZone: "Asia/Kolkata", subject: null, alerts: ["hour"], target: `${_id}.1` });
  await interact("button", { on: detail, user: OTHER, customId: forgedSave });
  assert(only().startsAt.getTime() === EXAM.getTime() && !only().paused && only().revision === 1, "and nothing was changed or deleted");
  assert(textOf(await run({ user: OTHER })).includes("no exam reminders"), "others only see their own");

  for (const customId of ["er:", `er:del:${STUDENT}:`, `er:set:${STUDENT}:x`]) {
    assert((await interact("button", { on: detail, customId })).content.includes("out of date"), `${customId} is refused`);
  }
  const zone = buildChoiceId("on", STUDENT, { startsAt: EXAM, timeZone: "Mars/Base", subject: null, alerts: ["hour"], target: "new" });
  assert((await interact("button", { on: detail, customId: zone })).content.startsWith("❌"), "a made-up zone is refused");
  assert(only(), "nothing extra was saved");
}

async function testAccess() {
  start();
  const preview = await fill();
  await saved();
  const list = await run();
  const detail = await choose(list, `${only()._id}.1`);
  const everything = async (props) => [
    await run(props),
    await press(list, "Add a reminder", props),
    await choose(list, `${only()._id}.1`, props),
    await press(detail, "Pause", props),
    await press(detail, "Change", props),
    await press(preview, "Turn on reminder", props),
  ];

  configure({ features: { reminders: false } });
  for (const reply of await everything()) {
    assert(reply.content.includes("aren't turned on") && reply.content.includes("/privacy delete-my-data"), "off stops every step");
  }
  await sweepAt(before(DAY));
  assert(!dms.length, "and waiting reminders");
  configure(ON);
  await sweepAt(before(DAY - MINUTE));
  assert(dms.length === 1, "back on in time, it's sent");

  configure({ ...ON, roles: { "study reminders": ["mods"] } });
  for (const reply of await everything()) assert(reply.content.includes("do not have permission"), "losing the role stops every step");
  await sweepAt(before(HOUR));
  assert(dms.length === 1 && only().lastResult === "skipped", "and DMs");
  assert((await run({ roles: [MODS] })).embeds.length, "allowed role");

  configure(ON);
  for (const reply of await everything({ guild: { ...world.guild, id: "400000000000000009" } })) {
    assert(reply.content.includes("only be used in the r/alevel server"), "nothing in another server");
  }
  assert(only().paused === false && only().revision === 1, "nothing changed meanwhile");

  configure({ ...ON, ephemeral: { "study reminders": false } });
  assert((await run()).isPrivate, "always private");
  assert(getCommandCatalog().find((c) => c.name === "study").alwaysPrivateSubcommands.includes("reminders"), "and locked in the dashboard");
}

async function testErrors() {
  start();
  const preview = await fill();
  // As MongoDB writes it, with the values in the message
  store.fail = Object.assign(new Error(`E11000 dup key: { userId: "${STUDENT}", startsAt: ${EXAM.toISOString()} }`), { name: "MongoServerError", code: 1 });
  assert((await press(preview, "Turn on reminder")).content.includes("Something went wrong"), "a failed save says so");
  assert((await run()).content.includes("Something went wrong"), "so does the list");
  await sweepAt(before(DAY));
  store.fail = null;
  assert(!store.docs.length, "nothing half saved");

  const expired = Object.assign(discordError(10062), { requestBody: { json: { content: "09:00 Asia/Kolkata" } } });
  await press(preview, "Turn on reminder", { fail: { deferUpdate: expired, followUp: expired, reply: expired } });
  assert(!store.docs.length, "an expired click never turns one on unseen");
  await press(preview, "Turn on reminder", { fail: { editReply: expired } });
  assert((await press(preview, "Turn on reminder")).content.includes("already have a reminder"), "a lost answer doesn't lead to two");
  assert(only(), "one reminder");
}

/** After everything above, with failures of every kind. */
function testLogs() {
  const all = logged.join("\n");
  assert(all.includes("[reminders] Sending a DM failed: AbortError"), "failures are logged");
  for (const secret of [STUDENT, OTHER, "21000000", "Kolkata", "London", "2027", "09:00", "er:", String(EXAM.getTime()), String(EXAM / 1000), "requestBody", "E11000"]) {
    assert(!all.includes(secret), `logs never hold "${secret}": ${all.split("\n").find((l) => l.includes(secret))}`);
  }
}

async function main() {
  require("../systems/commands")(client);
  examRemindersSystem(client);
  for (const test of [
    testZones, testMoments, testNewRules, testZoneNames, testCustomIds,
    testCreate, testAlerts, testProblems, testOldPreview, testClockChanges, testOutdatedData, testLimit, testManage,
    testDelivery, testTwoWorkers, testRestarts, testDiscordAnswers, testMissedWindows, testLastMoment, testLeaving, testLeaveEvent, testLeftWhileOffline, testSubjects,
    testOwnership, testAccess, testErrors, testLogs,
  ]) {
    await test();
  }
  assert((await listReminders({ guildId: GUILD, userId: OTHER })).length === 0, "no leftovers");
  Object.assign(console, consoles);
  console.log("verify-study-reminders: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  Object.assign(console, consoles);
  console.error("verify-study-reminders failed:", err.message, err.stack.split("\n").filter((l) => l.includes("verify-study")).join("\n"));
  process.exit(1);
});
