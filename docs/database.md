# Database

This document covers all MongoDB collections and Redis keys used by the r/alevel bot, plus how data flows between them.

---

## Overview

| Store | Client | Purpose |
|-------|--------|---------|
| **MongoDB** | Mongoose (`database.js`) | All durable data — users, rep, polls, mod logs, etc. |
| **Redis** | ioredis (`redis.js`) | Hot-path message counters and daily finalize locks only |

MongoDB connection: `MONGO_URI` env var.

Redis connection: `REDIS_URL` env var (required at startup).

---

## MongoDB

### Connection and seeding

```javascript
// database.js
await mongoose.connect(process.env.MONGO_URI);
await seedCounters(); // pollId, confessionId, taskId
console.log("✅ MongoDB Connected");
```

On connect, atomic ID counters are seeded from the max existing record in each collection. This prevents ID collisions after restarts.

| Counter name | Seeded from |
|-------------|-------------|
| `pollId` | Max `pollId` in `Poll` collection |
| `confessionId` | Max `confessionId` in `Confession` collection |
| `taskId` | Max numeric part of `taskId` in `Task` collection (e.g. `TSK-42` → 42) |
| `definitionId` | Max `definitionId` in `Definition` collection |
| `definitionRequestId` | Max `requestId` in `DefinitionRequest` collection |

Counter documents live in the `counters` collection:

```javascript
{ _id: "pollId", seq: 15 }
```

New IDs are generated via `utils/getNextSequenceId.js`, `utils/getNextPollId.js`, `utils/getNextConfessionId.js`.

---

## Collections (38 models)

### `users` — User

**Model:** `models/User.js`

Tracks message activity and XP per Discord user.

| Field | Type | Description |
|-------|------|-------------|
| `_id` | String | Discord user ID |
| `guild_id` | String | Discord server ID (indexed) |
| `total_messages` | Number | Lifetime message count (default 0) |
| `xp` | Number | Total XP (default 0) |
| `appliedFlushIds` | String[] | Recent flushIds already applied (capped, idempotency) |
| `createdAt` / `updatedAt` | Date | Auto timestamps |

**Indexes:** `{ guild_id: 1 }`, `{ xp: -1 }`

**Written by:** `utils/xpFlush.js` (90s bulkWrite from Redis via grant ledger)

**Read by:** Rank system, XP-related commands

---

### `xpflushgrants` — XpFlushGrant

**Model:** `models/xpFlushGrant.js`

Idempotent ledger of each XP flush batch per user.

| Field | Type | Description |
|-------|------|-------------|
| `guildId` | String | Discord server ID |
| `flushId` | String | Unique flush batch id |
| `userId` | String | Discord user ID |
| `messages` | Number | Messages in this flush |
| `xp` | Number | XP granted in this flush |
| `dateIst` | String | IST date `YYYY-MM-DD` (audit) |
| `applied` | Boolean | Whether User apply completed |
| `createdAt` | Date | Auto timestamp; TTL index deletes the document after 90 days (`XP_GRANT_RETENTION_DAYS`) |

**Indexes:** unique `{ guildId: 1, flushId: 1, userId: 1 }`, `{ createdAt: 1 }` TTL. Built when the bot or dashboard first connects.

**Written by:** `utils/xpFlush.js`

**Deleted by:** TTL after 90 days; `/privacy delete-my-data`

---

### `reputations` — Reputation

**Model:** `models/reputation.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Discord user ID (unique, indexed) |
| `rep` | Number | Reputation points (default 0) |
| `createdAt` / `updatedAt` | Date | Auto timestamps |

**Indexes:** `{ userId: 1 }` unique, `{ rep: -1 }`

**Written by:** `systems/reputation.js` (automatic via atomic `$inc` / `bulkWrite`), rep commands (`/rep-admin add`, `/rep-admin set`, `/rep-admin subtract`)

**Read by:** Rep commands, `/leaderboard`

---

### `repbans` — RepBan

**Model:** `models/repban.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Banned user ID (unique, indexed) |
| `reason` | String | Ban reason |
| `createdAt` / `updatedAt` | Date | Auto timestamps |

**Written by:** `/rep-ban`, `/rep-unban`

**Read by:** `systems/reputation.js` (checks before awarding rep)

---

### `repgrants` — RepGrant

**Model:** `models/repGrant.js`

One document per reputation award tied to a message: a thank-you reply, a "yw" reply, or the **Give Rep** context menu. Used only to stop the same member awarding the same message twice. No message content.

| Field | Type | Description |
|-------|------|-------------|
| `messageId` | String | Message the rep was given for |
| `giverId` | String | Member who gave the rep |
| `receiverId` | String | Member who received it |
| `createdAt` | Date | Award time; TTL index deletes the document after 30 days (`REP_GRANT_TTL_SEC`) |

**Indexes:** `{ messageId: 1, giverId: 1 }` unique, `{ giverId: 1 }`, `{ receiverId: 1 }`, `{ createdAt: 1 }` TTL

**Written by:** `utils/repAwards.js` (`claimRepGrant`, inserted before the rep `$inc`; a duplicate-key error means "already given")

