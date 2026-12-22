# Adding Commands

This guide teaches you how to create, register, and deploy a new slash command in the r/alevel bot.

---

## Overview

Every command is a JavaScript module in `commands/<category>/` that exports:

```javascript
module.exports = {
  data: new SlashCommandBuilder()...,
  async execute(interaction) { ... }
};
```

Commands are:

1. **Loaded at runtime** by `systems/commands.js` (scans `commands/` on startup)
2. **Registered with Discord** automatically on bot startup (or manually via `scripts/deploy-commands.js` / **Settings → Command visibility → Sync to Discord**)

There are no prefix commands. All user commands are slash commands.

---

## Step-by-step

### 1. Choose a category folder

Place your command in the appropriate subfolder of `commands/`:

```
commands/
├── applications/
├── certificates/
├── confessions/
├── fun/           ← simple/test commands
├── helper/
├── moderation/
├── reputation/
├── secondweb/
├── sethelper/
├── sticky/
├── study/
├── task/
├── utility/
└── web/
```

Create a new folder if none fits, but follow existing naming (lowercase, single word).

### 2. Create the command file

**Minimal example** (`commands/fun/ping.js`):

```javascript
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Replies with Pong!'),
  async execute(interaction) {
    return interaction.reply('Pong!');
  },
};
```

**With options and ephemeral reply:**

```javascript
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('hello')
    .setDescription('Say hello to someone')
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('User to greet')
        .setRequired(true)
    ),
  async execute(interaction) {
    const user = interaction.options.getUser('user');
    return interaction.reply({
      content: `Hello, ${user}!`,
      ephemeral: true, // only visible to the command user
    });
  },
};
```

**With Discord permission bits** (hides from users without the permission):

```javascript
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('admin-only-cmd')
    .setDescription('Only visible to moderators')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  async execute(interaction) {
    await interaction.reply('You have permission!');
  },
};
```

**Advanced example** (moderation command with DB writes — based on `commands/moderation/warn.js`):

```javascript
const { SlashCommandBuilder } = require('discord.js');
const Warning = require('../../models/warning');
const logModAction = require('../../utils/logModAction');
const crypto = require('crypto');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Warn a user.')
    .addUserOption(opt =>
      opt.setName('user').setDescription('User to warn').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('reason').setDescription('Reason for warning').setRequired(true)
    ),

  async execute(interaction) {
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason');
    const actionId = crypto.randomUUID();

    await Warning.create({
      userId: user.id,
      userTag: user.tag,
      moderatorId: interaction.user.id,
      moderatorTag: interaction.user.tag,
      reason,
      actionId,
    });

    await logModAction(interaction, {
      action: 'warn',
      targetUser: user,
      reason,
      actionId,
    });

    return interaction.reply({
      content: `⚠️ Warned **${user.tag}** — ${reason}`,
      ephemeral: true,
    });
  },
};
```

### 3. Add role restrictions (if needed)

Edit `permissions.config.js`. The key **must exactly match** `data.setName()`:

```javascript
// permissions.config.js
const commands = {
  // ...
  "hello": [admin, dcHead],  // user needs admin OR dcHead role
  warn: [admin, dcHead, srMods, jrMods, trialMods],
};
```

Commands **not listed** are accessible to all members (subject to Discord permission bits).

**Common mistake:** Using `"set-nickname"` when the slash name is `setnickname`. Always copy the exact name from `setName()`.

### 4. Add hierarchy checks (moderation commands only)

If your command targets a user and should respect role hierarchy, add it to `HIERARCHY_TARGET_OPTIONS` in `systems/commands.js`:

```javascript
const HIERARCHY_TARGET_OPTIONS = {
  warn: "user",
  kick: "user",
  // add your command:
  "my-mod-cmd": "target",  // must match the option name in SlashCommandBuilder
};
```

For role assignment commands, also add to `HIERARCHY_ROLE_OPTIONS`:

```javascript
const HIERARCHY_ROLE_OPTIONS = {
  "add-role": "role",
  "remove-role": "role",
};
```

### 5. Deploy to Discord

