const {
  GatewayCloseCodes,
  GatewayIntentBits,
} = require("discord.js");

// PRIVILEGED_INTENTS controls the Server Members + Message Content intents:
//   auto  (default) — request both; on 4014 try each individually, then neither
//   true            — always request both (login fails with 4014 if not granted)
//   false           — never request them; dependent features degrade
const MODES = new Set(["auto", "true", "false"]);

const BASE_INTENTS = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.DirectMessages,
];

function getMode(raw = process.env.PRIVILEGED_INTENTS) {
  const mode = String(raw ?? "").trim().toLowerCase() || "auto";
  if (MODES.has(mode)) return mode;
  console.warn(`[intents] Unknown PRIVILEGED_INTENTS="${raw}", using "auto".`);
  return "auto";
}

function buildIntents(granted) {
  const intents = [...BASE_INTENTS];
  if (granted.members) intents.push(GatewayIntentBits.GuildMembers);
  if (granted.messageContent) intents.push(GatewayIntentBits.MessageContent);
  return intents;
}

function resolveIntents({ mode = getMode() } = {}) {
  // Application flags can omit approved intents. Let the gateway confirm access.
  const enabled = mode !== "false";
  const granted = { members: enabled, messageContent: enabled };
  return { mode, granted, intents: buildIntents(granted) };
}

function describeIntents({ mode, granted, refused = false }) {
  const onOff = (value) => (value ? "on" : "off");
  const degraded = [];
  if (!granted.members) degraded.push("welcome messages");
  if (!granted.messageContent) {
    degraded.push(
      "rep from thank-you messages",
      "purge content filters",
      "modmail/mod-DM staff replies need an @mention of the bot"
    );
  }

  const summary =
    `[intents] mode=${mode} members=${onOff(granted.members)} messageContent=${onOff(granted.messageContent)}` +
    (refused ? " (Discord refused an earlier intent combination with 4014)" : "");
  return degraded.length ? `${summary} — degraded: ${degraded.join(", ")}` : summary;
}

function isDisallowedIntentsError(err) {
  return (
    err?.code === GatewayCloseCodes.DisallowedIntents ||
    /disallowed intents/i.test(err?.message ?? "")
  );
}

// 4014 does not identify the rejected intent. Try Message Content first since
// it supports several systems, then Server Members alone, then base intents.
// Each combination is attempted at most once, and only in auto mode.
function nextIntentConfig(err, { mode, granted }) {
  if (mode !== "auto" || !isDisallowedIntentsError(err)) return null;

  let next;
  if (granted.members && granted.messageContent) {
    next = { members: false, messageContent: true };
  } else if (granted.messageContent) {
    next = { members: true, messageContent: false };
  } else if (granted.members) {
    next = { members: false, messageContent: false };
  } else {
    return null;
  }

  return { mode, granted: next, intents: buildIntents(next), refused: true };
}

function explainDisallowedIntents({ mode, granted }) {
  const requested = [
    granted.members && "Server Members",
    granted.messageContent && "Message Content",
  ].filter(Boolean);

  return [
    `[intents] Discord rejected the gateway connection (4014: disallowed intents).`,
    `[intents] Requested privileged intents: ${requested.join(", ") || "none"} (PRIVILEGED_INTENTS=${mode}).`,
    `[intents] This application has not been granted them. Set PRIVILEGED_INTENTS=auto (or false) to start in degraded mode,`,
    `[intents] or check Privileged Gateway Intents / intent review status in the Discord Developer Portal.`,
  ].join("\n");
}

// Unknown clients (mocks in verify scripts) are treated as fully privileged.
function clientHasIntent(client, intent) {
  const intents = client?.options?.intents;
  if (typeof intents?.has !== "function") return true;
  return intents.has(intent);
}

function hasMessageContent(client) {
  return clientHasIntent(client, GatewayIntentBits.MessageContent);
}

function hasGuildMembers(client) {
  return clientHasIntent(client, GatewayIntentBits.GuildMembers);
}

module.exports = {
  getMode,
  buildIntents,
  resolveIntents,
  describeIntents,
  isDisallowedIntentsError,
  nextIntentConfig,
  explainDisallowedIntents,
  hasMessageContent,
  hasGuildMembers,
};