**Deleted by:** TTL after 30 days; `/privacy delete-my-data` removes grants the member gave or received

---

### `stickies` — Sticky

**Model:** `models/sticky.js`

| Field | Type | Description |
|-------|------|-------------|
| `guildId` | String | Server ID (indexed) |
| `channelId` | String | Channel ID (unique — one sticky per channel) |
| `content` | String | Sticky message text (Markdown) |
| `lineThreshold` | Number | Messages before repost (default 8) |
| `lastMessageId` | String | Bot's current sticky message ID |
| `enabled` | Boolean | Active flag (default true) |

**Written by:** Sticky slash commands, `systems/sticky.js` (lastMessageId flush)

**Read by:** `systems/sticky.js` (cache on ready)

---

### `stickylogs` — StickyLog

**Model:** `models/stickyLog.js`

Audit trail for sticky moderation actions.

| Field | Type | Description |
|-------|------|-------------|
| `guildId` | String | Server ID |
| `channelId` | String | Channel ID |
| `moderatorId` | String | Who performed the action |
| `moderatorTag` | String | Moderator username |
| `action` | String | `ADD`, `EDIT`, `REMOVE`, or `RESEND` |
| `content` | String | Sticky content at time of action |
| `lineThreshold` | Number | Threshold at time of action |

**Written by:** `utils/logStickyAction.js` (called from sticky commands)

---

### `polls` — Poll

**Model:** `models/poll.js`

| Field | Type | Description |
|-------|------|-------------|
| `pollId` | Number | Sequential poll ID (unique, indexed) |
| `guildId` | String | Server ID |
| `channelId` | String | Channel where poll is posted |
| `messageId` | String | Discord message ID of poll embed |
| `question` | String | Poll question |
| `options` | Array | `[{ id, label }]` |
| `allowedRoleIds` | Array | Roles that can vote |
| `choiceType` | String | `single` or `multiple` |
| `status` | String | `active` or `closed` |
| `deadline` | Date | Auto-close time (nullable) |
| `createdBy` | String | Creator user ID |
| `votes` | Array | Legacy embedded votes (new votes in PollVote) |

**Indexes:** `{ status: 1, deadline: 1 }`

**Written by:** `/poll` command, `systems/polls.js` (close)

---

### `pollvotes` — PollVote

**Model:** `models/pollVote.js`

| Field | Type | Description |
|-------|------|-------------|
| `pollId` | Number | Reference to poll |
| `userId` | String | Voter user ID |
| `optionIds` | Array | Selected option IDs |
| `updatedAt` | Date | Last vote time |

**Index:** `{ pollId: 1, userId: 1 }` unique compound

**Written by:** `utils/applyPollVote.js` (via poll button interactions)

---

### `confessions` — Confession

**Model:** `models/confession.js`

| Field | Type | Description |
|-------|------|-------------|
| `confessionId` | Number | Sequential ID (unique, indexed) |
| `content` | String | Confession text |
| `attachment` | String | Optional attachment URL |
| `allowReply` | Boolean | Whether replies are allowed |
| `status` | String | `PENDING`, `APPROVED`, or `REJECTED` |
| `authorId` | String | Submitter (stored but not shown publicly) |
| `modActionBy` | String | Moderator who approved/rejected |
| `rejectionReason` | String | Reason if rejected |
| `threadId` | String | Discord thread for replies |
| `postedMessageId` | String | Message ID in vent channel |
| `reviewedAt` | Date | When mod action was taken |

**Written by:** `/confess`, `systems/confessions.js`

---

### `confessionbans` — ConfessionBan

**Model:** `models/confessionBan.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Banned user (unique) |
| `bannedBy` | String | Moderator who banned |
| `reason` | String | Ban reason |
| `bannedAt` | Date | When banned |

---

### `modmailbans` — ModmailBan

**Model:** `models/modmailBan.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Banned user (unique) |
| `bannedBy` | String | Staff member who banned |
| `reason` | String | Required reason shown to the user and in `/list-modmail-ban` |
| `createdAt` / `updatedAt` | Date | Timestamps |

**Written by:** `/ban-user-modmail`, `/unban-user-modmail`

---

### `moddms` — ModDm

**Model:** `models/modDm.js`

One document per user; the forum post is reused whenever a conversation is reopened.

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Member being DMed (unique — at most one open conversation per user) |
| `guildId` | String | Guild the conversation belongs to |
| `threadId` | String | The user's post in the `modDm` forum (null until the first `/dm`) |
| `status` | String | `OPEN` / `CLOSED` |
| `session` | Number | Incremented on every open; stale **End conversation** buttons from older sessions are ignored |
| `openedBy` / `openedAt` | String / Date | Mod who last opened it, and when |
| `closedBy` / `closedAt` / `closeReason` | String / Date / String | Mod ID, the user's own ID, or `system` (e.g. DMs closed, post deleted) |
| `introMessageId` | String | The intro DM, so its buttons can be trimmed on close |
| `optedOutAt` | Date | Set when the user chose **Don't DM me again**; `/dm` is refused while set |
| `createdAt` / `updatedAt` | Date | Timestamps |

