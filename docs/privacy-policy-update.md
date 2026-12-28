# Privacy policy update (draft)

Draft wording for the [live bot privacy policy](https://ralevel.com/legal/ralevel-bot/privacy-policy), last updated November 2, 2026. It covers private reports, help questions, suggested answers, exam reminders, activity records and glossary definitions.

- **This is a draft.** No lawyer or subject expert has reviewed or approved it, and nothing on the website has changed.
- It was checked against the live page and the code on December 22, 2026. Production settings and data weren't checked. It describes the bot with the removal of names from glossary definitions, so publish it after that change is live.
- `/privacy status` and `/privacy delete-my-data` say the same as this draft.
- `npm run verify:privacy-policy` in `apps/bot` checks the retention periods in the draft wording against the code. If it fails after a change, this draft and the published policy both need updating.

## Live sentences that are wrong

| Section | Live sentence | What the code does |
|---|---|---|
| 5 | "Leaving the server does not delete your data automatically; use /privacy delete-my-data or contact us." | Leaving deletes exam reminders. `/privacy` is also only registered in the server, so nobody can use it after leaving. |
| 5 | "Pending XP counters: deleted automatically after 7 days." | Wrong before these features too. The bot moves the counters into the member's totals every 90 seconds, then deletes them. The 7 days only matter if that fails, and they restart with every message counted in the server. |

## Live sentences that are incomplete

These are still true, but a reader would miss the new features, activity records and glossary definitions.

| Section | Live sentence | What's missing |
|---|---|---|
| 2 | "Depending on which features you use, we may process:" and its list | All four features, and the names and emails of staff who review reports and answers |
| 2 | "Message content: the Bot reads messages in real time only to: …" | In help threads the bot also checks who wrote a message and when. It doesn't read the text |
| 3 | The list of uses | All four features |
| 5 | "How long we keep data depends on what it is:" and its list | All four features |
| 5 | "Message text: not stored." | Text typed into the bot's forms is different: a suggested answer is stored, a help question is only posted in Discord |
| 7 | "Public-facing bot features may display limited information (for example XP or reputation leaderboards)." | Help questions are public with the student's name. Published answers are on ralevel.com |
| 7 | "Moderators and authorized staff can access moderation records, … and dashboard data as needed to run the community." | Reports and answers need separate access. Staff aren't shown who sent a report or suggested an answer, and the dashboard doesn't show exam reminders |
| 8 | "/privacy delete-my-data: immediately deletes your XP, message count, reputation, and poll votes." | It also deletes or anonymises data of all four features |
| 8 | "It does not remove moderation records, modmail tickets, confessions, or certificate details (see Data retention)." | Reports about your messages, approved answers, and threads and messages in Discord stay too |

## Draft wording

Change the "Last updated" date when you publish it. Text in *italics* says where each part goes and isn't part of the policy.

<!-- policy:start -->

### 2. Information we collect

*Add to the list:*

- **Private reports:** if you use Report privately, your user ID, the reason you chose and when you sent it. The report also holds the IDs of the message, its channel and its author, and what staff decided. We don't store the message's text.
- **Help questions:** if you ask with /helper, your user ID, the subject, the status, times, and the IDs of the channel, thread and messages. If you take or close a question, your user ID is stored with it. What you write is posted in Discord and isn't stored in the Bot's database.
- **Suggested answers:** if you suggest an answer as a helper, the text you wrote, its topic and your user ID. If the idea came from a Reddit post, also the subreddit and post ID.
- **Exam reminders:** if you turn one on, your user ID, the exam date and time you entered, your time zone, the subject if you chose one, your reminder choices and whether the last message reached you.
- **Staff reviews:** the dashboard account ID, name and email of staff who handle reports or suggested answers, with what they did, when and why.
- **Activity records:** how many messages you sent, and the XP for them, each time the Bot updates XP (every minute or two while you are active). They don't say where you wrote or what.
- **Glossary definitions:** if you write or suggest one with /definition, the text, your user ID and your Discord name.

*Add to the end of "Message content":*

In help question threads, the Bot also checks who wrote a message and when, to see whether the question has had a reply. It saves the time of the first reply, not who wrote it or what it says.

### 3. How we use your data

*Add to the list:*

- Handle private reports, connect students with helpers, review and publish answers suggested by helpers, and send the exam reminders you ask for.

### 5. Data retention

*Replace "Pending XP counters":*

- **Pending XP counters:** added to your XP and message count within minutes, then deleted. If that fails, they are deleted 7 days after the last message counted in the server.

*Add to the list:*

- **Private reports:** kept while the case is open, then deleted 90 days after the case is closed, including the IDs of everyone who reported it. If someone else reports the same message before then, the case reopens and the time starts again when it is next closed.
- **Help questions:** the record is kept while the question is open, then deleted 30 days after the question is solved or closed. If the Bot has locked the thread because of an exam, the record is kept until the thread is unlocked. It is then deleted on its original date, or soon after the unlock if that date has passed. The thread stays in Discord.
- **Suggested answers:** kept while they are being reviewed, approved or published, then deleted 90 days after they are rejected or withdrawn. If staff send a withdrawn answer for review again, it is kept again.
- **Exam reminders:** deleted as soon as you cancel them, otherwise 1 day after the start time you entered. Messages the Bot has already sent you stay in Discord.
- **Activity records:** kept with no end date, until you use /privacy delete-my-data or ask us to delete them.
- **Glossary definitions:** the definition is kept until staff remove it, and suggestions are kept as a record of the review. Your user ID and name stay on them until you use /privacy delete-my-data.
- **Monthly totals:** we count help questions and resource searches by month and by subject or topic. These totals contain no user IDs, questions or search text, and have no end date.

Records are deleted automatically in the background, so one can stay slightly longer than stated here.

*Replace "Leaving the server does not delete your data automatically; …":*

**If you leave the server**, only your exam reminders are deleted. This happens at once if the Bot sees you leave. If it doesn't, for example because it is offline, or if the deletion fails, they are deleted at a later background check, unless you have rejoined by then. Your other data is kept as described above. /privacy delete-my-data only works inside the server, so use it before you leave, or contact us afterwards.

### 7. Access and sharing

*Add after the first paragraph:*

- **Private reports:** only staff with report access can review them. They see a link to the message, its author's ID, the reasons, how many people reported it and staff notes. They are not shown who reported it, and the person who wrote the message isn't told. A notice with the reason and the link may also be posted in a staff channel, where it stays.
- **Help questions:** your question and your name are visible to everyone who can see the channel. Helpers and staff also have a list of open questions.
- **Suggested answers:** only staff with answer access can review them. They see the text, but not who suggested it. Approved answers can be published on ralevel.com without your name.
- **Glossary definitions:** the names of the people who wrote or improved a definition are shown with it.
- **Exam reminders:** only you see them, in your private list and your direct messages. The staff dashboard doesn't show them.

The people who run the Bot's database can technically access everything stored in it, including who sent a report.

### 8. Your rights

*Replace "/privacy delete-my-data":*

- **/privacy delete-my-data:** immediately deletes your XP, message count, activity records, reputation, poll votes and exam reminders. It also does the following:
  - **Private reports you sent:** removes your user ID. The report, its reasons and the number of people who reported the message stay.
  - **Help questions:** deletes the records of questions you asked, and removes your user ID from questions you took or closed. If the Bot has locked a question's thread because of an exam, your user ID is removed at once and the rest of the record when the thread is unlocked.
  - **Answers you suggested:** deletes the ones that were never approved, and removes your user ID from the others. Their text stays, including on ralevel.com.
  - **Glossary definitions you wrote or suggested:** removes your user ID and name. The definitions stay.

  It does not remove threads or messages in Discord, reports about your messages, moderation records, modmail tickets, confessions, certificate details, or your name on glossary suggestions you reviewed as staff (see Data retention).

*Add after it:*

- **/study reminders:** lets you see, change, pause or cancel your exam reminders.

<!-- policy:end -->

## Checked, no wording needed

- **`manuallocks`** (locks set with `/lock`) holds a channel ID, the server ID and two timestamps. It has no user ID. Which moderator locked a channel and why is in the moderation log, which the live policy already covers.
- **Help question dates:** the 30 days run from when the question is solved or closed, and don't pause during a lock. `expiresAfterLock` keeps the original date and unlocking puts it back. They only count from the unlock for a record that has no date.

## For the owner to decide

1. **Which features are on?** Each one is off until it's turned on in **Settings → Study tools**. Leave out what members can't use yet, or publish the wording before turning it on.
2. **Backups:** the owner says MongoDB keeps none (December 22, 2026). If the team starts making its own, deleted data stays in them until they are replaced. Decide how long to keep them and add a sentence to the policy first.
3. **Logs:** it isn't known how long Coolify keeps the bot's logs. Each `/privacy delete-my-data` writes the member's ID to the log.
