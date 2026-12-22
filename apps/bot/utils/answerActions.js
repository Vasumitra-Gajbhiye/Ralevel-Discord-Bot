/**
 * Suggesting a reviewed answer, step by step. The switches, the helper's roles,
 * exam restrictions and unreleased papers are checked on every step and again
 * when it is sent.
 */
const {
  getOwnAnswer,
  getQuestion,
  listOwnAnswers,
  listSolvedQuestions,
  nominateAnswer,
  normalizeAnswerContent,
  parseRedditUrl,
  resubmitAnswer,
  ANSWER_MAX_WAITING,
} = require("@ralevel/db");
const { mentionsUnreleasedPaper } = require("@ralevel/shared/cambridgePapers");
const { STUDY_COURSES } = require("@ralevel/shared/studySources");
const { getTopic, isKnownScope } = require("@ralevel/shared/studyTopics");
const {
  HUB_PAGE_SIZE,
  buildAnswerForm,
  buildDefaultScope,
  buildHub,
  buildLevelMenu,
  buildOwnAnswer,
  buildOwnList,
  buildPreview,
  buildRedditForm,
  buildSent,
  buildTopicMenu,
  parseOrigin,
  readForm,
  readPreview,
  readScope,
} = require("./answerMessages");
const { HELP_FEATURE, HELPER_SETTING_KEY, canHelp, getHelpChannelIds, getHelperCourses } = require("./helpAccess");
const { buildRestrictedText, notice } = require("./helpMessages");
const { getSubjectName } = require("./helpThreads");
const { ANSWER_FEATURE } = require("./publishedAnswers");
const { canUseCommand, checkStudyAccess, findStudySubject, isStudyFeatureEnabled, withTimeout } = require("./studyPolicy");
const { checkCourseAccess, findCourseSubject } = require("./studyReference");

const STORAGE_TIMEOUT_MS = 8000;

const COURSE_LIST = Object.values(STUDY_COURSES).map(({ name, code }) => `${name} ${code}`).join(", ");
const PROBLEMS = {
  off: "❌ Reviewed answers are turned off right now.",
  notHelper: "❌ Only helpers can suggest answers. You need the helper role of a subject channel.",
  noCourse: `❌ Answers can only be suggested for ${COURSE_LIST} for now.`,
  wrongCourse: "❌ You aren't a helper for that subject.",
  unreleased: "❌ That exam series isn't over, so its papers can't be used. Take out the reference.",
  notSolved: "❌ That question isn't solved anymore.",
  noQuestion: "❌ That question isn't available anymore. Choose another one.",
  badLink: "❌ That isn't a link to a public Reddit post. Open the post and copy its full link.",
  unreadable: "❌ I couldn't check this right now. Please try again in a moment.",
  tooMany: `❌ You already have ${ANSWER_MAX_WAITING} suggestions waiting. Wait until one is reviewed, then send this one.`,
  alreadySent: "❌ You've already sent this one. To change it, open it in **Your suggestions**.",
  missing: "❌ That suggestion doesn't exist anymore.",
  closed: "❌ That suggestion can't be changed anymore. Only reviewers can edit it now.",
  stale: "❌ That suggestion changed after you opened it. Copy your text, then open it again in **Your suggestions**.",
};

/* ================= CHECKS ================= */

/**
 * The courses this member may suggest answers for, now.
 * @returns {Promise<{ problem: string } | { courses: string[] }>}
 */
async function checkHelper({ member, guild }) {
  if (![ANSWER_FEATURE, HELP_FEATURE].every(isStudyFeatureEnabled)) return { problem: PROBLEMS.off };
  if (!canUseCommand(HELPER_SETTING_KEY, member)) return { problem: PROBLEMS.notHelper };
  const channelIds = await getHelpChannelIds(member, guild);
  if (!channelIds.length) return { problem: PROBLEMS.notHelper };
  const courses = getHelperCourses(channelIds);
  return courses.length ? { courses, channelIds } : { problem: PROBLEMS.noCourse };
}

const describeRestriction = (decision) =>
  decision.allowed ? null : buildRestrictedText(decision, "Answers about it can't be suggested for now.");

