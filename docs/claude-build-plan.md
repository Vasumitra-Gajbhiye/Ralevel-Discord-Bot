# r/alevel bot · Phased build plan for Claude

**First release goal** — A student can open a readable periodic table, look up an element, find a formula and reach the right study material from Discord. The second release gets unanswered questions to helpers and keeps reporting private. Later releases turn good explanations into reusable answers and help students navigate results and exam dates.

This combines [roadmap](community-roadmap.md) recommendations **1–4, 6–9 and 15** with moderation points, XP perks, private channels and specific staff requests from the server notes. The [pilot checklist](community-pilot.md) supplies test scenarios. Leave out mistake tracking, revision plans, examiner challenges, clinics, moderator shift digests, timed study sessions, focus mode and unrelated features.

**Two separate systems** · Moderation points are penalties. An enabled policy bans a member when their active total reaches the configured threshold. Existing XP rewards chat activity and unlocks rank perks. Neither can cancel or increase the other. Reputation continues to recognise helpful answers separately.

## How to use the prompts

Use **one session per phase** in Claude Code. Start with 0. Keep one branch and one draft PR per implementation phase, with small commits for its blocks. Review and merge each PR yourself before running a dependent phase. If a prerequisite is missing on main, identify it before beginning dependent work. Phases 0 and 8 stay read-only.

Copy this prompt and change the phase identifier. You can also run a single block by pasting its own prompt.

```text
CURRENT PHASE: Points

Read docs/claude-build-plan.md and follow its shared instructions. Run every block belonging to CURRENT PHASE in order. The block-level "only" instructions limit each step within the phase. Use one branch and one draft PR for the whole phase. Test and commit each completed step, review the full diff and report results, omissions and manual verification needs. Stop before the next phase. For 0 and 8, follow the read-only prompt instead.
```