Reply mapping reuses `modmailmessagelinks` (deleted on close, like modmail).

**Written by:** `/dm`, `/close-dm`, `systems/modDm.js` (user buttons, auto-close)

---

### `certificateapplications` — CertificateApplication

**Model:** `models/certificate.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Applicant Discord ID |
| `userTag` | String | Applicant username |
| `type` | String | Certificate type requested |
| `status` | String | `pending` → `approved` → `details submitted` → `completed and delivered` (or `rejected` / `forfeited`) |
| `reason` | String | Application / rejection / forfeit reason |
| `moderatorId` | String | Approving/rejecting/forfeiting mod |
| `legalName` | String | Name for certificate |
| `email` | String | Delivery email |
| `certLink` | String | Link to delivered certificate |
| `certId` | String | Certificate ID |
| `rep` | Number | Applicant rep at time of application |
| `joinedAt` | Date | Applicant join date |
| `createdAt` / `resolvedAt` / `deliveredAt` | Date | Workflow timestamps |
| `forfeitAt` | Date | Scheduled forfeit deadline (UTC); null when not scheduled |
| `forfeitReason` / `forfeitAction` | String | Warning reason and optional ask-to-do message |
| `forfeitScheduledAt` | Date | When the forfeit was scheduled |
| `forfeitModeratorId` | String | Who scheduled the forfeit |
| `forfeitDays` | Number | Grace period in days used when scheduling |

**Written by:** `systems/certificates.js`, `systems/certForfeitSweeper.js`, certificate commands

---

### `qotdrotations` — QotdRotation

**Model:** `models/qotdRotation.js`

| Field | Type | Description |
|-------|------|-------------|
| `guildId` | String | Server ID (unique) |
| `modOrder` | Array | `[{ id, tag }]` rotation list |
| `currentIndex` | Number | Current mod in rotation |
| `lastReminderDate` | String | `YYYY-MM-DD` IST — prevents duplicate daily sends |
| `enabled` | Boolean | Whether rotation is active |

**Written by:** `systems/qotd.js`, `/qotd-status` command

---

### `counters` — Counter

**Model:** `models/counter.js`

| Field | Type | Description |
|-------|------|-------------|
| `_id` | String | Counter name (`pollId`, `confessionId`, `taskId`) |
| `seq` | Number | Current sequence value |

**Used by:** `utils/getNextSequenceId.js` for atomic ID generation

---

### `modlogs` — ModLog

**Model:** `models/modlog.js`

Broad audit log for all moderation actions.

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Target user (indexed) |
| `moderatorId` | String | Acting moderator |
| `action` | String | Action type: `warn`, `verbal-warn`, `ban`, `role-add`, etc. |
| `reason` | String | Action reason |
| `actionId` | String | Unique action UUID |
| `targetTag` | String | Target username |
| `channelId` | String | Related channel |
| `metadata` | Object | Extra info. `verbal-warn` stores `{ rule }` here (e.g. `"1.1 — Paper Sharing"` or `"None"`) |
| `timestamp` | Date | When action occurred (indexed) |

**Indexes:** `{ userId: 1, timestamp: -1 }`, `{ moderatorId: 1, timestamp: -1 }`

**Written by:** `utils/logModAction.js` (called from moderation commands)

---

### `warnings` — Warning

**Model:** `models/warning.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Warned user (indexed) |
| `userTag` | String | Username at time of warn |
| `moderatorId` | String | Moderator who warned |
| `reason` | String | Warning reason |
| `actionId` | String | Unique ID (unique) |
| `active` | Boolean | Whether warning is active (default true) |
| `delReason` | String | Reason if deleted |
| `timestamp` | Date | When warned |
| `expiresAt` | Date | When the warning expires (`null` = never). Set from `moderation.points.expiryDays.warn` at creation. Expired warnings stay `active` but are shown as expired |

**Written by:** `/warn`, deleted by `/delete-warning`, `/clear-warnings`

---

### `verbalwarnings` — VerbalWarning

**Model:** `models/verbalWarning.js`

Verbal warnings are DMed to the user and kept for history. They are separate from `warnings`: they add no moderation points and never expire.

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Warned user (indexed) |
| `userTag` | String | Username at time of warning |
| `moderatorId` / `moderatorTag` | String | Moderator who warned |
| `reason` | String | Warning reason |
| `ruleId` | String | Regulation cited, e.g. `1.1` (`null` if none) |
| `ruleTitle` | String | That rule's title at the time of the warning |
| `actionId` | String | Unique ID (unique) |
| `active` | Boolean | Whether the verbal warning is active (default true) |
| `delReason` | String | Reason if deleted or cleared |
| `timestamp` | Date | When warned (indexed) |

**Written by:** `/verbal-warn`, read by `/verbal-warnings` and `/my-verbal-warnings`, deleted by `/delete-verbal-warning` and `/clear-verbal-warnings`

---

### `modpoints` — ModPoint

**Model:** `models/modPoint.js`