/** Why this member can't write about this topic now, or null. */
async function getTopicProblem(topicId, { member, guild }) {
  const { course } = getTopic(topicId) ?? {};
  if (!course) return PROBLEMS.wrongCourse;
  const [helper, decision] = await Promise.all([
    checkHelper({ member, guild }),
    checkCourseAccess(course, guild, ANSWER_FEATURE),
  ]);
  if (helper.problem) return helper.problem;
  return helper.courses.includes(course) ? describeRestriction(decision) : PROBLEMS.wrongCourse;
}

/** The text can name an unreleased paper or a restricted subject by its code. */
async function getTextProblem(draft, guild) {
  const text = Object.values(draft).join("\n");
  if (mentionsUnreleasedPaper(text)) return PROBLEMS.unreleased;
  for (const code of new Set(text.match(/\b\d{4}\b/g) ?? [])) {
    const subject = findStudySubject(code);
    if (!subject) continue;
    const problem = describeRestriction(
      await checkStudyAccess({ feature: ANSWER_FEATURE, subject: subject.id, guild }),
    );
    if (problem) return problem;
  }
  return null;
}

/** A question that is still stored has to be solved. Deleted ones were, when chosen. */
async function getOriginProblem(origin, { member, guild }) {
  const { kind, questionNo } = parseOrigin(origin);
  if (kind !== "question") return null;
  const question = await getQuestion(questionNo);
  if (!question) return null;
  if (question.guildId !== guild?.id || !(await canHelp(question, member, guild))) return PROBLEMS.noQuestion;
  return question.status === "solved" ? null : PROBLEMS.notSolved;
}

/** Everything that must hold before an answer is sent, or null. */
async function getProblem({ origin, scope, draft }, context) {
  const problem = (await getTopicProblem(scope.topicId, context)) ?? (await getTextProblem(draft, context.guild));
  if (problem) return problem;
  const checked = normalizeAnswerContent({ ...draft, ...scope });
  if (!checked.ok) return `❌ ${checked.errors.join(" ")}`;
  if (!isKnownScope(scope)) return "❌ Choose the exam years again.";
  return getOriginProblem(origin, context);
}

/* ================= CHOOSING ================= */

/** Solved questions of this helper's subjects, and the other ways to start. */
async function showHub({ user, member, guild }, { page = 1, problem = null } = {}) {
  const helper = await checkHelper({ member, guild });
  if (helper.problem) return notice(helper.problem);
  const request = {
    guildId: guild.id,
    channelIds: helper.channelIds,
    subjectIds: helper.courses.map((course) => findCourseSubject(course).id),
    pageSize: HUB_PAGE_SIZE,
  };
  let current = Math.max(1, Number(page));
  let list = await listSolvedQuestions({ ...request, page: current });
  // Questions are deleted 30 days after they were solved.
  const pages = Math.max(1, Math.ceil(list.total / HUB_PAGE_SIZE));
  if (current > pages) {
    current = pages;
    list = await listSolvedQuestions({ ...request, page: current });
  }
  return buildHub({ userId: user.id, page: current, ...list, nameOf: getSubjectName, problem });
}

async function chooseQuestion(interaction) {
  const { member, guild, user } = interaction;
  const origin = `q${interaction.values[0]}`;
  const helper = await checkHelper({ member, guild });
  if (helper.problem) return notice(helper.problem);
  const question = await getQuestion(Number(interaction.values[0]));
  const problem = question ? await getOriginProblem(origin, interaction) : PROBLEMS.noQuestion;
  const courses = helper.courses.filter((course) => findCourseSubject(course).id === question?.subjectId);
  if (problem || !courses.length) return showHub(interaction, { problem: problem ?? PROBLEMS.noCourse });
  return buildLevelMenu({ userId: user.id, origin, courses });
}

async function chooseRedditPost(interaction) {
  const { member, guild, user } = interaction;
  const helper = await checkHelper({ member, guild });
  if (helper.problem) return notice(helper.problem);
  const typed = interaction.fields.getTextInputValue("url");
  const post = parseRedditUrl(typed);
  if (!post) {
    const shown = typed.replace(/[`\s]/g, "").slice(0, 300);
    return showHub(interaction, { problem: `${PROBLEMS.badLink}\nYou entered: \`${shown || "nothing"}\`` });
  }
  const origin = `r${post.subreddit}.${post.postId}`;
  return buildLevelMenu({ userId: user.id, origin, courses: helper.courses });
}

