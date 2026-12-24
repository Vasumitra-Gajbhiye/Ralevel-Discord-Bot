/**
 * Offline checks for asking a question with /helper in a help queue channel:
 * form, private preview, posting once, and recovering from failures.
 * Uses stubs and made-up IDs only — never connects to Mongo, Redis or Discord.
 */
const {
  HOUR, PHYSICS, SHARED, PLAIN, CHEMISTRY, HELPERS, BOT, STUDENT,
  assert, discordError, world, client, configure, reset, setExams,
  interact, press, choose, submit,
} = require("./helpers/fakeHelpServer");
const { format } = require("node:util");
const { DiscordjsError, DiscordjsErrorCodes, ChannelType } = require("discord.js");
const {
  HELP_MAX_OPEN, HelpQuestion, STUDY_FEATURES, buildDefaultStudy, normalizeStudyConfig,
} = require("@ralevel/db");
const { getCommandCatalog } = require("@ralevel/shared/commandCatalog");
const { helpQueueSystem } = require("../systems/helpQueue");
const { postQuestion } = require("../utils/helpPosting");
const { parseHelpId } = require("../utils/helpMessages");
const { sweepHelpQueue } = require("../utils/helpSweeps");

const STUCK = "Why does my gradient have the wrong units?";
const TRIED = "I divided the two readings";
const REFERENCE = "9702/21 may june 2024 Q3";
const OTHER = "200000000000000009";
// The Maths form in the channel it shares with Further Maths
const MATHS_FORM = { form: `hq:form:${SHARED}:maths` };

const channel = (id) => world.guild.channels.cache.get(id);
const helper = (props = {}) => interact("command", { commandName: "helper", ...props });
const threads = () => [...world.threads.values()];
const saved = () => world.questions.docs;
/** Role pings in every thread. */
const pings = () => threads().flatMap((t) => t.sent).filter((m) => m.pingedRoles.length);

async function preview(values = {}, props = {}) {
  const form = await helper(props);
  assert(form?.form, `the form opens: ${form?.content}`);
  return submit(form, { stuck: STUCK, ...values }, props);
}
const post = (card, props) => press(card, "Post question", props);
const later = (minutes) => new Date(Date.now() + minutes * 60_000);

/* ================= SETTINGS AND FALLBACK ================= */

function testSettings() {
  const study = buildDefaultStudy();
  assert(study.features.helpQueue === false && !study.helpChannelIds.length, "off everywhere by default");
  assert(STUDY_FEATURES.some((f) => f.id === "helpQueue"), "it has a switch");
  const save = (fields) => normalizeStudyConfig({ ...study, ...fields });
  assert(save({ helpChannelIds: [PHYSICS, PHYSICS] }).study.helpChannelIds.length === 1, "channels are saved once");
  for (const helpChannelIds of [["physics"], [{ $ne: 1 }], Array.from({ length: 51 }, (_, i) => `5000000000000000${10 + i}`)]) {
    assert(!save({ helpChannelIds }).ok, "bad channel lists are refused");
  }
  assert(save({ helpStaffRoleKeys: undefined }).study.helpStaffRoleKeys.includes("hlpHead"), "older settings get the default staff");
  assert(save({ helpStaffRoleKeys: [] }).study.helpStaffRoleKeys.length === 0, "and staff can be nobody");
  assert(!save({ helpStaffRoleKeys: ["$bad key"] }).ok, "bad role keys are refused");
  assert(!getCommandCatalog().find((c) => c.name === "helper").alwaysPrivate, "the dashboard can still set /helper's visibility elsewhere");
  const longest = `hq:post:${"9".repeat(20)}:${"9".repeat(20)}:${"a".repeat(50)}`;
  assert(longest.length === 100 && parseHelpId(longest), "the longest custom ID fits Discord's limit");
}

