# Systems

This document describes every background system in the r/alevel bot — what it does, which files are involved, how it works internally, and what it depends on.

All systems are initialized from `index.js`. There is no separate `events/` or `jobs/` folder.

---

## System overview

| System | File(s) | Trigger | Storage |
|--------|---------|---------|---------|
| Command loader | `systems/commands.js` | `InteractionCreate` (slash) | In-memory Collection |
| Message router | `systems/messageRouter.js` | `MessageCreate` | — |
| Message tracker | `systems/messageTracker.js` | Called by router | Redis |
| Reputation | `systems/reputation.js` | Called by router | MongoDB |
| Sticky | `systems/sticky.js` | Called by router + `ready` | MongoDB + cache |
| XP flush | `systems/xpFlushSystem.js`, `utils/xpFlush.js` | 90s interval | Redis → MongoDB |
| Rank system | `systems/rankSystem.js` | Called by XP flush | Discord roles |
| QOTD | `systems/qotd.js`, `utils/qotdHelpers.js` | 5 min interval | MongoDB + cache |
| Polls | `systems/polls.js`, `utils/applyPollVote.js`, `utils/pollSweeper.js` | Buttons + adaptive sweeper | MongoDB |
| Welcome | `systems/welcome.js` | `guildMemberAdd` | Canvas image |
| Certificates | `systems/certificates.js` | Buttons/modals | MongoDB |
| Cert reminders | `systems/certReminders.js` | 5 min interval | MongoDB |
| Cert forfeit sweeper | `systems/certForfeitSweeper.js` | 5 min interval | MongoDB |
| Confessions | `systems/confessions.js` | Buttons/modals | MongoDB |
| Modmail | `systems/modmail.js` | Called by router + `/close-ticket` / blacklist commands | MongoDB |
| Moderator DMs | `systems/modDm.js` | Called by router + `/dm` / `/close-dm` + buttons | MongoDB |
| Definitions | `systems/definitions.js`, `utils/definitions.js`, `utils/definitionActions.js` | `/define` family + buttons/modals | MongoDB |
| Resource finder | `systems/study.js`, `utils/resourceFinder.js`, `utils/resourceSearch.js`, `packages/shared/src/cambridgePapers.js` | `/resource` + menus/buttons | Checked-in catalogue, MongoDB totals |
| Past papers | `systems/study.js`, `utils/pastPapers.js`, `packages/shared/src/bestExamHelp.js` | `/past-paper` + menu | In-memory cache, bestexamhelp.com |
| Private reports | `systems/reports.js`, `systems/reportNotices.js`, `utils/privateReports.js`, `packages/db/src/reportCases.js` | **Report privately** + menus/buttons, 20s interval, dashboard | MongoDB |
| Help queue | `systems/helpQueue.js`, `utils/help*.js`, `packages/db/src/helpQuestions.js` | `/helper`, **Mark solved**, buttons/forms, called by router, 60s interval | MongoDB |
| Community answers | `systems/communityAnswers.js`, `utils/answer*.js`, `utils/publishedAnswers.js`, `utils/topicGaps.js`, `packages/db/src/communityAnswers.js` | **Reviewed answers** in the help queue, `/resource`, dashboard | MongoDB |
| Results guide | `systems/study.js`, `utils/resultsGuide.js`, `packages/shared/src/officialLinks.js`, `resultsSubjects.js`, `cambridgeThresholds.js` | `/study grade-thresholds` + menus | Checked-in links |
| Timetable finder | `systems/study.js`, `utils/timetableFinder.js`, `packages/shared/src/officialLinks.js` | `/study exam-timetable` + menus/buttons | Checked-in links |
| Exam reminders | `systems/examReminders.js`, `utils/reminder*.js`, `packages/db/src/examReminders.js` | `/study reminders` + form/menus/buttons, 30s interval, member leave | MongoDB |
| Channel directory | `systems/channelDirectory.js` | `ready` + channel create/update/delete (debounced 5s) | MongoDB |

---

## Background job schedule

| Job | Interval | Condition | Handler |
|-----|----------|-----------|---------|
| XP flush | 90s + 10s on startup | Redis lock absent; resumes orphan drains | `xpFlushSystem.js` |
| QOTD reminder | 5 min + 10s on startup | ≥ `qotdHourIst` IST, not sent today | `qotd.js` |
| Cert delivery reminders | 5 min + 15s on startup | ≥ `certificatesHourIst` IST, not sent today; skips forfeited / forfeit-scheduled | `certReminders.js` |
| Cert forfeit sweeper | 5 min + 20s on startup | ≥ `certificatesForfeitHourIst` IST, not run today; `forfeitAt <= now` | `certForfeitSweeper.js` |
| Poll deadline sweeper | Adaptive (5 min idle cap) + 10s on startup | `deadline <= now` | `utils/pollSweeper.js` |
| Report notices | 20s | A staff channel is set; case changed in the last hour | `reportNotices.js` |
| Help queue sweep | 60s | Always; does only what the database says is due | `utils/helpSweeps.js` |
| Exam reminders | 30s | The feature is on; `nextAt <= now` | `utils/reminderDelivery.js` |
| Reminders of members who left | 30s, 5 members at a time | From startup, then an hour after everyone was checked; also with the feature off | `utils/reminderLeavers.js` |
| Sticky `lastMessageId` flush | Debounced 5s | After sticky repost | `sticky.js` |
| Sticky shutdown flush | `SIGINT` / `SIGTERM` | Process exit | `sticky.js` |

No cron library is used — all timing is `setInterval` / `setTimeout` with manual IST checks.

---

## 1. Command loader

**File:** `systems/commands.js`

**Purpose:** Recursively loads all slash commands from `commands/` and routes `InteractionCreate` events with permission and hierarchy checks.

**Discord events:** `interactionCreate` (slash commands, autocomplete and context menu commands such as **Give Rep**, **Report privately** and **Mark solved**)

**Internal flow:**

1. Scan every subdirectory of `commands/`
2. Require each `.js` file; if it exports `data` + `execute`, add to `client.commands`
3. On a slash command or context menu command (both keyed by `data.name`, e.g. `Give Rep`):
   - Check `permissions.config.js` for allowed roles
   - Run role hierarchy checks for moderation commands
   - Call `command.execute(interaction)` with error handling

