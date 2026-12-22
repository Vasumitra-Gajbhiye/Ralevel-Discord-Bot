/**
 * Offline checks for /helper where the help queue is off: one ping after the
 * delay, and none after a cancel or a failure.
 * Uses stubs and made-up IDs only — never connects to Mongo, Redis or Discord.
 */
const { DiscordjsError, DiscordjsErrorCodes } = require("discord.js");
const { HelperRole } = require("@ralevel/db");
const helper = require("../commands/helper/helper");
const { setGuildConfig } = require("../utils/guildConfigStore");

const CHANNEL = "500000000000000001";
const ROLE = "100000000000000001";
const USER = "200000000000000001";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const collectorError = (reason) =>
  new DiscordjsError(DiscordjsErrorCodes.InteractionCollectorError, reason);

/** Run /helper. `wait` stands in for the member cancelling or not. */
async function run({ wait, mapped = true }) {
  setGuildConfig({ guildId: "400000000000000001", helper: { pingDelayMs: 10 } });
  HelperRole.findOne = async ({ channelId }) => {
    assert(channelId === CHANNEL, "looks up the current channel");
    return mapped ? { channelId, roleId: ROLE } : null;
  };
  const pings = [];
  const replies = [];
  let deleted = false;
  const error = await helper
    .execute({
      user: { id: USER },
      channel: { id: CHANNEL, send: async (message) => pings.push(message) },
      reply: async (message) => {
        replies.push(message);
        return { awaitMessageComponent: wait };
      },
      deleteReply: async () => {
        deleted = true;
      },
    })
    .then(() => null, (err) => err);
  return { pings, replies, deleted, error };
}

async function main() {
  const waited = await run({ wait: () => Promise.reject(collectorError("time")) });
  assert(waited.pings.length === 1 && waited.pings[0].content.includes(`<@&${ROLE}>`), "pings once after the delay");
  assert(waited.deleted && !waited.error, "and tidies up its message");

  let updated;
  const button = { customId: "cancel_request", update: async (message) => (updated = message) };
  const cancelled = await run({ wait: async () => button });
  assert(!cancelled.pings.length && updated.content.includes("cancelled"), "a cancel never pings");

  const failed = await run({
    wait: async () => ({ ...button, update: () => Promise.reject(new Error("Unknown interaction")) }),
  });
  assert(!failed.pings.length && failed.error, "a cancel that Discord refuses doesn't ping either");

  for (const reason of ["messageDelete", "channelDelete", "guildDelete"]) {
    const { pings, error } = await run({ wait: () => Promise.reject(collectorError(reason)) });
    assert(!pings.length && error, `${reason} isn't a timeout`);
  }

  const unmapped = await run({ mapped: false });
  assert(unmapped.replies[0].content.includes("/sethelper") && !unmapped.pings.length, "an unmapped channel says so");

  console.log("verify-helper: all checks passed");
}

main().catch((err) => {
  console.error("verify-helper failed:", err.message);
  process.exit(1);
});