/** Channels without the queue keep the old ping. */
async function testFallback() {
  const timeout = () =>
    Promise.reject(new DiscordjsError(DiscordjsErrorCodes.InteractionCollectorError, "time"));
  const oldPing = async (options, on) => {
    reset({ ...options, ephemeral: { helper: true } });
    await helper({ channel: channel(on), wait: timeout });
    assert(channel(on).sent.length === 1 && channel(on).sent[0].content.includes(`<@&${HELPERS}>`), "the old ping still works");
    assert(!threads().length && !saved().length, "without a thread or record");
  };
  await oldPing({}, PLAIN);
  await oldPing({ enabled: false }, PHYSICS);
}

/* ================= ASKING ================= */

async function testHappyPath() {
  // The dashboard says public. The preview must be private anyway.
  reset({ ephemeral: { helper: false } });
  const form = await helper();
  assert(form.title === "Ask about Physics", "the form names the subject");
  assert(form.inputs.map((i) => i.required).join() === "true,false,false", "only the question is required");

  const card = await submit(form, { stuck: STUCK, tried: TRIED, reference: REFERENCE });
  assert(card.content.includes(`<#${PHYSICS}>`) && card.content.includes(`<@&${HELPERS}>`), "the preview names the channel and who is pinged");
  assert(card.allowedMentions.parse.length === 0 && !card.allowedMentions.roles, "and pings nobody itself");
  const shown = JSON.stringify(card.embeds);
  assert([STUCK, TRIED, REFERENCE].every((text) => shown.includes(text)), "with everything that would be public");
  assert(!threads().length && !saved().length && !world.calls.length, "nothing happens before confirming");

  const receipt = await post(card);
  const [thread] = threads();
  assert(receipt.content.includes(`<#${thread.id}>`) && !receipt.controls.length, "the receipt links the thread");
  assert(threads().length === 1 && thread.parentId === PHYSICS, "one thread in the subject's channel");
  assert(thread.name.startsWith("Q1 · Why does my gradient"), `it is named after the question: ${thread.name}`);
  const [message] = thread.sent;
  const { footer, ...posted } = message.embeds[0];
  assert(footer.text === "Q1", "with a short ID");
  assert(JSON.stringify(posted) === JSON.stringify(card.embeds[0]), "and exactly the previewed text");
  assert(pings().length === 1 && message.allowedMentions.roles.join() === HELPERS, "one ping of the mapped role");
  assert(message.allowedMentions.parse.length === 0 && message.enforceNonce, "nothing else can ping, and a retry can't repeat it");

  const [question] = saved();
  assert(question.status === "open" && question.threadId === thread.id && question.cardId === message.id, "the record points at the thread");
  const stored = JSON.stringify(question);
  assert(![STUCK, TRIED, REFERENCE].some((text) => stored.includes(text)), "and never holds the student's words");
  const known = Object.keys(HelpQuestion.schema.tree);
  assert(Object.keys(question).every((key) => known.includes(key)), "only fields in the model are written");
  const [stat] = world.stats.docs;
  assert(stat.asked === 1 && stat.pings === 1 && stat.subjectId === "physics", "the monthly totals count it");
  assert(!JSON.stringify(stat).includes(STUDENT), "without the student");
}

async function testText() {
  reset();
  const card = await preview({ stuck: "  @everyone  \n\n\n\n[free paper](https://example.com) ", tried: "x](".repeat(300) });
  const { description, fields } = card.embeds[0];
  assert(!/\]\(/.test(description) && description.includes("https://example.com"), "links always show where they go");
  assert(!/\n{3}/.test(description) && fields[0].value.length <= 1024, "text is tidied and fits");
  assert((await post(card)).content.includes("Posted"), "and it still posts");
  assert(!pings()[0].allowedMentions.parse.length, "@everyone in a question pings nobody");
  assert((await preview({ stuck: "   \n " })).content.includes("empty"), "an empty question is refused");
  assert((await preview({ stuck: "I don't know where to start" })).button("Post question"), "not knowing where to start is enough");
}

async function testEdit() {
  reset();
  const card = await preview({ tried: TRIED, reference: REFERENCE });
  const form = await press(card, "Edit");
  assert(form.inputs.map((i) => i.value).join("|") === [STUCK, TRIED, REFERENCE].join("|"), "editing starts from what was typed");
  const edited = await submit(form, { stuck: "A better question" });
  assert(edited.id === card.id && edited.embeds[0].description === "A better question", "and replaces the preview");
  assert(!edited.embeds[0].fields?.length, "emptied fields go");
  await post(edited);
  assert(threads()[0].name === "Q1 · A better question", "the edited version is posted");
}