One entry per point award. A user's total is the sum of entries that are `active` and not expired (`expiresAt` is `null` or in the future). `expiresAt` is set when the entry is created, from the per-source `moderation.points.expiryDays` setting, so changing that setting only affects new entries. On startup the bot backfills `expiresAt` on older warnings and entries that don't have it (`backfillExpiry` in `utils/modPoints.js`).

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | User who received the points (indexed) |
| `userTag` | String | Username at the time |
| `points` | Number | Points awarded |
| `source` | String | `warn`, `timeout`, `kick`, `softban` or `manual` |
| `sourceActionId` | String | `actionId` of the warning / mod log entry that awarded them |
| `moderatorId` / `moderatorTag` | String | Moderator who issued the infraction |
| `reason` | String | Infraction reason |
| `active` | Boolean | `false` once voided (default true) |
| `voidReason` / `voidedBy` / `voidedAt` | String / String / Date | Why, who and when the entry was voided |
| `expiresAt` | Date | When the points stop counting (`null` = never) |
| `createdAt` / `updatedAt` | Date | Timestamps |

**Written by:** `/warn`, `/timeout`, `/kick`, `/softban`, `/points add`. Voided by `/delete-warning`, `/clear-warnings`, `/untimeout`, `/unban`, `/points remove`, `/points reset` and the dashboard **Point ledger**. Settings live in GuildConfig `moderation.points`.

---

### `notes` — Note

**Model:** `models/note.js`

Staff notes on users (separate from warnings).

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Target user (indexed) |
| `authorId` | String | Staff who wrote the note |
| `content` | String | Note text |
| `actionId` | String | Unique ID |
| `timestamp` | Date | When created |

**Written by:** `/note`, read by `/get-notes`, deleted by `/delete-note` and the web dashboard (`/moderation/notes`)

---

### `kicks` — Kick

**Model:** `models/kick.js`

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Kicked user |
| `moderatorId` | String | Moderator |
| `reason` | String | Kick reason |
| `actionId` | String | Unique ID |
| `targetTag` | String | Username |
| `timestamp` | Date | When kicked |

**Written by:** `/kick` command

---

### `tasks` — Task

**Model:** `models/task.js`

| Field | Type | Description |
|-------|------|-------------|
| `taskId` | String | e.g. `TSK-42` (unique) |
| `title` | String | Task title |
| `description` | String | Task description |
| `team` | String | `graphic`, `dev`, or `writer` |
| `createdBy` | String | Creator user ID |
| `assignedTo` | Array | User IDs who claimed |
| `finishedBy` | Array | User IDs who finished |
| `finishedLinks` | Array | Submission links |
| `selected` | Array | Selected winners (graphic/writer) |
| `status` | String | `open`, `claimed`, or `completed` |
| `resolution` | String | Graphic: resolution requirement |
| `fileFormat` | String | Graphic: file format |
| `fileNameFormat` | String | Graphic: naming convention |
| `notes` | String | Extra notes |
| `wordLimit` | String | Writer: word limit |
| `deadline` | String | Deadline text |
| `createdAt` | Date | Creation time |

**Indexes:** `{ team: 1 }`, `{ team: 1, assignedTo: 1 }`, `{ team: 1, finishedBy: 1 }`, `{ team: 1, selected: 1 }` — compound indexes support `/my-progress` count queries without loading full task documents.

**Written by:** Task commands (`/add-task`, `/claim`, etc.)

**Read by:** `/my-progress` (count-only queries), task display utility (`utils/taskDisplay.js`)

---

### `taskdisplays` — TaskDisplay

**Model:** `models/taskDisplay.js`

| Field | Type | Description |
|-------|------|-------------|
| `team` | String | `graphic`, `dev`, or `writer` (unique) |
| `channelId` | String | Discord channel ID for the team's task board |
| `displayMessageId` | String | Cached embed message ID for the live task list |

**Written by:** `utils/taskDisplay.js` on each board update

**Read by:** `utils/taskDisplay.js` — avoids scanning channel history on every update; falls back to a 50-message scan only when the ID is missing or the message was deleted

---

### `helperroles` — HelperRole

**Model:** `models/helperRole.js`

| Field | Type | Description |
|-------|------|-------------|
| `channelId` | String | Channel ID (unique) |
| `roleId` | String | Helper role to ping |

**Written by:** `/sethelper` and dashboard **Operations → Helpers**, read by `/helper` and the help queue

---

### `definitions` — Definition

**Model:** `models/definition.js`

Live (approved) glossary entries. Pending changes are in `definitionrequests`.

