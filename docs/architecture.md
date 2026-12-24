# Architecture

This document explains how the r/alevel Discord bot is structured, how it starts up, and how its components communicate.

---

## Overview

This monorepo contains the **Discord bot** (`apps/bot`) and **web app** (`apps/web`), with shared packages for MongoDB models (`packages/db`) and cross-app config (`packages/shared`).

The bot is a **single-process Node.js application**. There is no microservice split, no separate `events/` or `jobs/` folders, and no message queue. Everything for the bot runs in one `node apps/bot/index.js` process.

| Layer | Location | Responsibility |
|-------|----------|----------------|
| Bot entry | `apps/bot/index.js` | Boot orchestration (DB → GuildConfig → systems) |
| Web app | `apps/web` | Next.js dashboard for GuildConfig + operational CRUD |
| Commands | `apps/bot/commands/` | User-facing slash command handlers |
| Systems | `apps/bot/systems/` | Event listeners, schedulers, feature logic |
| Models | `packages/db` | Mongoose schemas + `connectDB` + `GuildConfig` |
| Shared | `packages/shared` | Legacy permissions defaults, constants, types |
| Utils | `apps/bot/utils/` | Bot helpers (including `guildConfigStore`) |
| Config | MongoDB `GuildConfig` (+ root `.env` secrets/seed) | Live bot settings |
| Infrastructure | `packages/db`, `apps/bot/redis.js` | DB / Redis connections |

**GuildConfig:** Single document per `GUILD_ID` storing roles, command permission matrix, channels, feature flags, reputation/XP settings, schedules, welcome copy, certificates/confessions/tasks/polls/sticky/helper settings. The web dashboard edits this document; the bot loads it at startup and hot-reloads from Mongo when `updatedAt` changes (about every 15s). Operational collections (warnings, stickies, etc.) are edited live from the dashboard without a reload wait.

**External services at runtime:** Discord Gateway + REST API only. No OpenAI, Stripe, or other third-party APIs in the main bot process.

---

## Project structure

```
r-alevel bot code/
├── index.js                 # Entry point — boot all systems
├── database.js              # MongoDB connect + counter seeding
├── redis.js                 # Singleton ioredis client
├── permissions.config.js    # Role → command permission map
├── package.json
├── Dockerfile
├── .env.example
│
├── commands/                # 99 slash commands + 3 context menus in 17 category folders
│   ├── applications/
│   ├── certificates/
│   ├── confessions/
│   ├── fun/
│   ├── helper/
│   ├── moderation/
│   ├── reputation/
│   ├── secondweb/
│   ├── sethelper/
│   ├── sticky/
│   ├── study/
│   ├── task/
│   ├── utility/
│   └── web/
│
├── systems/                 # 12 background/event modules
│   ├── commands.js          # Slash command loader + router
│   ├── messageRouter.js     # Central MessageCreate dispatcher
│   ├── messageTracker.js    # Redis message counters
│   ├── reputation.js        # Thank-you rep system
│   ├── sticky.js            # Sticky message reposter
│   ├── xpFlushSystem.js
│   ├── rankSystem.js        # XP rank roles (via finalize)
│   ├── qotd.js              # QOTD reminder scheduler
│   ├── polls.js             # Poll vote/view button handlers
│   ├── welcome.js           # Welcome card on join
│   ├── certificates.js      # Certificate button/modal flow
│   ├── certReminders.js     # Undelivered cert daily reminders
│   ├── certForfeitSweeper.js # Scheduled cert forfeit executor
│   └── confessions.js       # Confession approval flow
│
├── models/                  # 18 Mongoose schemas
├── utils/                   # 22 helper modules
├── scripts/                 # Deploy, migration, verification
├── config/
│   └── constants.js         # Legacy hardcoded IDs (DO NOT DELETE)
└── assets/
    └── welcome.png          # Welcome card background image
```

---

## Startup flow

When you run `node index.js`, this sequence executes:

```mermaid
flowchart TD
    A[dotenv.config] --> B[connectDB - async, not awaited]
    B --> C[Create Discord Client]
    C --> D[loadCommands - scan commands/]
    D --> E[reputationSystem - returns handleReputation]
    E --> F[certificateSystem]
    F --> G[stickySystem - returns handleSticky]
    G --> H[qotdSystem]
    H --> I[welcomeSystem]
    I --> J[confessionsSystem]
    J --> K[messageRouter - wire MessageCreate]
    K --> L[xpFlushSystem - 90s interval]
    L --> M[pollSystem - adaptive sweeper]
    M --> N[client.login TOKEN]
```