async function testSubjects() {
  reset();
  const picker = await helper({ channel: channel(SHARED) });
  assert(picker.menu.options.map((o) => o.value).join() === "maths,further-maths", "a shared channel asks for the subject");
  const form = await choose(picker, "further-maths");
  assert(form.title === "Ask about Further Maths", "then opens its form");
  await post(await submit(form, { stuck: STUCK }));
  assert(saved()[0].subjectId === "further-maths" && threads()[0].parentId === SHARED, "and the choice is kept");
  assert((await choose(picker, "physics")).content.includes("isn't for this subject"), "a forged subject is refused");

  // In a thread, the settings of its channel count.
  const inThread = await helper({ channel: threads()[0] });
  assert(inThread.menu, "threads use their channel's subjects");
}

async function testSuggestion() {
  reset();
  const found = await preview({ stuck: "I don't get terminal velocity in non uniform motion" });
  assert(found.content.includes("This might answer it:") && found.content.includes("ralevel.com"), "a checked page is suggested first");
  assert(found.button("Post question"), "and it's easy to carry on");
  await post(found);
  const [{ content, embeds }] = threads()[0].sent;
  assert(!JSON.stringify([content, embeds]).includes("ralevel.com"), "the suggestion isn't posted");

  assert(!(await preview()).content.includes("might answer"), "nothing is suggested without a real match");
  assert(!(await preview({ stuck: "keep the power" })).content.includes("kinetic"), "part of a word isn't a match");
  configure({ resources: false });
  assert(!(await preview({ stuck: "terminal velocity" })).content.includes("might answer"), "nor when the resource finder is off");
}

async function testStillStuck() {
  reset();
  const search = await interact("command", {
    commandName: "resource",
    mayBePublic: true,
    options: { getString: (name) => (name === "query" ? "9702 doppler" : null) },
  });
  const card = await press(search, "Still stuck");
  assert(card.content.includes("No question has been posted for you"), "nothing is shared by itself");
  const form = await press(card, "Ask a helper");
  assert(form.title === "Ask about Physics" && form.inputs.every((i) => !i.value), "the form starts empty");
  assert(!JSON.stringify(form.inputs).toLowerCase().includes("doppler"), "the search isn't in it");
  const result = await submit({ ...form, on: null }, { stuck: STUCK });
  assert(result.id !== card.id && result.button("Post question"), "the study link stays, with the preview below it");

  configure({ enabled: false });
  const again = await interact("command", {
    commandName: "resource",
    mayBePublic: true,
    options: { getString: (name) => (name === "query" ? "9702 doppler" : null) },
  });
  const old = await press(again, "Still stuck");
  assert(old.content.includes("run `/helper`") && !old.button("Ask a helper"), "without the queue it explains /helper as before");
}

/* ================= CHECKS ================= */

async function testSetup() {
  const refused = async (change, why, on = PHYSICS) => {
    reset();
    change();
    const answer = await helper({ channel: channel(on) });
    assert(answer.content?.includes("isn't fully set up"), `${why} is refused: ${answer.content ?? "form"}`);
  };
  await refused(() => world.mappings.clear(), "no helper role");
  await refused(() => world.guild.roles.cache.delete(HELPERS), "a deleted helper role");
  await refused(() => (world.denied[`${PHYSICS}:${HELPERS}`] = ["ViewChannel"]), "a role that can't see the channel");
  await refused(() => (world.denied[`${PHYSICS}:${BOT}`] = ["ManageThreads"]), "a bot that can't lock threads");
  await refused(() => (world.denied[`${PHYSICS}:${BOT}`] = ["MentionEveryone"]), "a ping that wouldn't arrive");
  world.guild.roles.cache.get(HELPERS).mentionable = true;
  assert((await helper()).form, "unless anyone may mention the role");
  await refused(() => (channel(PHYSICS).type = ChannelType.GuildForum), "a forum");
  await refused(() => configure({ channels: [PLAIN] }), "a channel no subject lists", PLAIN);
}

