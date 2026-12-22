/**
 * Offline checks for GuildConfig.study and utils/studyPolicy.js: feature
 * switches, subject matching and restriction decisions with a fake clock.
 * Uses stubs only — never connects to Mongo or Discord.
 */
const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const {
  ExamPaper,
  GuildConfig,
  STUDY_FEATURES,
  buildDefaultGuildConfig,
  buildDefaultStudy,
  isStudyFeatureEnabled,
  isScheduleConfirmed,
  normalizeStudyConfig,
} = require("@ralevel/db");
const { setGuildConfig, toPlainConfig } = require("../utils/guildConfigStore");
const { PERMANENT_LOCKED_CHANNEL_IDS } = require("../utils/permanentLocks");
const policy = require("../utils/studyPolicy");

const GUILD = "400000000000000001";
const OTHER_GUILD = "400000000000000002";
const CH = {
  physics: "500000000000000001",
  physicsForum: "500000000000000002",
  chemistry: "500000000000000003",
  sciences: "500000000000000004",
  unmapped: "500000000000000005",
  deleted: "500000000000000006",
  latin: "500000000000000007",
};
const [PERMANENT] = PERMANENT_LOCKED_CHANNEL_IDS;
const LOCK_AT = new Date("2027-06-01T07:00:00.000Z");
const UNLOCK_AT = new Date("2027-06-01T12:00:00.000Z");
const DURING = new Date("2027-06-01T09:00:00.000Z");
const ms = (date, delta) => new Date(date.getTime() + delta);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function subject(id, label, syllabusCodes, channelIds, enabled = true) {
  return {
    id,
    label,
    syllabusCodes,
    channels: channelIds.map((c) => ({ id: c, label: "#secret-name" })),
    enabled,
  };
}

const SUBJECTS = [
  subject("physics", "Physics", ["9702"], [CH.physics, CH.physicsForum]),
  subject("chemistry", "Chemistry", ["9701"], [CH.chemistry, CH.sciences]),
  subject("biology", "Biology", ["9700"], [CH.sciences]),
  subject("economics", "Economics", ["9708"], []),
  subject("latin", "Latin", [], [CH.latin], false),
  subject("resources", "Resources", [], [PERMANENT]),
  subject("history", "History", ["9489"], [CH.deleted]),
];

function configure({ features = { status: true }, confirmed = "2027-06-30", subjects = SUBJECTS } = {}) {
  policy.clearPaperCache();
  setGuildConfig({
    guildId: GUILD,
    examLocking: { subjects },
    study: { features, scheduleConfirmedUntil: confirmed },
  });
}

function makeGuild({ id = GUILD, locked = [] } = {}) {
  const live = [CH.physics, CH.physicsForum, CH.chemistry, CH.sciences, CH.unmapped, CH.latin, PERMANENT];
  const channel = (channelId) => ({
    id: channelId,
    name: "secret-name",
    permissionOverwrites: {
      cache: new Map(
        locked.includes(channelId)
          ? [[id, { deny: new PermissionsBitField(PermissionFlagsBits.SendMessages) }]]
          : [],
      ),
    },
  });
  return { id, channels: { cache: new Map(live.map((c) => [c, channel(c)])) } };
}

function paper(channelIds, overrides = {}) {
  return {
    guildId: GUILD,
    label: "Secret Paper 42",
    channelIds,
    lockAt: LOCK_AT,
    unlockAt: UNLOCK_AT,
    status: "scheduled",
    ...overrides,
  };
}

/** Minimal evaluator for the operators loadPapers uses, so the query itself is tested. */
function matches(doc, filter) {
  return Object.entries(filter).every(([key, want]) => {
    if (key === "$or") return want.some((f) => matches(doc, f));
    const have = doc[key];
    if (want === null || typeof want !== "object") return have === want;
    return Object.entries(want).every(([op, value]) => {
      if (op === "$in") return value.includes(have);
      if (op === "$lte") return have <= value;
      if (op === "$gt") return have > value;
      throw new Error(`Unexpected query operator ${op}`);
    });
  });
}

