/** Monthly /resource totals (ResourceStat). Never pass anything about the member or search. */
const { ResourceStat } = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");

/**
 * Add one to each total. Runs in the background: a failed count must never
 * delay or break a reply.
 * @param {string | null} course  syllabus code, or null when there wasn't one
 * @param {("searches" | "clarified" | "noMatch" | "helpful" | "stillStuck")[]} fields
 */
function countResource(course, fields, now = new Date()) {
  const guildId = tryGetGuildConfig()?.guildId;
  if (!guildId) return;
  Promise.resolve(
    ResourceStat.updateOne(
      { guildId, month: now.toISOString().slice(0, 7), course: course ?? "other" },
      { $inc: Object.fromEntries(fields.map((field) => [field, 1])) },
      { upsert: true },
    ),
  ).catch((err) => console.error("[resource] Failed to count:", err.message));
}

module.exports = { countResource };
