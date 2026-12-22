/**
 * Asking a question through the help queue, step by step: start, preview, post.
 * Shared by /helper (commands/helper/helper.js) and its components
 * (systems/helpQueue.js).
 */
const { HELP_MAX_OPEN, countOpenQuestions } = require("@ralevel/db");
const { HELP_FEATURE, checkAsk } = require("./helpAccess");
const {
  buildPreview,
  buildQuestionForm,
  buildRefusal,
  buildRestrictedText,
  buildSubjectPicker,
  notice,
  readPreview,
} = require("./helpMessages");
const { postQuestion } = require("./helpPosting");
const { findPossibleCodes, namesUnreleasedSeries } = require("./paperMentions");
const { suggestForQuestion } = require("./resourceFinder");
const { checkStudyAccess, findStudySubject, withTimeout } = require("./studyPolicy");

const STORAGE_TIMEOUT_MS = 8000;

/** Why nothing about this subject can be asked right now, or null. */
async function getRestriction(subjectId, guild, consequence = "Questions can't be posted for now.") {
  const decision = await checkStudyAccess({ feature: HELP_FEATURE, subject: subjectId, guild });
  return decision.allowed ? null : buildRestrictedText(decision, consequence);
}

/**
 * The channel, helper role and subject to ask about, checked again.
 * @returns {Promise<{ problem: string } | { channel: object, roleId: string, subject: object }>}
 */
async function checkQuestion({ channelId, subjectId, member, guild }) {
  const ask = await checkAsk({ channelId, member, guild });
  if (ask.problem) return ask;
  const subject = ask.subjects.find((s) => s.id === subjectId);
  if (!subject) return { problem: "❌ That channel isn't for this subject anymore." };
  const restriction = await getRestriction(subject.id, guild);
  return restriction ? { problem: restriction } : { ...ask, subject };
}

/**
 * What was typed can name another subject or a paper nobody may have yet, so
 * check it by itself: asking in a different channel mustn't get round a lock.
 */
async function getTextProblem({ stuck, tried, reference }, guild) {
  // The ";" keeps a number that starts one field from joining the end of another.
  const prose = `${stuck}\n;\n${tried}`;
  // The month can be in one field and the year in another.
  const all = `${reference}\n;\n${prose}`;
  if (namesUnreleasedSeries(reference) || namesUnreleasedSeries(all, { prose: true })) {
    return "❌ That exam series isn't over, so its papers can't be discussed. Please don't ask for or share papers before they're released. If you only said when your exam is, leave that out.";
  }
  const codes = [...findPossibleCodes(reference), ...findPossibleCodes(prose, { prose: true })];
  for (const code of new Set(codes)) {
    const other = findStudySubject(code);
    const restriction =
      other && (await getRestriction(other.id, guild, `Your question mentions ${code}, so it can't be posted for now.`));
    if (restriction) return restriction;
  }
  return null;
}

/**
 * Begin a question: opens the form, or asks which subject it is about. Must be
 * the first answer to the interaction, because Discord only opens forms then.
 */
async function startQuestion(interaction, channelId) {
  const { guild, member, user } = interaction;
  const ask = await checkAsk({ channelId, member, guild });
  if (ask.problem) return interaction.reply({ ...notice(ask.problem), ephemeral: true });
  if (ask.subjects.length > 1) {
    const picker = buildSubjectPicker({ userId: user.id, channelId, subjects: ask.subjects });
    return interaction.reply({ ...picker, ephemeral: true });
  }
  const [subject] = ask.subjects;
  const restriction = await getRestriction(subject.id, guild);
  if (restriction) return interaction.reply({ ...notice(restriction), ephemeral: true });
  return interaction.showModal(buildQuestionForm({ channelId, subject }));
}

/** The private preview of what would be posted, or why it can't be. Saves nothing. */
async function previewQuestion({ interaction, channelId, subjectId, draft }) {
  const { guild, member, user } = interaction;
  const check = await checkQuestion({ channelId, subjectId, member, guild });
  if (check.problem) {
    return buildRefusal({ problem: check.problem, subject: findStudySubject(subjectId), draft });
  }
  if (!draft.stuck) return notice("❌ Your question was empty. Nothing was posted.");

  const { roleId, subject } = check;
  const textProblem = await getTextProblem(draft, guild);
  if (textProblem) {
    const target = { userId: user.id, channelId };
    return buildRefusal({ problem: textProblem, subject, draft, target });
  }
  const suggestion = await suggestForQuestion({
    text: `${draft.stuck}\n${draft.tried}`,
    courses: subject.syllabusCodes ?? [],
    member,
    guild,
  });
  return buildPreview({ userId: user.id, channelId, roleId, subject, draft, suggestion });
}

/** Check everything again, then post the preview exactly as it was shown. */
async function confirmQuestion({ interaction, channelId, subjectId }) {
  const { client, guild, member, message, user } = interaction;
  const draft = readPreview(message);
  if (!draft.stuck) return notice("❌ I couldn't read that preview. Please start again. Nothing was posted.");

  try {
    const open = await withTimeout(
      countOpenQuestions({ guildId: guild.id, askerId: user.id }),
      STORAGE_TIMEOUT_MS,
    );
    if (open >= HELP_MAX_OPEN) {
      return retryNotice(
        message,
        `❌ You already have ${HELP_MAX_OPEN} open questions. Solve or close one, then post this one.`,
      );
    }
  } catch (err) {
    console.error("[help] Couldn't count open questions:", err.message);
    return retryNotice(message, "❌ I can't post questions right now. Nothing was posted.");
  }

  // Last, so a lock or a lost role that came in meanwhile still counts.
  const check = await checkQuestion({ channelId, subjectId, member, guild });
  const problem = check.problem ?? (await getTextProblem(draft, guild));
  // Their text stays visible, so they can copy it.
  if (problem) return { ...notice(`${problem}\nNothing was posted.`), embeds: message.embeds };

  const { channel, roleId, subject } = check;
  const result = await postQuestion({
    client,
    previewId: message.id,
    askerId: user.id,
    channel,
    roleId,
    subject,
    draft,
  });
  switch (result.status) {
    case "posted":
      return notice(`✅ **Posted:** <#${result.threadId}>\nHelpers have been told. Reply there if you work out more.`);
    case "failed":
      return retryNotice(message, "❌ I couldn't post your question. Nothing was posted, so you can try again.");
    default:
      return notice(
        `⏳ I couldn't confirm that your question was posted. Look for it in <#${channelId}> in a few minutes before you ask again.`,
      );
  }
}

/** Keeps the preview and its buttons, so the student doesn't have to retype it. */
const retryNotice = (message, content) => ({
  ...notice(content, message.components),
  embeds: message.embeds,
});

module.exports = { startQuestion, checkQuestion, previewQuestion, confirmQuestion };