let queries = 0;
/** Replace ExamPaper.find. `papers` may be an array, or an Error to reject with. */
function stubPapers(papers) {
  queries = 0;
  policy.clearPaperCache();
  ExamPaper.find = (filter) => {
    queries += 1;
    const result =
      papers instanceof Error
        ? Promise.reject(papers)
        : Promise.resolve(papers.filter((p) => matches(p, filter)));
    const chain = { select: () => chain, lean: () => result };
    return chain;
  };
}

const check = (ref, options = {}) =>
  policy.checkStudyAccess({
    feature: "status",
    subject: ref,
    guild: options.guild ?? makeGuild(),
    now: options.now ?? DURING,
  });

async function expectState(ref, state, reason, options, message) {
  const decision = await check(ref, options);
  assert(
    decision.state === state && decision.reason === reason,
    `${message}: got ${decision.state}/${decision.reason}, expected ${state}/${reason}`,
  );
  assert(decision.allowed === (state === "unrestricted"), `${message}: allowed flag`);
  return decision;
}

// ---------------------------------------------------------------------------

function testConfigDefaults() {
  const study = buildDefaultStudy();
  assert(STUDY_FEATURES.every((f) => study.features[f.id] === false), "every feature is off by default");
  assert(study.scheduleConfirmedUntil === "", "schedule starts unconfirmed");
  assert(
    JSON.stringify(buildDefaultGuildConfig(GUILD).study) === JSON.stringify(study),
    "new guild configs include the study defaults",
  );

  // An existing document saved before this section existed, never migrated.
  const doc = GuildConfig.hydrate({ _id: "65f000000000000000000001", guildId: GUILD });
  const plain = toPlainConfig(doc);
  assert(
    STUDY_FEATURES.every((f) => plain.study.features[f.id] === false),
    "old documents read as all off",
  );
  assert(plain.study.scheduleConfirmedUntil === "", "old documents read as unconfirmed");
  for (const old of [undefined, null, {}, { features: null }, { features: { status: "true" } }]) {
    assert(!isStudyFeatureEnabled(old, "status"), `missing or malformed config is off: ${JSON.stringify(old)}`);
    assert(!isScheduleConfirmed(old), "missing config is unconfirmed");
  }
}

function testNormalize() {
  const now = new Date("2026-12-22T10:00:00.000Z");
  // Every feature is built now, so treat one as unbuilt for this check.
  const feature = STUDY_FEATURES.find((f) => f.id === "reminders");
  const unbuilt = feature.id;
  feature.available = false;
  const ok = normalizeStudyConfig(
    { features: { status: true, [unbuilt]: true, unknown: true }, scheduleConfirmedUntil: " 2027-01-31 " },
    { now },
  );
  assert(ok.ok && ok.study.features.status === true, "valid config is accepted");
  assert(ok.study.features[unbuilt] === false, "features that aren't built can't be turned on");
  assert(!("unknown" in ok.study.features), "unknown features are dropped");
  assert(ok.study.scheduleConfirmedUntil === "2027-01-31", "date is trimmed");
  assert(!isStudyFeatureEnabled({ features: { [unbuilt]: true } }, unbuilt), "an unbuilt flag in the database stays off");
  feature.available = true;
  assert(isStudyFeatureEnabled({ features: { [unbuilt]: true } }, unbuilt), "the same flag works once it's built");

  assert(normalizeStudyConfig(null, { now }).ok, "empty input gives the defaults");
  assert(normalizeStudyConfig({ features: { status: "yes" } }, { now }).study.features.status === false, "only true turns a feature on");
  for (const bad of ["31/01/2027", "2027-02-30", "2027-13-01", "2028-06-01"]) {
    assert(!normalizeStudyConfig({ scheduleConfirmedUntil: bad }, { now }).ok, `"${bad}" is rejected`);
  }
}

