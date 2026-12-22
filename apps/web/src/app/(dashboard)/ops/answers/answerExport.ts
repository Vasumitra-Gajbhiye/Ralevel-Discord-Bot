import type { AnswerContent } from "@ralevel/db/answerConfig";
import { describeTopic, getTopic } from "@ralevel/shared/studyTopics";

export const topicLabel = (topicId: string) => {
  const topic = getTopic(topicId);
  return topic ? describeTopic(topic) : topicId;
};

export const formatDay = (day: string) =>
  new Date(day).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * A clean copy for the website, in Markdown. No names, Discord or Reddit links,
 * and no staff history.
 */
export function buildWebsiteCopy(answer: AnswerContent): string {
  return [
    `# ${answer.title}`,
    `**Topic:** ${topicLabel(answer.topicId)}`,
    `**For exams in:** ${answer.years}`,
    answer.explanation,
    "## Common mistake",
    answer.misconception,
    "## Source",
    answer.source,
    `*Check again by ${formatDay(answer.reviewBy)}.*`,
  ].join("\n\n");
}
