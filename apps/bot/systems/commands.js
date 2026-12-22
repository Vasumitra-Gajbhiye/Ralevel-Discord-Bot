// const fs = require("fs");
// const path = require("path");
// const { Collection } = require("discord.js");

// module.exports = (client) => {
//     client.commands = new Collection();

//     const commandsPath = path.join(__dirname, "..", "commands");

//     for (const folder of fs.readdirSync(commandsPath)) {
//         const folderPath = path.join(commandsPath, folder);
//         if (!fs.statSync(folderPath).isDirectory()) continue;

//         for (const file of fs.readdirSync(folderPath).filter(f => f.endsWith(".js"))) {
//             const cmd = require(path.join(folderPath, file));
//             if (cmd.data && cmd.execute) {
//                 client.commands.set(cmd.data.name, cmd);
//             }
//         }
//     }

//     client.on("interactionCreate", async interaction => {
//         if (!interaction.isChatInputCommand()) return;
//         const command = client.commands.get(interaction.commandName);
//         if (!command) return;
//         await command.execute(interaction);
//     });
// };
const fs = require("fs");
const path = require("path");
const { Collection } = require("discord.js");

const checkRoleHierarchy = require("../utils/checkRoleHierarchy.js");
const checkRoleAssignment = require("../utils/checkRoleAssignment.js");
const {
  getCommandAllowedRoleIds,
  isCommandEphemeral,
  resolveCanonicalCommandName,
} = require("../utils/guildConfigStore");

// Commands that act on a member and require role hierarchy checks.
// Value is the slash-command option name that holds the target user.
const HIERARCHY_TARGET_OPTIONS = {
  warn: "user",
  "verbal-warn": "user",
  kick: "user",
  ban: "user",
  softban: "user",
  timeout: "user",
  untimeout: "user",
  "clear-warnings": "user",
  "clear-verbal-warnings": "user",
  setnickname: "user",
  "mark-loa": "user",
  "mark-partial-loa": "user",
  "unmark-loa": "user",
  "add-role": "user",
  "remove-role": "user",
  purge: "target",
  purgeuser: "user",
};

// Commands that assign/remove a role; value is the slash-command role option name.
const HIERARCHY_ROLE_OPTIONS = {
  "add-role": "role",
  "remove-role": "role",
};

// Commands built with buildSubcommandCommand (utils/subcommandCommand.js)
// store role gates and ephemeral settings per subcommand, e.g. "sticky add".
function getCommandSettingKey(command, canonicalName, interaction) {
  if (!command.subcommandSettings || !interaction.isChatInputCommand()) {
    return canonicalName;
  }
  return `${canonicalName} ${interaction.options.getSubcommand()}`;
}