function testRoleGate() {
  const member = (...ids) => ({ roles: { cache: new Map(ids.map((id) => [id, { id }])) } });
  setGuildConfig({
    guildId: GUILD,
    roles: [
      { key: "admin", roleId: "role-admin" },
      { key: "helper", roleId: "" },
    ],
    commandPermissions: {
      open: [],
      unset: ["helper"],
      removed: ["gone"],
      partial: ["helper", "admin"],
    },
  });
  for (const key of ["open", "never saved"]) {
    assert(policy.canUseCommand(key, member()), `"${key}" has no role gate, so it stays public`);
  }
  for (const key of ["unset", "removed"]) {
    assert(!policy.canUseCommand(key, member()), `"${key}" is denied when none of its roles have an ID`);
    assert(!policy.canUseCommand(key, member("role-admin", "")), `"${key}" is denied to staff too`);
  }
  assert(policy.canUseCommand("partial", member("role-admin")), "one configured role is enough");
  assert(!policy.canUseCommand("partial", member("other")), "other members are still denied");
  assert(!policy.canUseCommand("partial", undefined), "no member means no access");
}

function testScheduleBoundary() {
  const study = { scheduleConfirmedUntil: "2027-06-30" };
  assert(isScheduleConfirmed(study, new Date("2027-06-30T23:59:59.999Z")), "the confirmed day is inclusive");
  assert(!isScheduleConfirmed(study, new Date("2027-07-01T00:00:00.000Z")), "expires at midnight UTC after it");
  assert(!isScheduleConfirmed({ scheduleConfirmedUntil: "nonsense" }, DURING), "an invalid date is unconfirmed");
}

function testSubjectMatching() {
  configure();
  const id = (ref) => policy.findStudySubject(ref)?.id ?? null;
  assert(id("physics") === "physics", "matches by ID");
  assert(id("  PHYSICS ") === "physics", "matches by name, any case");
  assert(id("9702") === "physics", "matches by syllabus code");
  assert(id("phys") === null && id("") === null && id(null) === null, "partial or empty input is not guessed");

  configure({
    subjects: [subject("maths-a", "Maths", [], [CH.physics]), subject("maths-b", "Maths", [], [CH.chemistry])],
  });
  assert(id("maths") === null, "an ambiguous name is not guessed");
  assert(id("maths-b") === "maths-b", "the ID still works");

  configure();
  const ids = (channel) => policy.subjectsForChannel(channel).map((s) => s.id).join();
  assert(ids({ id: CH.physics }) === "physics", "channel maps to its subject");
  assert(ids({ id: CH.sciences }) === "chemistry,biology", "a shared channel returns every subject");
  assert(
    ids({ id: "1", parentId: CH.physicsForum, isThread: () => true }) === "physics",
    "threads and forum posts use their parent",
  );
  assert(ids({ id: CH.unmapped, parentId: CH.physics, isThread: () => false }) === "", "a category parent is ignored");
  assert(ids({ id: CH.latin }) === "" && ids(null) === "", "disabled subjects and no channel match nothing");
}

async function testDisabled() {
  configure({ features: {} });
  stubPapers([paper([CH.physics])]);
  await expectState("physics", "disabled", "feature_disabled", {}, "flag off");
  assert(queries === 0, "a disabled feature doesn't query Mongo");
  configure();
  const other = await policy.checkStudyAccess({ feature: "reminders", subject: "physics", guild: makeGuild(), now: DURING });
  assert(other.state === "disabled", "another feature's switch doesn't enable it");
}

async function testWindowBoundaries() {
  configure();
  const at = async (now, state, reason, message, papers = [paper([CH.physics])]) => {
    stubPapers(papers);
    return expectState("physics", state, reason, { now }, message);
  };
  await at(ms(LOCK_AT, -1), "unrestricted", "none", "1ms before the window");
  await at(LOCK_AT, "restricted", "exam_paper", "at lockAt, before the sweeper has run");
  await at(ms(UNLOCK_AT, -1), "restricted", "exam_paper", "1ms before the end");
  await at(UNLOCK_AT, "unrestricted", "none", "at unlockAt");

  const locked = [paper([CH.physics], { status: "locked" })];
  await at(ms(UNLOCK_AT, 60_000), "restricted", "exam_paper", "stale lock the sweeper hasn't released", locked);

  // Staff force-unlock: the bot marks it unlocked before unlockAt.
  const forced = [paper([CH.physics], { status: "unlocked" })];
  await at(DURING, "restricted", "exam_paper", "force-unlock is not an all-clear", forced);
  await at(UNLOCK_AT, "unrestricted", "none", "force-unlocked paper after its window", forced);

  const cancelled = [paper([CH.physics], { status: "cancelled" })];
  await at(DURING, "unrestricted", "none", "cancelled paper", cancelled);
  const cancelling = [paper([CH.physics], { status: "locked", forceUnlock: true, cancelAfterUnlock: true })];
  await at(DURING, "restricted", "exam_paper", "cancelling isn't clear until the bot has released it", cancelling);
}