**Hierarchy commands** (target user checked against moderator's highest role):

```javascript
const HIERARCHY_TARGET_OPTIONS = {
  warn: "user", kick: "user", ban: "user", softban: "user",
  timeout: "user", untimeout: "user", "clear-warnings": "user",
  setnickname: "user", "add-role": "user", "remove-role": "user",
  purge: "target",
};
```

**Dependencies:** `permissions.config.js`, `utils/checkRoleHierarchy.js`, `utils/checkRoleAssignment.js`

---

## 2. Message router

**File:** `systems/messageRouter.js`

**Purpose:** Single `MessageCreate` listener that fans out to tracker, sticky, and reputation handlers in parallel. Also routes DMs and forum-thread messages to modmail and moderator DMs.

**Discord events:** `MessageCreate`

**Internal flow:**

```javascript
client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  if (!message.guild) {
    // An open moderator DM wins, so the user never sees the support menu mid-conversation.
    if (await handleModDmUserMessage?.(message)) return;
    await handleModmailDm?.(message);
    return;
  }
  if (await handleModmailStaffReply?.(message)) return;
  if (await handleModDmStaffReply?.(message)) return;

  // guild fan-out: tracker / sticky / reputation
});
```

**Reputation gating:** Skips reputation in channels/categories listed in `DISABLED_CHANNELS` / `DISABLED_CATEGORIES` env vars (or the matching guild config fields). Legacy `STAFF_CHANNEL_IDS` values are merged into `DISABLED_CHANNELS` on new configs.

**Dependencies:** Handlers injected from `index.js` — `messageTracker`, `sticky`, `reputation`, `modmail`, `modDm`

**Verification:** `npm run verify:message-router`

---

## 3. Message tracker

**File:** `systems/messageTracker.js`

**Purpose:** Increment per-user pending message counts in Redis on every guild message.

**Trigger:** Called by message router (not a direct Discord listener)

**Internal flow:**

```javascript
const countKey = `xp:pending:${guildId}`;       // Hash: userId → count
const boosterKey = `xp:boosters:${guildId}`;    // Hash: userId → "true"/"false"

pipeline.hincrby(countKey, userId, 1);
pipeline.hset(boosterKey, userId, isBooster ? "true" : "false");
pipeline.expire(countKey, PENDING_KEY_TTL_SEC);   // 7d sliding TTL
pipeline.expire(boosterKey, PENDING_KEY_TTL_SEC);
```

- Booster detection: checks configured booster role / `BOOSTER_ROLE_ID` on message author's roles
- Four Redis commands per message via a single pipeline (`HINCRBY`, `HSET`, `EXPIRE` × 2) — one network round trip
- Key TTL: 7 days (refreshed on each message); keys are renamed away during XP flush

**Dependencies:** `redis.js`, `utils/xpKeys.js`, `BOOSTER_ROLE_ID`

**Downstream:** Data consumed by `utils/xpFlush.js` every 90 seconds

**Verification:** `npm run verify:message-tracker`

---

## 4. Reputation system

**File:** `systems/reputation.js`

**Purpose:** Automatically award reputation when users say thank-you or you're-welcome in replies or mentions. The **Give Rep** message context menu (`commands/reputation/give-rep.js`) is the interaction alternative and shares the award logic in `utils/repAwards.js`.

**Trigger:** Called by message router (returns `handleReputationMessage`, not a direct listener)

**Award paths:**

1. User replies to someone with a thank phrase → recipient gets +1 rep
2. User says thanks and @mentions users → each mentioned user gets +1 rep
3. User replies "yw"/"welcome"/"np" to a thank → the "yw" author gets +1 rep (the member they replied to counts as the giver)
4. **Give Rep** context menu on a message → the message's author gets +1 rep (see [Commands](commands.md#give-rep-message-context-menu))

**Tier roles** (assigned when rep crosses threshold):

| Rep | Role env var |
|-----|-------------|
| 10+ | `ROLE_BEGINNER_ROLE_ID` |
| 50+ | `INTERMEDIATE_ROLE_ID` |
| 100+ | `ADVANCED_ROLE_ID` |
| 500+ | `EXPERT_ROLE_ID` |
| 1000+ | `GIGACHAD_ROLE_ID` |

On tier-up, removes old tier roles and announces in channel.

**Internal details:**

- Checks `RepBan` collection — banned users cannot receive rep
- Paths 1, 3 and 4 go through `awardMessageRep` in `utils/repAwards.js`: no self-rep, no rep to bots, `RepBan` check, then a `RepGrant` insert keyed by `(messageId, giverId)` (unique index), so each member can award a given message only once whether by "thanks" reply or Give Rep. The key is the replied-to message for path 1, the "yw" message for path 3 and the target message for path 4. Records expire after 30 days (TTL index); Give Rep refuses older messages so expiry can't reopen an award. Path 2 (thank @mentions) has no single message and isn't recorded
- Automatic rep awards use atomic MongoDB `$inc` (no read-modify-save); mention-based thanks batch ban checks and increments via `bulkWrite`, then send one combined confirmation message
- Tier role sync uses the rep total from the award step (no second DB read)
- Keeps a bounded in-memory `processedMessageIds` cache (10k entries, FIFO eviction) to prevent double-processing
- Uses `utils/assignRepRole.js` for manual rep commands
- **Message-content opt-out:** messages from members who ran `/privacy message-content off` are skipped before the content is read (no thank/welcome detection, no reply fetch). Those members can still *receive* rep from other people's thank-yous, and can give and receive rep with Give Rep, which never reads message text. The opt-out IDs are held in an in-memory `Set` (`utils/contentOptOut.js`), loaded at startup from `UserPrivacy` and updated by the command, so there's no DB query per message

**Verification:** `npm run verify:reputation`

**Dependencies:** MongoDB (`Reputation`, `RepBan`, `RepGrant`), tier role env vars, optional channel/category blocklist

---

## 5. Sticky system

**File:** `systems/sticky.js`

**Purpose:** Repost a configured message at the bottom of a channel after N new messages (default 8 lines).

**Discord events:** `ready` (load cache), `MessageCreate` (via router), `SIGINT`/`SIGTERM` (flush)

**Internal flow:**

1. On `ready`: load all enabled stickies from MongoDB into `client.stickies` Map
2. On each message: increment per-channel line counter in memory
3. When counter ≥ `lineThreshold`: delete old sticky bot message, repost content, reset counter
4. Queue `lastMessageId` write to MongoDB (debounced 5 seconds)

**Message-content opt-out:** a message from a member with `/privacy message-content off` counts as 1 line without reading its content (same in-memory `Set` as the reputation system).

**Cache structure:**

```javascript
client.stickies = Map<channelId, { content, lineThreshold, lastMessageId, enabled }>
```

**Exports for slash commands:** `upsertStickyCache`, `removeStickyCache`

**Dependencies:** MongoDB (`Sticky`, `StickyLog` via commands), `utils/logStickyAction.js`

---

## 6. XP flush system

**Files:** `systems/xpFlushSystem.js`, `utils/xpFlush.js`, `utils/xpKeys.js`

**Purpose:** Every 90 seconds, drain pending Redis message counts into MongoDB via an idempotent grant ledger, update XP, and assign rank roles (with level-up announcements).

**Schedule:** `setInterval` every 90s; also resumes orphan drains and runs once ~10s after startup.

**Internal flow:**

```mermaid
flowchart TD
    A[Every 90s] --> B{Acquire flush lock NX?}
    B -->|No| SKIP[Skip]
    B -->|Yes| C[RENAME pending to draining flushId]
    C --> D[Insert XpFlushGrant rows]
    D --> E["User bulkWrite $inc if flushId not in appliedFlushIds"]
    E --> F[handleRanks announce]
    F --> G[DEL draining keys + release lock]
    H[Startup] --> I[Scan xp:draining orphans]
    I --> D
```

**XP formula:**

```
xpGained = isBooster ? messageCount * boosterMultiplier : messageCount
```

**Idempotency:** `XpFlushGrant` unique on `{ guildId, flushId, userId }`; User updates use `appliedFlushIds: { $nin: [flushId] }` so retries cannot double-count.

**Lock key:** `xp:flush:lock:{guildId}` (TTL 120s)

**Dependencies:** `redis.js`, `GUILD_ID`, MongoDB (`User`, `XpFlushGrant`, `XpBan`), `systems/rankSystem.js`

**Verification:** `npm run verify:xp-flush`

**Manual flush:** `utils/flushRedisToMongo.js` — one-shot call to the same idempotent `flushPendingXp` helper

---

## 7. Rank system

**File:** `systems/rankSystem.js`

**Purpose:** Assign XP-based rank roles after XP flush. Not bootstrapped directly in `index.js` — called from `utils/xpFlush.js` (and admin XP commands via `utils/xp.js`).

**Rank thresholds** (hardcoded role IDs in `RANKS` array):

| XP | Level |
|----|-------|
| 0 | Level 1 |
| 20 | Level 2 |
| 100 | Level 3 |
| 250 | Level 4 |
| 500 | Level 5 |
| 1000 | Level 6 |
| 2500 | Level 7 |
| 5000 | Level 8 |
| 10000 | Level 9 |
| 15000 | Level 10 |
| 20000 | Level 11 |
| 30000 | Level 12 |
| 50000 | Level 13 |
| 75000 | Level 14 |
| 100000 | Level 15 |

**Internal flow:**

1. Compare each user's new XP vs previous XP
2. If rank tier changed: remove all rank roles, add new one
3. Announce in `LEVELUP_CHANNEL_ID` (batched, concurrency 5)

**Dependencies:** `LEVELUP_CHANNEL_ID`, Discord role IDs in `RANKS` array

**Verification:** `npm run verify:rank`

---

## 8. QOTD (Question of the Day)

**Files:** `systems/qotd.js`, `utils/qotdHelpers.js`

**Purpose:** Send a daily reminder at 6 AM IST to the assigned moderator to post the Question of the Day.

**Schedule:** Checks every 5 minutes after `ready`.

**Internal flow:**

1. Short-circuit if IST hour &lt; `qotdHourIst` (no MongoDB query before cutoff)
2. Load active `QotdRotation` from in-memory cache (30 min TTL) or MongoDB on cache miss
3. If reminder not sent today (`lastReminderDate`), render `GuildConfig.qotd.reminderTemplate` (placeholders `{currentMention}`, `{nextMention}`, `{date}`, etc.) and send to the `qotdReminder` channel
4. Skip without advancing rotation if the rendered body is empty or over Discord’s 2000-character limit
5. Advance `currentIndex`, save to MongoDB, refresh cache

**Dependencies:** `qotdReminder` channel, MongoDB (`QotdRotation`, `GuildConfig.qotd.reminderTemplate`)

**Diagnostics:** `/qotd-status` uses `getQotdDiagnostics()` with `bypassCache: true` for live MongoDB state

**Verification:** `npm run verify:qotd`

---

## 9. Poll system

**Files:** `systems/polls.js`, `utils/pollSweeper.js`, `utils/applyPollVote.js`, `utils/getPollVotes.js`, `utils/pollDisplay.js`

**Purpose:** Handle poll vote buttons and automatically close expired polls.

**Discord events:** `InteractionCreate` (buttons: `poll_vote:*`, `poll_results:*`)

**Internal flow — voting:**

1. User clicks vote button → `applyPollVote` upserts `PollVote` document
2. Edit poll message embed with updated counts

**Internal flow — sweeper:**

```javascript
// Adaptive setTimeout chain (no fixed setInterval)
// Idle cap: 5 minutes when no active deadlines
// After each sweep: schedule next run at min(msUntilNearestDeadline, 5 min)
sweepExpiredPolls → close expired polls in parallel (concurrency 5)
// Lazy close on vote/view; wakePollSweeper() on /poll create with deadline
```

**Dependencies:** MongoDB (`Poll`, `PollVote`), `utils/canViewPollBreakdown.js`

**Verification:** `npm run verify:poll-votes`, `npm run verify:poll-sweeper`

---

## 10. Welcome system

**File:** `systems/welcome.js`

**Purpose:** Send a welcome embed with a custom canvas image when a member joins.

**Discord events:** `guildMemberAdd`

**Internal flow:**

1. Fetch member avatar URL
2. Composite avatar onto cached `assets/welcome.png` background using `@napi-rs/canvas` (background loaded once at first join, then reused)
3. Send embed with image to `WELCOME_CHANNEL`

**Dependencies:** `WELCOME_CHANNEL`, `@napi-rs/canvas`, `assets/welcome.png`

**Verification:** `npm run verify:welcome`

---

## 11. Certificate system

**File:** `systems/certificates.js`

**Purpose:** Handle the full certificate application workflow via buttons and modals.

**Discord events:** `InteractionCreate` (buttons, modals)

**Workflow:**

1. User clicks Apply button in `APPLICATION_CHANNEL`. If the button has `certificates.panel.buttons[].requiredRoleKeys` (editable at `/settings/certificates`), the user must hold **all** those roles or is told which are missing. Empty = no requirement (Helper defaults to `srHelper`).
2. Creates `CertificateApplication` in MongoDB (status: `pending`)
3. Posts review embed to `REVIEW_CHANNEL` with Approve/Reject buttons
4. Admin approves → status `approved`, DMs applicant (or `CERT_UPDATES_CHANNEL` fallback)
5. Admin records details via `/submit-cert-details` → status `details submitted`
6. Admin marks delivered via `/mark-cert-delivered` → status `completed and delivered`
7. Or admin schedules forfeit via `/mark-cert-finish` → after N days at `certificatesForfeitHourIst`, status becomes `forfeited` (auto-cancelled if the app progresses or via `/cancel-cert-forfeit`)

**Related systems:**
- `systems/certReminders.js` — daily IST reminders for undelivered apps (skips forfeited / forfeit-scheduled)
- `systems/certForfeitSweeper.js` — daily IST job that executes due forfeits

**Dependencies:** `APPLICATION_CHANNEL`, `REVIEW_CHANNEL`, `CERT_UPDATES_CHANNEL`, MongoDB (`CertificateApplication`, `CertRotation`), GuildConfig `schedules.certificatesHourIst` / `certificatesForfeitHourIst`

**Related commands:** See [Commands — Certificates](commands.md#certificates)

---

## 12. Confession system

**File:** `systems/confessions.js`

**Purpose:** Anonymous confession submission with mod approval workflow.

**Discord events:** `InteractionCreate` (modals, approve/reject buttons)

**Workflow:**

1. User runs `/confess` → modal for content
2. Creates `Confession` document (status: `PENDING`)
3. Posts to `MOD_ACTION_CHANNEL` with Approve/Reject buttons
4. Mod approves → posts to `VENT_CHANNEL`, creates thread for replies
5. Mod rejects → DMs user with reason

**Dependencies:** `MOD_ACTION_CHANNEL`, `VENT_CHANNEL`, MongoDB (`Confession`, `ConfessionBan`)

**Known bug:** The approve handler references undefined `replyText` / `attachment` variables — the approve path may be broken. Fix before relying on it in production.

---

## 13. Modmail

**File:** `systems/modmail.js`

**Purpose:** Intake + relay between user DMs and permanent staff forum posts. Forum channels and dropdown categories come from guild config (`modmail`), with `MOD_MAIL_CHANNEL_ID` / `ADMIN_MOD_MAIL_CHANNEL_ID` as env fallbacks. Categories can be toggled to the admin forum. Staff identity is hidden in the user DM only. Closed posts are archived (kept as a log), never deleted.

**Discord events:** Handled via `messageRouter` (`MessageCreate`) and `InteractionCreate` (select menu + modal); close via slash `/close-ticket`; blacklist via `/ban-user-modmail`, `/unban-user-modmail`, `/list-modmail-ban`

**Dashboard:** `/settings/modmail` — pick the normal and admin forum channels (from Channels registry) and edit support categories, including whether each category routes to admin modmail.

**Workflow:**

1. User DMs the bot with no open ticket → if they are on the modmail blacklist, they get a "Banned from Modmail" embed with the stored reason, a note to DM any server admin to request an unban, and no category dropdown. The ban is checked before the open-ticket lookup, so a banned user's DMs are never relayed (a stale open ticket is closed); otherwise GET SUPPORT with category dropdown (from guild config)
2. User picks a category → modal asks them to describe their problem (blacklist is checked again here and on modal submit)
3. On submit → create a new forum post in the normal modmail forum, or the admin forum if that category has **Route to admin modmail** enabled (opener embed with user + category, then description message), and DM the user a confirmation that quotes their explanation. Admin-routed tickets never fall back to the normal forum.
4. Further user DMs while the ticket is open relay into that post as embeds (one open ticket per user, in either forum)
5. Staff replies in the post relay anonymously to the user DM (label: Staff)
6. Messages starting with `.` stay staff-only (not relayed)
7. `/close-ticket` marks the ticket closed, DMs the user, and archives the post (works in both forums)
8. `/unban-user-modmail` removes the ban and DMs the user that they can use modmail again
9. `/ban-user-modmail` upserts a `ModmailBan` with a required reason, DMs the user, and auto-closes + archives any open ticket
10. After close, the next DM shows the support menu again (or the ban notice) and creates a **new** post only if they are not banned; the old post stays
11. While the user has an open moderator DM (see below), their DMs go to that conversation instead, and the support dropdown/modal refuses to open a ticket

**Dependencies:** Guild config `modmail` (or env `MOD_MAIL_CHANNEL_ID` / `ADMIN_MOD_MAIL_CHANNEL_ID`), optional booster role / `BOOSTER_ROLE_ID` (intake copy), MongoDB (`ModmailTicket`, `ModmailBan`), intents `DirectMessages` + partial `Channel`

**Related commands:** `/close-ticket`, `/ban-user-modmail`, `/unban-user-modmail`, `/list-modmail-ban`

---

## 13b. Moderator DMs

**File:** `systems/modDm.js`

**Purpose:** Lets mods start a private DM conversation with any member. Each user gets **one** forum post in the `modDm` forum, reused every time the conversation is reopened, so the full history stays in one place. Only the intro DM is an embed; the conversation itself is relayed both ways as **plain text**. Mods stay anonymous. Users can end the conversation or turn off moderator DMs at any time.

**Discord events:** Handled via `messageRouter` (`MessageCreate`) and `InteractionCreate` (buttons); open via `/dm`, close via `/close-dm` or the post's **Close conversation** button

**Dashboard:** Channels page — key `modDm` → the forum channel ID (env fallback `MOD_DM_CHANNEL_ID`). It must be a different forum from both modmail forums.

**Workflow:**

1. `/dm user [message]` refuses if the forum isn't configured, the target is a bot, the user turned off moderator DMs, a conversation is already open, or the user has an **open modmail ticket** (the reply links to it)
2. Otherwise it claims the conversation atomically, then reopens the user's existing post (or creates `dm-<username>`) and posts `🟢 Conversation opened by @mod`
3. The user gets an intro embed with **End conversation** and **Don't DM me again** buttons on the same message. If the DM fails (closed DMs / blocked bot), the claim is rolled back, a new post is deleted (a reused post gets a notice and is re-archived), and the mod is told
4. The optional `message` is sent as the first DM and echoed in the post
5. User DMs relay into the post; staff messages in the post relay to the user. Native replies map both ways (`ModmailMessageLink`). Mentions are always disabled, so `@everyone` from a user can never ping. Messages starting with `.` stay staff-only
6. If a staff message fails because the user's DMs are now closed (error 50007), the bot posts a warning in the post and closes + archives the conversation
7. `/close-dm [reason]` or the Close button closes the conversation, DMs the user (with reason and a **Don't DM me again** button), and archives the post. Staff messages sent in a closed post get a "not delivered" reply
8. **End conversation** closes it from the user side; stale buttons from an older conversation do nothing
9. **Don't DM me again** asks for confirmation, ends any open conversation, and sends a DM with an **Allow moderator DMs again** button. Opting out only affects `/dm`, not modmail or moderation notices (warn/ban/timeout DMs)

**Modmail interplay:** a user can't have both at once — `/dm` is refused during an open ticket, and ticket intake is refused during an open moderator DM. A user banned from modmail can still reply to a mod who DMs them.

**Dependencies:** Guild config channel `modDm` (or env `MOD_DM_CHANNEL_ID`), MongoDB (`ModDm`, `ModmailMessageLink`), modmail relay helpers, intents `DirectMessages` + partial `Channel`

**Related commands:** `/dm`, `/close-dm`

**Verification:** `npm run verify:mod-dm`

---

## 14. Moderation point system

**File:** `utils/modPoints.js` (auto-ban via `utils/banUser.js`, shared with `/ban`)

**Purpose:** Infractions give users points. Reaching the threshold **T** bans the user automatically, and every infraction that leaves them at **T − X** or more (but below T) adds a ban notice to their DM.

**Dashboard:** `/moderation/points` (settings, stored in GuildConfig `moderation.points`) and `/moderation/point-ledger` (entries + top users, void/restore). The whole system is off until **Enable the point system** is ticked.

**Settings:** threshold T, notice distance X, expiry days for each source (`warn` default 30, `timeout` / `kick` / `softban` / `manual` default 0 = never; stored on each entry as `expiresAt` when it is created, so changes only apply to new infractions), points per command (`warn`, `timeout`, `kick`, `softban`; 0 disables a command), auto-ban appealable + message-deletion window + reason template, ban notice template, and an optional points line added to infraction DMs. Placeholders are listed on the dashboard page (`MOD_POINTS_PLACEHOLDERS` in `@ralevel/shared`).

**Workflow (warn / timeout / kick / softban):**

1. `previewInfraction` works out the new total without writing anything
2. If the new total is below T: DM the user (with the points line and, in the notice zone, the ban notice), then run the action
3. If the new total reaches T: `enforceThreshold` bans the user first, using the ban DM templates from **Ban messages**. The ban replaces the infraction DM and the timeout / kick / softban. **If the ban fails, step 2 still happens**, and the moderator sees why the ban failed
4. After the action succeeds, record a `ModPoint` entry (a failed timeout / kick / softban records nothing)
5. An auto-ban is logged as `points-autoban` in the mod log, after the infraction, with the bot as moderator
6. The reply embed gets a **Points** field showing the new total and whether a notice or auto-ban happened

**Several moderators at once:** `withUserLock` runs these commands and `/points add` one at a time for each user, so every one works from the current total. If an earlier one already banned the user, the next moderator is told so and no second ban DM is sent. The queue is in memory, which relies on running one bot container.

**Failed bans** (`/ban` too): the bot checks its role and **Ban Members** permission before sending the ban DM, and deletes that DM if Discord still refuses the ban.

**Reversals:** `/delete-warning` and `/clear-warnings` void the points from those warnings, `/untimeout` voids the latest timeout entry, and `/unban` voids every entry for the user (they start again at 0). Voiding points never unbans anyone.

**Verification:** `npm run verify:mod-points`

---

## 15. Definitions

**Files:** `systems/definitions.js` (buttons/modals), `utils/definitions.js` (config, permissions, search, embeds), `utils/definitionActions.js` (writes, review requests, decisions)

**Purpose:** A subject glossary. `/define` looks terms up; `/definition add`, `/definition edit`, `/definition delete` and the **Suggest improvement** button change it, with a review queue for anyone without rights.

**Dashboard:** **Settings → Definitions** (GuildConfig `definitions` + `features.definitions`): subjects (name, stable ID, helper role keys, enabled), exam boards, review channel, optional log channel, approver roles, ping roles and the per-member pending cap. **Operations → Definitions** lists definitions (inline edit/delete) and the request history. Subjects/boards that still have definitions can't be removed — disable them instead (hidden from `/definition add`, still searchable).

**Who changes what directly:**

| Action | Approver | Subject helper | Everyone else |
|--------|----------|----------------|---------------|
| Add | Direct | Direct (own subjects) | Review |
| Edit / delete own definition | Direct | Direct | Review |
| Edit / delete someone else's | Direct | Review | Review |

Direct changes are logged to the log channel (or the review channel when unset) without a ping.

---

## 16. Channel directory

**File:** `systems/channelDirectory.js`

**Purpose:** Publishes the guild's channel list (`id`, `name`, `type`, `parentId`, `position`; threads left out) to the `channeldirectories` collection so the dashboard can offer real channel pickers. Today that is **Settings → Exam subjects**, which maps Cambridge syllabuses (GuildConfig `examLocking.subjects`) to the channels exam locking makes read-only.

**How it works:** Writes once on `ready`, then again 5 seconds after the last `channelCreate` / `channelUpdate` / `channelDelete` in `GUILD_ID`. A list identical to the last one written is skipped, and overlapping publishes are serialised. Failures are logged and retried on the next change.

**Dependencies:** `GUILD_ID` (disabled when unset), the `Guilds` intent's channel cache, MongoDB (`ChannelDirectory`)

**Review workflow:**

1. A `DefinitionRequest` (`create`, `edit` or `delete`) is created and posted to the review channel with the ping roles mentioned
2. Approvers press **Approve**, **Edit & approve** (pre-filled form; not for deletions) or **Reject** (optional reason)
3. The request is claimed atomically (`status: "pending"` filter), so two reviewers can't both act; if applying fails it goes back to pending
4. The review message is updated with the outcome and the requester is DMed (ignored if their DMs are closed)

**Credits:** the author is whoever the definition was created for (the requester for reviewed additions). When an edit is applied, the person who wrote it is added to `contributors` unless they are the author; `/define` shows both.

**Stale edits:** each definition has a `revision`. An edit suggestion records the revision it was based on; plain **Approve** refuses it if the definition changed since, and **Edit & approve** applies it anyway. Edits to deleted definitions are closed as rejected.

**Definition cards** (`utils/definitionCards.js`, off by default): the switch in **Settings → Study tools** that makes `/define` ask which meaning is wanted, show reviewed extras and follow [study restrictions](#17-study-restrictions). While it is off, `/define` and `/definition` work as before.

- Each definition subject is matched to an exam subject by ID, then by name. A subject with no match can't be confirmed, so its definitions are hidden. Study tools lists those subjects once the switch is on.
- Search, suggestions, chapter and topic suggestions, menus, **Suggest improvement**, its form and `/definition add | edit | delete` all check again. Approvers skip the check for changes, and the review buttons are never checked. `/define` itself follows restrictions for everyone because its reply can be public.
- To disable it, turn the switch off. Nothing stored changes.

**Reviewed examples** (`Definition.extras`, optional): a short example, one commonly confused term with how it differs, and a link from the `/resource` catalogue.

1. A reviewer who knows the subject opens **Operations → Definitions** and presses **Add** (or **Edit**) in the Example column
2. They check the text against the definition shown and the official syllabus, then press **Save as reviewed**. Their dashboard email and the date are recorded, and only shown on the dashboard
3. **Withdraw** removes the extras and leaves the definition alone

Extras belong to one `revision`. Any later edit, from Discord or the dashboard, hides them until a reviewer checks and saves them again. Saving fails if the definition changed while the form was open. The link only shows when **Resource finder** is on, the link hasn't been withdrawn and its course isn't restricted. No examples are included by default.

**Custom IDs:** `definition:pick:<userId>`, `definition:suggest:<definitionId>`, `definition:edit-modal:<definitionId>:<revision>`, `definition:{approve,review-edit,reject}:<requestId>`, `definition:{review-edit-modal,reject-modal}:<requestId>` — all state is in the ID and MongoDB, so buttons survive restarts.

**Seeding test data:** `pnpm --filter @ralevel/bot seed:definitions` (`--author=<user id>` to credit yourself, `--clear` to remove)

**Verification:** `npm run verify:definitions`

---

## 17. Study restrictions

**Files:** `utils/studyPolicy.js` (decision), `packages/db/src/studyConfig.js` (settings), `systems/study.js` (`/study status` menu)

**Purpose:** One read-only answer to "may this study feature show content for this subject right now?". It never writes lock records or changes channel permissions.

```javascript
const decision = await checkStudyAccess({
  feature: "status",           // STUDY_FEATURES id
  subject: "9702",             // subject ID, exact name or syllabus code of the *content*
  guild: interaction.guild,
});
if (!decision.allowed) return reply(decision.displayReason);
```

Call it again for every autocomplete, button, modal and delayed action. Pass the subject of the requested content, not of the current channel, so asking in another channel can't get round a restriction.

**Decision order** (`state` / internal `reason`):

| # | Check | Result |
|---|---|---|
| 1 | Feature switch is off | `disabled` / `feature_disabled` |
| 2 | Wrong guild, unknown or ambiguous subject, subject has no channels | `unavailable` / `wrong_guild`, `unknown_subject`, `no_channels` |
| 3 | An active paper covers one of the subject's channels | `restricted` / `exam_paper` |
| 4 | `@everyone` is denied Send Messages in one of its channels (manual `/lock`) | `restricted` / `channel_locked` |
| 5 | MongoDB failed or took over 2 seconds | `unavailable` / `read_failed` |
| 6 | Subject is disabled, or a mapped channel no longer exists | `unavailable` / `subject_disabled`, `channel_missing` |
| 7 | An active paper only covers channels that no subject lists | `unavailable` / `unmapped_paper` |
| 8 | Exam schedule isn't confirmed for today | `unavailable` / `schedule_unconfirmed` |
| 9 | Nothing found | `unrestricted` / `none` |

`displayReason` is safe for members. `reason` is for staff: when a subject becomes `unavailable` the bot logs `[study] Can't confirm status of "<subject>": <reason>` once per change.

**When a paper is active** (`ExamPaper.status`):

- `scheduled` — from `lockAt` until `unlockAt`, even if the lock sweeper is late
- `locked` — until the sweeper releases it, even past `unlockAt`
- `unlocked` before `unlockAt` — staff used **Force unlock**. This reopens the channel but other zones may still be sitting the paper, so it counts until `unlockAt`
- `cancelled` — never. Use **Cancel** in Operations → Exam locking when a window doesn't apply

**Limits to know about:**

- A paper has channel IDs but no subject, so it affects every subject mapped to one of its channels. Give subjects separate channels if they shouldn't restrict each other.
- `ExamPaper` doesn't link sittings of the same paper in different zones. Each window is judged alone, so a session's start and end times must run from the first zone's start to the last zone's end.
- The permanently read-only channels in `utils/permanentLocks.js` don't count as manual locks. Any other mapped channel where `@everyone` can't send always shows as restricted.
- `/lock` and exam locks share one `@everyone` overwrite. [`ManualLock`](database.md#manuallocks--manuallock) records `/lock`, so the end of an exam keeps it until `/unlock`, and `/unlock` never opens a channel an active paper covers. Channels locked by hand in Discord, or with `/lock` before this record existed, have no record: an exam lock ending there opens them. Run `/lock` on them again.
- Papers are cached for 10 seconds, so a dashboard change can take that long to show. Window start and end times are exact.

**Dashboard: Settings → Study tools** (GuildConfig `study`)

- **Features** — one switch per feature group, all off by default. Existing configs need no migration. Groups that aren't built yet can't be turned on.
- **Schedule is complete up to and including** — the date (UTC) up to which every exam is entered in Exam locking. This is how staff confirm there is nothing missing, including between exam series. Without a current date, subjects with no active lock show as "can't confirm". At most one year ahead.
- **Saving from an old tab** — each save raises GuildConfig `studyRevision`, and a save based on an older revision is refused with a 409. The page keeps the unsaved edits; **Discard** loads the latest settings. Other settings pages don't have this check.

Without a subject, `/study status` checks every enabled subject with one read of the papers and lists the restricted ones.

**To enable `/study status`:**

1. Map each subject to its channels in **Settings → Exam subjects**
2. Enter the exams in **Operations → Exam locking**
3. In **Settings → Study tools**, set the schedule date and turn on **Discussion status**

**To disable:** turn off **Discussion status**. It stops within about 15 seconds. To hide `/study` from the command list too, restrict it in **Settings → Command visibility** and sync.

**Verification:** `npm run verify:study-policy`, `npm run verify:study-status` and `npm run verify:manual-locks` in `apps/bot`, and `npm run verify:config-api` in `apps/web` (all offline)

---

## 18. Reference cards

**Files:** `utils/studyReference.js` (shared checks and replies), `utils/studyElements.js`, `utils/studyFormulas.js`, `systems/study.js` (menus), and the data in `packages/shared/src/`: `elements.js`, `formulaCards.js`, `studySources.js`

**Purpose:** `/study table`, `/study element` and `/study formula`. All data is checked in, so a lookup never calls another website.

**To enable:**

1. Set up Chemistry (9701) and Physics (9702) in **Settings → Exam subjects**. The bot looks for the syllabus code first, then a subject with exactly that name
2. In **Settings → Study tools**, set the exam schedule date. Without it, cards stay hidden because the bot can't confirm the subject is unrestricted
3. Have a subject reviewer check each formula card against its linked source, then tick it under **Formula cards**
4. Turn on **Reference cards** and save

**To disable:** turn off **Reference cards**, or untick one formula card to withdraw it. Both take effect within about 15 seconds, including for menus that are already open. Cards already sent stay in the chat.

**Restrictions:** the periodic table and elements follow Chemistry 9701. Each formula follows its own course. Every command, autocomplete request and menu choice calls `checkStudyAccess` again.

**Formula card approval** (GuildConfig `study.approvedCards`): stored as `<card ID>:<revision>`, where the revision is a fingerprint of the card's text and source links. Any edit to a card changes it, so the card is hidden until it is approved again. No cards are approved by default, and the bot never lists or hints at unapproved ones.

**Data sources** (last checked 2026-12-22):

| Data | Source |
|---|---|
| Names, symbols, atomic weights | [CIAAW Abridged Standard Atomic Weights 2024](https://www.ciaaw.org/abridged-atomic-weights.htm), © CIAAW/IUPAC 2024. [Free for educational use](https://www.ciaaw.org/impressum.htm) with the source, © and year shown, so keep the credit on the card |
| Period and group | Periodic Table in the 9701 syllabus (page 91), cross-checked with the [RSC table](https://periodic-table.rsc.org/) |
| Formulas | Cambridge [9701](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-international-as-and-a-level-chemistry-9701/) and [9702](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-international-as-and-a-level-physics-9702/) syllabuses for 2025–2027 and 2028–2030 |

**Known gaps:**

- 34 elements have no relative atomic mass because CIAAW gives no standard value for them.
- 31 elements have no group: hydrogen, the lanthanoids and the actinoids.
- Cambridge's update notices say the 2028–2030 syllabuses are at version 2 (October 2026), with only a web link changed. The PDFs linked from the subject pages are still version 1 (September 2025), so that is the edition recorded.

**To add or edit a formula card:**

1. Edit `FORMULA_CARDS` in `packages/shared/src/formulaCards.js`. Check the page number in every syllabus listed in `sources`
2. Run `npm run verify:study-reference`. It rejects missing fields, reused aliases, long text and links to the wrong course
3. After the release, have the card reviewed and approved in the dashboard

When Cambridge publishes a new syllabus, add it to `STUDY_SOURCES` and update `verifiedOn` after opening the links signed out.

**Verification:** `npm run verify:study-reference` (offline)

---

## 19. Resource finder

**Files:** `utils/resourceFinder.js` (lookups and messages), `utils/resourceSearch.js` (matching), `packages/shared/src/cambridgePapers.js` (paper references), `utils/resourceStats.js` (totals), `systems/study.js` (menus and buttons), and the links in `packages/shared/src/resourceCatalogue.js`

**Purpose:** `/resource` answers with a link someone has opened and read, or says it has none. Searching never calls an AI service. The only website it calls is Best Exam Help, for papers that aren't in the catalogue.

**Order of matching:** explicit course and level, exact topic number, exact title, alias, then words. Two equally good courses ask instead of guessing.

**To enable:**

1. Set up Chemistry (9701), Physics (9702) and Economics (9708) in **Settings → Exam subjects**
2. In **Settings → Study tools**, set the exam schedule date. Without it, links stay hidden
3. Have someone who knows each subject look through **Study links** and untick any that are wrong
4. Turn on **Resource finder** and save

**To disable:** turn off **Resource finder**. **To withdraw one link:** untick it under **Study links** (GuildConfig `study.withdrawnResources`). Both take effect within about 15 seconds without a deploy, and also apply to menus and buttons already sent. Links in cards already sent stay in the chat.

**What is in the catalogue** (last checked 2026-12-22, 121 links):

| Course | Links |
|---|---|
| Physics 9702 | AS lessons and topics on ralevel.com, flashcards for topics 1 to 24, glossary, community pages, official pages, 5 paper pairs |
| Chemistry 9701 | Community notes and worksheets, official pages, RSC periodic table, 5 paper pairs |
| Economics 9708 | Community notes and worksheets, official pages, 4 paper pairs |

**Papers and mark schemes:** the 14 pairs are June 2024 documents on Cambridge's public site. Each cover was read to confirm the syllabus, component, series and year. A pair is only shown when all of those agree. Everything else is looked up under [Past papers](#19b-past-papers), then falls back to **Browse archive**. A series that isn't over is refused.

**Community answers:** published ones come from MongoDB and are searched together with the catalogue. A topic's own page always comes first. If they can't be read, only the catalogue is used. See [Community answers](#22-community-answers).

**Known gaps:**

- ralevel.com's per-topic practice pages are placeholders (one Kinematics set asks about waves), so topic practice isn't linked. Chemistry and Economics have no flashcard decks yet.
- The website's Economics 2017 and 2019 rows open the same file, so those years go to the official page instead.
- Copyrighted textbook PDFs on the website are deliberately not linked.
- Edexcel and other boards have no checked links.

**To update the catalogue:**

1. Run `npm run check:resource-links`. It opens every link, exam board ones included, signed out and lists the broken ones. It needs internet access, but not the bot, MongoDB or Discord
2. Open and read new or changed pages. A page can load and still hold placeholder text. For a paper, read the PDF's cover
3. Edit `packages/shared/src/resourceCatalogue.js`. Only `ralevel.com`, `www.cambridgeinternational.org` and `periodic-table.rsc.org` are allowed. Never reuse the ID of a removed link
4. Update `verifiedOn`, then run `npm run verify:resources`

Links older than 180 days (timetables: 45) are flagged to members and in Study tools.

**Website export we would like:** ralevel.com has no public catalogue, so the list is copied by hand. A read-only `GET /api/study-catalogue.json` could replace the r/alevel entries. It would need:

```json
{
  "version": 1,
  "generatedAt": "2026-12-22T00:00:00Z",
  "resources": [
    {
      "id": "stable-id",
      "board": "cambridge",
      "syllabus": "9702",
      "level": "AS",
      "topicRef": "2.1",
      "title": "Equations of motion",
      "kind": "notes",
      "url": "https://ralevel.com/...",
      "published": true,
      "updatedAt": "2026-12-01T00:00:00Z"
    }
  ]
}
```

Only published, public pages with real content should be included, and IDs must never be reused. The bot should fetch it on a timer with validation and keep the last good copy, never during a member's search.

**Totals** (`resourcestats`): one record per month and course with counts of searches, requests for details, misses, **Helpful** and **Still stuck**. Member IDs, search text and links are never stored. Shown under **Study link searches** in Study tools.

**Verification:** `npm run verify:resources` (offline)

---

## 19b. Past papers

**Files:** `utils/pastPapers.js` (lookups and messages), `packages/shared/src/bestExamHelp.js` (subjects and addresses), `systems/study.js` (menu)

**Purpose:** `/past-paper`, and `/resource` for papers without a checked link, give the question paper and mark scheme on [Best Exam Help](https://bestexamhelp.com).

**How it finds a paper:** every sitting has a page, such as `…/physics-9702/2024/summer.php`, that lists its papers. The bot reads that page, so it only offers papers that exist, and builds the PDF address from it: `…/physics-9702/2024/9702_s24_qp_21.pdf`. Before a card is sent it checks that each PDF is there. Only the subject, year and series are in these requests, nothing about the member.

- A sitting is remembered for 6 hours, or 10 minutes when it has nothing. Requests stop after 5 seconds.
- If the site doesn't answer, an exact paper still gets its links, marked as unchecked.
- The files aren't Cambridge's own copies and nobody here has read them. Cards say who hosts them.
- A series that isn't over is refused before the site is asked.

**Restrictions:** the same as `/resource`. An IGCSE subject follows the server's subject with its code or name, or the A Level of the same name. If the server has none of these, it can't be locked here and its papers are shown. An A Level that isn't in **Settings → Exam subjects** can't be confirmed, so its papers are hidden.

**To enable or disable:** **Resource finder** in **Settings → Study tools**. Withdrawing single links there doesn't apply to these papers.

**If the site changes its addresses:** `node scripts/verify-past-paper.js --live` in `apps/bot` looks for one paper of every subject. Fix `bestExamHelp.js`.

**Verification:** `npm run verify:past-paper` (offline)

---

## 20. Private reports

**Files:** `packages/db/src/reportCases.js` (filing reports, the queue and staff actions), `packages/db/src/reportConfig.js` (categories, statuses, actions, limits), `commands/moderation/report-privately.js`, `systems/reports.js`, `utils/privateReports.js`, `systems/reportNotices.js`; dashboard `app/api/reports`, `app/(dashboard)/moderation/reports`

**Purpose:** Members report a message without anyone else knowing, and staff work through the cases in the dashboard. Nothing here punishes, messages or names anyone.

**Cases**

- One [`ReportCase`](database.md#reportcases--reportcase) per server and message, held by a unique index. Later reports add to its count; each member counts once.
- A new report on a closed case reopens it, so staff see it again.
- Only IDs, categories and times are stored. The message link is built from the IDs. If the message was deleted, the link opens the channel at most.

**Who can see what**

| Who | Sees |
|---|---|
| The reporter | A private receipt, and later that they already reported the message |
| Other reporters, the reported member | Nothing |
| Dashboard staff | Nothing, unless they have report access |
| Staff with report access | Category, age, count, status, assignee, message link, author ID and history. **Never who reported it**: `reporters` isn't in any API response, log or notice |
| Someone with direct database access | Everything, including reporter IDs |

**Report access** is the **Reports** tick in **Settings → Access**. It's off for everyone except the default admin and `DASHBOARD_ADMIN_EMAILS`, who always have it. Only someone who has it can give or remove it. It's checked in the database on every request, so removing it works at once.

**Reviewing** (dashboard **Moderation → Reports**)

| Action | Result |
|---|---|
| Claim | Assigned to you. An escalated case stays escalated |
| Release | Back to the queue. Anyone may release a case, so an absent moderator can't block it |
| Escalate | Moves to the top, unassigned, and pings the Admin role in the staff channel |
| Dismiss / Resolve | Closes the case and starts the 90 days |

Every action needs a reason, saved with who and when. A claimed case can only be escalated, dismissed or resolved by the person who claimed it. Each save names the version of the case that was on screen (`revision`), so when two people act at once the first wins, and the other gets a 409 and sees the current case. Warnings, timeouts and bans are still done with the existing commands.

**Staff channel** (**Settings → Study tools → Private reports**, empty by default)

- One message for each new, reopened or escalated case with the category, message link and dashboard link. Only an escalation pings, and only the Admin role.
- Never includes reporters, counts, staff notes or message text.
- Nothing is posted if `@everyone` can see the channel. The bot logs `[reports] No staff notices: …` with the reason. It can't tell whether a member role can see it, so check the channel's permissions yourself.
- The notice waits on the case (`notice`), so restarts and Discord errors only delay it. After an hour it's dropped, and the case is only in the queue.

**Retention and deletion**

- A case, reporter IDs included, is deleted by MongoDB 90 days after it closes (`REPORT_RETENTION_DAYS`). Open cases are kept until they're closed.
- `/privacy delete-my-data` removes the member's ID from every case at once and keeps the count. That member could then report the same message again and be counted twice.
- Reports about a member's own messages are moderation records, which `/privacy` doesn't delete.

**To enable:**

1. In **Settings → Access**, tick **Reports** for the moderators who should see cases
2. In **Settings → Study tools**, choose a staff channel (optional) and turn on **Private reporting**
3. In **Settings → Command visibility**, press **Sync to Discord** if **Report privately** doesn't show under **Apps** yet

**To disable:** turn off **Private reporting**. New reports stop within about 15 seconds, including ones a member is in the middle of. Staff can still see and work on existing cases, and notices for them still go out. To hide the menu item too, restrict it in **Settings → Command visibility** and sync.

**Verification:** `npm run verify:reports` in `apps/bot` and `npm run verify:reports-api` in `apps/web` (both offline)

---

## 21. Help queue

**Files:** `packages/db/src/helpQuestions.js` (every change to a question, totals, deletion), `commands/helper/helper.js`, `commands/helper/mark-solved.js`, `systems/helpQueue.js` (forms, buttons, thread replies) and in `utils/`: `helpAccess.js` (who and where), `helpAsking.js` (form to posting), `helpPosting.js` (one thread, recovery), `helpActions.js` (queue and card), `helpThreads.js` (card, exam locks), `helpSweeps.js`, `helpMessages.js`

**Purpose:** Questions from `/helper` get their own thread and stay in a queue until the student marks a reply as the answer or the question is closed. Silence never counts as solved.

**Questions**

- One [`HelpQuestion`](database.md#helpquestions--helpquestion) per confirmed preview, held by a unique index. It's saved before anything is posted, so a double click or restart can't post or ping twice.
- What the student wrote is only in the Discord thread. The database has IDs, status and times.
- Thread names start with the question's number (`Q12 · …`). If posting is cut off, the sweep uses it to adopt a finished thread or delete an empty one after 5 minutes.
- The first message, the **card**, has the question, its status and the buttons. It's the only message that pings the role.
- Every change only saves if the question is still the version that was read (`revision`). When two people act at once, the first wins and the other is told what happened.

**Who can do what**

| Action | Who | During a restriction |
|---|---|---|
| Ask | Anyone who can use `/helper` and write in the channel's threads | No |
| Take question, Needs detail | The channel's helper role, help queue staff | No |
| Release | The helper who took it, staff | Yes |
| Mark solved | The student who asked | Yes |
| Close as **No longer needed** | The student, staff | Yes |
| Close as **Duplicate** or **Spam or off-topic** | Staff | Yes |
| Reopen | The student, staff. Only staff if staff closed it as duplicate or spam | No |

Staff are the roles under **Staff who see every subject** (admin, dcHead, hlpHead, srMods and jrMods by default). They need to see the channel too. Roles are checked on every click.

**For helpers**

1. Run `/helper` in a help queue channel to open the queue: your subjects, oldest first. The filter has each subject and **Unclaimed for over 2 hours** (⏰).
2. Open a thread, or pick a question in the menu, and press **Take question**. Reply within 20 minutes, or it goes back in the queue. Your first reply ends that limit.
3. **Needs detail** asks the student for more and pings only them. Your time starts again when they answer.
4. Can't help after all? Press **Release**. Anyone may reply without taking a question.

**For students**

1. Run `/helper`, check the preview and post it.
2. When a reply helps, open its menu and choose **Apps → Mark solved**.
3. Still stuck? Press **Reopen** on the card. Solved it yourself? Press **Close**.

**Exam restrictions**

- Exam locks don't reach threads, so the sweep locks the threads of open, solved and closed questions once a subject becomes restricted, and unlocks them when it's confirmed unrestricted. This goes on when the queue is off.
- Unlocking never reopens a question: a solved or closed one stays that way. If its thread was archived, it's archived again after each change.
- Open questions go first, within about a minute. Finished ones follow newest first, up to 100 to lock, 100 to unlock and 100 to check in each sweep, so a full month of them can take several minutes. At most 5 threads are changed at the same time.
- Threads stay locked while the status can't be confirmed, for example when **Schedule is complete up to** has passed. A moderator can unlock one by hand then. During a restriction the bot locks it again.
- A thread a moderator locked first is left alone.
- **Not covered:** threads the bot has no record of. That's questions solved or closed more than 30 days ago, questions whose student deleted their data while the thread wasn't locked, and every other thread in the channel.

**Totals** (dashboard **Operations → Helpers**)

- [`HelpStat`](database.md#helpstats--helpstat) counts questions, invalid ones, first replies and the wait for them, no reply after 24 hours, solved questions and role pings, by subject and the month of asking.
- A **reply** is the first message in the thread from anyone but the student, bots and webhooks. The bot doesn't read messages, so "same here" counts too. Treat it as an upper limit for useful replies. **Solved** is the student's own choice.
- A question counts as solved once, even if it's reopened and solved again.

**Retention and deletion**

- A record is deleted by MongoDB 30 days after its question is solved or closed (`HELP_RETENTION_DAYS`). If the bot has locked the thread by then, the record stays until it's unlocked, because nothing else says that the bot has to unlock it. Open questions are kept. The thread stays in Discord, and its buttons then say the question isn't tracked.
- `/privacy delete-my-data` deletes the records of questions the member asked, and takes their ID off questions they took or closed. If the bot has locked a thread, the member's ID goes at once and the rest of its record when the thread is unlocked. Totals and Discord messages stay.

**To enable:**

1. In **Settings → Exam subjects**, make sure the channel is listed under its subject
2. Run `/sethelper` in the channel. The bot must be able to ping the role: let anyone mention it, or give the bot **Mention Everyone**
3. Give the bot **Create Public Threads**, **Send Messages in Threads** and **Manage Threads** in the channel
4. In **Settings → Study tools**, add the channel under **Help queue**, check the staff roles and turn on **Help queue**
5. In **Settings → Command visibility**, press **Sync to Discord** if **Mark solved** doesn't show under **Apps** yet

If something is missing, `/helper` tells students the channel isn't set up, and the bot logs `[help] No questions in channel …` with the reason.

**To disable:** turn off **Help queue**, or remove one channel. `/helper` goes back to the old ping within about 15 seconds. With the queue off, open questions can still be released, solved and closed, but not taken or reopened.

**Verification:** `npm run verify:helper`, `verify:help-asking` and `verify:help-queue` in `apps/bot` (all offline)

---

## 22. Community answers

**Files:** `packages/db/src/answerConfig.js` (statuses, limits, addresses, who may do what), `packages/db/src/communityAnswers.js` (every change to an answer), `packages/shared/src/studyTopics.js` (approved topics), `systems/communityAnswers.js` and in `utils/`: `answerActions.js` and `answerMessages.js` (suggesting), `publishedAnswers.js` (what `/resource` may show), `topicGaps.js` (totals). Dashboard: `ops/answers` and `api/answers`

**Purpose:** A helper explains something students often ask, someone else checks it, the website owner publishes it on ralevel.com, and `/resource` links to it. Nothing is generated, imported or posted automatically.

**An answer's path**

| Status | Where | Next step |
|---|---|---|
| Waiting for review | Dashboard, **To review** | Someone who wrote none of it approves, rejects or requests changes |
| Changes requested | **Needs an update** | The helper sends a new version from **Your suggestions**, or a reviewer edits it |
| Waiting to be published | **Waiting to be published** | The website owner publishes it, then a reviewer confirms the page |
| Published | **Published**, and in `/resource` | Until it's edited, withdrawn or its review date passes |
| Rejected, Withdrawn | **Closed** | Deleted after 90 days. A withdrawn one can be edited to start a new review |

**Rules**

- **Independent review:** the helper who suggested an answer and anyone who edited it since the last approval can't approve it. This is checked in the database code on every request, whatever the page shows. Reviewers need their Discord ID in **Settings → Access** to approve or edit, because that shows whether a suggestion is their own. Someone else has to set it.
- **Every change needs a new review**, including a new review date. The answer leaves `/resource` at once, and its page has to be confirmed again after the approval.
- A solved question is only where the idea came from. It never counts as a check.
- Every action needs a reason and records who and when. If two reviewers act at once, the first counts and the other sees the new version.
- **Where it can come from:** a solved question of the helper's own subjects, or a public Reddit post they paste. The bot never reads the thread or opens the post, and the form always starts empty. Only the subreddit and post ID are kept.
- The form is refused for restricted subjects, papers of a series that isn't over, Discord mentions and links, Reddit links and email addresses. These checks run again when it's sent. **They can't recognise copied text or names, so the reviewer has to.**
- Each helper can have five suggestions waiting.

**Who can do what**

| Action | Who |
|---|---|
| Suggest, change an own suggestion | The helper role of a Chemistry, Physics or Economics channel, or help queue staff. After the first approval only reviewers can change it |
| Request changes, reject | **Answers** tick in Settings → Access, didn't write any of it |
| Approve | The same, and has a Discord ID there |
| Edit | **Answers** tick and a Discord ID |
| Confirm the page, withdraw | **Answers** tick |

Only someone with the **Answers** tick can give it. The permanent admins always have it.

**Publishing**

1. Open **Waiting to be published**, then **Copy for the website**. It's Markdown, without names, Discord or Reddit links.
2. Publish it on ralevel.com.
3. Press **Confirm it's live**, paste the page's address and tick that its text matches.

The address must start with exactly `https://ralevel.com/`. The dashboard opens it once: it has to answer with a web page, and any redirect is refused. The text isn't compared automatically, and later changes to the page aren't noticed.

**In `/resource`**, an answer appears only while all of these hold: the switch is on, it's published, its review date hasn't passed, it wasn't withdrawn, its address is valid and its subject isn't restricted. Answers are read at most every 10 seconds, so a change counts within the usual 15. Old menus, suggestions and buttons check again. Pressing a button on a card with an answer that's gone removes the card's links. A card nobody touches keeps its link in the chat, as everywhere in Discord.

**To correct or withdraw an answer:** open **Published** and press **Edit** or **Withdraw**. Withdrawing doesn't change the website, so take the page down there too.

**Totals:** **What students couldn't find** counts searches without a match, **Still stuck** and help questions by approved topic ID and month ([`TopicGap`](database.md#topicgaps--topicgap)). The words are only used in memory to pick the topic. Anything that doesn't clearly name one is **Other**. Topic numbers are Cambridge's own and are the same in both editions of each syllabus.

**Privacy:** nobody is credited, on the website, in `/resource` or in the copy. Reviewers don't see who suggested an answer. Staff names and emails stay in the history. `/privacy delete-my-data` deletes the member's suggestions that were never approved and removes their ID from the others. Approved text stays.

**To enable:**

1. Set up and turn on the [Resource finder](#19-resource-finder) and the [Help queue](#21-help-queue)
2. In **Settings → Access**, tick **Answers** for at least two people, and have them add each other's Discord ID
3. In **Settings → Study tools**, turn on **Community answers** and save

**To disable:** turn off **Community answers**. Within about 15 seconds the answers leave `/resource`, helpers can't suggest and nothing is counted. Reviewers can still work through the dashboard.

**Known limits**

- Separate people are told apart by dashboard account and Discord ID. Someone with a second dashboard account could approve their own answer, so give the tick only to people you know.
- Dashboard edits aren't checked for exam restrictions. `/resource` hides restricted subjects anyway.
- If the whole database is down, exam restrictions can't be confirmed, so `/resource` hides every link, as before. A failure of the answers alone leaves the catalogue working.

**Verification:** `npm run verify:community-answers` in `apps/bot` and `npm run verify:answers-api` in `apps/web` (both offline)

---

## 23. Results guide

**Files:** `utils/resultsGuide.js` (lookups and messages), `systems/study.js` (menus), and in `packages/shared/src`: `officialLinks.js` (the links), `resultsSubjects.js` (qualifications, subjects and series), `cambridgeThresholds.js` (Cambridge documents and their paper combinations)

**Purpose:** `/study grade-thresholds` shows where a board publishes its thresholds and how to read them. It holds no thresholds or marks, predicts nothing and never opens a website while answering.

**Coverage** (56 links, all opened signed out and read on 2026-12-22):

| Qualification | Links |
|---|---|
| Cambridge International AS & A Level | Index, 14 series pages (March 2022 to June 2026), and the exact documents for 9701, 9702, 9708 and 9709 from March 2024 to June 2026 |
| Pearson Edexcel International A Level | Raw mark and UMS converter, index, June 2026 boundaries |
| Pearson Edexcel, AQA and OCR A Level (UK) | Index and June 2026 boundaries for each |

WJEC, Eduqas and CCEA are left out: no results page of theirs could be opened and checked that day.

**What it says about a series**

| Case | Reply |
|---|---|
| On the board's page when checked | The most exact link: document, then series page, then index. Always marked **Past series** |
| Not over yet | Says so, with the index |
| Over, and checked but not on the page (`notListed`) | "Wasn't there when I last checked, on …". Never "doesn't exist" |
| Anything else | "I don't know whether …", with the index |

**Keeping boards apart:** each publisher has one allowed host. A link must be `https`, on exactly that host, without a port or login, or it's dropped. A card only uses links of the chosen qualification's publisher.

**Restrictions:** the subject is looked up in **Settings → Exam subjects** by Cambridge code, then name. Pearson and UK subjects use the entry of the matching Cambridge subject.

**To enable:** set up **Exam subjects**, set the schedule date in **Settings → Study tools**, and turn on **Results guide**.

**To disable:** turn off **Results guide**. **To withdraw one link:** untick it under **Study links → Results guide**. Both work within about 15 seconds, in open menus too. The card then uses the next best link. Links in cards already sent stay in the chat.

**To add a series** (after results: August, January and May)

1. Open the board's page signed out. Take the series, syllabus and board from the page or the document's cover, never from its address
2. Add the link in `officialLinks.js`. For a Cambridge document, add it to `cambridgeThresholds.js` with every row of its tables. `carriedForward` holds rows with a code that isn't a paper in the component table
3. Put the series first in `series` in `resultsSubjects.js`, and remove it from `notListed`. If it still isn't out, update its date there instead
4. Set `verifiedOn` for what you opened. Links without their own date share `VERIFIED_ON`, so only change that after rechecking them all
5. Run `npm run check:resource-links` (needs internet) and `npm run verify:study-results`

**Verification:** `npm run verify:study-results` (offline)

---

## 24. Timetable finder

**Files:** `utils/timetableFinder.js` (steps and messages), `systems/study.js` (menus and buttons), `packages/shared/src/officialLinks.js` (the links)

**Purpose:** `/study exam-timetable` helps a student open the right official timetable. It shows no dates and works none out. The bot's own exam locks, the research CSV and Discord profiles are never used.

**Links** (16, all opened signed out and read on 2026-12-22):

| Board | Links |
|---|---|
| Cambridge International | June 2027 timetables for zones 1 to 6 and the UK (final, version 1, November 2026), the March 2027 timetable for zone 4 (final, version 1, July 2026), the timetable page, the March series page, the zone page and the Key Times page |
| Pearson Edexcel | Timetable page, international start times |
| AQA, OCR | Timetable page |

March timetables are only on the [March series page](https://www.cambridgeinternational.org/exam-administration/march-series/), which links one for zone 4 and no others. In any other zone the reply says so and sends the student to their exams officer, without a link.

The zone and Key Times searches on Cambridge's site said "currently unavailable" that day, so students are sent to their exams officer first.

**Privacy:** replies are always private (`alwaysPrivate` on the subcommand), because a zone hints at where someone lives. The choice is only in the menu or button. Nothing is stored or logged.

**To enable:** turn on **Timetable finder** in **Settings → Study tools**. It needs no other setup.

**To disable:** turn it off there. **To withdraw one link:** untick it under **Study links → Timetable finder**. Both work within about 15 seconds, in open menus too. A withdrawn timetable falls back to the board's page, never to another zone's.

**To update it** (Cambridge publishes a provisional, then a final timetable for each series, and sometimes revises the final one)

1. Open Cambridge's timetable page, its March series page and each PDF signed out. Take the zone, series, status and version from the cover and the bottom of the pages
2. In `officialLinks.js`, update or add the record of each zone (seven for June and November). Use `status: "provisional"` until the cover says final, and `null` if it doesn't say
3. The March file name has no year, so a later series may use the same link. Only change its `series` after reading the new cover
4. Run `npm run check:resource-links` (needs internet) and `npm run verify:study-exams`

Recheck timetables every month. After 45 days members see a warning on them. A series disappears by itself once it's over (March on 1 April, June on 1 July, November on 1 December).

**Verification:** `npm run verify:study-exams` (offline)

---

## 25. Exam reminders

**Files:** `systems/examReminders.js` (form, menus, buttons and the interval), `utils/reminderActions.js` (each step and its checks), `utils/reminderMessages.js` (what members see), `utils/reminderTimes.js` (dates and time zones), `utils/reminderDelivery.js` (sending), `utils/reminderLeavers.js` (members who left unseen), `packages/db/src/examReminders.js` (every change to a reminder), `packages/db/src/reminderConfig.js` (alerts and limits)

**Purpose:** a member enters an exam time their centre gave them and gets a DM before it. The bot never suggests a date, fills one in or signs anyone up. It uses nothing from exam locks or the timetable finder.

**Time zones:** only region/city names are taken, because short names such as IST mean several places. The clock times come from `moment-timezone`, which carries its own copy of the IANA data, because Node's copy can be a year behind. The moment is worked out when the reminder is saved. If a country changes its clocks after that, the member has to correct it.

**Updating the time zone data:** the bot can't tell that a newer IANA release exists, so check [the IANA news](https://data.iana.org/time-zones/tzdb/NEWS) a few times a year and before each exam series.

1. Run `pnpm --filter @ralevel/bot update moment-timezone`. `node -p "require('moment-timezone').tz.dataVersion"` in `apps/bot` prints the release it carries
2. Add each zone whose future times changed to `RULES_SINCE` in `utils/reminderTimes.js`, with that release. With older data the bot refuses that zone instead of guessing
3. Run `pnpm --filter @ralevel/bot verify:study-reminders`

**When a DM is sent**

| Alert | Sent | Skipped if it's later than |
|---|---|---|
| 1 day before | 24 hours before | 6 hours after that |
| 1 hour before | 1 hour before | 20 minutes after that |

**Delivery:** at most once, not exactly once.

1. A sweep claims one due reminder in the database, so two bots can't take the same one.
2. It checks that the member is still in the server and may use the command, whether the subject may be named, and that the feature is on.
3. The last step before Discord is one database update that only works if the reminder still exists, isn't paused and wasn't changed. After it, that DM is never sent again.

| What happens | Result |
|---|---|
| The bot stops, or the database or Discord fails, before step 3 | Another sweep takes it after 2 minutes, until it's too late |
| Discord's answer is lost, or the bot stops after step 3 | Not sent again. The list says "may not have arrived" |
| DMs are closed | Not sent again, nothing public. The list says so. The next alert is still tried |
| Discord refuses it | Not sent again. The error name and code are logged |
| Too late, or the member lost access | Skipped. The list says so |
| The member left | The reminder is deleted (see **Members who leave**) |
| Cancelled, paused, corrected or deleted after step 3 | One DM that was already on its way can still arrive |

discord.js repeats a request that timed out. Each DM carries a nonce, so Discord drops the copy.

**Members who leave**

- With the Server Members intent, all their reminders for this server are deleted as soon as Discord says they left. This uses Discord's own `GUILD_MEMBER_REMOVE` event, because discord.js only emits `guildMemberRemove` for members it has cached.
- Leaves the bot didn't see (it was offline, lost its connection, runs without that intent, or the deletion failed) are found by asking Discord about everyone with a reminder: 5 members every 30 seconds, from startup, then again an hour after it reached the end. With 100 members that takes about 10 minutes.
- This also runs with the feature turned off, because saved reminders stay then.
- Only Discord's answers "unknown member" and "unknown user" delete anything. After any other error the reminders stay and the member is checked again in the next round.

**Restricted subjects:** the DM still goes, without the subject's name, when the subject is restricted or the exam schedule isn't confirmed.

**Privacy**

- Stored: user and server ID, the time, the time zone, the subject's ID, the choices and the last result. No name, centre, candidate number or notes.
- Until **Turn on reminder** is pressed, the choice is only in the private preview.
- Deleted when cancelled, a day after the exam, when the bot finds that the member has left (see **Members who leave**), and by `/privacy delete-my-data`. `/privacy status` explains what is kept in the same words for everyone, because its replies can be made public. `/study reminders` shows a member their own. MongoDB's own clean-up can take a minute or so more.
- The dashboard doesn't show reminders. Logs get an error's name and code only, because Discord's and MongoDB's messages can hold the time and zone.

**To enable:** turn on **Exam reminders** in **Settings → Study tools**. Role access is under **Settings → Commands** (`study reminders`).

**To disable:** turn it off there. Within about 15 seconds its forms, menus and buttons stop, and so do waiting DMs. Saved reminders stay until a day after their exam, and members can still delete them with `/privacy delete-my-data`. If it's turned on again, DMs that are too late are skipped.

**Verification:** `npm run verify:study-reminders` (offline, pretend clock, sends nothing)

---

## 12. Task display board

**File:** `utils/taskDisplay.js`

**Purpose:** Maintain a pinned-style embed listing active tasks per team channel.

**Caching:** Each team's `displayMessageId` is stored in MongoDB (`TaskDisplay`) and mirrored in an in-memory `Map` keyed by `channelId`. Updates fetch the message by ID (one Discord API call); a 50-message channel scan runs only as a cold-start or recovery fallback when the stored ID is missing or deleted.

**Verification:** `npm run verify:task-display`

---

## Utility scripts (not wired into bot)

| Script | Purpose |
|--------|---------|
| `scripts/deploy-commands.js` | Register slash commands to Discord API |
| `scripts/migrateWarnings.js` | One-off warning data migration |
| `scripts/leaderboard.py` | Offline MEE6 leaderboard utility (Python, not part of Node bot) |
| `scripts/verify-*.js` | System verification tests |

---

## Related docs

- [Architecture](architecture.md) — startup flow and component communication
- [Database](database.md) — MongoDB collections and Redis keys
- [Environment Variables](environment-variables.md) — configuration reference
- [Troubleshooting](troubleshooting.md) — common system issues
