/**
 * What helpers, staff and the student do with a posted question. Who they are is
 * checked against their current roles on every click, and the record decides who
 * was first.
 */
const {
  cancelDetailRequest,
  claimQuestion,
  closeQuestion,
  getQuestion,
  listHelpQueue,
  releaseQuestion,
  reopenQuestion,
  requestDetail,
  solveQuestion,
} = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const {
  HELP_FEATURE,
  canHelp,
  getHelpChannelIds,
  getHomeChannelId,
  isHelpChannel,
  isHelpStaff,
} = require("./helpAccess");
const {
  CLAIM_MINUTES,
  QUEUE_PAGE_SIZE,
  buildCloseReasons,
  buildDetailRequest,
  buildQueue,
  buildQueueItem,
  buildRestrictedText,
  notice,
  questionLabel,
} = require("./helpMessages");
const { fetchActiveThread, getSubjectName, refreshCard } = require("./helpThreads");
const { ANSWER_FEATURE } = require("./publishedAnswers");
const {
  STUDY_STATES,
  checkStudyAccess,
  getStudySubjects,
  isStudyFeatureEnabled,
} = require("./studyPolicy");

const NOT_TRACKED =
  "❌ This question isn't tracked anymore. The thread still works, or ask again with `/helper`.";
const PROBLEMS = {
  missing: NOT_TRACKED,
  notOpen: "❌ This question isn't open anymore.",
  ownQuestion: "❌ That's your own question.",
  alreadyYours: "ℹ️ You're already helping with this one.",
  claimed: "❌ Someone else has just taken this one. You can still reply in the thread.",
  notClaimed: "ℹ️ Nobody has taken this question.",
  notYours: "❌ Only the helper who took it, or staff, can release it.",
  alreadyAsked: "ℹ️ The student has already been asked for more detail.",
  notAllowed: "❌ You can't do that with this question.",
  alreadyOpen: "ℹ️ This question is already open.",
  notAsker: "❌ Only the student who asked can choose the answer.",
  alreadySolved: "ℹ️ You've already marked this reply as the answer.",
  solvedByOther: "ℹ️ Another reply is marked as the answer. Press **Reopen** at the top of the thread to change it.",
};

const NOT_HELPER = "❌ Only this subject's helpers can do that. Anyone can reply in the thread.";

/** Taking, asking for detail and reopening invite discussion, so a lock stops them. */
async function getRestriction({ subjectId }, guild) {
  const decision = await checkStudyAccess({ feature: HELP_FEATURE, subject: subjectId, guild });
  if (decision.allowed) return null;
  if (decision.state === STUDY_STATES.disabled) {
    return "❌ The help queue is turned off right now. You can still reply in the thread.";
  }
  return buildRestrictedText(decision, "Please wait before discussing it.");
}

const answer = (result, success) => (result.ok ? success : PROBLEMS[result.problem]);

const STEPS = {
  async take({ question, user, member, guild }) {
    if (!(await canHelp(question, member, guild))) return NOT_HELPER;
    const restriction = await getRestriction(question, guild);
    if (restriction) return restriction;
    const { questionNo } = question;
    return answer(
      await claimQuestion({ questionNo, helperId: user.id }),
      `🙋 **You're helping with ${questionLabel(question)}.** Reply in <#${question.threadId}> within ${CLAIM_MINUTES} minutes, or it goes back in the queue.`,
    );
  },

  async release({ question, user, member, guild }) {
    const isStaff = isHelpStaff(member) && (await canHelp(question, member, guild));
    const { questionNo } = question;
    return answer(
      await releaseQuestion({ questionNo, actorId: user.id, isStaff }),
      `**${questionLabel(question)}** is back in the queue.`,
    );
  },

  async detail({ client, question, user, member, guild }) {
    if (!(await canHelp(question, member, guild))) return NOT_HELPER;
    const restriction = await getRestriction(question, guild);
    if (restriction) return restriction;
    const { questionNo } = question;
    const result = await requestDetail({ questionNo, helperId: user.id });
    if (!result.ok) return PROBLEMS[result.problem];
    try {
      const thread = await fetchActiveThread(client, question);
      if (!thread) return PROBLEMS.missing;
      await thread.send(buildDetailRequest(result.question));
    } catch (err) {
      console.error(`[help] Couldn't ask for detail on question ${questionNo}:`, err.message);
      await cancelDetailRequest({ questionNo });
      return "❌ I couldn't post in the thread, so the student wasn't asked. Please try again.";
    }
    return "💬 The student has been asked for more detail.";
  },

  async close({ question, user, member, guild }) {
    if (isHelpStaff(member) && (await canHelp(question, member, guild))) {
      return question.status === "open" ? buildCloseReasons(question) : PROBLEMS.notOpen;
    }
    if (question.askerId !== user.id) return "❌ Only staff or the student who asked can close a question.";
    const { questionNo } = question;
    return answer(
      await closeQuestion({ questionNo, actorId: user.id, reason: "withdrawn" }),
      "Your question is closed. You can reopen it from its card.",
    );
  },

  async reopen({ client, question, user, member, guild }) {
    const isStaff = isHelpStaff(member) && (await canHelp(question, member, guild));
    if (!isStaff && question.askerId !== user.id) return PROBLEMS.notAllowed;
    const restriction = await getRestriction(question, guild);
    if (restriction) return restriction;
    if (!(await fetchActiveThread(client, question))) return PROBLEMS.missing;
    const { questionNo } = question;
    return answer(
      await reopenQuestion({ questionNo, actorId: user.id, isStaff }),
      `**${questionLabel(question)}** is open again and back in the queue.`,
    );
  },
};

