# What should the r/alevel bot do next?

**Product proposal · 22 December 2026 · Reviewed against main at `09296ab`**

**Build `/resource` first. Then make `/helper` remember which questions still need an answer.** Together they let a student find the right material in seconds and get a person involved when the material falls short. They also tell the team which explanations to write next.

Start with Cambridge Physics 9702 and one contrasting subject, Economics 9708. Physics tests precise paper and topic searches. Economics tests whether the service helps someone improve an argument. Swap the second subject if the helper team lacks coverage. Ship a small Chemistry reference alongside the pilot if a reviewer is available.

[Ranking](#ranked-opportunities) · [Student experience](#what-the-first-release-should-feel-like) · [Moderator experience](#a-shift-during-exams) · [Delivery plan](#first-90-days) · [Pilot checklist](community-pilot.md)

**Updated scope** · The [current build plan](claude-build-plan.md) adds a separate [moderation points phase](claude-build-plan.md#phase-points) for penalties and threshold bans, [XP perks](claude-build-plan.md#phase-xp) for chat activity, [personal rooms](claude-build-plan.md#phase-rooms) for rank 15 or boosters and [staff changes](claude-build-plan.md#phase-staff). The ranked list below records the original research. Use the build plan for approved scope and implementation order.

## What students are trying to do

A useful starting point is the moment a student gets stuck. Each row below comes from a different kind of request on r/alevel. These examples show demand exists. They cannot tell us what fraction of Discord members share it.

| Student problem | Evidence from the community | What a helpful response does |
| --- | --- | --- |
| I have 15 minutes and need practice on one topic. | [AS Physics Paper 2 topicals](https://www.reddit.com/r/alevel/comments/1te3vkl/9702_paper_2/) | Opens the closest matching exercise with the board and level visible. |
| I read the answer and still don't know why I lost marks. | [Physics mark scheme wording](https://www.reddit.com/r/alevel/comments/1r80yt8/9702_exam_technique/) and [Economics 8 and 12 mark essays](https://www.reddit.com/r/alevel/comments/1pdcmju/economics_9708_essay_questions/) | Shows two contrasting attempts and the reasoning that improves the weaker one. |
| Everyone says to do papers. What do I do after marking one? | [How to revise with papers](https://www.reddit.com/r/alevel/comments/1jegus5/) and [retaking Maths and Physics](https://www.reddit.com/r/alevel/comments/1w2fmhe/resetting_math_and_physics/) | Turns one mistake into a short task the student can try again later. |
| I'm studying alone and losing momentum. | [Self-study without school](https://www.reddit.com/r/alevel/comments/1u8bfx3/hi_im_gonna_study_for_alevels_alone_no_school/) and [accountability groups](https://www.reddit.com/r/alevel/comments/1q9bl03/social_accountability_revision_for_a_levels_this/) | Provides a small starting task and an optional group session with a clear finish. |
| I don't know which dates or marks to trust. | [Timetable variants](https://www.reddit.com/r/alevel/comments/1q3binf/timetable_for_mj_26/) and [Edexcel IAL scaling](https://www.reddit.com/r/alevel/comments/1k9x2az/) | Asks which qualification and series apply, then shows the relevant official source. |

**One useful surprise.** Among the first 15 non-pinned posts visible in a December snapshot of [r/alevel/new](https://www.reddit.com/r/alevel/new/), three titles asked for a 9709 grade prediction and two asked about subject combinations. This tiny seasonal sample is a reason to test a results guide and subject chooser. It is poor evidence for building a prediction engine. The broader examples above came from targeted searches, so the ranking below is a product judgement. No private conversations, production analytics or live configuration were examined.

## Ranked opportunities

Rank reflects likely impact across a school year. Breadth and frequency come first, followed by the cost of leaving the problem unsolved, time saved for volunteers and how much the community already owns. Effort is separate. **S** means roughly 1–3 engineering days for a narrow version, **M** 4–10 and **L** more than 10. Estimates exclude ongoing content review. A high-risk exam incident moves #3 to the front immediately.

| Rank | Member or staff experience | Why it earns this place | Effort | Signal to watch |
| ---: | --- | --- | :---: | --- |
| 1 | **Find a resource** by code, topic, board or everyday wording. Offer one best link and up to two alternatives. | Every subject benefits. Helpers can share a precise link instead of typing directions. | M | Searches marked helpful and searches with no useful match |
| 2 | **Get an answer** through an improved `/helper` with attempts, threads, a queue and a solved button. | Gives unanswered questions a second chance and reduces repeated role pings. | L | Questions solved within 24 hours and pings per solve |
| 3 | **Exam status and private reporting.** Show the current restriction, explain why, and give staff a single incident to review. | Protects the whole community when rumour and scam traffic is most costly. | M | Time to first staff review and duplicate reports per case |
| 4 | **Find a released paper and its matching mark scheme.** Accept shorthand such as `9702/21 mj22 ms`. | Saves several searches per practice session. A wrong variant wastes a whole attempt. Coverage needs editorial work. | M | Correct pairs found out of all fully specified requests |
| 5 | **Keep a private mistake list.** Save a question, label what went wrong and retry it later. | Converts one-off help into a reason to come back and practise. Requires voluntary follow-through. | M | Saved mistakes retried within seven days |
| 6 | **Reuse reviewed answers** across Discord, the site and Reddit, with a weekly list of missing topics. | One good explanation can help the next hundred students. Depends on a review rota. | M | Helpful uses per published answer and review time |
| 7 | **Plan around exams.** Start with the right official timetable. Add opt-in reminders only for confirmed entries. | Important to nearly every candidate, seasonal and expensive to keep correct. | S / L | Correct source selected and correction rate |
| 8 | **Understand results.** Explain thresholds, component combinations, raw marks and UMS separately. | Directly addresses results-season anxiety and repeated moderator questions. | S | Guide helpfulness and repeat results questions |
| 9 | **Upgrade `/define`.** Add common confusions, examples, source and a short recall prompt. | Broad utility with an existing review system. Value depends on glossary coverage. | S | Previously missing terms now answered |
| 10 | **Test exam technique.** Choose the stronger of two explanations, then reveal a helper's reasoning. | Makes command words and evaluation tangible across sciences and essay subjects. | M | Success on a different follow-up example |
| 11 | **Moderator handover.** One restricted digest of unclaimed reports, ageing tickets, upcoming locks and owners. | Saves context switching across shifts. Expand if the pilot shows queues going unattended. | M | Oldest unclaimed case and missed handovers |
| 12 | **Get started in my subjects.** A welcome button builds a private list of channels, syllabuses and first exercises. | Helps newcomers and private candidates benefit before they know a command. | S | First useful action within a day of opening |
| 13 | **What can I do in 20 minutes?** Offer one weak topic, one question and one check from saved work. | Helps overloaded students start. Needs sufficient content and a working retry list. | M | Tasks completed per plan opened |
| 14 | **Weekly question clinic.** Turn the three hardest unresolved topics into a scheduled helper session. | Volunteers teach once to a group. Needs a host and enough overlapping questions. | S | Attendees who resolve a question |
| 15 | **Reference tools.** Periodic table, element lookup, formula conditions, units and data booklet links. | Very quick to try, with narrower reach than search and human help. | S | Repeat use by subject and correction reports |
| 16 | **Quiet study rooms.** Join a moderated 25-minute sprint, name a goal, check out with what changed. | A low-pressure way to study together. Existing tools already cover timers well. | S | Sessions ending with a completed goal |
| 17 | **Subject taster.** Compare sample tasks, assessment formats and links to current course requirements. | Valuable before choosing subjects, infrequent afterwards. Avoid individual admissions predictions. | M | Students who try a sample task |
| 18 | **Focus mode.** Offer a self-serve notification and study-break guide from the welcome panel. | Small audience, very cheap. Gives students requesting a temporary ban a useful alternative. | S | Guide helpfulness and fewer focus-related tickets |

**If only three things fit this term**, choose #1, #2 and #3. With a single free afternoon, add the periodic table link to the Chemistry welcome or sticky panel and test a results FAQ. Neither needs to wait for personalisation.

## What the first release should feel like

### A student needs practice

> **Student** · `/resource query:9702 2.1 practice`
>
> **Bot · only visible to you**
>
> Cambridge Physics · 9702 · 2.1
>
> **Practise this topic** · **Read the lesson** · **Ask a helper**
>
> Wrong level? **Change course** · **This helped** · **Report a problem**

This is an example when the catalogue contains an exact match. If it only has a subject collection, say *I found the [Physics collection](https://ralevel.com/resources/physics), but no verified practice set for 2.1.* A student asking for “P1” should see a short course choice. Never silently turn Edexcel International into Edexcel UK. Let students share a reviewed link with the channel without revealing their search history.

There is a head start here. [ralevel.com](https://ralevel.com/) already presents search, notes, papers and flashcards. The website source has a study catalogue, syllabus references, practice links, aliases and board/year filters. Publish a small read-only export of **currently published** entries and reuse the site's rankings. Start with a reviewed static list while that export is prepared. The [Cambridge Physics archive](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-international-as-and-a-level-physics-9702/past-papers/) offers a selection and warns that older papers can differ from the current syllabus. Label archive results accordingly.

**When the student wants a specific paper**, extract board, syllabus, component, series, year and requested document type. Echo the interpretation before linking. Only display a pair when both records match those fields. If only a year folder is available, label it “Browse this year”. Never invent PDF paths, host copies or surface unreleased material. Teacher-only links stay out of the catalogue.

### A student needs a person

> **Student** · “I can calculate the gradient. I don't understand why mine has the wrong units.”
>
> **Helper sees** · Physics 9702 · Graphs · “I divided the two readings. Should I use the change in each?” · **Take question** · **Needs detail**
>
> **Student sees after a reply** · **Solved** · **Still stuck** · **Save for later**

Keep the current `/helper` entry. Ask for the sticking point and optionally the attempt or question reference. “I don't know how to start” is a valid attempt. Show one relevant reviewed explanation first, with a visible way to continue. Preview what will be posted and get confirmation before opening a thread in the appropriate subject channel.

- **Helpers** get one queue sorted by age, with subject filters and an optional shift digest. A claim expires after 20 minutes without a response. Anyone can still help. At two hours, include the question in the next available digest once. Never repeatedly mention an entire role.
- **Askers** can select the actual helpful reply using a message action. The asker can reopen a question. Staff can close spam or duplicates with a reason. An inactive thread can expire, but silence never counts as solved.
- **Recognition** stays voluntary through [Give Rep](../apps/bot/commands/reputation/give-rep.js). No extra points for opening, claiming or closing a thread. Sample resolved answers for accuracy before featuring helpers.

This takes the useful part of [Answer Overflow's solution action](https://www.answeroverflow.com/c/952724385238761475) while keeping ordinary Discord discussions inside the server. For study sessions, borrow [LionBot's scheduled groups and timers](https://github.com/StudyLions/StudyLion). Test a recurring session with a host before writing a timer.

### The next day, the student gets another attempt

A student taps **Save for later**, picks *units*, *method*, *concept*, *timing* or *question wording*, then chooses when to revisit it. `/study review` shows the question reference first, with the answer hidden. After a fresh attempt, choose **Got it**, **Try again** or **Ask for help**. A later prompt changes the example to check understanding.

For Economics, show two short, original conclusions about a tax. One simply repeats the policy goal. The other explains how the size of the effect depends on substitutes. Ask the student which is stronger and why, then have them improve a different conclusion. This applies the [EEF's retrieval practice guidance](https://educationendowmentfoundation.org.uk/news/eef-blog-not-another-quiz-refining-retrieval-practice) to an actual reasoning step. Avoid automatic marks or promises about exam performance.

For a smaller version, add **Test me** to [`/define`](../apps/bot/commands/definitions/define.js). Start with easily confused pairs such as *electromotive force* and *potential difference*. Label the board, include a source and allow corrections through the existing review flow. For Chemistry, `/resource query:periodic table` should open the [Royal Society of Chemistry table](https://periodic-table.rsc.org/), already linked from [Chemistry resources](https://ralevel.com/resources/chemistry). Later, `/study element symbol:Mg` can show a compact reviewed card and link to the student's board data sheet for exam values.

## A shift during exams

A student sees a supposed paper for sale. A moderator is covering three subjects. The bot should make the next step obvious to both.

1. **Before a lock**, show the subject, affected channels, reason, applicable [server rules](https://ralevel.com/legal/discord-regulations) and last update in a read-only status panel. The staff dashboard flags overlapping windows, missing subject mappings and failed permission changes.
2. **During restrictions**, pause subject help, practice prompts, public answers, queued posts and cross-channel workarounds for the affected subject. Recheck at send time. If coverage is uncertain, show status and reporting only for that subject. Never invite members to move the discussion into DMs.
3. **Report privately** through a message menu or the existing modmail path. Choose suspected leak, sale/scam, harassment or other. Give a reference and [Cambridge's advice on fake papers](https://www.cambridgeinternational.org/exam-administration/advice-online-scams-fake-exam-papers/). Never ask the reporter to download or forward a paper.
4. **Staff review** one case per reported message, with report count, restricted source link, category, assignee, age and action history. Keep reporter identities separate. Internal notes never enter a modmail reply. Staff can assign, dismiss, escalate or open the existing moderation tools. No automatic sanctions from reports, popularity or AI.
5. **At handover**, show outstanding cases and the next scheduled transitions. Resume subject activity only when all restrictions are cleared under staff policy. A predicted unlock is never permission to discuss an exam. Drop stale reminders.

### Two common questions deserve separate answers

- **When is my exam?** For Cambridge, ask for series and an explicitly confirmed administrative zone and link to [the official timetable](https://www.cambridgeinternational.org/exam-administration/cambridge-exams-officers-guide/phase-1-preparation/timetabling-exams/exam-timetables/). A server lock, [Key Time](https://www.cambridgeinternational.org/exam-administration/cambridge-exams-officers-guide/phase-1-preparation/timetabling-exams/) and centre start time serve different purposes. Never infer a sitting from a Discord time zone. For reminders use a student-confirmed date from their centre, include the source and let them cancel or correct it.
- **What grade will I get?** A Cambridge student sees [published threshold tables](https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-advanced/cambridge-international-as-and-a-levels/grade-threshold-tables/) with the right series and option. An Edexcel IAL student gets [Pearson's raw mark and UMS converter](https://qualifications.pearson.com/en/support/support-topics/results-certification/understanding-marks-and-grades/converting-marks-points-and-grades.html). When the current series is unavailable, say so. Offer a private worked example for an older series without forecasting a result.

## How Discord, Reddit and the website improve each other

**Example** · Several students ask why a graph's gradient has compound units. Two helpers answer it separately. The following week, the first search result should explain it.

1. **Find the gap.** Count failed lookups by approved topic ID, repeated help categories and explicit requests for a resource. The Reddit team can nominate recurring questions or `!solved` examples manually. The companion Reddit bot project already describes solved posts and Discord summaries. Verify its deployment before depending on it.
2. **Review once.** Each week a subject lead chooses up to three gaps. A helper writes an original, short explanation with a source, course, syllabus years, a common mistake and one self-check. Another reviewer approves it. A solved tag alone says the asker found something useful.
3. **Publish on ralevel.com.** Give the explanation a stable URL, reviewer, review date and a correction button. The next catalogue refresh makes it available in Discord. Reddit moderators can link it in a relevant FAQ or targeted reply. No routine cross-posts, account matching or indexing of private threads. Get explicit permission for quotations or credit.
4. **Measure reuse.** Count explicit helpful votes, unresolved requests and staff minutes per topic. If a page gets traffic but students still ask the same follow-up, revise the explanation. If the review queue grows, stop taking nominations until it clears.

**Where AI could help later.** Try query rewriting for misspellings and paraphrases against approved entries. Compare it with the site's existing search on the same held-out questions. Only allow links returned by the catalogue. Show the matched course and let users correct it. If there is no good match, ask a clarifying question or offer a helper. Keep exam status, grading rules, moderation and publication under deterministic rules or human review. Never train on student chats or send private tickets, images or study histories to a model.

## First 90 days

Assume one developer, a website maintainer for the catalogue, two subject reviewers and one moderator lead. These are proposed responsibilities and time boxes. If capacity is tight, reduce subjects first.

| Window | Deliverable and owner | Decision before expanding |
| --- | --- | --- |
| Days 1–7 | Mod lead samples unanswered questions and repeat links. Subject leads collect 40 test searches. Developer confirms visibility, locks and catalogue coverage. | Choose two staffed channels. Confirm a reliable official source for every time-sensitive card. |
| Days 8–21 | Developer tests `/resource` in a test guild with reviewed links, feedback, glossary entry points and a report path. Website owner tests deep links on mobile. | Pass the search cases in the [pilot checks](community-pilot.md). Fix the most common misses. |
| Days 22–45 | Mod lead and developer test exam restrictions, duplicate reports and shift handover before opening search to students. Helpers then pilot structured requests and solved replies in one subject. | Simulate overlapping locks, restart and an abandoned claim. Expand only if questions get answered with manageable ping volume. |
| Days 46–65 | Subject leads add a small set of exact paper pairs and publish the first reusable answers. Trial a private retry list. | Check wrong-variant reports, repeat use, reviewer workload and data deletion. |
| Days 66–90 | Compare results across the two subjects. Trial one clinic, results guide or timetable guide according to the next exam milestone. | Expand what helped, retire ignored prompts and publish a short aggregate summary for the community. |

**Success means more questions answered per hour of volunteer time.** Track self-service and human help separately so an increase in button presses cannot hide unanswered questions. Keep only the parts that improve useful answers or reduce volunteer work. The [pilot checklist](community-pilot.md) defines the denominators, acceptance tests and stop conditions.

## What already works in the codebase

| Existing capability | Recommendation |
| --- | --- |
| [Website link](../apps/bot/commands/web/website.js), [subreddit link](../apps/bot/commands/secondweb/subred.js), [welcome system](../apps/bot/systems/welcome.js) | Add discovery buttons where students arrive. The two current link commands point to homepages. |
| [Glossary management](../apps/bot/commands/definitions/definition.js) and [review actions](../apps/bot/utils/definitionActions.js) | Keep `/define` for lookup and `/definition add`, `edit`, `delete` for contributions. Check actual coverage before recruiting authors. Seed entries are test data. |
| [Helper ping](../apps/bot/commands/helper/helper.js), [reputation](../apps/bot/utils/repAwards.js) and [QOTD rotation](../apps/bot/systems/qotd.js) | Reuse subject routing, existing credit rules and the staff reminder. Add question state and feedback separately. |
| [Exam locks](../apps/bot/systems/examLockSystem.js), [modmail](../apps/bot/systems/modmail.js), [privacy](../apps/bot/commands/utility/privacy.js) and dashboard | Build on the existing staff tools. Give members an appropriate view of status and control over any new stored study data. |

**Command budget.** The offline registration check found 97 slash commands and one message action. [Discord allows 100 slash commands per guild](https://docs.discord.com/developers/interactions/application-commands). Add `/resource` now and reserve `/study` for grouped actions such as `review`, `element` and `exams`. This leaves one slot. Keep paper lookup under `/resource`, evolve `/helper` in place, and use message actions for **Mark solved** and **Report privately**. Keep staff operations in the dashboard.

### Short maintenance list

- [Helper cancellation](../apps/bot/commands/helper/helper.js) treats every collector error like a timeout. A failed cancellation update could still ping a role. Separate timeouts from other failures before scaling the queue.
- [Lock status](../apps/bot/commands/moderation/lock-status.js) includes a hard-coded permanent channel list. Verify it against current mappings before displaying status to members.
- [Command documentation](commands.md) flags two old role-key mismatches. The [current defaults](../packages/db/src/defaultGuildConfig.js) already use the corrected names. Check saved settings before treating this as a live bug.

These are code observations. No live incident was reproduced, and no bot behaviour changed.
