/**
 * Which channels are locked by /lock. Manual and exam locks share one @everyone
 * overwrite, so Discord alone can't say whether both apply.
 */
const { ManualLock } = require("@ralevel/db");

async function recordManualLock(channel) {
  await ManualLock.updateOne(
    { _id: channel.id },
    { $setOnInsert: { guildId: channel.guild.id } },
    { upsert: true },
  );
}

async function clearManualLock(channelId) {
  await ManualLock.deleteOne({ _id: channelId });
}

async function hasManualLock(channelId) {
  return Boolean(await ManualLock.exists({ _id: channelId }));
}

// channel ID -> last queued change
const queues = new Map();

/**
 * Run changes to one channel's lock one at a time, so /lock, /unlock and the exam
 * sweeper can't act on a check that another of them has just made out of date.
 */
function withChannelQueue(channelId, change) {
  const previous = queues.get(channelId) ?? Promise.resolve();
  const result = previous.then(change);
  const settled = result
    .catch(() => {})
    .then(() => {
      if (queues.get(channelId) === settled) queues.delete(channelId);
    });
  queues.set(channelId, settled);
  return result;
}

module.exports = {
  recordManualLock,
  clearManualLock,
  hasManualLock,
  withChannelQueue,
};