async function testOverlaps() {
  configure();
  stubPapers([
    paper([CH.physics], { status: "unlocked", unlockAt: ms(LOCK_AT, 60_000) }),
    paper([CH.physicsForum], { status: "locked", unlockAt: ms(UNLOCK_AT, 3_600_000) }),
  ]);
  await expectState("physics", "restricted", "exam_paper", {}, "one of two overlapping papers ended");
  await expectState("physics", "restricted", "exam_paper", { now: ms(UNLOCK_AT, 1) }, "until the last one ends");
}

async function testSubjectsStayIndependent() {
  configure();
  stubPapers([paper([CH.physics], { status: "locked" })]);
  await expectState("chemistry", "unrestricted", "none", {}, "a Physics paper doesn't affect Chemistry");

  stubPapers([paper([CH.sciences], { status: "locked" })]);
  await expectState("chemistry", "restricted", "exam_paper", {}, "a paper in a shared channel affects Chemistry");
  await expectState("9700", "restricted", "exam_paper", {}, "and Biology");
  await expectState("physics", "unrestricted", "none", {}, "but not Physics");
}

async function testCrossGuild() {
  configure();
  stubPapers([paper([CH.physics], { guildId: OTHER_GUILD, status: "locked" })]);
  await expectState("physics", "unrestricted", "none", {}, "another guild's paper is ignored");
  await expectState("physics", "unavailable", "wrong_guild", { guild: makeGuild({ id: OTHER_GUILD }) }, "request from another guild");
  const noGuild = await policy.checkStudyAccess({ feature: "status", subject: "physics", guild: null, now: DURING });
  assert(noGuild.state === "unavailable", "no guild is unavailable");
}

async function testManualLocks() {
  configure();
  stubPapers([]);
  await expectState("physics", "restricted", "channel_locked", { guild: makeGuild({ locked: [CH.physicsForum] }) }, "/lock on any mapped channel");
  await expectState("physics", "unrestricted", "none", { guild: makeGuild({ locked: [CH.chemistry] }) }, "/lock on another subject");
  await expectState("resources", "unrestricted", "none", { guild: makeGuild({ locked: [PERMANENT] }) }, "a permanently read-only channel");

  // Staff /unlock during an exam clears the overwrite but not the paper.
  stubPapers([paper([CH.physics], { status: "locked" })]);
  await expectState("physics", "restricted", "exam_paper", {}, "/unlock during a paper");
}

async function testUnavailable() {
  configure();
  stubPapers([]);
  await expectState("astrology", "unavailable", "unknown_subject", {}, "unknown subject");
  await expectState("economics", "unavailable", "no_channels", {}, "subject without channels");
  await expectState("history", "unavailable", "channel_missing", {}, "mapped channel was deleted");
  await expectState("latin", "unavailable", "subject_disabled", {}, "subject disabled in Exam subjects");

  stubPapers([paper([CH.unmapped])]);
  await expectState("physics", "unavailable", "unmapped_paper", {}, "active paper no subject claims");
  await expectState("physics", "unrestricted", "none", { now: UNLOCK_AT }, "and clear again afterwards");
  stubPapers([paper([CH.unmapped, CH.chemistry])]);
  await expectState("physics", "unrestricted", "none", {}, "partly mapped paper belongs to its mapped subject");
  stubPapers([paper([CH.latin], { status: "locked" })]);
  await expectState("latin", "restricted", "exam_paper", {}, "a disabled subject still shows a real restriction");
  await expectState("physics", "unrestricted", "none", {}, "a disabled subject's channels count as mapped");

  stubPapers([]);
  for (const confirmed of ["", "2027-05-31"]) {
    configure({ confirmed });
    await expectState("physics", "unavailable", "schedule_unconfirmed", {}, `schedule confirmed until "${confirmed}"`);
  }
  await expectState("physics", "restricted", "channel_locked", { guild: makeGuild({ locked: [CH.physics] }) }, "a known restriction wins over an unconfirmed schedule");
}