/** Everything is checked when the form opens, at the preview and when posting. */
async function testLostAccess() {
  const changes = {
    "the switch": [() => configure({ enabled: false }), "isn't turned on"],
    "the channel's place in the pilot": [() => configure({ channels: [SHARED] }), "isn't turned on"],
    "the command role": [() => configure({ roles: { helper: ["mods"] } }), "do not have permission"],
    "sight of the channel": [() => (world.denied[`${PHYSICS}:${STUDENT}`] = ["ViewChannel"]), "can't post"],
    "the right to write in threads": [() => (world.denied[`${PHYSICS}:${STUDENT}`] = ["SendMessagesInThreads"]), "can't post"],
    "the helper role mapping": [() => world.mappings.delete(PHYSICS), "isn't fully set up"],
    "an exam lock": [() => setExams([PHYSICS]), "is restricted right now"],
    "an unreadable schedule": [() => setExams(new Error("mongo down")), "can't confirm"],
  };
  for (const [what, [change, reply]] of Object.entries(changes)) {
    reset();
    const form = await helper();
    const card = await submit(form, { stuck: STUCK });
    change();
    const atPreview = await submit(form, { stuck: STUCK });
    assert(atPreview.content.includes(reply) && !atPreview.controls.length, `losing ${what} stops the preview: ${atPreview.content}`);
    const atEdit = await press(card, "Edit");
    assert(atEdit.content?.includes(reply), `and editing: ${what}`);
    const atPost = await post(card);
    assert(atPost.content.includes(reply) && atPost.content.includes("Nothing was posted"), `and posting: ${what}`);
    assert(atPost.embeds.length === 1, "the student can still copy their text");
    assert(!threads().length && !saved().length, `nothing appears after losing ${what}`);
  }

  reset();
  setExams([PHYSICS]);
  assert((await helper()).content.startsWith("🔴"), "a restricted subject never opens the form");
}

async function testTimeout() {
  reset();
  const timedOut = { id: STUDENT, roles: { cache: new Map() }, isCommunicationDisabled: () => true };
  timedOut.roles.cache.some = () => false;
  assert((await helper({ member: timedOut })).content.includes("can't post"), "someone in a timeout can't post through the bot");
}

async function testReferences() {
  reset();
  const year = new Date().getUTCFullYear() + 1;
  const unreleased = await preview({ reference: `9702/21 may june ${year}` });
  assert(unreleased.content.includes("isn't over") && !unreleased.button("Post question"), "papers still to be sat are refused");
  const fix = await press(unreleased, "Edit");
  assert(fix.inputs[0].value === STUCK, "without losing the question");
  assert((await submit(fix, { stuck: STUCK, reference: REFERENCE })).button("Post question"), "so it can be corrected");
  setExams([CHEMISTRY]);
  const elsewhere = await preview({ reference: "9701/42 nov 2023 Q1" });
  assert(elsewhere.content.includes("**Chemistry** is restricted"), "another channel can't be used to get round a lock");
  assert((await preview({ reference: REFERENCE })).button("Post question"), "the channel's own subject is fine");
}

