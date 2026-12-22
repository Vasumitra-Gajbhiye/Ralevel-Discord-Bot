const mongoose = require("mongoose");

/**
 * A channel a moderator locked with /lock. It exists until /unlock, so the end of
 * an exam lock knows not to open the channel. Who and why are in ModLog.
 */
const ManualLockSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // channel ID
    guildId: { type: String, required: true },
  },
  { timestamps: true },
);

module.exports =
  mongoose.models["ManualLock"] || mongoose.model("ManualLock", ManualLockSchema);
