# Environment Variables

Every environment variable used by the r/alevel monorepo. Copy `.env.example` to `.env` at the **repo root** and fill in real values.

**Apps:**
- `apps/bot` loads root `.env` via `loadEnv.js`
- `apps/web` loads root `.env` via `next.config.ts` (`dotenv`); optional overrides in `apps/web/.env.local`
- Shared between bot and web: `MONGO_URI`, `GUILD_ID`
- Web-only (Clerk auth): `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and Clerk URL redirects (see [Clerk variables](#clerk-web-dashboard-auth))
- Command visibility sync (**Settings → Command visibility → Sync to Discord**):
  - **Option A:** set `TOKEN` and `CLIENT_ID` on the **web** deployment (same values as the bot)
  - **Option B (recommended in production):** keep `TOKEN`/`CLIENT_ID` on the bot only and proxy sync via `BOT_INTERNAL_SYNC_URL` + `INTERNAL_SYNC_SECRET` (see [Command sync proxy](#command-sync-proxy))
- Bot-only secrets: `REDIS_URL`
- **Guild settings** (channels, roles, command permissions, feature toggles, etc.) live in MongoDB `GuildConfig`, edited via the web dashboard. Env channel/role IDs are seed/fallback only.

**Security:** Never commit `.env` to git. It is excluded by `.gitignore` and `.dockerignore`. Rotate credentials if they are ever exposed. The web dashboard requires Clerk sign-in; only allowlisted emails can register (managed under **Settings → Access**).

---

## How configuration is loaded

- Bot: `require("./loadEnv")` in `apps/bot/index.js` and scripts (loads repo-root `.env`)
- On startup the bot loads `GuildConfig` for `GUILD_ID` (creates from env defaults if missing) via `utils/loadGuildConfig.js`
- Runtime permissions/channels/roles come from that in-memory config; the bot polls Mongo and hot-reloads within ~15s after dashboard settings changes (no restart needed)
- Seed/overwrite manually: `pnpm --filter @ralevel/bot seed:guild-config` (add `--force` to overwrite)
- `@ralevel/shared` permissions remain a historical/default reference; live ACL is `GuildConfig.commandPermissions`
- `redis.js` throws immediately if `REDIS_URL` is missing (before the bot can start)
- `MONGO_URI` and `TOKEN` are not validated at startup — missing values fail at runtime

---

## Core variables

### `TOKEN`

|                |                                                        |
| -------------- | ------------------------------------------------------ |
| **Purpose**    | Discord bot token for gateway login and REST API calls |
| **Example**    | `MTIzNDU2Nzg5MyZ1234567890`                            |
| **Required**   | Yes                                                    |
| **If missing** | `client.login()` fails; bot never connects             |

Used in: `index.js`, `scripts/deploy-commands.js`, `scripts/migrateWarnings.js`, web dashboard **Sync to Discord** (`/api/commands/sync`)

---

### `PRIVILEGED_INTENTS`

|                |                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Purpose**    | Whether the bot requests the privileged **Server Members** and **Message Content** gateway intents                      |
| **Values**     | `auto` (default): request both and fall back on gateway rejection · `true`: require both · `false`: request neither |
| **Required**   | No                                                                                                                      |
| **If missing** | Treated as `auto`                                                                                                       |

At startup the bot logs the intents requested on each connection attempt. After a successful login, it logs the active intents, e.g. `[intents] mode=auto members=on messageContent=on`. Application flags from `GET /applications/@me` can omit approved intents, so `auto` uses the gateway connection to establish which intents work. After Discord grants the intents, restart the bot and `auto` picks them up.

Without the intents:

- **Server Members off:** welcome messages are paused (no member-join events). Exam reminders of members who leave are deleted by an hourly check instead of at once.
- **Message Content off:** rep from thank-you messages stops, `/purge` content filters (`links`, `keyword`, `attachments`, `embeds`, `images`) return an error, and sticky reposts count messages instead of lines. Staff replies in modmail / mod-DM threads must **@mention the bot** to be relayed; other staff messages get a "Not delivered" notice (throttled to once per thread every 10 minutes).

If Discord refuses a connection with 4014, `auto` tries Message Content alone, then Server Members alone, then neither privileged intent. Each attempt uses a fresh client. The successful startup line indicates which intents work and includes `(Discord refused an earlier intent combination with 4014)` when fallback was needed. The bot keeps all standard intents throughout.

With `true` and the intents not granted, login fails with 4014 and the bot exits with an explanation; it does not fall back, because you asked for the intents explicitly (see [Troubleshooting](troubleshooting.md#error-used-disallowed-intents)).

Used in: `utils/privilegedIntents.js` → `index.js`

---

### `MONGO_URI`

|                |                                                                                        |
| -------------- | -------------------------------------------------------------------------------------- |
| **Purpose**    | MongoDB connection string for all persistent data                                      |
| **Example**    | `mongodb+srv://user:pass@cluster.mongodb.net/r_alevel_bot?retryWrites=true&w=majority` |
| **Required**   | Yes                                                                                    |
| **If missing** | Mongoose connection fails; all DB operations error                                     |