| Phase | Prompts in order | Result you can inspect | Depends on |
| --- | --- | --- | --- |
| [0](#phase-0) | 0 | Repository check and exact first change, no files changed | Merged docs |
| [Points](#phase-points) | Points A, Points B, Points C | Configurable penalties, threshold bans, expiry, reversals and audit history | 0 |
| [XP](#phase-xp) | XP A, XP B, XP C | Activity XP, next perk, permissions and exclusive colour roles | 0 |
| [1](#phase-1) | 1A, 1B | Subject restrictions and a public-facing exam status lookup | 0 |
| [Rooms](#phase-rooms) | Rooms A, Rooms B | Personal text and voice channels, invites and expiry | XP and 1B |
| [2](#phase-2) | 2A, 2B | Periodic table, 118 element cards, formulas, units and official reference links | 1B |
| [3](#phase-3) | 3A, 3B, 3C | Website-backed resource search, better definitions and released paper lookup | 2B |
| [4](#phase-4) | 4A, 4B | Private incident reports and a staff review queue | 1B |
| [5](#phase-5) | 5A, 5B | Structured helper requests, claims and solved replies | 3A and 4B |
| [6](#phase-6) | 6 | Reviewed answers reused across the community | 3A and 5B |
| [7](#phase-7) | 7A, 7B, 7C | Results guide, official timetable finder and optional reminders | 1B and 3A. 7C also needs 7B |
| [Staff](#phase-staff) | Staff A | Department eligibility, leave labels and staff activity counts | 0 |
| [8](#phase-8) | 8 | Release review, evidence and an operator checklist | Completed release scope |

**Suggested milestones** · Run Points after preflight, then XP for an engagement preview. These phases are independent. Rooms can wait until after the first academic release. Keep the original phase numbers for work already in progress. Run 1 through 3C for academic search. Complete 4B and repeat the phase 8 review before any student pilot. Add 5A through 6 once helpers have capacity. Pull 7A or 7B forward for results or timetable season. Keep reminders last because they introduce personal data and delivery risk. If exams are near, do phase 4 immediately after phase 1. A merged PR never grants permission to deploy.

### Shared instructions for Claude

These apply to every block that refers to this file.

1. Read repository instructions, then the relevant parts of `docs/community-roadmap.md` and `docs/community-pilot.md`. Inspect the current code and Git state. Reuse what is present. Ask only for genuinely missing decisions. Implement only the requested block or phase. Keep changes inside this bot repo. Website and Reddit projects are read-only context. No community posts or messages.
2. For each implementation session, branch once from freshly fetched `origin/main` on a new `feature/...` or `fix/...` branch. Preserve user work. Make small commits using `vasumitragajbhiye20@gmail.com`. Never add AI attribution, secrets or environment files. Run all hooks normally. If a hook fails or cannot run, stop and report it. Push only the new branch and open a draft PR against main. Never merge, force-push, hard reset or delete existing files or branches without explicit approval. Read-only blocks make no commits or PRs.
3. No production database, migrations, deployment, Discord registration, bot startup, external webhooks or live messages. The bot's current `test` script runs `node .` and startup can register commands. Inspect scripts first. Use offline fixtures and stubs for Discord, MongoDB, Redis and network calls. Never require a real token or real user data for tests.
4. Keep the existing CommonJS, discord.js and dashboard patterns. Inspect `apps/bot/systems/commands.js`, `apps/bot/utils/subcommandCommand.js`, `packages/db/src/defaultGuildConfig.js` and the generated catalogue. Baseline is 97 slash commands and one message action. Add only two top-level slash commands across the plan, `/study` and `/resource`. Extend existing commands in place. Keep permissions and reply visibility consistent with the dashboard. Do not assume a handler's ephemeral flag survives the dispatcher. Autocomplete runs before the normal role checks. Apply restrictions to it too.
5. Use guild-scoped configuration and fresh permission checks. Default new features off for existing guilds until explicitly enabled. Recheck relevant subject restrictions on every new academic lookup, button, modal, autocomplete and delayed action, including from another channel. Keep status and reporting available. Never send pings from user input, store raw queries, auto-publish community content or infer an exam start from a channel lock.
6. When command payloads change, regenerate the tracked catalogue using the repo exporter with Redis stubbed or isolated to a disposable local service. Check the diff and verify a second run is identical. Do not deploy. Run `pnpm lint`, `pnpm --filter @ralevel/web exec tsc --noEmit --incremental false`, `pnpm --filter @ralevel/bot verify:command-limits`, relevant existing offline verifiers, new offline tests and `git diff --check`. Keep checks runnable from the repo root. Never weaken a test to go green.
7. Update the relevant command or system docs. End with the draft PR link, what changed, one example interaction, checks passed/failed/skipped, remaining content review, the disable path and the next eligible block. State exactly what still needs test-guild verification. Do not start another phase.

### Interaction contract

| Member action | Intended output |
| --- | --- |
| Staff `/points view`, `add`, `remove`, `reset` | Authorised penalty management with reasons, expiry, audit records and actual enforcement outcomes |
| `/my-xp` → **Perks** | Confirmed and pending XP, earned benefits, next unlock, colour picker and eligible room controls |
| `/study table` | Mobile-friendly link to the interactive periodic table plus instructions for element lookup |
| `/study element query:Mg` | Magnesium card. Name, symbol and atomic number resolve to the same record |
| `/study formula query:kinetic energy` | Formula, variables, SI units, conditions of use and a source |
| `/resource query:9702 2.1 practice` | Best verified match, up to two alternatives, or an honest fallback |
| `/resource query:9702/21 mj22 ms` | Confirm the component and series. Link only to a verified released scheme or clearly named archive |
| `/define term:half-life` | Existing lookup with clearer subject choices, examples and sources where reviewed |
| `/study status subject:physics` | Current discussion restriction and relevant rules. No personal timetable |
| **Report privately** on a message | Private confirmation, then a case visible only to authorised moderators |
| `/helper` and **Mark solved** | Preview, subject thread, reply selection and optional existing Give Rep action |
| `/study results`, `/study exams`, `/study reminders` | Separate official results, timetable and personal reminder flows |

## Phase 0

### 0 · Read-only preflight

```text
Read docs/claude-build-plan.md including its shared instructions. Do block 0 only, read-only. Verify the roadmap and pilot docs are on main, count actual registered payloads offline, and trace one slash command, one autocomplete path, one context menu and the dashboard permission/visibility path. Check how exam subjects, channel IDs, overlapping locks, privacy deletion and feature flags work. Find the website study catalogue if the companion repository is available. Do not assume its public API exists.

Trace /warn and /timeout through point settings, active totals, threshold enforcement, reversals, unban and staff logs. Distinguish existing features from unverified production settings. Also trace message tracking through pending XP, grant persistence, rank assignment, admin edits and privacy deletion. Compare the default ladder with the perk table. Check role hierarchy, installed permission flags and test-guild assumptions without querying Discord. Return a concise readiness table with file paths, reusable code, unknowns and offline test commands. Identify the smallest safe changes for Points A, 1A and XP A. If the existing implementation already covers a later block, explain what can be skipped. No file edits, PR, bot startup or production access.
```

## Phase Points

**Moderation only** · Extend the existing [point ledger](../packages/db/src/models/ModPoint.js), [moderation logic](../apps/bot/utils/modPoints.js), [staff command](../apps/bot/commands/moderation/points.js) and dashboard pages under **Moderation → Points** and **Point ledger**. The [repository defaults](../packages/db/src/defaultGuildConfig.js) have the feature off. The live guild settings were not inspected. Preserve the existing enabled state, values, threshold, notices, expiry, appeal and message-deletion choices. Do not introduce a second ledger, reset totals or enable auto-bans as part of development.

**Example fixture only** · If a test guild sets a formal warning to 3, a timeout up to two hours to 2, a longer timeout to 3 and a threshold of 10, two warnings and a short timeout give 8 active points. A further short timeout reaches 10 and triggers one ban. If one warning expires first, the same action leaves 7 and there is no ban. These numbers illustrate the flow. Never apply them to defaults, existing guilds or historical entries.

### Points A · Check configuration and scoring

```text
Read docs/claude-build-plan.md including the Points policy and shared instructions. Implement Points A only. Trace the existing moderation.points settings, normalizer, dashboard, point ledger and verify:mod-points tests before editing. Preserve all saved settings and defaults. Extend the existing configurable policy with an opt-in short/long timeout split, an inclusive duration cutoff and separate values. Absent or disabled split settings must keep the existing single timeout value for every duration. When editing, initialise both amounts from the guild's current timeout value. Never silently select the example policy.

Reuse the scoring path for formal warnings, timeouts, kicks, softbans and authorised manual additions. Verbal warnings remain zero. Show a read-only preview of an example sequence in the dashboard, with the notice range, threshold, expiry behaviour and appeal settings visible. Require server-side permissions and validation. Keep XP, rep, private reports, staff productivity and appeal decisions out of scoring. Test old configs, disabled mode, invalid inputs, zero values, two custom policies, and just below, exactly at and above a configured cutoff. Do not change production settings.
```

### Points B · Reliable threshold enforcement

```text
Read docs/claude-build-plan.md including the Points policy and shared instructions. Implement Points B only. Use the existing enforcement path. Count active, unexpired penalties for the intended member and guild. Audit guild scoping carefully because the current ledger uses userId. Do not assume ownership of ambiguous legacy rows. Preserve the current single-guild deployment and propose any required migration separately without running one.

Protect the preview, recording and enforcement sequence against concurrent actions and repeated interactions. A stable action must add points once. Base enforcement on the authoritative total and configured threshold, including overshoots. Keep the existing replacement behaviour for threshold-crossing timeouts, kicks and softbans. Preserve role hierarchy, configured notices, appeal eligibility and message deletion policy. A report alone never triggers a sanction. A settings save must never trigger a mass ban.

Test simultaneous actions, duplicate events, expired points, disabled mode, blocked DMs, missing permissions, restart after recording and a failed or uncertain Discord response. Keep an auditable failure for staff review. Never claim a DM or ban succeeded without confirmation. Do not duplicate penalties or blindly repeat a ban after a failure or unban. Run all enforcement tests with fakes.
```

### Points C · Reversals and audit history

```text
Read docs/claude-build-plan.md including the Points policy and shared instructions. Implement Points C only. Trace /untimeout, warning removal, unban, /points add, remove and reset. Show the actual reduction and new active total in the staff response and moderation history. Tie reversals to the original action and recorded amount, even if the policy changed. Never guess the latest unrelated timeout when the action cannot be matched. Avoid double subtraction. Show zero change if an entry already expired or was voided. Preserve historical records and existing appeal and unban behaviour.

Verify that manual additions and removals appear exactly once in staff logs. Show source, reason, actor, linked action ID, expiry, status and actual point change. Test retries, two successive timeouts, deleted and cleared warnings, a non-expiring manual entry, reset, unban and an invalid target. Confirm a successful unban clears that member's active penalties only and leaves XP untouched. Extend verify:mod-points. Include an operator checklist for reviewing the saved policy without changing it, a test-guild walkthrough and the disable path.
```

## Phase 1

### 1A · Shared restriction checks

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 1A. Add a small read-only policy helper and per-guild enable switches for the new feature groups. Reuse existing config validation, dashboard settings and permission controls. Leave all current commands and lock scheduling behaviour unchanged.

Trace packages/db/src/examLockingConfig.js, packages/db/src/models/ExamPaper.js and apps/bot/systems/examLockSystem.js. Resolve canonical subjects from configured mappings and the requested content, including thread parents. ExamPaper has channelIds. Do not assume a subjectId field or parse free-text labels. Consider all affected channels in the current guild, active scheduled windows, locked records, manual restrictions and overlapping windows. Determine how staff overrides are represented before using them. For missing mappings, ambiguous state or read failure return an explicit unavailable state for affected academic content. Keep unrelated subjects independent. Never write lock records or manipulate channel permissions.

Expose a simple decision and safe display reason for later commands. Test boundary times with a fake clock, overlaps, cancelled papers, cross-channel and cross-guild requests, stale locks, missing mappings, disabled flags and read failures. Prove the defaults work for existing configs without running migrations. Document how operators enable or disable each feature. No new slash commands yet.
```

### 1B · Exam discussion status

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 1B using 1A. Introduce the grouped /study command using buildSubcommandCommand and add /study status with an optional subject. Keep the existing staff /lock-status intact. Show only member-safe status, subject, last check time and relevant server rule or modmail link. Use the mapped channel if clear, otherwise offer a subject choice. Never reveal hidden channel names, staff-only notes, personal exam times or a premature all-clear. Unknown state must say it cannot be confirmed.

Use the existing rule cache with a link to https://ralevel.com/legal/discord-regulations as fallback. Test permissions, autocomplete, unknown status, overlapping restrictions, thread parents and role visibility through the real dispatcher with mocks. Verify one new slash command and no duplicate registrations. Include examples of restricted, unrestricted and unavailable results in the PR.
```

## Phase XP

**Member experience** · An active student runs `/my-xp` and sees “Rank 12 · 49,920 XP confirmed · 12 pending. GIF previews unlock at 50,000 XP. You need 80 confirmed XP.” **Perks** opens a private view listing available channels, active benefits and the next milestone. Students can check progress without posting another message. Avoid announcing every message or rewarding button spam.

The **Rank Perks** tab specifies the five benefits below. The example thresholds come from [the default ladder](../packages/db/src/defaultGuildConfig.js). Read actual values from **Settings → Ranks**. Check the configured mapping before enabling benefits. A shorter or reordered ladder must never silently move perks to the wrong role.

| Rank | Default XP | New benefit | Delivery |
| ---: | ---: | --- | --- |
| 11 | 20,000 | Bypass slowmode | Only in approved social channels using `BypassSlowmode` |
| 12 | 30,000 | Change own nickname | `ChangeNickname` only. Never grant authority over other members |
| 13 | 50,000 | GIFs | Enable link previews in selected channels, including ordinary link previews. No additional file upload permission |
| 14 | 75,000 | Exclusive colours | Select one existing allowlisted colour or return to default |
| 15 | 100,000 | Private room | Open **My rooms** with the same allowance as a booster |

**XP policy** · Preserve existing XP, grant benefits cumulatively and never charge a balance to use them. Ranks 1–10 retain their existing roles and can see the next perk. The bot currently awards one XP per counted message with a configurable booster multiplier (default 2×). Keep this path intact by default. Add a configurable cooldown and daily cap to reduce farming, keeping the booster multiplier. Enable the controls separately from perks. Model the time to each unlock before choosing numbers. At 100 eligible messages per day, a non-booster starting at zero would need 200 days for rank 11 and 1,000 days for rank 15. Changing caps without checking the ladder could make perks unreachable for most members.

**Boundaries** · `/points` records moderation penalties. `/my-rank` and Give Rep cover helpfulness. Never combine these with activity XP, a Community Department staff metric or points on Reddit. An XP ban currently stops earning. If staff suspend perks, record that decision separately from scoring. Preserve accumulated XP unless staff explicitly adjust it or the member requests deletion.

### XP A · Earning and persistence

```text
Read docs/claude-build-plan.md, the full XP policy and shared instructions. Implement XP A only. Reuse messageRouter, messageTracker, xpFlush, XpFlushGrant, rankSystem, the XP admin controls and Settings → Ranks. Preserve totals and the existing XP path for guilds that leave the new controls disabled. Add a preview of typical days to each milestone under proposed settings. Keep earning controls separate from the perks switch.

For optional anti-farming, count at most one eligible event per member per configured interval across the guild. Cap eligible events per day before applying the configured booster multiplier. Display the reset time and use a documented time zone. Prevent duplicate delivery, parallel workers, switching channels and restarts from bypassing limits. Respect XP bans, bot/webhook exclusions, disabled channels and categories including threads. Exclude private moderation traffic. Do not inspect or store message bodies. Keep actual message counts separate from XP credits. Preserve pending data on upgrade. A booster status change must not reprice previous awards under the new policy.

Check guild ownership on every lookup, including the current user-ID keyed model. Keep pending display and persisted awards consistent across retries and interrupted flushes. Extend privacy status and deletion to new records. Test with stubs and a fake clock, including two guilds, same-message redelivery, cap boundaries, reset, multi-worker races, disabled settings and orphan recovery. Never run the live Redis or DB scripts.
```

### XP B · Member progress and staff controls

```text
Read docs/claude-build-plan.md, the full XP policy and shared instructions. Implement XP B only. Extend /my-xp and existing level-up cards. Show confirmed versus pending XP, current rank, active perks and the amount needed for the next perk. Cover new members, max rank and a jump across several thresholds. Announce newly unlocked benefits once per actual promotion. Do not announce bulk backfills or staff corrections. No new slash command. Keep private controls and moderation reasons out of public messages.

Let authorised staff map stable ranks to approved perk roles, existing colour choices and allowed channels, enable each perk, suspend or restore a member's perks with a reason and preview who would gain or lose access. Validate the server-side configuration. Report conflicts with current rank roles and effective permissions, including perks already available to everyone. Reject privileged or unmanageable role mappings. If custom ranks cannot be mapped confidently, leave the relevant perks off. Include a dry run, explicit activation and a rollback preview. Test permissions, invalid IDs, stale configurations and unauthorised dashboard calls.
```

### XP C · Apply perks safely

```text
Read docs/claude-build-plan.md, the full XP policy and shared instructions. Implement XP C only. Derive cumulative benefits from committed XP. The existing rank handler replaces the old rank role. Maintain dedicated, staff-preconfigured perk roles independently so rank 14 retains ranks 11–13. Use minimal role changes and never rewrite the member's entire role list. Validate role hierarchy, managed roles, guild, permissions and effective channel overrides on every grant. Do not grant administrative permissions, SendMessages overrides, access to hidden channels or any bypass of timeouts or exam locks. Never create blanket server permission grants to make a perk work.

Implement a private colour picker with remove/reset. Verify the member, eligibility and colour allowlist on each click. Detect when a higher role masks a colour. Only remove roles actually managed by this feature. Track independent eligibility such as booster or staff grants and leave those intact. Reconcile existing eligible users after an approved preview, promotions, demotions, admin corrections, rejoin, suspension, deletion, config changes and transient failures. Use bounded retries and a staff-visible error state. Disabling should stop new grants and allow safe cleanup of managed access. No resends on replay.

Test one XP below, at and above every threshold, pending XP, bulk promotion, colour replacement, unauthorised clicks, member departure, role drift, manual grants and restart after partial failure. Verify a rank 13 to 12 downgrade loses only the GIF benefit when there are no independent grants. Keep room provisioning in the Rooms phase.
```

For role reviews, use the [Discord permission reference](https://docs.discord.com/developers/topics/permissions). `EmbedLinks` applies to other URL previews too. `AttachFiles` permits uploads beyond GIFs. Neither represents a GIF-only switch. Use only `EmbedLinks` in the approved channels. Verify both GIFs and ordinary links with a test role before enabling it.

## Phase Rooms

### Rooms A · Create and manage rooms

```text
Read docs/claude-build-plan.md and its shared instructions. Implement Rooms A only. The Booster Related notes specify one personal text channel and one personal voice channel per eligible booster at a time. Add My rooms to the private Perks view. Allow create, invite, remove invitee, rename and confirmed deletion independently for each room. Use the configured Boosters Exclusive category for text and Voice Channels category for voice. Make text invite-only. Everyone can see the voice channel but cannot connect without access. Give the owner and invitees appropriate access and retain Senior Moderator and Department Head oversight. Explain staff visibility before creation. Do not give members Manage Channels or moderation powers.

Use the existing booster role as the booster access source. Rank 15 and the booster role each independently qualify a member for the same room pair. Use the same controls and moderation access for both. A member with both gets one pair. Restrict controls to the owner and authorised staff. Persist only the minimum ownership and grant metadata. Validate categories and effective permissions before creation. Use atomic ownership reservations and recover from duplicate clicks, partial creation and restarts without extra channels. Test staff visibility, unrelated high roles, guests, revoked invitations and access from a different guild. Never create live rooms during implementation.
```

### Rooms B · Loss of eligibility and cleanup

```text
Read docs/claude-build-plan.md and its shared instructions. Implement Rooms B only. Recheck room eligibility on boost changes, rank changes, user departure, suspension, privacy deletion and restart. When a boost ends or a member drops below rank 15 and no independent entitlement remains, automatically clean up both bot-created rooms under the approved retention policy. Warn owners of this when creating a room. If another source remains, keep the pair. Distinguish a failed member lookup or outage from confirmed loss of eligibility. Recheck before deletion. Never delete by name, category alone or an unverified ID.

Provide moderator inspection and close controls, a cleanup preview, a disable switch and an audit trail without message contents. Enforce staff access after renames or invite changes. Prevent permission overrides from escaping server restrictions. Test expiry, boost restored during cleanup, dual entitlement, missing roles, stale buttons, manually removed channels, failed deletes and restart. Use fixtures only. Leave automatic deletion disabled until the owner explicitly approves it for the test guild.
```

## Phase 2

### 2A · Periodic table and element lookup

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 2A. Extend /study with table and element. Apply 1A for Chemistry. Make /study table useful on a phone with a prominent link to https://periodic-table.rsc.org/ and a short element lookup example. Avoid tiny images. No embedded web app needed.

Build /study element query:<name, symbol or atomic number> with local autocomplete capped at 25 choices. Accept Mg, magnesium and 12. Handle case, whitespace and common spelling variants. Prefer exact symbols over prefixes. Reject ambiguous or invalid input without guessing. Show name, symbol, atomic number, period, group where unambiguous, and source. Include a labelled relative atomic mass only when verified. Distinguish an unavailable standard atomic weight from an isotope mass number. Point students to their exam paper for board-specific rounding.

Use a checked-in, reusable, source-documented dataset covering all 118 elements. Verify values against authoritative sources such as https://www.ciaaw.org/abridged-atomic-weights.htm and document provenance, reuse terms and date. Do not copy proprietary descriptions, invent values or scrape pages on each request. If any field cannot be verified, omit it and document the gap.

Add offline checks for unique numbers 1–118, symbols and names, Mg/12 equivalence, Al, Fe, ambiguous prefixes, 0, 119, an element without a standard weight, autocomplete limits and locked-subject suppression. Include a phone-sized text preview in the PR.
```

### 2B · Formula and reference cards

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 2B. Add /study formula query:<term> with an optional subject and local autocomplete. Start with 12 reviewed-source cards split evenly between Cambridge Physics 9702 and Chemistry 9701. Include kinetic energy, wave speed, electrical power, amount of substance and concentration. Each card should show one equation in readable Unicode or plain text, variable meanings, compatible units, one condition or common error, course, applicable syllabus years and a direct source. Make ambiguous symbols prompt a choice.

Verify the current editions and updates on the Cambridge 9701 and 9702 subject pages linked in this plan. For each course include an official data or formula reference when actually available. Otherwise label the official syllabus link accurately. Do not assert a sheet will be supplied in an exam. Keep source records reusable by /resource. Do not build a solver, calculator or quiz.

Validate required fields, duplicate aliases, units, display length, bad links, wrong-board fallbacks and per-subject restrictions offline. Include a content-review table in the PR. Never claim human approval you do not have. Leave unreviewed entries disabled pending subject lead review.
```

Official starting points for 2B are [Cambridge Chemistry 9701](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-international-as-and-a-level-chemistry-9701/) and [Cambridge Physics 9702](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-international-as-and-a-level-physics-9702/).

## Phase 3

### 3A · Resource finder

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 3A. Add /resource query:<text> with optional board and level, autocomplete and private results. Use the website as the content owner. If available, inspect the companion website's src/lib/study-catalogue.ts, src/lib/data/study.ts, src/lib/study-resources.ts and subject ResourceClient.tsx read-only. Start with a small validated snapshot of verified public ralevel.com URLs for Physics 9702, Economics 9708 and Chemistry 9701. Include notes, practice, flashcards, syllabuses and archive links only where confirmed. Route "periodic table" and reference searches to the same records as phase 2.

Create a local catalogue adapter with stable IDs, source, course, level, aliases, type, syllabus years, URL, publication and verification metadata. If a supported public export exists, use it with schema validation, bounded refresh, last-good expiry and a withdrawal mechanism as in docs/community-pilot.md. If none exists, ship the snapshot with an update procedure and document the proposed export contract. Do not access another app's database or invent endpoints. No website changes.

Rank exact course and topic matches before aliases. Accept CIE/CAIE, maths and common shorthand. Keep UK and International Edexcel separate. Return one best result and up to two alternatives with source and access labels. Ask for clarification on P1. Offer a clearly labelled collection when an exact match is absent. Add private Helpful and Still stuck actions, initially pointing to /helper. Store aggregate counters only. Never expose a student's raw search. Test 2.1 versus 2.10 and 12.1, unsupported courses, stale data, malicious URLs, missing matches and restrictions. Use the search examples from the pilot. Confirm the expected 99 slash commands if the baseline is unchanged.
```

### 3B · Improve existing definitions

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 3B. Inspect the existing /define lookup, /definition add/edit/delete, approval flow, revision handling and dashboard. Improve the existing result card with clear subject and board labels, a short example, one commonly confused term and a source or matching /resource link when verified. Preserve contributors, views, suggestions, approvals and old records. Keep extra fields optional. Prefer a reviewed supplementary catalogue keyed by term, subject and board if that avoids schema changes. Prevent stale examples surviving a conflicting edit. Do not seed or modify production definitions.

Handle half-life across subjects and electromotive force versus potential difference. Where there are multiple possible senses, let the user choose. Respect subject restrictions on lookups, suggestions and autocomplete without blocking staff review. No quiz, spaced repetition or new top-level command. Extend verify:definitions for ambiguous terms, missing metadata, edited records, disabled subjects, approval permissions and old records. Document how a reviewer can add or withdraw an example.
```

### 3C · Released papers and mark schemes

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 3C as an extension of /resource. Parse requests such as "9702/21 mj22 ms", "9702_s22_qp_21" and "9708 paper 2". Normalise syllabus, component, series, year and document type. Echo the interpretation. Ask for missing information before claiming an exact match. Keep board-specific parsing separate.

Use only verified, publicly released, permitted links. Build a small reviewed index for the pilot subjects. Pair a paper and mark scheme only when board, syllabus, series, year and component all agree. If only an archive exists, label it Browse archive. Never fabricate URLs, bypass access restrictions, mirror papers or serve rumours. Make the withdrawal list and active subject restrictions take precedence over cached results and buttons.

Test aliases, missing components, mismatched variants, older syllabus warnings, a blank catalogue row, unavailable documents, restricted sessions and broken links using fixtures. Keep fixtures clearly separate from real links. Report how many exact pairs could actually be verified.
```

## Phase 4

### 4A · Private reporting

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 4A. Add the message context action Report privately and a member-safe route from /study status to existing modmail for incidents without a message. Reuse context menu registration and the existing moderation access model. Let the reporter choose suspected leak, scam, harassment or other, preview the report and cancel or confirm. Never request a copy of an exam paper.

Create or join one staff-only case per guild and target message using an atomic, idempotent operation. Store minimal identifiers, category, time and restricted message link. Keep reporter identities private from other reporters. Count distinct reporters once each. Apply cooldowns and check channel access on submit. Do not copy message bodies or attachments, notify the accused or impose penalties. Give a private receipt only after durable success. Handle deleted targets and unavailable storage safely. Keep internal case notes completely separate from modmail's two-way relay.

Ensure receipts stay private even when dashboard reply settings change. Add offline tests for five people reporting one message, repeated clicks, simultaneous submissions, forged IDs, cancelled reports, missing access and failures. Document staff access, retention and deletion policy decisions requiring approval. Leave this disabled until 4B is ready.
```

### 4B · Moderator case review

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 4B. Add a restricted report queue to the existing Next.js dashboard using its server-side authorisation and guild scoping. Start from 4A cases. Show category, age, distinct report count, status, assigned moderator and a restricted source link. Keep reporter identities out of the list. Support claim, release, dismiss, escalate and resolve with a recorded reason and actor. Provide a safe route to existing moderation tools for human decisions.

Do not add automatic sanctions, public accusations, shift digests or a replacement modmail system. Protect every read and mutation, handle concurrent claims, prevent stale updates and keep staff notes out of outbound messages. Test direct unauthorised API requests, role loss, cross-guild access, repeat actions and missing targets. Include loading, empty and error states, and a manual test-guild checklist. Verify disabling new reports preserves access to existing cases for authorised staff.
```

## Phase 5

### 5A · Improve the question before pinging anyone

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 5A. Extend the existing /helper in enabled pilot channels. Preserve current behaviour elsewhere. Reuse /sethelper mappings and thread parents. Collect the specific sticking point, optional attempt and optional paper reference. Accept "I don't know where to start". Suggest one relevant verified resource with an obvious way to continue. Connect Still stuck from 3A without copying private searches into public posts.

Preview the exact subject, destination and public content. On explicit confirmation create one durable question and one thread in the correct subject channel. Respect permissions and restrictions again on submit. No accidental pings on cancellation, expired interactions, collector errors or retries. Use a short question ID and keep student text in Discord rather than duplicating it in storage. Recover from Discord or DB failures without orphaned or duplicate threads. Make sure an open question is visible to the assigned helpers before enabling the flow.

Test the existing /helper fallback, missing mappings, privacy of previews, duplicate confirmation, revoked access, lock changes and partial failures. Keep this disabled outside the test guild until 5B.
```

### 5B · Find unanswered questions and mark helpful replies

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 5B on the question records from 5A. Add a helper-only oldest-first view in the existing helper operations UI or a role-gated button, with subject filters, Take question, Release and Needs detail. Expire a claim after 20 minutes without a helper response. Make unclaimed questions over two hours easy to find without repeated role pings. Recheck permissions after a restart.

Add a Mark solved message action. Only the asker can choose an eligible reply in their own question thread. Reject self, bot, deleted and unrelated replies. Let the asker reopen. Staff may close duplicates or spam separately with a reason. Inactivity never counts as solved. Keep Give Rep voluntary and separate. Do not grant automatic XP or rep. Include aggregate counts for valid requests, first substantive replies, unanswered after 24 hours, confirmed solves and role pings. Document any proxy used to measure a substantive reply.

Test simultaneous claims, abandoned claims, duplicate solves, forged interactions, restart recovery, closing during a lock, reopening, rep invariants and deletion of stored personal metadata. Add no new slash command. Document helper and student walkthroughs.
```

## Phase 6

### 6 · Reusable, reviewed community answers

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 6. Give authorised helpers a way to nominate a recurring topic from a resolved question or a manually selected public Reddit discussion. Use the existing dashboard and glossary review conventions. A nomination should contain a topic and a newly written explanation, course, syllabus years, source, common misconception and review date. Never ingest a Discord thread, private ticket or Reddit comment automatically.

Require a different authorised reviewer to approve, reject or request changes. A solved status alone never counts as content approval. In the bot repo, support a simple editorial handoff to the website owner. Expose the reviewed entry in /resource only once it has a confirmed published ralevel.com URL. Support corrections, expiry and immediate withdrawal. Show aggregated gaps by approved topic ID, without names or raw queries. Keep Reddit sharing manual. No changes to the website or Reddit bot, account matching, AI generation or automatic posting.

Test self-approval denial, stale revisions, unpublished entries, host validation, withdrawn cached links and a newly published answer appearing in search. Document a three-example pilot for the subject leads.
```

## Phase 7

### 7A · Results guide

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 7A. Add /study results with a qualification choice, subject and series. Keep Cambridge AS & A Level, Pearson Edexcel International A Level and UK qualifications distinct. Offer the correct official threshold or raw mark/UMS resource, a short plain-English explanation and a visible source. Ask about the paper combination where needed. Link to an official index when an exact document is unverified. When a series has no published result, state that explicitly if verified, otherwise say availability is unknown.

Reuse phase 3's source records, restrictions and withdrawal rules. Do not predict grades, ask students for result slips, store marks or use historical thresholds as current ones. Check the official sources listed below this prompt. Test unsupported qualifications, ambiguity, a missing series, wrong combinations, historical labels and broken destinations. Show Cambridge and Pearson sample outputs.
```

Start with the official [Cambridge grade thresholds](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-advanced/cambridge-international-as-and-a-levels/grade-threshold-tables/) and [Pearson mark converter](https://qualifications.pearson.com/en/support/support-topics/results-certification/understanding-marks-and-grades/converting-marks-points-and-grades.html).

### 7B · Find the correct timetable

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 7B. Add /study exams. Begin with a private Cambridge timetable finder. Ask for the series and explicitly confirmed administrative zone. Show the source, selected zone, series, publication status if verifiable and last check date. Link to a current official board page. Offer a safe route for students who do not know their zone. For other boards use verified official destinations only. Do not collect school, location, candidate number or login details.

Verify https://www.cambridgeinternational.org/exam-administration/cambridge-exams-officers-guide/phase-1-preparation/timetabling-exams/exam-timetables/ and distinguish the timetable, Key Time, centre start time and Discord restriction window. Never infer an exam date from the bot's lock records, a research CSV or Discord locale. No scheduling or personal storage yet. Test ambiguous zone, missing series, provisional/revised timetables, a stale link and unsupported boards. Show users where to confirm the actual sitting with their centre.
```

### 7C · Opt-in personal reminders

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only 7C after 7B. Extend /study with reminders. Let the student enter a centre-confirmed date, local time and IANA time zone, preview the local date and Discord timestamp, then explicitly opt in to a private reminder. Give list, correct, pause and cancel controls. Clearly label the schedule as self-entered and advise checking centre updates. No inferred sitting times, automatic subscriptions, public fallback or unsolicited DMs.

Use a minimal guild/user-scoped record and durable delivery claims. Store only fields necessary to deliver and manage reminders. Define expiry and cleanup. Extend /privacy status and delete-my-data before enabling reminders. Recheck cancellation, deletion and access immediately before dispatch. Use the shared policy for subject content. Skip stale reminders and handle closed DMs without posting publicly. Document the retry policy for uncertain delivery rather than promising exactly-once DMs.

Use fake timers and a stub sender. Test daylight-saving gaps and repeated hours, time-zone conversion, an edited exam, duplicate workers, restart, missed windows, deleted data and disabled DMs. Never send a real reminder during development. Include a privacy and failure-mode checklist in the PR.
```

## Phase Staff

### Staff A · Department eligibility and staff records

```text
Read docs/claude-build-plan.md and follow its shared instructions. Implement only Staff A. In certificate settings and the bot's certPanel and certificates flows, let a department configure alternative qualifying roles. A member with any one listed department role may apply in Any mode. Preserve All mode for existing panels until the owner switches them. Keep unrelated eligibility rules and duplicate checks. Enforce the check on the server at submission, even after role changes. Fail closed when a restricted panel has no valid role mappings. Test neither, either, both, missing member, unresolved roles and an intentionally unrestricted panel. Update dashboard wording and verify:cert-panel.

Display [LoA] and [P~LoA] on full and partial leave. Recognise old -LOA and -PLOA suffixes and avoid duplicates, invalid nickname lengths or damaging the original nickname on removal. Exclude full/partial leave, return from leave and role add/remove from staff productivity counts. Preserve the audit entries and accurate log pagination. Keep an explicit distinction between total log rows and counted moderation actions. Test old and new records, repeated toggles and mixed totals.
```

### Existing features to verify before expanding scope

The server notes also mention features visible in the current code. Check these in phase 8 and report reproducible gaps separately. Avoid rebuilding features from old issue descriptions.

- Confirm required command options precede optional ones in both the exported and dashboard-adjusted payload. Check that `/ban` requires one target. Test warning acknowledgements and the configured expiry.
- Check that a confession reply receives one successful acknowledgement, waits for review and publishes only on approval. Test moderator DMs, appeal routing and verbal warning records with stubs.
- Confirm that a thank-you, a follow-up acknowledgement and **Give Rep** cannot award the same help twice. Check rule search by keyword and number. For phase 1, simulate the first through last variant, including a UTC date change. Use verified schedules and avoid hard-coded clock times from examples.

Keep Community Department staff scoring, changes to administrator delegation, external email handling and application routing outside this build. The notes don't define a safe mapping between these systems and member rewards.

## Phase 8

### 8 · Read-only release review

```text
Read docs/claude-build-plan.md and its shared instructions. Run block 8 as a read-only release review against the completed phases on main. No tracked edits, commits, external messages, registrations, deployments or production access. Identify the exact revision and which features are present. Review the actual diff and run the offline checks. Verify command counts, generated catalogue consistency, permission boundaries, lock behaviour, source accuracy, privacy controls and recovery paths. Use docs/community-pilot.md for relevant scenarios only. Ignore the excluded features, including saved mistakes and retry trials.

Include the Staff phase verification list and the Points, XP and Rooms scenarios in the pilot checklist. Verify active totals and single enforcement across retries, no changes to saved moderation policy, strict separation of XP and disciplinary points, restricted channel behaviour, and preservation of rooms when only one of two entitlements ends. Test all destructive or punitive actions with fakes only.

Produce a release matrix with pass, fail or untested and file or test evidence for each row. Separate simulated checks from human review and test-guild checks. Include the shortest manual mobile walkthrough, staff permission checks, two overlapping locks, report deduplication, a cancelled help request, disabled features and a rollback sequence. Review published links without signing in. Flag any missing content approval or unverified source. Give a go/no-go recommendation for a test-guild trial, list blockers by severity and write a separate follow-up prompt for each blocker. Never fix, merge or launch anything in this block.
```

### Release decisions for the owner

- **Points** · Compare the existing and proposed policy side by side. Require identical scoring with the split disabled, no duplicated enforcement and an audit trail for reversals. Enabling moderation or changing weights requires an explicit operator decision.
- **XP and Rooms** · Inspect the perk preview for current members, approve channel and role mappings, and rehearse loss of eligibility with fixtures. Hold rollout on any permission leak or mistaken room deletion.
- **Reference preview** · After 2B, ask a Chemistry and Physics reviewer to check the cards and sources. Try a mobile lookup for Mg and an ambiguous formula. Keep unreviewed content hidden.
- **Student pilot** · After 4B, review search quality and reporting in a test guild before authorising a limited rollout. Start with Physics 9702 and Economics 9708 for search, plus Chemistry 9701 for references if staffed. Require at least 18 correct outcomes on 20 unseen search cases with no incorrect board, variant or restricted disclosure. Check the [pilot scorecard](community-pilot.md) for sample sizes.
- **Helper rollout** · After 5B, compare unanswered questions after 24 hours, time to the first useful reply and pings per valid request. Keep the old path available until the new queue has coverage.
- **Later features** · Approve the editorial workflow and any stored personal data separately. If a private report leaks, a restriction is bypassed or an incorrect exam time is displayed, disable the affected feature and repeat the failed case before reopening.
