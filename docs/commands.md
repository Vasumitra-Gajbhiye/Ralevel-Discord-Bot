# Commands

All 99 slash commands in the r/alevel bot, plus three message context menus: [Give Rep](#give-rep-message-context-menu), [Report privately](#report-privately-message-context-menu) and [Mark solved](#mark-solved-message-context-menu). There are **no prefix/text commands**.

Commands are loaded at runtime from `commands/` and registered to Discord via `scripts/deploy-commands.js`.

---

## Permission model

Three layers apply before a command executes:

1. **Discord `setDefaultMemberPermissions`** — hides commands from users lacking Discord permission bits (e.g. `BanMembers`). Configurable per command in the dashboard under **Settings → Command visibility**; apply changes with **Sync to Discord**.
2. **Custom role gate** (`GuildConfig.commandPermissions`) — user must have at least one listed role ID. Edited under **Settings → Commands**. Commands **not listed**, or saved with no roles, are public (any member can use). If a command lists roles but none of them has a role ID in **Settings → Roles**, nobody can use it, and the bot logs `[commands] "<command>" is blocked for everyone`. [`/sticky`](#sticky), [`/xp-admin`](#xp-admin), [`/rep-admin`](#rep-admin), [`/definition`](#definition) and [`/study`](#study-1) have a role gate and ephemeral setting **per subcommand** (keys like `sticky add`); their Discord permission bits apply to the whole command.
3. **Role hierarchy** (`systems/commands.js`) — moderation commands cannot target users with equal or higher roles.

### Role group abbreviations

| Abbrev | Env variable |
|--------|-------------|
| admin | `ADMIN_ROLE_ID` |
| dcHead | `DC_HEAD_ROLE_ID` |
| gfxHead | `GFX_HEAD_ROLE_ID` |
| hlpHead | `HLP_HEAD_ROLE_ID` |
| generalStaff | `GENERAL_STAFF_ROLE_ID` |
| srMods | `SR_MOD_ROLE_ID` |
| jrMods | `JR_MOD_ROLE_ID` |
| trialMods | `TRIAL_MOD_ROLE_ID` |
| srHelper | `SR_HELPER_ROLE_ID` |
| designer | `DESIGNER_ROLE_ID` |
| trialDesigner | `TRIAL_DESIGNER_ROLE_ID` |
| ialAgent | `IAL_AGENT_ROLE_ID` |

### Known permission config bugs

| Config key | Actual slash name | Impact |
|------------|-------------------|--------|
| `set-nickname` | `setnickname` | Role gate not applied |
| `set-helper` | `sethelper` | Role gate not applied |

---

## Applications

### `/apply`

| | |
|---|---|
| **File** | `commands/applications/apply.js` |
| **Description** | Get the r/alevel application form |
| **Discord permissions** | None |
| **Role access** | Public |
| **Hierarchy check** | No |
| **Dependencies** | Links to `https://ralevel.com/forms` |

---

## Certificates

### `/approve-certificate`

| | |
|---|---|
| **File** | `commands/certificates/approve-certificate.js` |
| **Description** | Approve a certificate application (admin only) |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ in-command `ADMIN_ROLE_ID` check) |
| **Hierarchy check** | No |
| **Dependencies** | `CertificateApplication` model, `REVIEW_CHANNEL`, `CERT_UPDATES_CHANNEL` |

### `/certificate-status`

| | |
|---|---|
| **File** | `commands/certificates/certificate-status.js` |
| **Description** | View certificate application status |
| **Discord permissions** | None |
| **Role access** | admin |
| **Dependencies** | `MOD_ROLES`, `ADMIN_ROLE_ID` |

### `/certificate-status-mod`

| | |
|---|---|
| **File** | `commands/certificates/certificate-status-mod.js` |
| **Description** | View certificate application status (mods) |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ in-command checks) |

### `/mark-cert-delivered`

| | |
|---|---|
| **File** | `commands/certificates/mark-cert-delivered.js` |
| **Description** | Mark a certificate as delivered |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin |
| **Note** | Clears any scheduled forfeit when status advances |

### `/mark-cert-finish`

| | |
|---|---|
| **File** | `commands/certificates/mark-cert-finish.js` |
| **Description** | Schedule a certificate forfeit after a grace period (DM warns the applicant with a GMT deadline) |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ cert mod role check) |
| **Options** | `applicationid`, `reason`, optional `action`, optional `days` (default 3) |
| **Eligible statuses** | `approved`, `details submitted` |

### `/cancel-cert-forfeit`

| | |
|---|---|
| **File** | `commands/certificates/cancel-cert-forfeit.js` |
| **Description** | Cancel a scheduled certificate forfeit |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ cert mod role check) |

### `/list-cert-forfeits`

| | |
|---|---|
| **File** | `commands/certificates/list-cert-forfeits.js` |
| **Description** | List applications with a scheduled forfeit (soonest first) |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ cert mod role check) |

### `/reject-certificate`

| | |
|---|---|
| **File** | `commands/certificates/reject-certificate.js` |
| **Description** | Reject a certificate application |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ in-command `ADMIN_ROLE_ID` check) |

### `/send-cert-msg`

| | |
|---|---|
| **File** | `commands/certificates/send-cert-msg.js` |
| **Description** | Resync the certificate application panel in the channel configured under Settings → Certificates |
| **Discord permissions** | `ManageGuild` |
| **Role access** | admin |

Deletes any existing bot panel messages in that channel and posts a fresh embed + apply buttons from guild config. The same sync also runs automatically when the bot starts.

### `/submit-cert-details`

| | |
|---|---|
| **File** | `commands/certificates/submit-cert-details.js` |
| **Description** | Submit certificate delivery details |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin (+ in-command `ADMIN_ROLE_ID` check) |
| **Note** | Clears any scheduled forfeit when status advances |

---

## Modmail

### `/ban-user-modmail`