### Step-by-step

**1. Load environment**

```javascript
require("dotenv").config();
```

**2. Connect MongoDB** (fire-and-forget — not awaited)

```javascript
connectDB(); // database.js — connects + seeds counters
```

**3. Create Discord client.** The intents come from `resolveIntents()` in `utils/privilegedIntents.js`, controlled by [`PRIVILEGED_INTENTS`](environment-variables.md#privileged_intents):

```javascript
const intentConfig = resolveIntents();
client = new Client({ intents: intentConfig.intents, partials: [Partials.Channel] });
```

| Intent | Why needed |
|--------|------------|
| `Guilds` | Server events, slash commands |
| `GuildMessages` | Message tracking, sticky, reputation |
| `DirectMessages` | Modmail and mod-DM relays |
| `GuildMembers` (privileged, optional) | Welcome system (member-join events), deleting exam reminders when a member leaves |
| `MessageContent` (privileged, optional) | Thank-you detection, `/purge` content filters, staff thread relays |

In `auto` mode, startup tries both privileged intents first and rebuilds the client with progressively different combinations if the gateway rejects them with 4014. Systems check `hasMessageContent(client)` / `hasGuildMembers(client)` and degrade when a privileged intent is off.

**4. Load slash commands**

```javascript
loadCommands(client); // systems/commands.js
```

Recursively scans `commands/**/*.js`, builds `client.commands` Collection, registers one `interactionCreate` handler.

**5. Initialize feature systems**

```javascript
const handleReputation = reputationSystem(client);
certificateSystem(client);
const handleSticky = stickySystem(client);
qotdSystem(client);
welcomeSystem(client);
confessionsSystem(client);
messageRouter(client, { handleMessageTracker, handleSticky, handleReputation });
xpFlushSystem(client);
pollSystem(client);
```

**6. Login**

```javascript
client.login(process.env.TOKEN);
```

### Cold-start race condition

`connectDB()` is called without `await`. On a cold start, a slash command or message handler may run before MongoDB is ready. This is a known limitation documented in `PERFORMANCE_REVIEW.md`.

---

## Event routing

### MessageCreate — single listener

All message handling goes through `systems/messageRouter.js`:

```javascript
client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild) return;

  const tasks = [handleMessageTracker(message), handleSticky(message)];
  if (!isReputationDisabled(message)) {
    tasks.push(handleReputation(message));
  }
  await Promise.all(tasks);
});
```

Handlers run **in parallel**. Each has its own try/catch — one failure does not block others.

### InteractionCreate — several listeners

Separate modules each register `interactionCreate` and self-filter:

| Module | Handles |
|--------|---------|
| `systems/commands.js` | Slash commands (`isChatInputCommand()`) |
| `systems/certificates.js` | Certificate buttons and modals |
| `systems/confessions.js` | Confession submit/approve/reply |
| `systems/polls.js` | Poll vote and results buttons |
| `systems/study.js` | `/study`, `/resource` and `/past-paper` menus and buttons |
| `systems/reports.js` | **Report privately** menu and buttons |
| `systems/helpQueue.js` | `/helper` form, preview, question card and queue |
| `systems/communityAnswers.js` | Suggesting reviewed answers from the queue |
| `systems/examReminders.js` | Form, menus and buttons of `/study reminders` |

There is no central interaction router (unlike messages).

### Other Discord events

| Event | Module | Action |
|-------|--------|--------|
| `ready` (once) | `systems/sticky.js` | Load sticky cache from MongoDB |
| `ready` (once) | `systems/qotd.js` | Start QOTD interval timer |
| `guildMemberAdd` | `systems/welcome.js` | Send welcome canvas + embed |
| `GUILD_MEMBER_REMOVE` (gateway event, on `client.ws`) | `systems/examReminders.js` | Delete the member's exam reminders, cached or not |
| `SIGINT` / `SIGTERM` | `systems/sticky.js` | Flush pending sticky writes |

---

## Data flow

```mermaid
flowchart LR
    subgraph hot [Hot path - every message]
        MSG[Discord Message] --> MT[messageTracker]
        MT --> REDIS[(Redis hashes)]
    end

    subgraph daily [Daily at 6 AM IST]
        REDIS --> FIN[xpFlush]
        FIN --> MONGO[(MongoDB User)]
        FIN --> RANK[rankSystem]
        RANK --> ROLES[Discord rank roles]
    end

    subgraph immediate [Immediate - per message]
        MSG2[Discord Message] --> REP[reputation]
        REP --> REPMONGO[(MongoDB Reputation)]
    end
```

- **Message counts / XP:** Written to Redis on every message → flushed to MongoDB once daily
- **Reputation:** Written directly to MongoDB on thank-you detection (not via Redis)
- **Everything else:** MongoDB only (polls, warnings, tasks, certificates, etc.)

See [Database](database.md) for collection and key details.

---

## Command system architecture

```mermaid
flowchart TD
    USER[User runs /command] --> IC[interactionCreate]
    IC --> PERM{In permissions.config?}
    PERM -->|Yes| ROLE{Has allowed role?}
    PERM -->|No| HIER{Hierarchy command?}
    ROLE -->|No| REJECT[Ephemeral rejection]
    ROLE -->|Yes| HIER
    HIER -->|Yes| CHECK[checkRoleHierarchy / checkRoleAssignment]
    HIER -->|No| EXEC[command.execute]
    CHECK --> EXEC
```

Three permission layers:

1. **Discord `setDefaultMemberPermissions`** — hides commands in Discord UI
2. **`permissions.config.js`** — custom role gate (must have at least one listed role)
3. **Role hierarchy** — blocks mod actions on equal/higher roles (`systems/commands.js`)

Commands **not listed** in `permissions.config.js` are accessible to all members (subject to Discord permission bits).

Slash commands are registered to **one guild** via `scripts/deploy-commands.js` — not globally. Discord allows 100 slash commands and 15 each of user / message context menus per guild; registration fails before calling Discord if we go over (`packages/shared/src/commandLimits.js`).

---

## Scheduled jobs

No cron library. All scheduling uses `setInterval` / `setTimeout` with IST timezone checks:

| Job | Interval | Trigger | Module |
|-----|----------|---------|--------|
| XP flush | 90s + 10s startup | Redis lock absent; orphan drain resume | `xpFlushSystem.js` |
| QOTD reminder | 5 min + 10s startup | ≥ 6:00 AM IST, not sent today; skips MongoDB before cutoff | `qotd.js` |
| Poll sweeper | Adaptive (5 min idle cap) + 10s startup | `deadline <= now` | `utils/pollSweeper.js` |
| Report notices | 20s | Staff channel set; new, reopened or escalated case | `reportNotices.js` |
| Help queue sweep | 60s | Unfinished postings, lapsed claims, 24-hour check, exam locks | `utils/helpSweeps.js` |
| Exam reminders | 30s | Feature is on; `nextAt <= now` | `utils/reminderDelivery.js` |
| Reminders of members who left | 30s, 5 members at a time | From startup, then hourly | `utils/reminderLeavers.js` |
| Sticky flush | Debounced 5s | After sticky repost | `sticky.js` |

---

## Design decisions

| Decision | Rationale |
|----------|-----------|
| **Slash commands only** | No prefix commands — simpler permission model, native Discord UI |
| **Guild commands** | Instant updates on deploy; single-server bot |
| **Single MessageCreate listener** | Avoids duplicate processing; consolidated via messageRouter |
| **Redis for message counts** | High write frequency — avoid MongoDB on every message |
| **XP flush batch** | Aggregate Redis → MongoDB every 90s with idempotent grants + rank updates |
| **Monolithic process** | Simple deployment (one Docker container) |
| **Legacy `config/constants.js`** | Hardcoded IDs from before env migration — kept for reference |

---

## Dependencies

| Package | Purpose |
|---------|---------|
| `discord.js` | Bot framework, slash commands, events |
| `mongoose` | MongoDB ODM |
| `ioredis` | Redis client |
| `dotenv` | Load `.env` |
| `@napi-rs/canvas` | Welcome image generation |
| `nodemon` (dev) | Hot reload for local development |

Unused in code (likely accidental): `next-themes`, direct `mongodb` driver imports, `@discordjs/rest` (REST comes from discord.js).

---

## Related docs

- [Systems](systems.md) — detailed breakdown of each system module
- [Commands](commands.md) — all 99 slash commands
- [Database](database.md) — MongoDB and Redis reference
- [Deployment](deployment.md) — production setup
