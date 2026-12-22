const mongoose = require("mongoose");
const { Schema, model } = mongoose;

// Only needed to finish an XP sync that was cut off, and its Redis keys are gone
// after 7 days. Kept longer to look into wrong XP.
const XP_GRANT_RETENTION_DAYS = 90;

const XpFlushGrantSchema = new Schema(
  {
    guildId: { type: String, required: true },
    flushId: { type: String, required: true },
    userId: { type: String, required: true },
    messages: { type: Number, required: true, default: 0 },
    xp: { type: Number, required: true, default: 0 },
    dateIst: { type: String, required: true },
    applied: { type: Boolean, required: true, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

XpFlushGrantSchema.index(
  { guildId: 1, flushId: 1, userId: 1 },
  { unique: true }
);

XpFlushGrantSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: XP_GRANT_RETENTION_DAYS * 24 * 60 * 60 }
);

const XpFlushGrant =
  mongoose.models["XpFlushGrant"] || model("XpFlushGrant", XpFlushGrantSchema);

module.exports = XpFlushGrant;
module.exports.XP_GRANT_RETENTION_DAYS = XP_GRANT_RETENTION_DAYS;