async function testReadFailures() {
  configure();
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(" "));
  try {
    stubPapers(new Error("mongo down"));
    await expectState("physics", "unavailable", "read_failed", {}, "failed read");
    await expectState("physics", "restricted", "channel_locked", { guild: makeGuild({ locked: [CH.physics] }) }, "a visible lock still counts when the read fails");
    assert(queries === 2, "failures aren't cached");
    assert(logged.length === 2, "failures are logged");

    policy.clearPaperCache();
    ExamPaper.find = () => {
      const chain = { select: () => chain, lean: () => new Promise(() => {}) };
      return chain;
    };
    const started = Date.now();
    await expectState("physics", "unavailable", "read_failed", {}, "hung read");
    assert(Date.now() - started < 2900, "a hung read gives up before Discord's 3s limit");
  } finally {
    console.error = originalError;
  }
}

async function testCache() {
  configure();
  // Starts inside the cache window but after the first read.
  const soon = ms(LOCK_AT, -5000);
  stubPapers([paper([CH.physics])]);
  await expectState("physics", "unrestricted", "none", { now: soon }, "before lockAt");
  await expectState("physics", "restricted", "exam_paper", { now: LOCK_AT }, "a cached read still flips exactly at lockAt");
  await Promise.all([check("chemistry", { now: LOCK_AT }), check("biology", { now: LOCK_AT })]);
  assert(queries === 1, "reads within 10s are shared");
  await check("physics", { now: ms(soon, policy.PAPER_CACHE_MS) });
  assert(queries === 2, "the cache expires after 10s");
}

async function testUnavailableIsLogged() {
  configure();
  stubPapers([]);
  await check("physics");
  const before = warnings.length;
  configure({ confirmed: "" });
  await check("physics");
  await check("physics");
  assert(warnings.length === before + 1, "a reason is logged once, not per request");
  assert(warnings[before].includes('"physics": schedule_unconfirmed'), "the log names the subject and reason");
  configure();
  await check("physics");
  configure({ confirmed: "" });
  await check("physics");
  assert(warnings.length === before + 2, "and again if it comes back");
}

async function testDisplayIsMemberSafe() {
  configure();
  const seen = new Map();
  const collect = async (papers, options) => {
    stubPapers(papers);
    const d = await check("physics", options);
    for (const secret of ["secret-name", "Secret Paper", CH.physics, "2027", "exam", d.reason]) {
      assert(!d.displayReason.includes(secret), `"${secret}" leaked: ${d.displayReason}`);
    }
    assert(!Object.keys(d).some((k) => /channel|paper|unlock/i.test(k)), "decision carries no staff-only details");
    seen.set(d.reason, d.displayReason);
  };
  await collect([paper([CH.physics])]);
  await collect([], { guild: makeGuild({ locked: [CH.physics] }) });
  await collect([paper([CH.unmapped])]);
  await collect([]);
  assert(
    seen.get("exam_paper") === seen.get("channel_locked"),
    "members can't tell an exam from a manual lock",
  );
  assert(seen.get("unmapped_paper").includes("can't confirm"), "unknown says it can't be confirmed");
}

const warnings = [];

async function main() {
  const originalFind = ExamPaper.find;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    testConfigDefaults();
    testNormalize();
    testRoleGate();
    testScheduleBoundary();
    testSubjectMatching();
    await testDisabled();
    await testWindowBoundaries();
    await testOverlaps();
    await testSubjectsStayIndependent();
    await testCrossGuild();
    await testManualLocks();
    await testUnavailable();
    await testReadFailures();
    await testCache();
    await testUnavailableIsLogged();
    await testDisplayIsMemberSafe();
  } finally {
    ExamPaper.find = originalFind;
  }
  console.log("verify-study-policy: all checks passed");
}

main().catch((err) => {
  console.error("verify-study-policy failed:", err.message);
  process.exit(1);
});