/** Every field, not only the reference, at the preview, after an edit and when posting. */
async function testLockedText() {
  const inMaths = (values) => submit(MATHS_FORM, { stuck: STUCK, ...values });
  const year = new Date().getUTCFullYear() + 1;
  const yy = String(year).slice(2);
  const fields = ["stuck", "tried", "reference"];
  const isRefused = (card, reply) => card.content.includes(reply) && !card.button("Post question");

  reset();
  setExams([PHYSICS]);
  const locked = [
    "9702/22 today Q3, what did you get for the resistor?",
    "9702", "(9702)", "９７０２/22", "physics9702", "9701,9702", "9702.",
    "9702_s24_qp_22", "9702s24", "9702S24", "9702s24qp22", "9702_22", "9702-22", "9702qp22",
    "9702 s24", "9702 m24", "9702 m/j 24", "9702 w 23", "9702 ms", "9702 MJ", "9702June2024",
    "pastpapers.example/9702_s24_qp_22.pdf",
  ];
  for (const text of locked) {
    for (const field of fields) {
      const card = await inMaths({ [field]: text });
      assert(isRefused(card, "**Physics** is restricted"), `a locked subject in ${field} is refused: ${text}`);
      assert(card.content.includes("mentions 9702"), "and the student is told what to change");
    }
  }
  for (const reference of ["9702.22", "9702 s"]) {
    assert(isRefused(await inMaths({ reference }), "restricted"), `the reference is always read as a paper: ${reference}`);
  }

  const ordinary = [
    "In 2024 it was 1998, and in 2030?", "I got 19702 and 97021", "x = 0.9702", "x = 9702.5", "9,702 people",
    "£9702", "$ 9702 at 5%", "9702%", "9702 J", "9702J", "9702 m", "9702 m/s", "9702 m s^-1", "9702 kg of sand", "9702 N, up",
    "9709/12 May/June 2024 Q4", "9709_s24_qp_12", "9709s24",
    `By ${year} the population may reach 5000`, `The army may march in ${year}`, `In ${year} it may not`, "on june 28th", "it may be 2",
  ];
  for (const text of ordinary) {
    for (const field of ["stuck", "tried"]) {
      const card = await inMaths({ [field]: text });
      assert(card.button("Post question"), `ordinary text in ${field} is fine: ${text}: ${card.content}`);
    }
  }
  assert((await inMaths({ stuck: "It happens in june", tried: `${yy} is the answer` })).button("Post question"), "fields aren't read as one sentence");

  setExams([]);
  const unreleased = [
    `leaked 9709/12 May/June ${year} Q4, how?`, `9709/12/M/J/${yy}`, `9709/12 june '${yy}`, `9709 ${year} may`, `may paper ${year}`,
    `9709_s${yy}_qp_12`, `9709s${yy}`, `9709w${yy}qp12`, `9709/12MJ${yy}`, `9709/12 May/June 2024 and Oct/Nov ${year}`,
  ];
  for (const text of unreleased) {
    for (const field of fields) {
      const card = await inMaths({ [field]: text });
      assert(isRefused(card, "isn't over"), `an unreleased series in ${field} is refused: ${text}`);
    }
  }

  const split = await inMaths({ stuck: `Anyone got Q4 from ${year}?`, reference: "9709/12 May/June" });
  assert(isRefused(split, "isn't over"), "also when the month and year are in different fields");

  // The lock starts after the preview, and Edit is still there to take the code out.
  for (const field of fields) {
    reset();
    const values = { stuck: STUCK, [field]: "9702_s24_qp_22" };
    const card = await inMaths(values);
    assert(card.button("Post question"), "an unlocked subject is fine");
    setExams([PHYSICS]);
    const atPost = await post(card);
    assert(atPost.content.includes("**Physics** is restricted") && atPost.content.includes("Nothing was posted"), `posting checks ${field} again`);
    assert(!threads().length && !saved().length && !pings().length, "and nobody is pinged");
    const form = await press(card, "Edit");
    assert(isRefused(await submit(form, values), "**Physics** is restricted"), `an edit is checked too: ${field}`);
    assert((await submit(form, { stuck: STUCK })).button("Post question"), "and works once the code is gone");
  }
}

async function testLimit() {
  reset();
  for (let i = 0; i < HELP_MAX_OPEN; i += 1) await post(await preview());
  const card = await preview();
  const full = await post(card);
  assert(full.content.includes(`${HELP_MAX_OPEN} open questions`), "there is a limit on open questions");
  assert(threads().length === HELP_MAX_OPEN, "and nothing more is posted");
  saved()[0].status = "solved";
  assert((await post(full)).content.includes("Posted"), "the same preview works once one is solved");
  assert((await post(await preview({}, { user: OTHER }), { user: OTHER })).content.includes("Posted"), "for each student");
}

/* ================= CLICKS ================= */