async function chooseLevel(interaction, { origin }) {
  const [course, level] = interaction.values[0].split(".");
  const { member, guild, user } = interaction;
  const helper = await checkHelper({ member, guild });
  const problem =
    helper.problem ??
    (helper.courses.includes(course)
      ? describeRestriction(await checkCourseAccess(course, guild, ANSWER_FEATURE))
      : PROBLEMS.wrongCourse);
  return problem ? notice(problem) : buildTopicMenu({ userId: user.id, origin, course, level });
}

/* ================= WRITING ================= */

/** The form to show, or a problem. The first answer to the interaction, so it must be quick. */
async function openAnswerForm(interaction, { origin, topicId, scope, draft }) {
  const problem = await getTopicProblem(topicId, interaction);
  return problem ? { problem } : { form: buildAnswerForm({ userId: interaction.user.id, origin, topicId, scope, draft }) };
}

/** The preview after a form or menu. If a check itself fails, what was typed stays. */
async function previewAnswer(interaction, { origin, scope, draft }) {
  let problem;
  try {
    problem = await getProblem({ origin, scope, draft }, interaction);
  } catch (err) {
    console.error("[answers] Couldn't check a suggestion:", err.name, err.code ?? "");
    problem = PROBLEMS.unreadable;
  }
  return buildPreview({ userId: interaction.user.id, origin, scope, draft, problem });
}

const previewForm = (interaction, { origin, topicId, scope = buildDefaultScope(topicId) }) =>
  previewAnswer(interaction, { origin, scope, draft: readForm(interaction.fields) });

/** Check everything again and save exactly what the preview shows. */
async function sendAnswer(interaction, { origin, scope }) {
  const { guild, message, user } = interaction;
  const draft = readPreview(message);
  const keep = (problem) => buildPreview({ userId: user.id, origin, scope, draft, problem });
  try {
    const problem = await getProblem({ origin, scope, draft }, interaction);
    if (problem) return keep(problem);

    const content = { ...draft, ...scope };
    const { kind, answerNo, revision, redditUrl } = parseOrigin(origin);
    const save =
      kind === "edit"
        ? resubmitAnswer({ guildId: guild.id, nominatorId: user.id, answerNo, revision, content })
        : nominateAnswer({
            guildId: guild.id,
            previewId: message.id,
            nominatorId: user.id,
            origin: kind,
            redditUrl,
            content,
          });
    const result = await withTimeout(save, STORAGE_TIMEOUT_MS);
    return result.ok ? buildSent({ userId: user.id, answerNo: result.answerNo }) : keep(PROBLEMS[result.problem]);
  } catch (err) {
    // Not the message: a validation error repeats the text.
    console.error("[answers] Couldn't save a suggestion:", err.name, err.code ?? "");
    // It may have been saved after all. Sending the same preview again is safe.
    return keep("❌ I couldn't confirm that it was sent. Press **Send for review** again; it won't be sent twice.");
  }
}

/* ================= OWN SUGGESTIONS ================= */

async function showOwn({ user, member, guild }, problem = null) {
  const helper = await checkHelper({ member, guild });
  if (helper.problem) return notice(helper.problem);
  const answers = await listOwnAnswers({ guildId: guild.id, nominatorId: user.id });
  return buildOwnList({ userId: user.id, answers, problem });
}

async function openOwn(interaction) {
  const { user, member, guild } = interaction;
  const helper = await checkHelper({ member, guild });
  if (helper.problem) return notice(helper.problem);
  const answer = await getOwnAnswer({
    guildId: guild.id,
    nominatorId: user.id,
    answerNo: Number(interaction.values[0]),
  });
  return answer && getTopic(answer.topicId)
    ? buildOwnAnswer({ userId: user.id, answer })
    : showOwn(interaction, PROBLEMS.missing);
}

module.exports = {
  checkHelper,
  showHub,
  chooseQuestion,
  chooseRedditPost,
  chooseLevel,
  openAnswerForm,
  previewAnswer,
  previewForm,
  sendAnswer,
  showOwn,
  openOwn,
  buildRedditForm,
  readPreview,
  readScope,
};