| | |
|---|---|
| **File** | `commands/modmail/ban-user-modmail.js` |
| **Description** | Ban a user from opening modmail tickets (required reason) |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Options** | `user` (required), `reason` (required, max 500) |
| **Dependencies** | `ModmailBan`, `ModmailTicket`, `systems/modmail.js` |

### `/unban-user-modmail`

| | |
|---|---|
| **File** | `commands/modmail/unban-user-modmail.js` |
| **Description** | Remove a user from the modmail blacklist and DM them that they can use modmail again (reply notes if the DM failed) |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Options** | `user` (required) |
| **Dependencies** | `ModmailBan` |

### `/list-modmail-ban`

| | |
|---|---|
| **File** | `commands/modmail/list-modmail-ban.js` |
| **Description** | List users banned from modmail |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Dependencies** | `ModmailBan` |

### `/close-ticket`

| | |
|---|---|
| **File** | `commands/modmail/close-ticket.js` |
| **Description** | Close the current modmail forum ticket, DM the user, and archive the post |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Options** | `reason` (optional, max 500) |
| **Dependencies** | `ModmailTicket`, `systems/modmail.js` |

### `/dm`

| | |
|---|---|
| **File** | `commands/modmail/dm.js` |
| **Description** | Start (or reopen) a private DM conversation with a member. Opens the user's post in the `modDm` forum and sends them an intro embed with End / Don't DM me buttons. Refused if the user turned off moderator DMs, already has an open conversation, has an open modmail ticket, or has DMs closed |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Options** | `user` (required), `message` (optional first message, max 2000) |
| **Dependencies** | `ModDm`, `ModmailTicket`, `systems/modDm.js` |

### `/close-dm`