async function testClicks() {
  reset();
  const card = await preview();
  const results = await Promise.all([1, 2, 3, 4].map(() => post(card)));
  assert(results.filter(Boolean).length === 1, "one of four clicks answers");
  assert(threads().length === 1 && saved().length === 1 && pings().length === 1, "one thread, one record, one ping");
  assert((await post(card)) === null && (await press(card, "Cancel")) === null, "late clicks change nothing");

  // After a restart the bot has forgotten the finished preview. The database hasn't.
  const again = await postQuestion({
    client, previewId: card.id, askerId: STUDENT, channel: channel(PHYSICS), roleId: HELPERS,
    subject: { id: "physics", label: "Physics" }, draft: { stuck: STUCK, tried: "", reference: "" },
  });
  assert(again.status === "posted" && again.threadId === threads()[0].id, "confirming again leads to the same thread");
  assert(threads().length === 1 && pings().length === 1, "without posting or pinging again");

  // Two open previews posted together.
  reset();
  const [a, b] = [await preview(), await preview()];
  await Promise.all([post(a), post(b)]);
  assert(threads().length === 1, "two previews can't be posted at the same moment");

  reset();
  const cancelled = await preview();
  assert((await press(cancelled, "Cancel")).content === "Cancelled. Nothing was posted.", "cancel says so");
  assert((await post(cancelled)) === null && !threads().length && !saved().length, "and nothing can follow it");
}

async function testForeignClicks() {
  reset();
  const card = await preview();
  for (const label of ["Post question", "Edit", "Cancel"]) {
    assert((await press(card, label, { user: OTHER })).content.includes("someone else"), `${label} only works for the student`);
  }
  const forged = [
    `hq:post:${STUDENT}:${PHYSICS}:$bad`, `hq:post:${STUDENT}:1:physics`, "hq:", "hq:post", `hq:form:${PHYSICS}:physics`,
    `hq:post:${STUDENT}:${PLAIN}:physics`, `hq:ask:${STUDENT}:599999999999999999`,
  ];
  for (const customId of forged) {
    const answer = await interact("button", { on: card, customId });
    assert(answer.content.includes("❌") && !answer.controls.length, `${customId} is refused`);
  }
  assert((await interact("modal", { customId: "hq:form:x:y", fields: {} })).content.includes("❌"), "so is a forged form");
  const emptied = { ...(await preview()), embeds: [] };
  assert((await post(emptied)).content.includes("couldn't read that preview"), "a preview without a question can't be posted");
  assert(!threads().length && !saved().length, "nothing was posted");

  // Discord no longer accepts the click.
  const expired = { deferUpdate: discordError(10062) };
  await interact("button", {
    on: await preview(),
    customId: card.button("Post question"),
    fail: { ...expired, reply: discordError(10062) },
  });
  assert(!threads().length && !saved().length && !pings().length, "an expired click never posts or pings");
}

/** Discord's errors carry the request that failed. */
async function testLogs(errors) {
  reset();
  const form = await helper();
  const refused = Object.assign(new Error("Invalid Form Body"), {
    requestBody: { json: { data: { description: STUCK } } },
  });
  errors.length = 0;
  await submit(form, { stuck: STUCK }, { fail: { editReply: refused } });
  assert(errors.length === 1 && errors[0].includes("Invalid Form Body"), "a failed reply is logged");
  assert(!errors[0].includes(STUCK), "without the student's words");
}

/* ================= FAILURES ================= */

const failOn = (operation, error = new Error("Discord is down")) => (name) => {
  if (name === operation) throw error;
};

