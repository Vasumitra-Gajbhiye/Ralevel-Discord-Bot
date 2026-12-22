# r/alevel Discord Bot — Documentation

Complete developer documentation for the r/alevel Discord bot.

## Quick start

1. [Setup](setup.md) — clone, install, configure, and run locally
2. [Environment Variables](environment-variables.md) — every `.env` variable explained
3. [Architecture](architecture.md) — project structure and startup flow
4. [GitHub Workflow](github-workflow.md) — branches, commits, and pull requests

## Reference

| Document | Description |
|----------|-------------|
| [Community roadmap](community-roadmap.md) | Ranked product ideas for students, helpers and moderators |
| [Community pilot](community-pilot.md) | Rollout, acceptance examples and success measures |
| [Claude build plan](claude-build-plan.md) | Phased implementation prompts and release checks for the selected features |
| [Setup](setup.md) | Local development setup and first run |
| [Environment Variables](environment-variables.md) | All configuration variables |
| [Architecture](architecture.md) | Project structure, startup flow, design decisions |
| [Commands](commands.md) | All 99 slash commands with permissions |
| [Systems](systems.md) | Background systems, event listeners, schedulers |
| [Adding Commands](adding-commands.md) | How to create and deploy new slash commands |
| [GitHub Workflow](github-workflow.md) | Branches, commits, pull requests, and fixing Git mistakes |
| [Deployment](deployment.md) | Docker and Coolify production deployment |
| [Database](database.md) | MongoDB collections and Redis keys |
| [Troubleshooting](troubleshooting.md) | Common problems and fixes |
| [Privacy policy update](privacy-policy-update.md) | Draft wording for the bot privacy policy on ralevel.com, not published or legally approved |

## What this bot does

The r/alevel bot is a **monolithic Node.js Discord bot** for the r/alevel server. It provides slash commands for moderation, reputation, tasks, certificates, confessions, polls, and more; message tracking with daily XP finalization (Redis → MongoDB); automatic reputation from thank-you messages; sticky messages, welcome cards, QOTD reminders, and poll management.

**Tech stack:** discord.js v14, Mongoose (MongoDB), ioredis (Redis), @napi-rs/canvas.

**Entry point:** `index.js` at the repository root.