Restart the bot (or let nodemon restart). Slash commands are **registered automatically on bot startup** — the catalog is exported and guild commands are synced to Discord using saved visibility overrides from MongoDB.

You can still register manually if needed:

```bash
node scripts/deploy-commands.js
```

Or use **Settings → Command visibility → Sync to Discord** in the web dashboard after saving visibility settings.

The command catalog is regenerated automatically during `pnpm build`, bot `prestart`, and every bot startup. You only need to run `pnpm export-command-catalog` manually when working on the catalog file itself without restarting the bot.

Requires `TOKEN`, `CLIENT_ID`, and `GUILD_ID` in `.env`.

Expected startup log:

```
[command-catalog] Exported 99 commands.
[deploy-commands] Registered 99 guild slash commands.
```

Discord allows at most **100 slash commands** and **15 user / 15 message context menus** per guild. Registration is one bulk request, so going over the limit rejects every change, not just the new command. `registerGuildCommands` and the dashboard's **Sync to Discord** check the counts first and fail with a clear error; `pnpm --filter @ralevel/bot verify:command-limits` checks the same thing locally. When you're close to the limit, add a subcommand to an existing command (see [Grouping commands as subcommands](#grouping-commands-as-subcommands)) instead of a new top-level command.

Commands appear in Discord immediately (guild-scoped, not global).

### 6. Test

1. Run the bot: `npm run dev`
2. Type `/` in Discord — your command should appear
3. Test with a user who has and lacks the required roles
4. Test error cases (invalid input, missing permissions)

---

## Naming conventions

| Element | Convention | Example |
|---------|------------|---------|
| Category folder | lowercase, single word | `moderation`, `reputation` |
| Filename | kebab-case preferred | `add-sticky.js`, `delwarn.js` |
| Slash name (`setName`) | lowercase, kebab-case for multi-word | `my-xp`, `delete-warning` |
| Filename vs slash name | Often differ | `delwarn.js` → `/delete-warning` |

Discord slash command names must be lowercase, 1–32 characters, `a-z`, `0-9`, `-`, `_`.

### Renaming from the dashboard (without code changes)

Server admins can customize the **top-level slash name** shown in Discord from **Settings → Commands → Edit names**. This does not change the canonical command key used in code, permissions, or visibility settings.

| Layer | Keyed by |
|-------|----------|
| Command handler (`setName()` in code) | Canonical name (e.g. `ban`) |
| Dashboard role gates (`commandPermissions`) | Canonical name |
| Dashboard visibility (`commandDiscordPermissions`) | Canonical name |
| Discord slash picker | Effective display name (default or custom) |

Workflow:

1. Open **Settings → Commands** and click **Edit names**
2. Change the display name for a command and click **Save names**
3. Click **Sync to Discord** so the new slash name is registered with Discord

Clearing a custom name reverts to the default from `setName()`. Subcommand names (e.g. `/poll create`) cannot be renamed from the dashboard.

Renaming a command **in code** (changing `setName()`) is different: update permission defaults, hierarchy maps, and redeploy. Dashboard display-name overrides are pruned automatically when the canonical name changes, and so are role gates, visibility and ephemeral settings saved under the old name. Move those first if admins have changed them; `scripts/migrate-merged-command-settings.js` is an example.

---

## Command module contract

| Export | Type | Required |
|--------|------|----------|
| `data` | `SlashCommandBuilder` or `ContextMenuCommandBuilder` | Yes |
| `execute` | `async (interaction) => void` | Yes |

### Context menu commands

A message or user context menu (right-click → **Apps**) uses the same contract with a `ContextMenuCommandBuilder`, e.g. `commands/reputation/give-rep.js`:

```javascript
const { ContextMenuCommandBuilder, ApplicationCommandType } = require('discord.js');

module.exports = {
  data: new ContextMenuCommandBuilder()
    .setName('Give Rep')
    .setType(ApplicationCommandType.Message),
  async execute(interaction) {
    const message = interaction.targetMessage;
    // ...
  },
};
```

It's loaded, exported to the catalog and registered like a slash command, and goes through the same role gate and ephemeral setting (keyed by its name, spaces and capitals included, so add it to the `DEFAULT_COMMAND_*` maps in `packages/db/src/defaultGuildConfig.js` as `"Give Rep"`). Context menus have no description or options, so the dashboard shows them without a `/` and doesn't let admins rename them or edit descriptions.

Files missing either export are skipped with a warning during deploy.

---

## Useful patterns

### Defer for long operations

```javascript
async execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  // ... slow DB or API call ...
  await interaction.editReply('Done!');
}
```

### Subcommands

```javascript
data: new SlashCommandBuilder()
  .setName('task')
  .setDescription('Task management')
  .addSubcommand(sub =>
    sub.setName('list').setDescription('List all tasks')
  )
  .addSubcommand(sub =>
    sub.setName('create').setDescription('Create a task')
      .addStringOption(o => o.setName('title').setRequired(true))
  ),

async execute(interaction) {
  const sub = interaction.options.getSubcommand();
  if (sub === 'list') { /* ... */ }
  if (sub === 'create') { /* ... */ }
}
```

### Grouping commands as subcommands

`/sticky`, `/xp-admin`, `/rep-admin` and `/definition` are built from one file per subcommand with `utils/subcommandCommand.js`. Each subcommand file exports `subcommand` (instead of `data`), `execute` and optionally `autocomplete`, so the loaders skip it; the parent file mounts them:

```javascript
// commands/sticky/sticky.js
module.exports = buildSubcommandCommand(
  new SlashCommandBuilder()
    .setName('sticky')
    .setDescription('Manage sticky messages')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  [require('./add-sticky'), require('./edit-sticky') /* ... */],
);

// commands/sticky/add-sticky.js
module.exports = {
  subcommand: (subcommand) => subcommand
    .setName('add')
    .setDescription('Add or replace a sticky message in a channel'),
  async execute(interaction) { /* ... */ },
};
```

Commands built this way have their **role gate and ephemeral setting per subcommand**, keyed `"<command> <subcommand>"` (e.g. `"sticky add"`) in `DEFAULT_COMMAND_PERMISSIONS`, `DEFAULT_COMMAND_EPHEMERAL` and the dashboard. Discord permission bits (`DEFAULT_COMMAND_DISCORD_PERMISSIONS`), display names and visibility stay on the top-level command, because Discord only supports those per command. A plain `addSubcommand` command like `/poll` keeps one setting for the whole command.

### Using models and utils

```javascript
const Poll = require('../../models/poll');
const generateId = require('../../utils/generateId');
const logModAction = require('../../utils/logModAction');
```

Place imports relative to the command file. Models live in `models/`, helpers in `utils/`.

---

## Checklist

Before opening a PR with a new command:

- [ ] File in correct `commands/<category>/` folder
- [ ] Exports `data` (SlashCommandBuilder) and `execute`
- [ ] Slash name is lowercase and matches permissions.config key exactly
- [ ] Role restrictions added to `DEFAULT_COMMAND_PERMISSIONS` in `packages/db/src/defaultGuildConfig.js` (if restricted — used as initial defaults for new commands)
- [ ] Hierarchy mapping added to `systems/commands.js` (if moderation)
- [ ] Discord permission bits set on the SlashCommandBuilder (if should be hidden from non-mods)
- [ ] Still under 100 slash commands (`verify:command-limits`)
- [ ] If replies must never be public, export `alwaysPrivate: true`. The dispatcher then ignores the dashboard's ephemeral setting, and the dashboard shows it as locked (see `/resource`). For one subcommand, put it on that subcommand's module (see `/study exams`)
- [ ] Restart bot — catalog export and Discord registration happen automatically
- [ ] Confirm new command appears on **Settings → Commands** and **Settings → Command visibility**
- [ ] If using a custom display name, save and **Sync to Discord** from **Settings → Commands**
- [ ] Tested in dev guild with allowed and denied roles
- [ ] Error handling for missing DB records, invalid input, etc.

---

## Related docs

- [Commands](commands.md) — full command reference
- [Architecture](architecture.md) — how commands are loaded and routed
- [Environment Variables](environment-variables.md) — role IDs for permissions
- [Setup](setup.md) — local development setup
