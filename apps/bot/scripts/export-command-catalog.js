const fs = require("node:fs");
const path = require("node:path");
const { PermissionFlagsBits, ApplicationCommandOptionType } = require("discord.js");

const SUBCOMMAND_TYPE = ApplicationCommandOptionType.Subcommand;

const commandsRoot = path.resolve(__dirname, "..", "commands");
const generatedDir = path.resolve(
  __dirname,
  "../../../packages/shared/src/generated",
);
const outputPath = path.join(generatedDir, "commandCatalog.json");
const bitfieldsPath = path.join(generatedDir, "permissionBitfields.json");

const bitToName = Object.fromEntries(
  Object.entries(PermissionFlagsBits).map(([name, bit]) => [String(bit), name]),
);

const permissionBitfields = Object.fromEntries(
  Object.entries(PermissionFlagsBits).map(([name, bit]) => [name, String(bit)]),
);

function exportCommandCatalog() {
  const commands = [];

  const folders = fs
    .readdirSync(commandsRoot)
    .filter((entry) => fs.statSync(path.join(commandsRoot, entry)).isDirectory());

  for (const folder of folders) {
    const folderPath = path.join(commandsRoot, folder);
    const files = fs
      .readdirSync(folderPath)
      .filter((file) => file.endsWith(".js"));

    for (const file of files) {
      const filePath = path.resolve(folderPath, file);
      // eslint-disable-next-line import/no-dynamic-require, global-require
      const command = require(filePath);
      if (!command?.data || !command?.execute) continue;

      const payload = command.data.toJSON();
      const fileDefault = payload.default_member_permissions
        ? bitToName[payload.default_member_permissions] || null
        : null;

      const entry = {
        category: folder,
        name: payload.name,
        fileDefault,
        payload,
      };

      // Role gate / ephemeral keys for commands configured per subcommand.
      if (command.subcommandSettings) {
        entry.subcommandSettings = payload.options
          .filter((option) => option.type === SUBCOMMAND_TYPE)
          .map((option) => `${payload.name} ${option.name}`);
      }

      // The dashboard shows these as private and can't change it.
      if (command.alwaysPrivate === true) entry.alwaysPrivate = true;
      if (command.alwaysPrivateSubcommands?.length) {
        entry.alwaysPrivateSubcommands = command.alwaysPrivateSubcommands;
      }

      commands.push(entry);
    }
  }

  commands.sort((a, b) => a.name.localeCompare(b.name));

  fs.mkdirSync(generatedDir, { recursive: true });
  // No timestamps: output must be deterministic so regenerating on every
  // startup doesn't leave a git diff when commands haven't changed.
  fs.writeFileSync(
    outputPath,
    `${JSON.stringify({ commands }, null, 2)}\n`,
  );
  fs.writeFileSync(
    bitfieldsPath,
    `${JSON.stringify({ bitfields: permissionBitfields }, null, 2)}\n`,
  );

  return {
    commandCount: commands.length,
    outputPath,
    bitfieldsPath,
    bitfieldCount: Object.keys(permissionBitfields).length,
  };
}

module.exports = { exportCommandCatalog };

if (require.main === module) {
  const { commandCount, outputPath: out, bitfieldsPath: bits, bitfieldCount } =
    exportCommandCatalog();
  console.log(`Exported ${commandCount} commands to ${out}`);
  console.log(`Exported ${bitfieldCount} permission bitfields to ${bits}`);
  process.exit(0);
}