async function testFailures() {
  // The database is down before anything is posted.
  reset();
  let card = await preview();
  world.questions.fail = new Error("mongo down");
  let answer = await post(card);
  assert(!answer.content.includes("✅") && !threads().length, "no thread without a record");

  // Only the save fails.
  reset();
  card = await preview();
  world.questions.before = (name) => {
    if (name === "create") throw new Error("mongo down");
  };
  answer = await post(card);
  assert(answer.content.includes("Nothing was posted") && answer.button("Post question"), "the student can try again");
  assert(answer.embeds[0].description === STUCK && !threads().length, "without retyping");
  world.questions.before = null;
  assert((await post(answer)).content.includes("Posted"), "and it works");

  // Discord refuses the thread.
  reset();
  card = await preview();
  world.onCall = failOn("threads.create", discordError(50013));
  answer = await post(card);
  assert(answer.content.includes("Nothing was posted") && !saved().length, "a refused thread leaves no record");
  world.onCall = null;
  await post(answer);
  assert(threads().length === 1 && pings().length === 1, "trying again posts once");

  // The thread was made, but the answer never arrived.
  reset();
  card = await preview();
  world.loseThreadReply = true;
  answer = await post(card);
  assert(answer.content.includes("Nothing was posted") && !threads().length && !saved().length, "an orphaned thread is found and removed");

  // The thread is there but the question can't be sent.
  reset();
  card = await preview();
  world.onCall = failOn("send");
  answer = await post(card);
  assert(answer.content.includes("Nothing was posted") && !threads().length, "an empty thread is removed");
  assert(!pings().length && !world.stats.docs.length, "nobody is pinged and nothing counted");
}

async function testRecovery() {
  // The question can't be sent and the empty thread can't be removed.
  reset();
  let card = await preview();
  world.onCall = (name) => {
    if (["send", "thread.delete"].includes(name)) throw new Error("Discord is down");
  };
  const unsure = await post(card);
  assert(unsure.content.includes("couldn't confirm") && !unsure.controls.length, "it doesn't claim to know");
  assert(saved()[0].status === "posting" && threads().length === 1, "the record stays to tidy up later");
  world.onCall = null;
  await sweepHelpQueue(client);
  assert(threads().length === 1, "a fresh one is left alone, it may still be running");
  await sweepHelpQueue(client, later(6));
  assert(!threads().length && !saved().length, "then the leftovers are removed");

  // Posted, but the last save fails: it must be adopted, not posted again.
  reset();
  card = await preview();
  world.questions.before = (name) => {
    if (name === "findOneAndUpdate") throw new Error("mongo down");
  };
  assert((await post(card)).content.includes("Posted"), "it is in Discord, so the student is told");
  assert(saved()[0].status === "posting", "though the record is behind");
  world.questions.before = null;
  await Promise.all([sweepHelpQueue(client, later(6)), sweepHelpQueue(client, later(6))]);
  await sweepHelpQueue(client, later(7));
  const [question] = saved();
  assert(question.status === "open" && question.threadId === threads()[0].id && question.cardId, "the next sweep catches it up");
  assert(threads().length === 1 && pings().length === 1, "with no second thread or ping");
  assert(world.stats.docs[0].asked === 1, "counted once");

  // The channel is gone, or Discord can't say.
  reset();
  await world.questions.docs.push({ ...question, status: "posting", channelId: "599999999999999999" });
  await sweepHelpQueue(client, later(10));
  assert(!saved().length, "a question in a deleted channel is dropped");
  world.questions.docs.push({ ...question, status: "posting" });
  world.onCall = failOn("threads.fetchActive");
  await sweepHelpQueue(client, later(10));
  assert(saved().length === 1, "and kept while Discord can't answer");
}

async function main() {
  const errors = [];
  // As a terminal would show it, errors in full
  console.error = (...args) => errors.push(format(...args));
  console.warn = console.error;
  const { log } = console;
  console.log = () => {};
  require("../systems/commands")(client);
  require("../systems/study")(client);
  helpQueueSystem(client);
  try {
    testSettings();
    for (const test of [
      testFallback, testHappyPath, testText, testEdit, testSubjects, testSuggestion, testStillStuck,
      testSetup, testLostAccess, testTimeout, testReferences, testLockedText, testLimit, testClicks, testForeignClicks,
      testFailures, testRecovery,
    ]) {
      await test();
    }
    const seen = errors.splice(0);
    await testLogs(errors);
    errors.push(...seen);
  } catch (err) {
    log(errors.slice(-3).join("\n"));
    throw err;
  }
  assert(!errors.some((line) => line.includes(STUCK) || line.includes(TRIED) || /9702|9709/.test(line)), "logs never hold the student's words");
  log("verify-help-asking: all checks passed");
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(`verify-help-asking failed: ${err.stack}\n`);
  process.exit(1);
});