const contextOf = ({ client, user, member, guild }) => ({ client, user, member, guild });

async function findQuestion(questionNo, guild) {
  const question = await getQuestion(Number(questionNo));
  const isHere = question && question.guildId === guild?.id && question.status !== "posting";
  return isHere && guild.id === tryGetGuildConfig()?.guildId ? question : null;
}

/** Take, release, ask for detail, close or reopen. Returns a private message. */
async function runAction(interaction, { action: place, step, questionNo }) {
  const context = contextOf(interaction);
  const question = await findQuestion(questionNo, context.guild);
  if (!question) return notice(NOT_TRACKED);

  const result = await STEPS[step]({ ...context, question });
  if (typeof result !== "string") return result;
  // After a refusal too: the card they clicked may have been out of date.
  await refreshCard(context.client, question.questionNo);
  if (place === "card") return notice(result);
  const current = await getQuestion(question.questionNo);
  if (!current || !(await canHelp(current, context.member, context.guild))) return notice(result);
  return buildQueueItem({
    userId: context.user.id,
    question: current,
    subjectName: getSubjectName(current.subjectId),
    result,
  });
}

/** Staff chose why to close a question. */
async function closeForReason(interaction, { questionNo }) {
  const { client, guild, member, user } = interaction;
  const question = await findQuestion(questionNo, guild);
  if (!question) return notice(NOT_TRACKED);
  if (!isHelpStaff(member) || !(await canHelp(question, member, guild))) {
    return notice(PROBLEMS.notAllowed);
  }
  const [reason] = interaction.values;
  const result = await closeQuestion({ questionNo: question.questionNo, actorId: user.id, isStaff: true, reason });
  await refreshCard(client, question.questionNo);
  return notice(answer(result, `**${questionLabel(question)}** is closed.`));
}

/* ================= THE QUEUE ================= */

const NO_QUEUE = "❌ The queue is only for helpers. You need the helper role of a subject channel.";

/** The queue for this member, or null if they aren't a helper anywhere. */
async function openQueue(interaction, { filter = "_all", page = 1 } = {}) {
  const { guild, member, user } = interaction;
  const channelIds = await getHelpChannelIds(member, guild);
  if (!channelIds.length) return null;

  const now = new Date();
  const request = {
    guildId: guild.id,
    channelIds,
    subjectId: filter.startsWith("_") ? null : filter,
    lateOnly: filter === "_late",
    pageSize: QUEUE_PAGE_SIZE,
    now,
  };
  let current = Math.max(1, Number(page));
  let list = await listHelpQueue({ ...request, page: current });
  // The last question of the last page was taken off the queue meanwhile.
  const pages = Math.max(1, Math.ceil(list.total / QUEUE_PAGE_SIZE));
  if (current > pages) {
    current = pages;
    list = await listHelpQueue({ ...request, page: current });
  }
  const homeId = getHomeChannelId(interaction.channel);
  return buildQueue({
    userId: user.id,
    filter,
    page: current,
    ...list,
    subjects: getStudySubjects().filter((s) => s.channels.some((c) => channelIds.includes(c.id))),
    askChannelId: isHelpChannel(homeId) ? homeId : null,
    showAnswers: isStudyFeatureEnabled(HELP_FEATURE) && isStudyFeatureEnabled(ANSWER_FEATURE),
    now,
  });
}

const showQueue = async (interaction, target) => (await openQueue(interaction, target)) ?? notice(NO_QUEUE);

/** A question picked in the queue. */
async function openQueueItem(interaction) {
  const { guild, member, user } = interaction;
  const question = await findQuestion(interaction.values[0], guild);
  if (!question) return notice(NOT_TRACKED);
  if (!(await canHelp(question, member, guild))) return notice(NO_QUEUE);
  return buildQueueItem({
    userId: user.id,
    question,
    subjectName: getSubjectName(question.subjectId),
  });
}

/* ================= SOLVED ================= */

/** Apps → Mark solved: the student chooses the reply that helped. */
async function markSolved({ client, user, guild, channel, targetId }) {
  const wrongPlace =
    "❌ Use this on the reply that helped, in the thread of a question you asked with `/helper`.";
  if (!channel?.isThread?.() || guild?.id !== tryGetGuildConfig()?.guildId) return wrongPlace;

  // Asked from Discord again: the reply may have been deleted a moment ago.
  let reply;
  try {
    reply = await channel.messages.fetch({ message: targetId, force: true });
  } catch (err) {
    if (err?.code === 10008) return "❌ That reply was deleted. Choose another one.";
    throw err;
  }
  if (reply.author.id === user.id) {
    return "❌ Choose the reply that helped you, not your own message. If you worked it out yourself, press **Close** at the top of the thread.";
  }
  if (reply.author.bot || reply.webhookId || reply.system) return "❌ Choose a reply from a person.";

  const result = await solveQuestion({
    threadId: channel.id,
    askerId: user.id,
    replyId: reply.id,
    repliedAt: reply.createdAt,
  });
  if (result.problem === "missing") return wrongPlace;
  await refreshCard(client, result.question.questionNo);
  if (!result.ok) return PROBLEMS[result.problem];
  const canThank = tryGetGuildConfig()?.features?.reputation !== false;
  return [
    "✅ **Solved.** The answer is linked at the top of the thread, where you can also reopen it.",
    canThank ? "Want to thank them? Open the menu of their reply and choose **Apps → Give Rep**." : null,
  ]
    .filter(Boolean)
    .join("\n");
}

module.exports = {
  runAction,
  closeForReason,
  showQueue,
  openQueueItem,
  markSolved,
};
