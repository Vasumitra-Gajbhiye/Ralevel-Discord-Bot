# Troubleshooting

Common problems and fixes for the r/alevel Discord bot. Organized by symptom.

For setup basics, see [Setup](setup.md). For configuration reference, see [Environment Variables](environment-variables.md).

---

## Startup failures

### `REDIS_URL is required`

**Symptom:** Bot crashes immediately on start with:

```
Error: REDIS_URL is required
    at Object.<anonymous> (/app/redis.js:4:9)
```

**Cause:** `REDIS_URL` is missing or empty in `.env` or Coolify env panel.

**Fix:**

1. Set `REDIS_URL` in your environment
2. Local: `REDIS_URL=redis://127.0.0.1:6379` and `pnpm redis:up` (OrbStack/Docker)
3. Production: use Coolify Redis internal URL
4. Verify: `docker compose -f docker-compose.dev.yml exec redis redis-cli ping` → `PONG`

---

### Discord login failed / `Error [TokenInvalid]`

**Symptom:** Bot fails to connect; error mentions invalid token.

**Cause:** Wrong, expired, or regenerated `TOKEN`.

**Fix:**

1. Go to [Discord Developer Portal](https://discord.com/developers/applications) → Your App → Bot
2. Reset Token and copy the new value
3. Update `TOKEN` in `.env` or Coolify
4. Restart the bot

---

### `Error: Used disallowed intents`

**Symptom:** With `PRIVILEGED_INTENTS=true`, the bot exits on login with `[intents] Discord rejected the gateway connection (4014: disallowed intents)`. With `auto` (the default), it logs `[intents] Discord refused the requested intents (4014); trying the next combination.` and tries each privileged intent separately before falling back to standard intents. The successful startup line includes `(Discord refused an earlier intent combination with 4014) — degraded: ...`.

**Cause:** The bot requested Server Members / Message Content, but Discord hasn't granted them to this application. Either the toggles are off, or the app is over Discord's 10,000-user threshold and doesn't have approved access through Privileged Intent Review. Over the threshold, the portal toggles alone aren't enough.

**Fix:**

1. Check what Discord has actually accepted. With `PRIVILEGED_INTENTS=auto` (the default), the startup log line `[intents] mode=auto members=… messageContent=…` shows the intents after a successful login.
   To see what the application itself has, read `flags` from `GET /applications/@me` with the production bot token. If both the normal and `_LIMITED` flags are missing for Server Members (bits 14/15) and Message Content (bits 18/19), neither intent is enabled for that application.
   Enabling them with `PATCH /applications/@me` gives a clear answer about approval: Discord returns `APPLICATION_MAX_INTENTS_EXPOSURE_REACHED` ("It must be reviewed for Privileged Intents before any more can be added") when the app is over the user threshold without an approval in effect.
2. To get the bot online right away, set `PRIVILEGED_INTENTS=auto` (or `false`) and restart. `auto` keeps any privileged intent Discord accepts and falls back to standard intents if both are refused. Dependent features degrade (see [`PRIVILEGED_INTENTS`](environment-variables.md#privileged_intents)).
3. Under the threshold: Developer Portal → Your App → Bot → enable **Server Members Intent** and **Message Content Intent**, save, and restart.
4. Over the threshold: apply for access through Privileged Intent Review in the Developer Portal. Once approved, restart; `auto` re-enables everything.

---

### MongoDB connection timeout

**Symptom:**

```
MongooseServerSelectionError: connect ETIMEDOUT
```

Or bot starts but DB commands fail silently.

**Cause:** IP not whitelisted in Atlas, wrong URI, or VPN blocking connection.

**Fix:**

1. MongoDB Atlas → Network Access → Add your current IP (or Coolify server IP)
2. Verify `MONGO_URI` username, password, and cluster hostname
3. Disable VPN and retry
4. Test URI with `mongosh "<MONGO_URI>"`

---

### Bot online but slash commands missing

**Symptom:** Bot shows as online but typing `/` shows no bot commands.

**Cause:** Commands not deployed to Discord API.

**Fix:**

```bash
node scripts/deploy-commands.js
```

Requires `TOKEN`, `CLIENT_ID`, `GUILD_ID`. Commands appear immediately (guild-scoped).

Also verify the bot has `applications.commands` scope if re-inviting.

---

### Bot starts but crashes on first command

**Symptom:** Bot connects but commands fail with MongoDB errors.

**Cause:** `connectDB()` is not awaited in `index.js` — race condition on cold start.

**Fix (workaround):** Wait a few seconds after startup before testing commands. Permanent fix requires awaiting `connectDB()` before `client.login()` in code.

---

## Permission issues

### `You do not have permission to use this command`

**Symptom:** Ephemeral error when running a restricted command.

**Cause:** User lacks required role, or role ID missing from `.env`.

**Fix:**

1. Check `permissions.config.js` for the command's allowed roles
2. Verify the corresponding `*_ROLE_ID` env vars are set correctly
3. Ensure the user's Discord role ID matches an allowed role
4. Check for **name mismatches** (see below)

---

### `/setnickname` or `/sethelper` open to everyone

**Symptom:** Any member can use these commands despite being intended as staff-only.

**Cause:** Config key mismatch in `permissions.config.js`:

| Config key | Actual slash name |
|------------|-------------------|
| `set-nickname` | `setnickname` |
| `set-helper` | `sethelper` |

**Fix:** Update `permissions.config.js` to use the exact slash names:

```javascript
setnickname: [admin, dcHead, srMods, ialAgent],
sethelper: [admin, hlpHead, dcHead],
```

Then wait ~15 seconds for the bot to hot-reload GuildConfig (or restart if you changed code, not dashboard settings).

---

### `/softban` accessible to all members

**Symptom:** Non-staff can use `/softban`.

**Cause:** `softban` is not listed in `permissions.config.js`.

**Fix:** Add to permissions config:

```javascript
softban: [admin, dcHead, srMods, jrMods],
```

---

### Moderation command blocked on valid target

**Symptom:** "You cannot moderate this user" for a lower-ranked member.

**Cause:** Role hierarchy check in `systems/commands.js`.

**Fix:**

1. Ensure the moderator's highest role is above the target's highest role
2. Bot's role must be above both users' roles
3. Cannot moderate users with `@everyone` only if mod also has no roles

---

## Reputation issues

### Reputation not awarded on thank-you messages

**Symptom:** User says "thanks" but rep doesn't increase.

**Possible causes and fixes:**

| Cause | Fix |
|-------|-----|
| Channel in `DISABLED_CHANNELS` | Remove channel ID from env var |
| Category in `DISABLED_CATEGORIES` | Remove category ID from env var |
| User is rep-banned | Check with `/list-rep-ban` |
| Message not a reply or mention | Rep only triggers on replies/mentions with thank phrases |
| Already processed | Reputation system deduplicates by message ID |

---

### Beginner rep tier role not assigned

**Symptom:** User reaches 10+ rep but doesn't get Beginner role.

**Cause:** Code reads `ROLE_BEGINNER_ROLE_ID` but `.env` may only have `BEGINNER_ROLE_ID`.

**Fix:** Add to `.env`:

```
ROLE_BEGINNER_ROLE_ID=<same ID as BEGINNER_ROLE_ID>
```

Restart the bot.

---

## XP and message tracking

### XP not updating / ranks not changing

**Symptom:** User sends messages but XP stays at 0.

**Diagnosis steps:**

1. Check Redis has pending message counts:
   ```bash
   redis-cli HGETALL xp:pending:<GUILD_ID>
   ```
2. Check flush ran (logs every ~90s when there is pending data):
   ```
   [xpFlush] flushId=... users=N granted=M
   ```
3. Check MongoDB user document:
   ```javascript
   db.users.findOne({ _id: "<userId>" })
   ```
4. Verify `GUILD_ID` and booster role config / `BOOSTER_ROLE_ID` are set

**Common causes:**

| Cause | Fix |
|-------|-----|
| Redis not running | Start Redis, set `REDIS_URL` |
| Flush lock stuck | Check `GET xp:flush:lock:<guildId>` — delete if stale |
| Wrong `GUILD_ID` | Must match the server where messages are sent |
| User XP-banned | Check `XpBan` collection / `/xp-ban-list` |
| Waiting for flush | Pending XP shows on `/my-xp`; Mongo updates within ~90s |

---

### Double flush / stuck flush

**Symptom:** Flush appears stuck or draining keys linger after a crash.

**Cause:** Redis lock `xp:flush:lock:{guildId}` or orphan keys `xp:draining:{guildId}:{flushId}`.

**Fix:**

- If lock is stale: `redis-cli DEL xp:flush:lock:<GUILD_ID>`
- Orphan drains are resumed automatically on bot startup; ledger + `appliedFlushIds` prevent double-counting
- Do not run multiple bot instances

---

## Sticky messages

### Sticky not reposting

**Symptom:** Sticky message never reappears after threshold messages.

**Fix:**

1. Verify sticky exists: `/sticky list`
2. Check bot loaded cache on startup: log should show `Loaded N stickies into cache`
3. Ensure sticky is `enabled: true` in MongoDB
4. Default threshold is 8 messages — send enough messages in the channel
5. Bot must have permission to send/delete messages in the channel

---

### Sticky content outdated after edit

**Symptom:** Edited sticky still shows old content.

**Fix:** Use `/sticky edit` (updates MongoDB + cache). If cache is stale, restart the bot to reload from MongoDB.

---

## QOTD

### QOTD reminder not sending

**Symptom:** No daily QOTD reminder at 6 AM IST.

**Fix:**

1. Set `QOTD_REMINDER_CHANNEL_ID` in env
2. Ensure a `QotdRotation` document exists in MongoDB with `enabled: true` and non-empty `modOrder`
3. Check logs for `[QOTD] Skip:` messages explaining why
4. Use `/qotd-status` to inspect rotation state

---

## Polls

### Poll not closing at deadline

**Symptom:** Poll stays active past its deadline.

**Fix:**

1. Verify poll has a `deadline` set in MongoDB
2. Check bot logs for poll sweeper errors (runs on an adaptive schedule, up to 5 min between checks when idle)
3. Bot needs permission to edit the poll message in the channel
4. Manually close by editing the poll in MongoDB: `{ status: "closed" }`

---

### Poll vote not registering

**Symptom:** User clicks vote button but count doesn't change.

**Fix:**

1. Check user has one of the `allowedRoleIds` on the poll
2. Verify poll status is `active`
3. Check MongoDB `pollvotes` collection for the vote document
4. Run `npm run verify:poll-votes` to test vote logic

---

## Certificates

### Certificate updates posted to wrong channel

**Symptom:** Certificate delivery updates appear in review channel instead of public updates channel.

**Cause:** Bug in `commands/certificates/mark-cert-delivered.js` — reads `REVIEW_CHANNEL` instead of `CERT_UPDATES_CHANNEL`.

**Fix:** Code change required. Until fixed, manually post updates to `CERT_UPDATES_CHANNEL`.

---

## Confessions

### Confession approve button fails

**Symptom:** Mod clicks Approve but nothing happens or error occurs.

**Cause:** Known bug — approve handler references undefined `replyText` / `attachment` variables in `systems/confessions.js`.

**Fix:** Code change required. Check bot logs for the specific error.

---

## Deployment issues

### Canvas/welcome image fails in Docker

**Symptom:** Welcome images fail; error about native modules.

**Cause:** Missing native build dependencies in Docker image.

**Fix:** Dockerfile already includes `python3`, `make`, `g++`. Rebuild the image. If still failing, check `@napi-rs/canvas` version compatibility with Node 20.

---

### Environment variables not applied after Coolify update

**Symptom:** Changed env var but bot still uses old value.

**Fix:** Restart/redeploy the application in Coolify after changing env vars. Coolify does not hot-reload env changes.

---

## Development tips

| Tip | Detail |
|-----|--------|
| Use `npm run dev` | Nodemon auto-restarts on file changes |
| Run verify scripts | After changing core systems: `npm run verify:*` |
| Check Coolify logs | Production issues — filter for `ERROR`, `FINALIZE`, `QOTD`, `Redis` |
| VPN blocks Atlas | Disable VPN when MongoDB won't connect locally |
| Permission / GuildConfig changes | No restart needed — bot hot-reloads within ~15s |
| Command changes | Always run `node scripts/deploy-commands.js` after adding/editing commands |

---

## Known bugs (require code fixes)

| Bug | Location | Impact |
|-----|----------|--------|
| Permission name mismatch | `permissions.config.js` | `setnickname`, `sethelper` bypass role gate |
| `softban` not in permissions | `permissions.config.js` | Public access |
| Beginner role env var name | `systems/reputation.js` | Tier role not assigned |
| Confession approve path | `systems/confessions.js` | Approve button broken |
| Cert delivered channel | `mark-cert-delivered.js` | Wrong channel for updates |
| `connectDB()` not awaited | `index.js` | Race on cold start |

---

## Getting help

If none of the above resolves your issue:

1. Check Coolify/terminal logs for the full error stack trace
2. Verify all env vars against [Environment Variables](environment-variables.md)
3. Run relevant verify script (`npm run verify:*`)
4. Ask in the team Discord server with: error message, what you tried, and relevant log lines

---

## Related docs

- [Setup](setup.md) — initial configuration
- [Deployment](deployment.md) — production setup
- [Systems](systems.md) — how each system works
- [Database](database.md) — inspect Redis keys and MongoDB collections