module.exports = (client) => {
  client.commands = new Collection();

  const commandsPath = path.join(__dirname, "..", "commands");

  for (const folder of fs.readdirSync(commandsPath)) {
    const folderPath = path.join(commandsPath, folder);
    if (!fs.statSync(folderPath).isDirectory()) continue;

    for (const file of fs
      .readdirSync(folderPath)
      .filter((f) => f.endsWith(".js"))) {
      const cmd = require(path.join(folderPath, file));
      if (cmd.data && cmd.execute) {
        client.commands.set(cmd.data.name, cmd);
      }
    }
  }

  client.on("interactionCreate", async (interaction) => {
    // ==========================================
    // 🔍 AUTOCOMPLETE (no role gates)
    // ==========================================
    if (interaction.isAutocomplete()) {
      const canonicalName = resolveCanonicalCommandName(interaction.commandName);
      const command = client.commands.get(canonicalName);
      if (!command?.autocomplete) return;

      try {
        await command.autocomplete(interaction);
      } catch (error) {
        console.error(
          `[ERROR] Autocomplete for /${interaction.commandName} failed:`,
          error,
        );
        await interaction.respond([]).catch(() => {});
      }
      return;
    }

    // Slash commands and context menus (e.g. "Give Rep") share the role gate,
    // ephemeral setting and error handling below.
    if (!interaction.isChatInputCommand() && !interaction.isContextMenuCommand()) {
      return;
    }

    const canonicalName = resolveCanonicalCommandName(interaction.commandName);
    const command = client.commands.get(canonicalName);
    if (!command) return;
    const settingKey = getCommandSettingKey(command, canonicalName, interaction);

    // ==========================================
    // 🛡️ GLOBAL ROLE ACCESS CHECK
    // ==========================================
    const allowedRoles = getCommandAllowedRoleIds(settingKey);

    if (allowedRoles) {
      if (allowedRoles.length === 0) {
        console.warn(
          `[commands] "${settingKey}" is blocked for everyone: none of its roles have an ID set (dashboard Settings → Roles).`,
        );
      }

      // Prevent crashes if someone tries to use a restricted command in a DM
      if (!interaction.member) {
        return interaction.reply({
          content: "❌ Restricted commands can only be used inside the server.",
          ephemeral: true,
        });
      }

      // Check if the user has AT LEAST ONE of the allowed roles
      const hasPermission = interaction.member.roles.cache.some((role) =>
        allowedRoles.includes(role.id),
      );

      if (!hasPermission) {
        return interaction.reply({
          content: "❌ You do not have permission to use this command.",
          ephemeral: true,
        });
      }
    }

    // ==========================================
    // 🪜 ROLE HIERARCHY CHECK (moderation)
    // ==========================================
    const targetOption = HIERARCHY_TARGET_OPTIONS[canonicalName];

    if (targetOption && interaction.member && interaction.guild) {
      const targetUser = interaction.options.getUser(targetOption);

      if (targetUser) {
        const targetMember =
          interaction.options.getMember(targetOption) ??
          (await interaction.guild.members
            .fetch(targetUser.id)
            .catch(() => null));

        if (targetMember) {
          const hierarchyError = checkRoleHierarchy(interaction, targetMember);

          if (hierarchyError) {
            return interaction.reply({
              content: hierarchyError.message,
              ephemeral: true,
            });
          }

          const roleOption = HIERARCHY_ROLE_OPTIONS[canonicalName];
          if (roleOption) {
            const role = interaction.options.getRole(roleOption);
            if (role) {
              const assignmentError = checkRoleAssignment(
                interaction,
                targetMember,
                role,
              );

              if (assignmentError) {
                return interaction.reply({
                  content: assignmentError.message,
                  ephemeral: true,
                });
              }
            }
          }
        }
      }
    }

    // ==========================================
    // ⚙️ COMMAND EXECUTION
    // ==========================================
    const originalDeferReply = interaction.deferReply.bind(interaction);
    const originalReply = interaction.reply.bind(interaction);

    try {
      // `alwaysPrivate` commands ignore the dashboard's visibility setting. It can
      // be a function when only some uses of a command are private (/helper).
      const alwaysPrivate =
        typeof command.alwaysPrivate === "function"
          ? command.alwaysPrivate(interaction)
          : command.alwaysPrivate === true;
      const ephemeral = alwaysPrivate || isCommandEphemeral(settingKey);

      interaction.deferReply = (options = {}) =>
        originalDeferReply({ ...options, ephemeral });
      interaction.reply = (options) => {
        // discord.js accepts a string shorthand for content; spreading a
        // string into an options object drops the message body.
        if (typeof options === "string") {
          return originalReply({ content: options, ephemeral });
        }
        return originalReply({ ...options, ephemeral });
      };

      await command.execute(interaction);
    } catch (error) {
      // Another still-connected process (common during nodemon restart) or an
      // expired token. Discord already finished this interaction.
      if (error?.code === 10062) {
        console.warn(
          `[WARN] /${interaction.commandName} interaction was already acknowledged or expired.`,
        );
        return;
      }

      const deployedName = interaction.commandName;
      const label =
        deployedName === canonicalName
          ? `/${deployedName}`
          : `/${deployedName} (${canonicalName})`;
      // Not the whole error: Discord's include the message that was sent.
      console.error(`[ERROR] Command ${label} failed:`, error?.stack ?? error);

      const errorMessage =
        "❌ There was an error while executing this command!";

      // Handle cases where the command might have already deferred/replied before crashing
      // Always ephemeral — do not use the wrapped reply (command setting).
      if (interaction.replied || interaction.deferred) {
        await interaction
          .followUp({ content: errorMessage, ephemeral: true })
          .catch(() => {});
      } else {
        await originalReply({ content: errorMessage, ephemeral: true }).catch(
          () => {},
        );
      }
    }
  });
};