| Field | Type | Description |
|-------|------|-------------|
| `definitionId` | Number | Sequential ID (unique) |
| `subjectId` | String | `GuildConfig.definitions.subjects[].id` |
| `boardId` | String | `GuildConfig.definitions.boards[].id`, `""` = every board |
| `term` | String | Display term |
| `termKey` | String | Normalised term (lowercase, single spaces), set automatically |
| `definition` | String | Definition text (max 1000) |
| `chapter` / `topic` | String | Optional, free text |
| `authorId` / `authorTag` | String | Credited author. Empty once they used `/privacy delete-my-data` |
| `contributors` | Array | `{ userId, userTag, at }` for applied improvements (never the author) |
| `revision` | Number | Bumped on every content change; used to detect stale edit suggestions |
| `views` | Number | `/define` lookups, used to rank suggestions |
| `extras` | Object | Optional reviewed extras: `example`, `confusedTerm`, `confusedNote`, `resourceId`, `forRevision`, `reviewedBy` (dashboard email), `reviewedAt`. Shown only while `forRevision` equals `revision` |
| `lastEditedById` / `lastEditedAt` | String / Date | Last content change |
| `createdAt` / `updatedAt` | Date | Timestamps |

**Indexes:** `{ subjectId: 1, boardId: 1, termKey: 1 }` (unique), `{ termKey: 1 }`, `{ views: -1 }`, `{ authorId: 1 }`

**Written by:** `/definition add`, `/definition edit`, `/definition delete`, `systems/definitions.js`, dashboard **Operations → Definitions**

---

### `resourcestats` — ResourceStat

**Model:** `models/resourceStat.js`

Monthly `/resource` totals. Holds no member IDs, search text or links, so `/privacy` has nothing to export or delete here.

| Field | Type | Description |
|-------|------|-------------|
| `guildId` | String | Discord server |
| `month` | String | UTC month, `2026-12` |
| `course` | String | Syllabus code, or `other` when the search named no covered course |
| `searches` | Number | `/resource` uses |
| `clarified` | Number | Answered by asking for a course or paper details |
| `noMatch` | Number | No exact match |
| `helpful` / `stillStuck` | Number | Button presses, one per card |

**Indexes:** `{ guildId: 1, month: -1, course: 1 }` (unique)

**Written by:** `utils/resourceStats.js`. **Read by:** dashboard **Settings → Study tools**

---

### `definitionrequests` — DefinitionRequest

**Model:** `models/definitionRequest.js`

| Field | Type | Description |
|-------|------|-------------|
| `requestId` | Number | Sequential ID (unique) |
| `type` | String | `create`, `edit` or `delete` |
| `status` | String | `pending`, `approved` or `rejected` |
| `definitionId` | Number | Target definition (edit/delete), or the created one once a `create` is approved |
| `baseRevision` | Number | Definition revision an edit was written against |
| `subjectId` / `boardId` | String | Scope of the definition |
| `termKey` | String | Normalised proposed term (create), for duplicate checks |
| `proposed` | Object | `{ term, definition, chapter, topic }` requested (create/edit); replaced by the reviewer's version after **Edit & approve** |
| `original` | Object | Snapshot of the definition when requested (edit/delete) |
| `note` | String | What changed (edit) or why to remove it (delete) |
| `requesterId` / `requesterTag` | String | Who asked. Empty once they used `/privacy delete-my-data` |
| `reviewerId` / `reviewerTag` / `reviewedAt` | String / Date | Who decided and when |
| `rejectReason` | String | Optional reason sent to the requester |
| `reviewerEdited` | Boolean | Approved via **Edit & approve** |
| `reviewChannelId` / `reviewMessageId` | String | Review message in Discord |

**Indexes:** `{ requesterId: 1, status: 1 }`, `{ status: 1, createdAt: -1 }`, `{ definitionId: 1 }`

---

### `reportcases` — ReportCase

**Model:** `models/reportCase.js`