| | |
|---|---|
| **File** | `commands/modmail/close-dm.js` |
| **Description** | Close the current moderator DM conversation, DM the user, and archive the post (same as the post's **Close conversation** button, which has no reason) |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Options** | `reason` (optional, shown to the user, max 500) |
| **Dependencies** | `ModDm`, `systems/modDm.js` |

---

## Confessions

### `/confess`

| | |
|---|---|
| **File** | `commands/confessions/confess.js` |
| **Description** | Submit an anonymous confession |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | `Confession` model, `MOD_ACTION_CHANNEL`, `systems/confessions.js` |

---

## Definitions

Glossary of subject definitions. Everyone can look up, add and improve definitions; who needs review is decided inside the commands (not by dashboard role gates):

- **Approvers** (default: admin, hlpHead) change anything directly and approve/reject requests.
- **Subject helpers** (the helper roles set per subject on **Settings → Definitions**) add to their subjects directly and edit/delete only the definitions they wrote.
- **Everyone else** — and helpers changing someone else's definition — creates a request in the review channel, pinging the configured roles (default: hlpHead).

Settings, subjects and exam boards live on **Settings → Definitions**. See [Systems → Definitions](systems.md#15-definitions).

### `/define`

| | |
|---|---|
| **File** | `commands/definitions/define.js` |
| **Description** | Look up a definition. `term` autocompletes from the database (best match, then most viewed); optional `subject` and `board` filters |
| **Discord permissions** | None |
| **Role access** | Public (reply is public by default) |
| **Dependencies** | `Definition` model, `utils/definitions.js` |

Shows the definition with subject, board, chapter/topic and credits (author plus everyone whose improvement was applied), and a **Suggest improvement** button that opens the edit form.

**With Definition cards on** (**Settings → Study tools**, off by default):

- `/define term:half-life` asks which meaning you want when more than one subject or board defines the term. Only the member who ran the command can use the menu. `half life` and `half-life` find the same entries.
- Choosing a `board` prefers that board's version over the subject's general one.
- The card names the subject and board above the term. It can also show a reviewed example, one commonly confused term and a study link.
- Definitions, suggestions and edits are hidden while their subject is restricted or can't be confirmed. Approvers can still edit, delete and review.

### `/definition`

| | |
|---|---|
| **File** | `commands/definitions/definition.js` (routes to the files below) |
| **Discord permissions** | None |
| **Role access** | Public, set per subcommand |
| **Dependencies** | `Definition`, `DefinitionRequest`, `utils/definitionActions.js`, `systems/definitions.js` (edit form) |

| Subcommand | File | Description | Who changes directly |
|---|---|---|---|
| `/definition add` | `add-define.js` | Add a definition. `subject` (required) and `board` autocomplete from the dashboard lists; `chapter` / `topic` suggest values already used in the subject | Approvers and the subject's helpers; everyone else is reviewed |
| `/definition edit` | `edit-define.js` | Opens a pre-filled form to improve a definition (same form as the **Suggest improvement** button) | Approvers and the helper who wrote it; otherwise reviewed |
| `/definition delete` | `delete-define.js` | Delete a definition (with a confirm button), or request its removal with a `reason` | Approvers and the helper who wrote it; otherwise reviewed |

---

## Fun

### `/ping`

| | |
|---|---|
| **File** | `commands/fun/ping.js` |
| **Description** | Replies with Pong! |
| **Discord permissions** | None |
| **Role access** | Public |

---

## Helper

### `/helper`

| | |
|---|---|
| **File** | `commands/helper/helper.js` |
| **Description** | Request help from the assigned subject helper |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | `HelperRole` model (channel → role mapping), `utils/helpAsking.js`, `utils/helpActions.js` |

**In most channels** it shows a private countdown with **Cancel Request**, then pings the channel's helper role once.

**In help queue channels** (**Settings → Study tools → Help queue**, none by default) every reply is private, whatever the dashboard says:

1. A form asks what the student is stuck on. What they've tried and a paper reference are optional.
2. The preview shows exactly what will be public, where it goes and which role is pinged. If a checked study link matches the question, it comes first.
3. **Post question** opens one thread with one ping. **Edit** and **Cancel** post nothing.

Example, as a student in #physics:

> `/helper` → "Why does my gradient have the wrong units?" → **Post question** → ✅ **Posted:** #Q12 · Why does my gradient have the wrong units?

- A channel with several subjects asks which one first.
- Everything is checked again before posting: the switch, role gate, channel access, helper role and exam restrictions.
- The question, what they've tried and the reference are all read for syllabus codes (`9702/22`, `9702_s24_qp_22`, `9702s24`) and exam series (`utils/paperMentions.js`). A restricted subject's code or a series that isn't over is refused. Amounts such as "9702 J" are fine, except in the reference. **Edit** still opens, so the student can take it out.
- Each student can have three open questions.
- **Helpers and help queue staff** get the queue instead, with **Ask a question** on it. With [Community answers](systems.md#22-community-answers) on, it also has **Reviewed answers**, to suggest an explanation for `/resource`.
- **Still stuck** on a `/resource` card opens the same form, empty. Nothing from the search is carried over.

### Mark solved (message context menu)

| | |
|---|---|
| **File** | `commands/helper/mark-solved.js` |
| **How to use** | In your question's thread, right-click (or long-press) the reply that helped → **Apps → Mark solved** |
| **Description** | Marks your question as solved and links that reply at the top of the thread. Always private |
| **Discord permissions** | None |
| **Role access** | Public, but only the student who asked can use it |
| **Dependencies** | `utils/helpActions.js`, `HelpQuestion` model |

- The reply must be from another person, in the same thread, and still there. Bots, webhooks and your own messages are refused.
- It never gives rep or XP. The reply points to **Give Rep**, which stays voluntary.
- To choose another reply, press **Reopen** on the card first.

See [Help queue](systems.md#21-help-queue) for how helpers use it.

---

## Moderation

### `/add-role`

| | |
|---|---|
| **File** | `commands/moderation/add-role.js` |
| **Description** | Add a role to a user |
| **Discord permissions** | `ChangeNickname` |
| **Role access** | admin, dcHead, generalStaff |
| **Hierarchy check** | Yes (user + role) |

### `/announce`

| | |
|---|---|
| **File** | `commands/moderation/announce.js` |
| **Description** | Send a professional announcement embed to any channel |
| **Discord permissions** | `SendMessages` |
| **Role access** | admin, generalStaff |

### `/audit`

| | |
|---|---|
| **File** | `commands/moderation/audit.js` |
| **Description** | View server-wide moderation audit logs (paginated) |
| **Discord permissions** | `SendMessages` |
| **Role access** | admin, generalStaff |

### `/ban`

| | |
|---|---|
| **File** | `commands/moderation/ban.js` |
| **Description** | Ban a user from the server |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin, dcHead, srMods, jrMods |
| **Hierarchy check** | Yes |

### `/clear-warnings`

| | |
|---|---|
| **File** | `commands/moderation/clearwarns.js` |
| **Description** | Clear all warnings for a user (also removes the moderation points from those warnings) |
| **Discord permissions** | None |
| **Role access** | admin, dcHead |
| **Hierarchy check** | Yes |

### `/clear-verbal-warnings`

| | |
|---|---|
| **File** | `commands/moderation/clear-verbal-warnings.js` |
| **Description** | Clear all verbal warnings for a user |
| **Discord permissions** | None |
| **Role access** | admin, dcHead |
| **Hierarchy check** | Yes |

### `/delete-warning`

| | |
|---|---|
| **File** | `commands/moderation/delwarn.js` |
| **Description** | Delete a specific warning by action ID (also removes that warning's moderation points) |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods |

### `/delete-verbal-warning`

| | |
|---|---|
| **File** | `commands/moderation/delete-verbal-warning.js` |
| **Description** | Delete a verbal warning by action ID |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods |
| **Hierarchy check** | Yes |

### `/delete-note`

| | |
|---|---|
| **File** | `commands/moderation/delete-note.js` |
| **Description** | Delete a specific staff note by action ID |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods |

### `/get-notes`

| | |
|---|---|
| **File** | `commands/moderation/get-notes.js` |
| **Description** | View staff notes for a user |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |

### `/kick`

| | |
|---|---|
| **File** | `commands/moderation/kick.js` |
| **Description** | Kick a member from the server |
| **Discord permissions** | None |
| **Role access** | admin, dcHead |
| **Hierarchy check** | Yes |

### `/lock`

| | |
|---|---|
| **File** | `commands/moderation/lock.js` |
| **Description** | Lock a channel to prevent members from sending messages |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin, dcHead, srMods, jrMods |

The lock stays until `/unlock`, even if an exam lock on the same channel ends or is force-unlocked first.

### `/lock-status`

| | |
|---|---|
| **File** | `commands/moderation/lock-status.js` |
| **Description** | Check locked channels |
| **Discord permissions** | `ManageChannels` |
| **Role access** | admin, dcHead, srMods, jrMods |

### `/moderation-logs`

| | |
|---|---|
| **File** | `commands/moderation/modlogs.js` |
| **Description** | View moderation logs for a user |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods, ialAgent |

### `/moderator-logs`

| | |
|---|---|
| **File** | `commands/moderation/moderatorlogs.js` |
| **Description** | View all moderation actions by a moderator |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods, ialAgent |

### `/my-warnings`

| | |
|---|---|
| **File** | `commands/moderation/my-warnings.js` |
| **Description** | View your warnings (active first, then expired) |
| **Discord permissions** | None |
| **Role access** | Public |

### `/my-verbal-warnings`

| | |
|---|---|
| **File** | `commands/moderation/my-verbal-warnings.js` |
| **Description** | View your verbal warnings |
| **Discord permissions** | None |
| **Role access** | Public |

### `/note`

| | |
|---|---|
| **File** | `commands/moderation/note.js` |
| **Description** | Add a staff note about a user |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |

### `/points`

| | |
|---|---|
| **File** | `commands/moderation/points.js` |
| **Description** | View or adjust moderation points. Subcommands: `view user`, `add user amount reason`, `remove entryid reason`, `reset user reason`. `add` can trigger the auto-ban. See [Moderation point system](systems.md#14-moderation-point-system) |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |

### `/pin`

| | |
|---|---|
| **File** | `commands/moderation/pin.js` |
| **Description** | Pin a message using its message ID |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods |

### `/poll`

| | |
|---|---|
| **File** | `commands/moderation/poll.js` |
| **Description** | Create and manage server polls |
| **Subcommands** | `create`, `breakdown` |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, generalStaff, srMods, jrMods, trialMods |
| **Dependencies** | `Poll`, `PollVote` models, `systems/polls.js` |

**Discord UI note:** `/poll` uses subcommands, so Discord’s slash picker may list them as `/poll create` and `/poll breakdown` (sometimes shown as `poll-create` / `poll-breakdown`). There is no standalone `/poll` without a subcommand — that is expected.

### `/purge`

| | |
|---|---|
| **File** | `commands/moderation/purge.js` |
| **Description** | Delete messages with advanced filters |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods |
| **Hierarchy check** | Yes (target user) |

### `/qotd-status`

| | |
|---|---|
| **File** | `commands/moderation/qotd-status.js` |
| **Description** | Check QOTD rotation and scheduler status |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods, jrMods |
| **Dependencies** | `utils/qotdHelpers.js` |

### `/say`

| | |
|---|---|
| **File** | `commands/moderation/say.js` |
| **Description** | Make the bot send a message as an announcement |
| **Discord permissions** | `SendMessages` |
| **Role access** | admin, dcHead, srMods, jrMods |

### `/setnickname`

| | |
|---|---|
| **File** | `commands/moderation/setnickname.js` |
| **Description** | Set or change a user's nickname |
| **Discord permissions** | `ManageNicknames` |
| **Role access** | **Bug:** config has `set-nickname`, not `setnickname` — effectively Public |
| **Hierarchy check** | Yes |

### `/slowmode`

| | |
|---|---|
| **File** | `commands/moderation/slowmode.js` |
| **Description** | Set slowmode in a channel |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods |

### `/softban`

| | |
|---|---|
| **File** | `commands/moderation/softban.js` |
| **Description** | Softban (ban + unban to purge messages) |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin, dcHead, srMods, jrMods |
| **Hierarchy check** | Yes |

### `/timeout`

| | |
|---|---|
| **File** | `commands/moderation/timeout.js` |
| **Description** | Timeout a user for a specific duration |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Hierarchy check** | Yes |

### `/timeout-status`

| | |
|---|---|
| **File** | `commands/moderation/timeout-status.js` |
| **Description** | Show all currently timed-out users |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods |

### `/unban`

| | |
|---|---|
| **File** | `commands/moderation/unban.js` |
| **Description** | Unban a user by ID |
| **Discord permissions** | None |
| **Role access** | admin, dcHead |

### `/unlock`

| | |
|---|---|
| **File** | `commands/moderation/unlock.js` |
| **Description** | Unlock a channel so members can send messages again |
| **Discord permissions** | `BanMembers` |
| **Role access** | admin, dcHead, srMods, jrMods |

During an exam lock this only removes the manual lock. The channel stays locked until the exam lock ends, and the reply says so. To end an exam lock early, use **Operations → Exam locking**.

### `/unpin`

| | |
|---|---|
| **File** | `commands/moderation/unpin.js` |
| **Description** | Unpin a message by message ID |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods |

### `/untimeout`

| | |
|---|---|
| **File** | `commands/moderation/untimeout.js` |
| **Description** | Remove timeout from a user |
| **Discord permissions** | `ModerateMembers` |
| **Role access** | admin, dcHead, srMods, trialMods, jrMods |
| **Hierarchy check** | Yes |

### `/verbal-warn`

| | |
|---|---|
| **File** | `commands/moderation/verbal-warn.js` |
| **Description** | Give a user a verbal warning. The bot DMs it (with the text of an optional `rule`, e.g. `1.1`) and records it, but it adds no moderation points and never expires. The reply says whether the DM was delivered |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Hierarchy check** | Yes |
| **Dependencies** | `VerbalWarning`, `ModLog` models, `utils/logModAction.js`, `systems/ruleSync.js` |

### `/verbal-warnings`

| | |
|---|---|
| **File** | `commands/moderation/verbal-warnings.js` |
| **Description** | View all verbal warnings of a user (separate from `/warnings`) |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |

### `/warn`

| | |
|---|---|
| **File** | `commands/moderation/warn.js` |
| **Description** | Warn a user |
| **Discord permissions** | None |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |
| **Hierarchy check** | Yes |
| **Dependencies** | `Warning`, `ModLog` models, `utils/logModAction.js` |

### `/warnings`

| | |
|---|---|
| **File** | `commands/moderation/warnings.js` |
| **Description** | View all warnings of a user (active first, then expired) |
| **Discord permissions** | `ManageMessages` |
| **Role access** | admin, dcHead, srMods, jrMods, trialMods |

### Report privately (message context menu)

| | |
|---|---|
| **File** | `commands/moderation/report-privately.js`, buttons and menu in `systems/reports.js` |
| **How to use** | Right-click (or long-press) a message → **Apps → Report privately** |
| **Description** | Reports the message to moderators. Every reply is private, whatever the dashboard's reply setting says |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | `utils/privateReports.js`, `ReportCase` model |

**Off by default.** Turn on **Private reporting** under **Settings → Study tools**.

1. The member picks **Suspected leak**, **Scam**, **Harassment** or **Other**.
2. They see what will be sent, then press **Send report** or **Cancel**. Nothing is saved before that.
3. The receipt appears only after the report is saved. If saving fails, it says so and offers **Try again** and modmail.

- The switch, role access, channel access, message and cooldown are checked again on **Send report**.
- Members can't report their own messages.
- One report per member per message, and one report a minute per member.
- The message text is never stored, and the author isn't told. If a message is gone, or there isn't one to report, members are pointed to modmail.

See [Private reports](systems.md#20-private-reports) for the staff side, retention and how to turn it off.

---

## Reputation

### Give Rep (message context menu)

| | |
|---|---|
| **File** | `commands/reputation/give-rep.js` |
| **How to use** | Right-click (or long-press) a message → **Apps → Give Rep** |
| **Description** | Gives +1 reputation to the message's author. The reply to the giver is ephemeral by default (dashboard toggle) |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | `utils/repAwards.js` (shared with thank-you detection), `RepGrant` model, `isReputationDisabled` from `systems/messageRouter.js` |

Same rules as automatic thank-you rep:

- No self-rep and no rep to bots. The author must still be in the server.
- Refused when `features.reputation` is off, or in a channel / category listed in the reputation disabled channels or categories.
- Rep-banned members (`RepBan`) can't receive it.
- One award per giver per message, shared with thank-you detection: a "thanks" reply to a message and Give Rep on that message from the same member count as the same award. Recorded in `RepGrant`, which expires after 30 days, so Give Rep only works on messages from the last 30 days.
- Awards use the same tier-role sync and the same public `+1 Rep → @user (N)` announcement in the message's channel as automatic rep.

Give Rep never reads the message text, so the `/privacy message-content` opt-out doesn't apply: opted-out members can still give and receive rep through it. The dashboard lists it under **Settings → Commands** and **Command visibility** without a `/`. It can't be renamed or given a description there (Discord context menus have none).

### `/leaderboard`

| | |
|---|---|
| **File** | `commands/reputation/leaderboard.js` |
| **Description** | View the top reputation holders |
| **Discord permissions** | None |
| **Role access** | Public |

### `/list-rep-ban`

| | |
|---|---|
| **File** | `commands/reputation/listrepban.js` |
| **Description** | List users banned from receiving reputation |
| **Discord permissions** | `ManageGuild` |
| **Role access** | admin, dcHead, hlpHead, srHelper, jrMods |

### `/my-rank`

| | |
|---|---|
| **File** | `commands/reputation/myrank.js` |
| **Description** | Check your reputation rank and progress |
| **Discord permissions** | None |
| **Role access** | Public |

### `/my-reputation`

| | |
|---|---|
| **File** | `commands/reputation/myrep.js` |
| **Description** | Display your current reputation publicly |
| **Discord permissions** | None |
| **Role access** | Public |

### `/rep`

| | |
|---|---|
| **File** | `commands/reputation/rep.js` |
| **Description** | Check another user's reputation |
| **Discord permissions** | None |
| **Role access** | Public |

### `/rep-admin`

| | |
|---|---|
| **File** | `commands/reputation/rep-admin.js` (routes to the files below) |
| **Discord permissions** | `ManageRoles` |
| **Role access** | Set per subcommand; all default to hlpHead, admin |

| Subcommand | File | Description |
|---|---|---|
| `/rep-admin add` | `addrep.js` | Add reputation to a user |
| `/rep-admin set` | `setrep.js` | Set a user's reputation to a value |
| `/rep-admin subtract` | `subrep.js` | Subtract reputation from a user (never below 0) |

### `/rep-ban`

| | |
|---|---|
| **File** | `commands/reputation/repban.js` |
| **Description** | Prevent a user from receiving reputation |
| **Discord permissions** | `ManageRoles` |
| **Role access** | admin, dcHead, hlpHead, srMods |

### `/rep-unban`

| | |
|---|---|
| **File** | `commands/reputation/repunban.js` |
| **Description** | Allow a user to receive reputation again |
| **Discord permissions** | `ManageRoles` |
| **Role access** | admin, dcHead, hlpHead, srMods |

---

## Secondweb

### `/subreddit`

| | |
|---|---|
| **File** | `commands/secondweb/subred.js` |
| **Description** | Get the link to the r/Alevel subreddit |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | Links to `https://www.reddit.com/r/alevel/` |

---

## Sethelper

### `/sethelper`

| | |
|---|---|
| **File** | `commands/sethelper/sethelper.js` |
| **Description** | Assign a helper role to this channel |
| **Discord permissions** | `ManageChannels` |
| **Role access** | **Bug:** config has `set-helper`, not `sethelper` — effectively Public |
| **Dependencies** | `HelperRole` model |

---

## Sticky

### `/sticky`

| | |
|---|---|
| **File** | `commands/sticky/sticky.js` (routes to the files below) |
| **Discord permissions** | `ManageMessages` |
| **Role access** | Set per subcommand (defaults below) |

| Subcommand | File | Description | Default role access |
|---|---|---|---|
| `/sticky add` | `add-sticky.js` | Add or replace a sticky message in a channel | admin, dcHead, srMods, jrMods |
| `/sticky edit` | `edit-sticky.js` | Edit the sticky message in a channel | admin, dcHead, srMods |
| `/sticky remove` | `remove-sticky.js` | Remove the sticky message from a channel | admin, dcHead, srMods |
| `/sticky list` | `sticky-list.js` | List all sticky messages in this server | admin, dcHead, srMods |
| `/sticky log` | `sticky-log.js` | View recent sticky moderation actions | admin, dcHead |
| `/sticky resend` | `sticky-resend.js` | Force resend the sticky message | admin, dcHead, srMods |

---

## Study

### `/study`

| | |
|---|---|
| **File** | `commands/study/study.js` (routes to the files below) |
| **Discord permissions** | None |
| **Role access** | Set per subcommand; public by default |
| **Dependencies** | `utils/studyPolicy.js`, `utils/studyStatus.js`, `utils/studyReference.js`, `utils/studyElements.js`, `utils/studyFormulas.js`, `utils/resultsGuide.js`, `utils/timetableFinder.js`, `utils/reminder*.js`, `systems/study.js`, `systems/examReminders.js`, `systems/ruleSync.js` |

| Subcommand | File | Description |
|---|---|---|
| `/study status` | `status.js` | List the subjects that are locked right now, or check one. Private by default |
| `/study table` | `table.js` | Link to the interactive RSC periodic table. Private by default |
| `/study element` | `element.js` | Look up one of the 118 elements. Private by default |
| `/study formula` | `formula.js` | Look up a formula, its symbols, units and source. Private by default |
| `/study grade-thresholds` | `grade-thresholds.js` | Find official grade thresholds, grade boundaries or the UMS converter. Private by default |
| `/study exam-timetable` | `exam-timetable.js` | Find the official exam timetable for a board and zone. Always private, whatever the dashboard says |
| `/study reminders` | `reminders.js` | Get a DM before an exam, at a time the member enters. Always private, whatever the dashboard says |

**Off by default.** Turn on **Discussion status**, **Reference cards**, **Results guide**, **Timetable finder** and **Exam reminders** under **Settings → Study tools**. Until then the commands reply that the feature isn't on. Menus belong to the member who ran the command and keep working after a bot restart.

#### `/study status`

- **`subject`** (optional, autocomplete by name or syllabus code) — leave it out to list every locked subject, any the bot can't confirm, and whether the rest are clear, whichever channel it's used in. If the input matches nothing, a menu asks which subject was meant.
- With a subject, the answer is one of:

| Result | Meaning |
|---|---|
| 🔴 **Restricted right now** | An exam window, exam lock or manual `/lock` affects the subject. Applies in every channel |
| 🟡 **Can't confirm right now** | The bot can't rule out a restriction. Members should treat the subject as restricted |
| 🟢 **No restriction recorded** | Every check passed. Still warns against sharing papers that other time zones may be sitting |

- The reply shows the last check time, the matching rule (found by the title "Examination Assistance", otherwise a link to <https://ralevel.com/legal/discord-regulations>) and a **Report something** field with the way to modmail (and **Report privately**, when that is on). It never shows channel or paper names, exam times, or whether an exam or a moderator caused the restriction.
- `/lock-status` is still the staff view of locked channels.

See [Study restrictions](systems.md#17-study-restrictions) for how the result is decided.

#### `/study table` and `/study element`

- `/study table` opens <https://periodic-table.rsc.org/> and shows an example element lookup.
- **`query`** (required, autocomplete) — a name, symbol or atomic number in any case: `Mg`, `magnesium` and `12` give the same card. Common spellings such as `aluminum`, `cesium` and `sulphur` work too.
- An exact match always wins: `c` is carbon, not calcium. Anything else that starts an element's name or symbol (`ma`) opens a menu instead of guessing. `0`, `119` and unknown names are rejected.
- The card shows symbol, atomic number, period, group and relative atomic mass, with sources. Group is left out for hydrogen, the lanthanoids and the actinoids because tables disagree. Elements without a standard atomic weight say so and never show an isotope's mass number instead.
- Hidden while Chemistry is restricted or can't be confirmed.

#### `/study formula`

- **`query`** (required, autocomplete) — a name (`kinetic energy`), short name (`KE`), equation (`v = f lambda`) or symbol (`p`).
- **`subject`** (optional) — Chemistry 9701 or Physics 9702. A course named in the query works too.
- A symbol always opens a menu, because `p` can be momentum, pressure or power. So does a partial or shared word such as `moles`.
- The card shows the equation, each symbol with its unit, one thing to remember, the course and exam years, the syllabus page it comes from and the official data pages.
- Only cards approved under **Settings → Study tools** are shown. A query that names another board or syllabus gets no card.
- Each card is hidden while its own subject is restricted or can't be confirmed. The other subject still works.

See [Reference cards](systems.md#18-reference-cards) for sources and how to review cards.

#### `/study grade-thresholds`

- **`subject`** (required, autocomplete) — a name or code: `Physics`, `9702`, `YPH11`, `9PH0`.
- **`qualification`** (optional) — Cambridge International AS & A Level, Pearson Edexcel International A Level, or a UK A Level from AQA, OCR or Pearson Edexcel.
- **`series`** (optional, autocomplete) — when the exams were, e.g. `June 2026` or `mj26`.
- **`papers`** (optional, Cambridge only) — paper codes, e.g. `11 21 31 41 51`.

Anything missing or unclear opens a menu. `physics` alone asks which board, because each has its own papers and grading.

| Example | Result |
|---|---|
| `/study grade-thresholds subject:9702 series:June 2026 papers:11 21 31 41 51` | Cambridge's threshold document for Physics, and which row to read |
| The same without `papers` | The document, and a menu of the combinations in it |
| `papers:11 22 31 41 51` | Says that isn't a combination in the document |
| `/study grade-thresholds subject:9700 series:June 2023` | Cambridge's page for that series, because there is no exact document yet |
| `/study grade-thresholds subject:YPH11 series:June 2026` | Pearson's raw mark and UMS converter, and the grade boundaries |
| `series:June 2027` | Says the series isn't over |

- Every card names the board, says it's a past series, explains the terms and shows when the link was checked.
- It never predicts a grade, and never asks for marks or a result slip. Nothing is stored.
- Hidden while the subject is restricted or can't be confirmed. A subject that isn't in **Settings → Exam subjects** can't be confirmed.

See [Results guide](systems.md#23-results-guide) for the sources and how to add a series.

#### `/study exam-timetable`

- **`board`** (optional) — Cambridge International (default), Pearson Edexcel, AQA, OCR or another board.
- **`series`** (optional, autocomplete) — Cambridge only, e.g. `June 2027`.

1. Cambridge students choose the series, then their administrative zone, then confirm that their centre told them that zone. Nothing is preselected or guessed.
2. The card opens that zone's official timetable. It shows the series, the zone, whether the timetable is final or provisional, its version and when the link was checked.
3. **I don't know my zone** and **I'm not sure** explain how to find out. They never show a timetable.

- The March 2027 timetable is only for zone 4. In any other zone the reply says so and sends the student to their exams officer.
- For the other boards it opens their official timetable page. An unsupported board gets no link.
- Every card explains the timetable, the Key Time (Cambridge), the centre's start time and this server's discussion restriction, and says to check with the centre.
- It never shows an exam date, never asks for a school, location or candidate number, and saves nothing.
- It works while subjects are restricted, because it never asks for a subject.

See [Timetable finder](systems.md#24-timetable-finder).

#### `/study reminders`

No options. It opens the member's own list.

1. **Add a reminder** opens a form: date, local start time, IANA time zone (such as `Asia/Kolkata`) and an optional subject from the server's exam subjects. Nothing is suggested, and there is no free text.
2. If something doesn't fit, the reply says what and **Fix it** reopens the form with everything still filled in. A city such as `london` gives a menu of full names. A time the clocks skip is refused, and one that happens twice asks which.
3. The preview shows the centre's local time, the same moment as a Discord timestamp and when the DMs will come: 1 day before, 1 hour before or both.
4. **Turn on reminder** saves it. Nothing is saved before that.

- Choosing one in the list lets the member **Change**, **Pause**, **Resume** or **Cancel** it. Cancelling deletes it at once.
- Up to 20 per member, at most a year ahead. Deleted a day after the exam.
- Only by DM. If one doesn't get through, nothing is posted anywhere else and the list says so.
- Every step says that the member entered the time and that the centre comes first.
- Members who lose access to the command get no more DMs from it.

See [Exam reminders](systems.md#25-exam-reminders).

### `/resource`

| | |
|---|---|
| **File** | `commands/study/resource.js` |
| **Description** | Find study links, released past papers and mark schemes |
| **Discord permissions** | None |
| **Role access** | Public by default. Everyone sees the reply, unless the dashboard makes it private |
| **Dependencies** | `utils/resourceFinder.js`, `utils/resourceSearch.js`, `packages/shared/src/cambridgePapers.js`, `utils/resourceStats.js`, `systems/study.js` (menus and buttons) |

**Off by default.** Turn on **Resource finder** under **Settings → Study tools**. Covers Cambridge Chemistry 9701, Physics 9702 and Economics 9708.

- **`query`** (required, autocomplete) — a course, topic, syllabus topic number or paper.
- **`board`** (optional) — only Cambridge has links. Edexcel International and Edexcel UK are listed separately. The other boards get an honest "not covered" with a link to the website, also when a suggestion was picked first.
- **`level`** (optional) — AS Level or A Level only (A2).

| Example | Result |
|---|---|
| `/resource query:9702 2.1` | The lesson on equations of motion and up to two alternatives. `2.1` never matches `2.10` or `12.1` |
| `/resource query:9702 2.1 practice` | Says there is no checked practice for the topic, then shows its notes |
| `/resource query:P1` | Asks which course, then which paper |
| `/resource query:9702/21 mj24 ms` | The mark scheme for component 21, May/June 2024, with the matching question paper |
| `/resource query:9702/21 mj22 ms` | No checked link, so the paper and mark scheme on Best Exam Help, as in [`/past-paper`](#past-paper). If that has none either, **Browse archive** |
| `/resource query:9709/12 mj23` | Another Cambridge subject: also from Best Exam Help |
| `/resource query:9702 kinematics` | The topic page, with a [reviewed community answer](systems.md#22-community-answers) on the topic next to it if one is published |
| `/resource query:physics wph11 june 2023 ms` | Says only Cambridge is covered. Pearson codes (`WPH11`, `9PH0`), OCR codes (`H556`) and "International A Level" are never read as Cambridge |
| `/resource query:9708 paper 2` | Asks for the variant, series and year, and lists the papers that fit |

- Paper requests can also be written `9702_s22_qp_21`, `9702/42/O/N/23` or `march 2024 9702/12`. The reply repeats how the request was read.
- **Helpful** and **Still stuck** add one to a monthly total. **Still stuck** points to `/helper`, or opens its form if the course has a [help queue](systems.md#21-help-queue) channel. It posts nothing.
- A course's links are hidden while its subject is restricted or can't be confirmed, including in menus and cards that are already open. If that hides every suggestion, the list says so.

See [Resource finder](systems.md#19-resource-finder) for where links come from and how to withdraw one.

---

### `/past-paper`

| | |
|---|---|
| **File** | `commands/study/past-paper.js` |
| **Description** | Get a Cambridge past paper and its mark scheme |
| **Discord permissions** | None |
| **Role access** | Public by default. Everyone sees the reply, unless the dashboard makes it private |
| **Dependencies** | `utils/pastPapers.js`, `packages/shared/src/bestExamHelp.js`, `systems/study.js` (menu) |

Uses the **Resource finder** switch under **Settings → Study tools**. Covers 20 A Level, 35 IGCSE and 18 IGCSE (9-1) subjects from 2010 on. The files are on [Best Exam Help](https://bestexamhelp.com), and every card says so.

- **`subject`** (required, autocomplete) — a name or code. A plain name such as `physics` is the A Level.
- **`year`** and **`series`** (required) — February/March, May/June or October/November.
- **`paper`** (optional) — `21` for one paper, `2` to choose from its variants. Left out, a menu lists every paper of that series.

The card has buttons for the question paper, the mark scheme, the insert if there is one, and the page with all files. A series that isn't over gets no link. A subject's papers are hidden while it's restricted or can't be confirmed, and IGCSE papers follow the A Level subject of the same name.

See [Past papers](systems.md#19b-past-papers).

## Task

Task commands are channel-scoped — they only work in `GRAPHIC_CHANNEL`, `DEV_CHANNEL`, or `WRITER_CHANNEL`.

### `/add-task`

| | |
|---|---|
| **File** | `commands/task/addtask.js` |
| **Description** | Create a new task |
| **Discord permissions** | `PinMessages` |
| **Role access** | admin, gfxHead |

### `/claim`

| | |
|---|---|
| **File** | `commands/task/claim.js` |
| **Description** | Claim a task |
| **Discord permissions** | None |
| **Role access** | admin, gfxHead, designer, trialDesigner |

### `/edit-task`

| | |
|---|---|
| **File** | `commands/task/edit-task.js` |
| **Description** | Edit an existing task (mods only) |
| **Discord permissions** | `PinMessages` |
| **Role access** | admin, gfxHead |

### `/finished-tsk`

| | |
|---|---|
| **File** | `commands/task/finished-tsk.js` |
| **Description** | Mark your claimed task as finished |
| **Discord permissions** | None |
| **Role access** | admin, gfxHead, designer, trialDesigner |

### `/mark-tsk-done`

| | |
|---|---|
| **File** | `commands/task/mark-tsk-done.js` |
| **Description** | Mark task complete and select designer's work |
| **Discord permissions** | `PinMessages` |
| **Role access** | admin, gfxHead |

### `/my-progress`

| | |
|---|---|
| **File** | `commands/task/my-progress.js` |
| **Description** | View your task progress and certificate eligibility |
| **Discord permissions** | None |
| **Role access** | admin, gfxHead, designer, trialDesigner |

### `/mytasks`

| | |
|---|---|
| **File** | `commands/task/mytasks.js` |
| **Description** | View your claimed, finished, and unclaimed tasks |
| **Discord permissions** | None |
| **Role access** | admin, gfxHead, designer, trialDesigner |

### `/tasks`

| | |
|---|---|
| **File** | `commands/task/tasks.js` |
| **Description** | View available tasks or task details |
| **Discord permissions** | None |
| **Role access** | admin, gfxHead |

---

## Utility

### `/avatar`

| | |
|---|---|
| **File** | `commands/utility/avatar.js` |
| **Description** | Get the avatar URL of a user (or your own) |
| **Discord permissions** | None |
| **Role access** | Public |

### `/privacy`

| | |
|---|---|
| **File** | `commands/utility/privacy.js` |
| **Description** | View or change what the bot stores about you. All replies are ephemeral |
| **Subcommands** | `status`, `message-content <on\|off>`, `delete-my-data` |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | `UserPrivacy` model, `utils/contentOptOut.js`, `utils/deleteUserData.js`; links to `https://ralevel.com/legal/ralevel-bot/privacy-policy` |

- **`status`** — shows the opt-out setting and what the bot stores about the member: XP and message count (including pending XP in Redis), reputation, rep-grant records, poll votes, their privacy preferences and what is kept about message counts per XP update, glossary definitions, exam reminders, help questions and suggested answers. It explains how private reports are stored in the same words for everyone, and never says whether this member has sent one, because `/privacy` replies can be made public in the dashboard.
- **`message-content`** — `off` opts the member out: the bot stops reading the member's message text for reputation thank-you detection and sticky line counting (see [Systems](systems.md#4-reputation-system)). It does not apply to modmail / moderator DM relays (the member or staff is explicitly sending that message through the bot) or moderation tools such as `/purge` filters. XP counting never reads message text. `on` turns reading back on.
- **`delete-my-data`** — Confirm / Cancel buttons scoped to the member, expiring after 60 seconds. On confirm, deletes the member's `User` document (XP, message count), `Reputation` document, `RepGrant` records they gave or received, `PollVote` documents (and legacy votes embedded on `Poll`), `XpFlushGrant` ledger rows, records of help questions they asked (and their ID on ones they helped with; while a thread is locked for an exam, only their ID goes and the record follows when it's unlocked), their ID and name in glossary definitions and suggestions (`Definition`, `DefinitionRequest`; the text stays, and so do the names of reviewers), answers they suggested that were never approved (and their ID on approved ones, whose text stays), their exam reminders, their ID in every private report (`ReportCase`) and pending XP in Redis (`HDEL` from `xp:pending:<guildId>`, `xp:boosters:<guildId>` and any orphaned `xp:draining*` hashes). Removes rank and reputation tier roles when those features are on. Keeps the `UserPrivacy` preference. The report cases themselves stay, with the same count. Does **not** delete moderation records (including reports about the member's own messages), modmail tickets, confessions, certificates, XP bans or rep bans. Members are pointed to modmail for those.
  - Once per 24 hours per member (`UserPrivacy.dataDeletedAt`)
  - Takes the XP flush lock while deleting. If a flush is running, nothing is deleted and the member is asked to retry in a minute
  - Logs one line to the console: user ID and counts of what was deleted, no content. It doesn't mention reports, since that would show who had sent one. It deliberately skips `logModAction`, which would write a `ModLog` entry into the member's moderation history

---

## Web

### `/website`

| | |
|---|---|
| **File** | `commands/web/website.js` |
| **Description** | Get the link to the r/Alevel website |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | Links to `https://ralevel.com/` |

### `/privacy-policy`

| | |
|---|---|
| **File** | `commands/web/privacy-policy.js` |
| **Description** | Get the r/alevel Bot Privacy Policy |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | Links to `https://ralevel.com/legal/ralevel-bot/privacy-policy` |

### `/terms-of-service`

| | |
|---|---|
| **File** | `commands/web/terms-of-service.js` |
| **Description** | Get the r/alevel Bot Terms of Service |
| **Discord permissions** | None |
| **Role access** | Public |
| **Dependencies** | Links to `https://ralevel.com/legal/ralevel-bot/terms-of-service` |

---

## XP

### `/xp-admin`

| | |
|---|---|
| **File** | `commands/xp/xp-admin.js` (routes to the files below) |
| **Discord permissions** | `Administrator` |
| **Role access** | Set per subcommand; all default to admin |
| **Dependencies** | `utils/xp.js` |

| Subcommand | File | Description |
|---|---|---|
| `/xp-admin add` | `add-xp.js` | Add XP to a user |
| `/xp-admin set` | `set-xp.js` | Set a user's XP to an exact amount |
| `/xp-admin subtract` | `subtract-xp.js` | Subtract XP from a user |
| `/xp-admin set-msg-count` | `set-msg-count.js` | Set a user's message count to an exact amount |

---

## Related docs

- [Adding Commands](adding-commands.md) — how to create new commands
- [Systems](systems.md) — non-command interaction handlers (certificates, confessions, polls)
- [Environment Variables](environment-variables.md) — role and channel IDs