Used in: `database.js`, verification scripts, migration scripts

---

### `REDIS_URL`

|                       |                                                                |
| --------------------- | -------------------------------------------------------------- |
| **Purpose**           | Redis connection for pending XP counters and flush locks |
| **Example (local)**   | `redis://127.0.0.1:6379` (`pnpm redis:up` via OrbStack/Docker) |
| **Example (Coolify)** | `redis://redis:6379` (internal service URL)                    |
| **Required**          | Yes                                                            |
| **If missing**        | Process throws `REDIS_URL is required` on import of `redis.js` |

Used in: `redis.js` → `messageTracker`, `xpFlush`, `xpFlushSystem`

---

### `GUILD_ID`

|                |                                                     |
| -------------- | --------------------------------------------------- |
| **Purpose**    | Target Discord server ID                            |
| **Example**    | `1114437735692902481`                               |
| **Required**   | Yes (for XP flush, deploy, flush scripts)           |
| **If missing** | XP flush skips or errors; deploy script fails |

Used in: `scripts/deploy-commands.js`, `systems/xpFlushSystem.js`, `utils/xpFlush.js`, `utils/flushRedisToMongo.js`

---

### `CLIENT_ID`

|                |                                                       |
| -------------- | ----------------------------------------------------- |
| **Purpose**    | Discord application ID for slash command registration |
| **Example**    | `1127197280651464714`                                 |
| **Required**   | Deploy and dashboard command-visibility sync |
| **If missing** | `scripts/deploy-commands.js` and dashboard **Sync to Discord** fail |

---

## Command sync proxy

Use this when the **web** and **bot** run as separate deployments (e.g. two Coolify apps) and you do not want to copy `TOKEN` onto the web server.

| Variable | App | Purpose |
| -------- | --- | ------- |
| `SYNC_HTTP_PORT` | Bot | Enables internal HTTP sync server (e.g. `8787`) |
| `INTERNAL_SYNC_SECRET` | Bot + Web | Shared secret; web sends `Authorization: Bearer <secret>` |
| `BOT_INTERNAL_SYNC_URL` | Web | Internal URL to bot sync server (e.g. `http://ralevel-bot:8787`) |

**Bot** (already has `TOKEN`, `CLIENT_ID`, `GUILD_ID`):

```
SYNC_HTTP_PORT=8787
INTERNAL_SYNC_SECRET=your-long-random-secret
```

**Web** (does not need `TOKEN` or `CLIENT_ID` for sync):

```
BOT_INTERNAL_SYNC_URL=http://<bot-service-hostname>:8787
INTERNAL_SYNC_SECRET=your-long-random-secret
```