One private report case per server and message. Holds no message text, attachments or usernames of members. See [Private reports](systems.md#20-private-reports).

| Field | Type | Description |
|-------|------|-------------|
| `guildId` / `channelId` / `messageId` | String | The reported message; its link is built from these |
| `authorId` | String | Who wrote the message |
| `reporters` | Array | `{ userId, category, at }`, one per member. **Private:** left out of queries by default (`select: false`) and never sent to the dashboard |
| `reportCount` / `categoryCounts` | Number / Object | Kept apart from `reporters`, so they survive `/privacy delete-my-data` |
| `status` | String | `open`, `claimed`, `escalated`, `dismissed` or `resolved` |
| `assignee` | Object | `{ id, email, name }` of the dashboard user, or `null` |
| `escalatedAt` / `closedAt` | Date | `null` until it happens |
| `expiresAt` | Date | 90 days after closing; `null` while open |
| `history` | Array | `{ action, by, reason, at }` for each staff action, and `reopen` without a person |
| `revision` | Number | Goes up with each status change; a save for an older one is refused |
| `notice` | Object | `{ kind, at }` still to be posted in the staff channel, or `null` |
| `createdAt` | Date | First report |

**Indexes:** `{ guildId: 1, messageId: 1 }` unique, `{ guildId: 1, status: 1, createdAt: 1 }`, `{ "reporters.userId": 1 }`, `{ expiresAt: 1 }` TTL. Built when the bot or dashboard first connects.

**Written by:** `reportCases.js` (**Report privately**, dashboard **Moderation → Reports**, `systems/reportNotices.js`), `utils/deleteUserData.js`

**Deleted by:** TTL 90 days after closing; `/privacy delete-my-data` removes only the member's `reporters` entries

---

### `helpquestions` — HelpQuestion

**Model:** `models/helpQuestion.js`

One question from `/helper` in a help queue channel. Holds none of what the student wrote. See [Help queue](systems.md#21-help-queue).

| Field | Type | Description |
|-------|------|-------------|
| `questionNo` | Number | Short ID, shown as `Q12`; from the `helpQuestionNo` counter |
| `previewId` | String | The private preview it was confirmed from |
| `guildId` / `channelId` / `threadId` / `cardId` | String | Where it is in Discord |
| `subjectId` | String | Exam subject ID |
| `askerId` | String | The student. Empty if they deleted their data while the thread was locked |
| `status` | String | `posting`, `open`, `solved` or `closed` |
| `createdAt` / `waitingSince` | Date | When it was asked, and when it last joined the queue |
| `assigneeId` / `claimExpiresAt` | String / Date | The helper who took it, and their deadline (`null` once they replied) |
| `needsDetail` | Boolean | Waiting for the student |
| `firstReplyAt` | Date | First message from someone else |
| `solvedReplyId` | String | The reply the student chose |
| `closeReason` / `closedById` | String | `duplicate`, `spam`, `withdrawn` or `gone` (thread deleted), and who closed it |
| `expiresAt` | Date | 30 days after it was solved or closed; `null` while open or while `threadLocked` |
| `threadLocked` | Boolean | The bot locked the thread for a restriction |
| `expiresAfterLock` | Date | `expiresAt` of a finished question, put aside while `threadLocked` |
| `unansweredCounted` / `solvedCounted` | Boolean | Already in the totals |
| `revision` | Number | Goes up with each change; a save for an older one is refused |

**Indexes:** `{ questionNo: 1 }` unique, `{ previewId: 1 }` unique, `{ askerId: 1, status: 1 }`, `{ guildId: 1, status: 1, waitingSince: 1 }`, `{ threadId: 1 }`, `{ expiresAt: 1 }` TTL. Built when the bot or dashboard first connects.

**Written by:** `packages/db/src/helpQuestions.js` only

**Deleted by:** TTL 30 days after it was solved or closed; `/privacy delete-my-data`. Never while `threadLocked`: then it goes once the thread is unlocked

---

### `helpstats` — HelpStat

**Model:** `models/helpStat.js`

Monthly help queue totals. Holds no question or member IDs, so `/privacy` has nothing to delete here.

| Field | Type | Description |
|-------|------|-------------|
| `guildId` / `month` / `subjectId` | String | Server, UTC month the question was asked, exam subject ID |
| `asked` / `invalid` | Number | Questions posted, and those staff closed as duplicate or spam |
| `replied` / `replyMinutes` | Number | Questions with a first reply, and the total wait for it |
| `unanswered` | Number | No reply after 24 hours |
| `solved` | Number | Marked solved by the student |
| `pings` | Number | Helper role pings |

**Indexes:** `{ guildId: 1, month: -1, subjectId: 1 }` (unique)

**Written by:** `packages/db/src/helpQuestions.js`. **Read by:** dashboard **Operations → Helpers**. A failed count is logged and skipped.

---

### `communityanswers` — CommunityAnswer

**Model:** `models/communityAnswer.js`

One answer suggested by a helper, with its review history. Every word was written for the entry: nothing comes from a thread, ticket or Reddit post. See [Community answers](systems.md#22-community-answers).

| Field | Type | Description |
|-------|------|-------------|
| `answerNo` | Number | Short ID, shown as `A12`; from the `communityAnswerNo` counter |
| `guildId` | String | Discord server |
| `previewId` | String | The private preview it was sent from |
| `title` / `explanation` / `misconception` / `source` | String | The text, up to 90, 1500, 500 and 300 characters |
| `topicId` / `years` | String | Approved topic (`9702-2`) and the syllabus's exam years (`2025–2027`) |
| `reviewBy` | String | `YYYY-MM-DD` (UTC), the last day it is shown. At most 12 months ahead |
| `origin` / `redditUrl` | String | `question` or `reddit`. A help question isn't named. A Reddit link is kept without the post's title |
| `nominatorId` | String | The helper's Discord ID. Reviewers never see it. Empty once they deleted their data |
| `editorIds` | [String] | Dashboard users who changed the text since it was last approved. They can't approve it |
| `everApproved` | Boolean | Someone else has approved a version |
| `status` | String | `review`, `changes`, `approved`, `published`, `rejected` or `withdrawn` |
| `url` / `publishedAt` | String / Date | The page on ralevel.com and when it was last confirmed |
| `history` | [Object] | What happened, who did it on the dashboard, why and when |
| `expiresAt` | Date | 90 days after it was rejected or withdrawn; otherwise `null` |
| `revision` | Number | Goes up with each change; a save for an older one is refused |

**Indexes:** `{ answerNo: 1 }` unique, `{ previewId: 1 }` unique, `{ guildId: 1, status: 1, updatedAt: 1 }`, `{ nominatorId: 1, updatedAt: -1 }`, `{ expiresAt: 1 }` TTL. Built when the bot or dashboard first connects.

**Written by:** `packages/db/src/communityAnswers.js` only

**Deleted by:** TTL 90 days after it was rejected or withdrawn; `/privacy delete-my-data` if it was never approved

---

### `topicgaps` — TopicGap

**Model:** `models/topicGap.js`

Monthly totals of what students couldn't find. Holds no member IDs, searches, questions or links, so `/privacy` has nothing to delete here.

| Field | Type | Description |
|-------|------|-------------|
| `guildId` / `month` | String | Server and UTC month |
| `topicId` | String | Approved topic, or `other` |
| `searches` | Number | `/resource` searches without an exact match |
| `stillStuck` | Number | **Still stuck** pressed on a `/resource` card |
| `questions` | Number | Questions posted through the help queue |

**Indexes:** `{ guildId: 1, month: -1, topicId: 1 }` (unique)

**Written by:** `utils/topicGaps.js`, only while Community answers is on. **Read by:** dashboard **Operations → Community answers**. A failed count is logged and skipped.

---

### `examreminders` — ExamReminder

**Model:** `models/examReminder.js`

One exam a member entered with `/study reminders`. See [Exam reminders](systems.md#25-exam-reminders).

| Field | Type | Description |
|-------|------|-------------|
| `_id` | String | Random, 12 hex characters |
| `guildId` / `userId` | String | Server and owner. Every change a member makes matches both |
| `slot` | Number | 1 to 20. With its unique index this is the limit per member |
| `startsAt` / `timeZone` | Date / String | The start they entered, and the zone they entered it in |
| `subjectId` | String | Exam subject ID. Empty when they left it out |
| `alerts` | [String] | `day`, `hour` or both |
| `paused` | Boolean | Paused by the member |
| `revision` | Number | Goes up with each change by the member; a save for an older one is refused |
| `nextAlert` / `nextAt` | String / Date | The next DM; `null` when there are none left |
| `claimToken` / `claimedAt` / `attemptedAt` | String / Date | Which sweep has it, since when, and when Discord was asked |
| `lastResult` | String | `sent`, `closed`, `failed`, `unsure`, `skipped` or empty |
| `expiresAt` | Date | One day after `startsAt` |

**Indexes:** `{ userId: 1, guildId: 1, slot: 1 }` unique, `{ userId: 1, guildId: 1, startsAt: 1 }` unique, `{ guildId: 1, nextAt: 1 }`, `{ expiresAt: 1 }` TTL. Built when the bot or dashboard first connects. The collection is new, so there is nothing to index yet.

**Written by:** `packages/db/src/examReminders.js` only

**Deleted by:** the member cancelling it, at once; TTL one day after the exam; leaving the server (or the first check after it, if the bot didn't see them leave); `/privacy delete-my-data`

---

### `dashboardaccesses` — DashboardAccess

**Model:** `models/dashboardAccess.js`

People who can use the dashboard, managed in **Settings → Access**.

| Field | Type | Description |
|-------|------|-------------|
| `email` | String | Sign-in email, lowercase (unique) |
| `name` | String | Label, also shown on report cases they handle |
| `canReviewReports` | Boolean | May see private reports (default `false`; older entries without it count as `false`) |
| `canReviewAnswers` | Boolean | May review community answers (default `false`, also for older entries) |
| `discordUserId` | String | Set by another answer reviewer, so nobody approves their own suggestion. Empty by default |
| `createdAt` / `updatedAt` | Date | Auto timestamps |

**Indexes:** `{ email: 1 }` unique, `{ discordUserId: 1 }` unique for entries that have one. The second is built when the dashboard or bot next connects; older entries are not affected.

---

### `manuallocks` — ManualLock

**Model:** `models/manualLock.js`

One document per channel locked with `/lock`, so the end of an exam lock doesn't open it. Who locked it and why are in `modlogs`.

| Field | Type | Description |
|-------|------|-------------|
| `_id` | String | Channel ID |
| `guildId` | String | Guild |
| `createdAt` / `updatedAt` | Date | Auto timestamps |

**Written by:** `/lock` and `/unlock` (`utils/manualLocks.js`). Read by `systems/examLockSystem.js`

---

### `channeldirectories` — ChannelDirectory

**Model:** `models/channelDirectory.js`

One document per guild: the live channel list, so the dashboard can pick real channels (the GuildConfig `channels` registry only holds named keys).

| Field | Type | Description |
|-------|------|-------------|
| `guildId` | String | Guild (unique) |
| `channels` | Array | `{ id, name, type, parentId, position }`. `type` is `text`, `announcement`, `forum`, `media`, `voice`, `stage` or `category`; `parentId` is the category (or `null`); `position` is Discord's raw position. Threads are not listed |
| `createdAt` / `updatedAt` | Date | Timestamps; `updatedAt` = last time the list changed or the bot started |

**Indexes:** `{ guildId: 1 }` (unique)

**Written by:** `systems/channelDirectory.js` only. Read by `GET /api/discord/channels` (dashboard **Settings → Exam subjects**)

---

### `userprivacies` — UserPrivacy

**Model:** `models/userPrivacy.js`

One document per member who has used `/privacy message-content` or `/privacy delete-my-data`.

| Field | Type | Description |
|-------|------|-------------|
| `userId` | String | Discord user ID (unique) |
| `contentOptOut` | Boolean | `true` = the bot doesn't read this member's message text for reputation or sticky counting (default `false`) |
| `dataDeletedAt` | Date | Last `/privacy delete-my-data` run, used for the 24-hour cooldown (default `null`) |
| `createdAt` / `updatedAt` | Date | Auto timestamps |

**Indexes:** `{ userId: 1 }` unique, `{ contentOptOut: 1 }`

**Written by:** `/privacy` (`utils/contentOptOut.js`, `utils/deleteUserData.js`). Not removed by `delete-my-data`, so the opt-out survives a data deletion.

**Read by:** bot startup (`loadContentOptOuts` loads every opted-out ID into memory), `/privacy status`

---

## Redis keys

Redis is used **only** for high-frequency message counting and XP flush locking. No general-purpose caching.

### Current key patterns

| Key pattern | Type | Written by | Read by | TTL |
|-------------|------|------------|---------|-----|
| `xp:pending:{guildId}` | Hash | `messageTracker` (pipelined `HINCRBY` + `EXPIRE`) | `xpFlush` | 7d sliding TTL; renamed on flush |
| `xp:boosters:{guildId}` | Hash | `messageTracker` (pipelined `HSET` + `EXPIRE`) | `xpFlush` | 7d sliding TTL; renamed on flush |
| `xp:draining:{guildId}:{flushId}` | Hash | `xpFlush` (`RENAME` from pending) | `xpFlush` | Deleted after apply |
| `xp:draining-boosters:{guildId}:{flushId}` | Hash | `xpFlush` (`RENAME` from boosters) | `xpFlush` | Deleted after apply |
| `xp:flush:lock:{guildId}` | String | `xpFlush` (`SET NX EX`) | `xpFlush` | 120s |

**Hash fields:**

- `xp:pending:{guildId}` → `{ userId: messageCount }`
- `xp:boosters:{guildId}` → `{ userId: "true" | "false" }`

### Lock behavior

```javascript
// Acquire lock (120s TTL while flushing)
await redis.set(lockKey, "1", "EX", 120, "NX");

// Atomic drain so new messages create a fresh pending hash
await redis.rename(pendingKey, drainingKey);

// Delete draining keys after ledger + User apply
await redis.del(drainingKey, drainingBoostersKey);
```

---

## Data flow

### Message tracking → XP

```mermaid
flowchart LR
    MSG[User sends message] --> MT[messageTracker]
    MT --> Pipe["Redis pipeline: HINCRBY + HSET + EXPIRE"]
    Pipe --> R1["xp:pending:guild"]
    Pipe --> R2["xp:boosters:guild"]

    SCHED[Every 90s] --> FIN[xpFlush]
    FIN --> R1
    FIN --> LEDGER["MongoDB: XpFlushGrant"]
    FIN --> MONGO["MongoDB: users xp + total_messages"]
    FIN --> RANK[rankSystem]
    RANK --> ROLES[Discord rank roles]
    FIN --> DEL[Delete draining keys]
```

### Reputation (immediate, no Redis)

```mermaid
flowchart LR
    MSG[Thank-you message] --> REP[reputation system]
    MENU[Give Rep context menu] --> CHECK
    REP --> CHECK{RepBan?}
    CHECK -->|No| GRANT{"RepGrant insert (per-message awards; skipped for thank @mentions)"}
    GRANT -->|New| MONGO["MongoDB: atomic rep $inc or bulkWrite"]
    MONGO --> TIER[Assign tier role if threshold crossed]
```

### Poll votes

```mermaid
flowchart LR
    BTN[Vote button click] --> APPLY[applyPollVote]
    APPLY --> PV["MongoDB: pollvotes upsert"]
    APPLY --> EDIT[Edit Discord poll embed]
```

---

## Manual operations

### Flush Redis to MongoDB (without XP/ranks)

```bash
node utils/flushRedisToMongo.js
```

One-shot flush of today's message counts. Does not update XP or assign rank roles. Useful for debugging.

### Inspect Redis keys

```bash
redis-cli
KEYS messages:*
HGETALL messages:1430847370807083132:2026-06-20
GET processed:1430847370807083132:2026-06-19
```

### Inspect MongoDB

Use MongoDB Atlas UI or `mongosh`:

```javascript
db.users.find().sort({ xp: -1 }).limit(10)
db.reputations.find().sort({ rep: -1 }).limit(10)
db.counters.find()
```

Verify schema indexes with:

```bash
npm run verify:database-indexes
```

---

## Related docs

- [Systems](systems.md) — how each system reads/writes data
- [Architecture](architecture.md) — data flow overview
- [Environment Variables](environment-variables.md) — `MONGO_URI`, `REDIS_URL`
- [Troubleshooting](troubleshooting.md) — database connection issues