The bot service hostname is the Coolify/Docker internal service name. Do not expose `SYNC_HTTP_PORT` publicly.

---

## Clerk (web dashboard auth)

Required for `apps/web` only. Create an application at [dashboard.clerk.com](https://dashboard.clerk.com), enable **Restricted** sign-up mode with **Allowlist**, and enable Email + Password (optionally Email verification code for OTP).

| Variable | Purpose | Required |
| -------- | ------- | -------- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key (`pk_test_` / `pk_live_`) | Yes (web) |
| `CLERK_SECRET_KEY` | Clerk secret key (`sk_test_` / `sk_live_`) — server only | Yes (web) |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` | Sign-in page path | Yes (web) |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | Sign-up page path | Yes (web) |
| `NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL` | Redirect after sign-in (e.g. `/`) | Recommended |
| `NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL` | Redirect after sign-up (e.g. `/`) | Recommended |
| `DASHBOARD_ADMIN_EMAILS` | Comma-separated emails always allowed into the dashboard, on top of the Settings → Access list. They also always have [report access](systems.md#20-private-reports). For local dev against a fresh database. | No |
| `DASHBOARD_URL` | The dashboard's address, e.g. `https://dashboard.example.com`. Read by the **bot** for the link in private report notices. Without it they say where to look instead. | No |

Used in: `apps/web` middleware, API routes, and Clerk components. Allowlisted emails are managed via **Settings → Access** in the dashboard (stored in MongoDB, and copied to Clerk where its plan allows).

---

## Channel variables

| Variable                   | Purpose                                           | Required        | If missing                          |
| -------------------------- | ------------------------------------------------- | --------------- | ----------------------------------- |
| `APPLICATION_CHANNEL`      | Certificate application panel channel             | For certs       | Certificate apply flow breaks       |
| `REVIEW_CHANNEL`           | Staff review channel for certificate applications | For certs       | Review messages not posted          |
| `CERT_UPDATES_CHANNEL`     | Public certificate status updates                 | For certs       | Status updates not posted           |
| `GRAPHIC_CHANNEL`          | GFX team task channel                             | For tasks       | Task commands fail in wrong channel |
| `DEV_CHANNEL`              | Dev team task channel                             | For tasks       | Same                                |
| `WRITER_CHANNEL`           | Writer team task channel                          | For tasks       | Same                                |
| `WELCOME_CHANNEL`          | New member welcome embeds                         | For welcome     | Welcome system silently fails       |
| `MOD_ACTION_CHANNEL`       | Mod notifications for confessions                 | For confessions | Confession mod alerts not sent      |
| `VENT_CHANNEL`             | Public confession posting channel                 | For confessions | Approved confessions not posted     |
| `MOD_LOG_CHANNEL_ID`       | Moderation action embeds                          | For mod logs    | Mod actions not logged to channel   |
| `LEVELUP_CHANNEL_ID`       | XP rank-up announcements                          | For XP ranks    | Level-up messages not sent          |
| `QOTD_REMINDER_CHANNEL_ID` | QOTD daily reminder channel                       | Optional        | QOTD scheduler logs warning, skips  |
| `MOD_MAIL_CHANNEL_ID`      | Fallback forum ID for modmail (prefer dashboard)  | Optional        | Needed only if guild config unset     |
| `ADMIN_MOD_MAIL_CHANNEL_ID`| Fallback forum ID for admin modmail               | Optional        | Needed only if guild config unset     |
| `MOD_DM_CHANNEL_ID`        | Fallback forum ID for moderator DMs (`/dm`)       | Optional        | Needed only if Channels key `modDm` unset |

---

## Staff and permission roles

These map to role groups in `permissions.config.js`. If a role ID is missing/undefined, users with that role cannot pass permission checks for affected commands. A command whose roles are **all** unset is blocked for everyone, admins included.

| Variable                                | Role group                   | Used for                                          |
| --------------------------------------- | ---------------------------- | ------------------------------------------------- |
| `ADMIN_ROLE_ID`                         | `admin`                      | Broad admin access, certificate approval          |
| `GFX_HEAD_ROLE_ID`                      | `gfxHead`                    | Task management                                   |
| `DC_HEAD_ROLE_ID`                       | `dcHead`                     | Discord/community head commands                   |
| `RDT_HEAD_ROLE_ID`                      | `rdtHead`                    | Reddit head (defined, rarely used in command map) |
| `HLP_HEAD_ROLE_ID`                      | `hlpHead`                    | Helper head, rep management                       |
| `COMM_HEAD_ROLE_ID`                     | `commHead`                   | Communications head (defined, rarely used)        |
| `GENERAL_STAFF_ROLE_ID`                 | `generalStaff`               | Announce, audit, add/remove role                  |
| `SR_MOD_ROLE_ID`                        | `srMods`                     | Senior mod commands                               |
| `JR_MOD_ROLE_ID`                        | `jrMods`                     | Junior mod commands                               |
| `TRIAL_MOD_ROLE_ID`                     | `trialMods`                  | Trial mod commands                                |
| `REDDIT_MOD_ROLE_ID`                    | `redditMods`                 | Reddit mod (defined, rarely used)                 |
| `SR_HELPER_ROLE_ID`                     | `srHelper`                   | Senior helper, cert eligibility                   |
| `JR_HELPER_ROLE_ID`                     | `jrHelper`                   | Junior helper (defined, rarely used)              |
| `LEAD_DESIGNER_ROLE_ID`                 | `leadDesigner`               | Lead designer (defined, rarely used)              |
| `DESIGNER_ROLE_ID`                      | `designer`                   | Task claim/finish                                 |
| `TRIAL_DESIGNER_ROLE_ID`                | `trialDesigner`              | Trial designer task access                        |
| `RESOURCE_CONTRIBUTOR_ROLE_ID`          | `resourceContributor`        | Optional cert reward role                         |
| `ENGAGEMENT_COORDINATOR_ROLE_ID`        | `EngagementCoordinator`      | Engagement roles                                  |
| `ENGAGEMENT_SPECIALIST_ROLE_ID`         | `EngagementSpecialist`       | Engagement roles                                  |
| `ENGAGEMENT_TRIAL_ROLE_ID`              | `EngagementTrial`            | Engagement trial (see naming note below)          |
| `IAL_AGENT_ROLE_ID`                     | `ialAgent`                   | Internal affairs agent                            |
| `INTERNAL_AFFAIR_AND_LOGISTICS_ROLE_ID` | `internalAffairAndLogistics` | IAL role                                          |
| `WRITER_ROLE_ID`                        | `writer`                     | Writer role                                       |
| `BOOSTER_ROLE_ID`                       | `booster`                    | 2× message XP in Redis tracker                    |

**Required for correct permissions:** All of the above that appear in `permissions.config.js` command mappings.

---

## Reputation tier roles

| Variable                | Tier threshold   | Read by                                           |
| ----------------------- | ---------------- | ------------------------------------------------- |
| `GIGACHAD_ROLE_ID`      | 1000+ rep        | `systems/reputation.js`, `utils/assignRepRole.js` |
| `EXPERT_ROLE_ID`        | 500+ rep         | Same                                              |
| `ADVANCED_ROLE_ID`      | 100+ rep         | Same                                              |
| `INTERMEDIATE_ROLE_ID`  | 50+ rep          | Same                                              |
| `ROLE_BEGINNER_ROLE_ID` | 10+ rep          | `systems/reputation.js`, `utils/assignRepRole.js` |
| `BEGINNER_ROLE_ID`      | Permissions only | `permissions.config.js`                           |

**Naming mismatch:** Reputation auto-assignment reads `ROLE_BEGINNER_ROLE_ID`. If your `.env` only sets `BEGINNER_ROLE_ID`, the Beginner rep tier role will not be assigned automatically. Set both to the same role ID.

---

## Optional variables

### `DISABLED_CHANNELS`

|                |                                                    |
| -------------- | -------------------------------------------------- |
| **Purpose**    | Channel IDs where automatic reputation is disabled |
| **Example**    | `["1129785430326394892","1446768750509686925"]`    |
| **Required**   | No                                                 |
| **If missing** | Reputation runs in all channels                    |

Uses substring matching: `process.env.DISABLED_CHANNELS.includes(channelId)`. A JSON-like string works because the channel ID appears as a substring.

Used in: `systems/messageRouter.js`

---

### `DISABLED_CATEGORIES`

|                |                                                     |
| -------------- | --------------------------------------------------- |
| **Purpose**    | Category IDs where automatic reputation is disabled |
| **Example**    | `["1330029371934773268"]`                           |
| **Required**   | No                                                  |
| **If missing** | Reputation runs in all categories                   |

Used in: `systems/messageRouter.js`

---

### `STAFF_CHANNEL_IDS` (deprecated)

|                |                                                                    |
| -------------- | ------------------------------------------------------------------ |
| **Purpose**    | Legacy comma-separated staff channel IDs. New configs merge these into `DISABLED_CHANNELS` instead. |
| **Example**    | `1446768750509686925,1484060981658390579,1450047433433415733`      |
| **Required**   | No                                                                 |
| **If missing** | No effect on reputation gating                                     |

Prefer adding staff channels to `DISABLED_CHANNELS` (or the disabled channels list in the web dashboard). Existing `STAFF_CHANNEL_IDS` values are migrated into `DISABLED_CHANNELS` when guild config is loaded or saved.

Used in: `packages/db/src/defaultGuildConfig.js` (seed only; merged into `disabledChannels`)

---

### `MOD_MAIL_CHANNEL_ID`

|                |                                                              |
| -------------- | ------------------------------------------------------------ |
| **Purpose**    | Fallback Discord forum channel ID for modmail when guild config `modmail.forumChannelId` is unset |
| **Example**    | `1532395293599862834`                                        |
| **Required**   | No (prefer dashboard `/settings/modmail`)                    |
| **If missing** | Users DMing the bot cannot open tickets unless forum is set in guild config |

Preferred: set the forum channel in the web dashboard (**Settings → Modmail**), after registering it on **Settings → Channels**.

Used in: `apps/bot/systems/modmail.js`, `apps/bot/commands/modmail/close-ticket.js` (env fallback only)

---

### `ADMIN_MOD_MAIL_CHANNEL_ID`

|                |                                                              |
| -------------- | ------------------------------------------------------------ |
| **Purpose**    | Fallback Discord forum channel ID for admin modmail when guild config `modmail.adminForumChannelId` is unset |
| **Example**    | `1532395293599862834`                                        |
| **Required**   | No (prefer dashboard `/settings/modmail`)                    |
| **If missing** | Categories with **Route to admin modmail** cannot open tickets unless the admin forum is set in guild config |

Preferred: set the admin forum channel in the web dashboard (**Settings → Modmail**), after registering it on **Settings → Channels**. Categories only use this forum when their admin toggle is on.

Used in: `apps/bot/systems/modmail.js`, `apps/bot/commands/modmail/close-ticket.js` (env fallback only)

---

### `MOD_DM_CHANNEL_ID`

|                |                                                              |
| -------------- | ------------------------------------------------------------ |
| **Purpose**    | Fallback Discord forum channel ID for moderator DMs when the guild config channel key `modDm` is unset |
| **Example**    | `1552547172803940473`                                        |
| **Required**   | No (prefer dashboard **Settings → Channels**, key `modDm`)   |
| **If missing** | `/dm` replies that moderator DMs aren't set up               |

Must be a forum channel, and must not be the same channel as either modmail forum (the bot refuses `/dm` if it is).

Used in: `apps/bot/systems/modDm.js` (env fallback only)

---

### `MOD_ROLES`

|                |                                                              |
| -------------- | ------------------------------------------------------------ |
| **Purpose**    | Comma-separated mod role IDs for certificate status commands |
| **Example**    | `1233291596695343134,1114451108811767928`                    |
| **Required**   | No                                                           |
| **If missing** | Certificate status mod checks only use `ADMIN_ROLE_ID`       |

Used in: `commands/certificates/certificate-status.js`, `certificate-status-mod.js`, `mark-cert-delivered.js`

---

### `NODE_ENV`

|                |                                          |
| -------------- | ---------------------------------------- |
| **Purpose**    | Set to `production` in Dockerfile        |
| **Required**   | No                                       |
| **If missing** | No effect — not read by application code |

---

## Known configuration bugs

Document these for maintainers. Fixing them requires code changes.

| Issue                    | Code expects               | Config may have                                 | Impact                                      |
| ------------------------ | -------------------------- | ----------------------------------------------- | ------------------------------------------- |
| Beginner rep role        | `ROLE_BEGINNER_ROLE_ID`    | `BEGINNER_ROLE_ID` only                         | Beginner tier role not auto-assigned        |
| Engagement trial         | `ENGAGEMENT_TRIAL_ROLE_ID` | `ENGAGEMENT_TRIALIST_ROLE_ID`                   | Role group is `undefined` in permissions    |
| Set nickname permissions | Slash name `setnickname`   | Config key `set-nickname`                       | Role gate bypassed — command appears public |
| Set helper permissions   | Slash name `sethelper`     | Config key `set-helper`                         | Role gate bypassed                          |
| Softban permissions      | —                          | Not in permissions.config                       | Only Discord permission bits apply          |
| Cert delivered channel   | `CERT_UPDATES_CHANNEL`     | `mark-cert-delivered.js` reads `REVIEW_CHANNEL` | Updates posted to wrong channel             |

---

## Environment by feature

Quick reference for which variables each feature needs:

| Feature                 | Required variables                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| Bot startup             | `TOKEN`, `MONGO_URI`, `REDIS_URL`                                                                     |
| Slash command deploy    | `TOKEN`, `CLIENT_ID`, `GUILD_ID`                                                                      |
| Message tracking + XP   | `GUILD_ID`, `BOOSTER_ROLE_ID`, `LEVELUP_CHANNEL_ID`                                                   |
| Reputation              | Tier role IDs, optional `DISABLED_CHANNELS` / `DISABLED_CATEGORIES` (legacy `STAFF_CHANNEL_IDS` merged into `DISABLED_CHANNELS`) |
| Certificates            | `APPLICATION_CHANNEL`, `REVIEW_CHANNEL`, `CERT_UPDATES_CHANNEL`, `ADMIN_ROLE_ID`, `SR_HELPER_ROLE_ID` |
| Confessions             | `MOD_ACTION_CHANNEL`, `VENT_CHANNEL`                                                                  |
| Modmail                 | Guild config `modmail` (fallback `MOD_MAIL_CHANNEL_ID`, `ADMIN_MOD_MAIL_CHANNEL_ID`)                  |
| Moderator DMs           | Guild config channel `modDm` (fallback `MOD_DM_CHANNEL_ID`)                                           |
| Tasks                   | `GRAPHIC_CHANNEL`, `DEV_CHANNEL`, `WRITER_CHANNEL`, designer role IDs                                 |
| Welcome                 | `WELCOME_CHANNEL`                                                                                     |
| QOTD                    | `QOTD_REMINDER_CHANNEL_ID`                                                                            |
| Mod logging             | `MOD_LOG_CHANNEL_ID`                                                                                  |
| All restricted commands | All `*_ROLE_ID` variables in `permissions.config.js`                                                  |

See also: [Setup](setup.md) · [Deployment](deployment.md) · [Troubleshooting](troubleshooting.md)
