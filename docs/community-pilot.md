# r/alevel Discord pilot checklist

[Back to the ranked roadmap](community-roadmap.md)

**Decision to make after four weeks of use** — Should more subject channels get the resource finder and structured help queue? Test each feature separately. Publish the sample size and the negative results too.

## Before building

- [ ] **Moderator lead** picks two active subject channels with willing helpers. During a normal week, sample the same two daily time windows in each. Count requests, repeat link questions, unanswered questions after 24 hours, role pings and approximate minutes spent. Record aggregate counts only. Mark exam and results weeks separately.
- [ ] **Subject leads** collect 20 paraphrased queries per subject, with no names, screenshots or message text. For each subject include eight topic searches, four paper requests, four ambiguous queries and four unsupported or restricted requests. Mark the expected action and allowed destinations. Reserve half for testing.
- [ ] **Website maintainer** checks which lessons, question sets, decks and archive filters actually open when signed out on mobile. Seed the first catalogue with verified destinations. Include an Economics essay example even if only the subject page is available.
- [ ] **Developer** tests in a separate guild with fake users, fake tickets and a local fixture catalogue. Agree on an off switch per feature and per subject before inviting students.
- [ ] **Moderator lead** posts a short invitation in the pilot channels when approved. Suggested wording follows.

> Looking for practice or stuck on a question? Try `/resource` with your subject code and topic. If the suggestions miss, tap **Still stuck** to ask a helper. Please leave out names, candidate details and anything from an ongoing exam.

## Build in small releases

| Order | Deliverable | Ready when |
| --- | --- | --- |
| 1 | **Catalogue and search** · Export published links from the website or use a reviewed static snapshot. | Alias, version and course tests pass. Disabled, expired or missing destinations fall back safely. |
| 2 | **Resource card** · Add `/resource query` with optional board and level, autocomplete, correction and feedback. Place a **Find resources** button on the welcome panel. | A new user can reach a useful link without a profile. Feedback, searches and ambiguous choices stay private. |
| 3 | **Restrictions and reporting** · Check current subject restrictions before answering or posting. Add **Report privately** and a restricted staff queue. | Lock simulations, duplicate reports and staff access tests pass. Keep an existing modmail fallback. |
| 4 | **Structured help** · Pilot the enhanced `/helper` with one subject and an opt-in helper shift. | Explicit public preview, claims, solved replies, reopening, expiry and restart tests pass. |
| 5 | **Editorial and revision trial** · Publish three reviewed explanations. Offer opt-in private retries for one week. | Reviewers can correct or withdraw a card. Students can clear saved work and reminders. |

Complete release 3 before enabling student access to subject content. Until then use the test guild. Avoid changing registration or production data as part of this planning exercise.

### Implementation notes

- **Website** · In the companion website source, start with `src/lib/data/study.ts` (`getStudyCatalogue`), `src/lib/study-catalogue.ts` (`searchIndex`, `searchStudy`) and `ResourceClient.tsx` under the subject route. The resource page supports section anchors and checks paper board/year values. Confirm each combination exists. The legacy resource list does not provide the full course search experience.
- **Public catalogue** · Proposed fields are stable ID, title, course, qualification, level, syllabus years, topic reference, aliases, kind, canonical URL, publisher, access label, verification date and publication status. Keep board and year paired. Exact paper records additionally require a component, series and document type. Omit drafts, staff links, user data and unpublished questions. No shared database credentials.
- **Freshness** · Refresh hourly with version and schema checks. Reject unexpected hosts and invalid records. Use a last verified snapshot for ordinary links for at most 24 hours, with an immediate withdrawal list for reported content. When stale, offer an approved collection or official source. Always check restrictions separately. Never derive exam status from a cached study catalogue.
- **Discord** · Reuse [command registration and settings](../apps/bot/systems/commands.js). The dispatcher overrides a command's reply visibility from guild settings. Enforce privacy for sensitive responses even if the dashboard setting changes. Check requester, role and channel access on every button. Share a newly composed public card only after confirmation. Respect the [command limits](../packages/shared/src/commandLimits.js) and regenerate the catalogue when commands actually change.
- **State** · Keep a durable question ID, author ID, channel/thread IDs, subject, status, assignee, claim expiry, selected answer ID and timestamps. Store attempts in their Discord thread. Use conditional updates so two helpers cannot both claim a question. Recovery after restart must not duplicate a ping or a case. Use the existing [rep checks](../apps/bot/utils/repAwards.js) independently of solved status.
- **Privacy** · Collect no raw search history. Keep personal subject preferences and retries optional. Offer clear, pause and delete controls. Extend [privacy status and deletion](../apps/bot/utils/deleteUserData.js) before storing study data. Proposed defaults are 30 days for closed queue metadata and 90 days of inactivity for saved study items. Explain separately what remains in Discord and which moderation records follow staff policy. No unsolicited DMs or stranger matching.

## Reviewed answers: a three-example pilot

> [!WARNING]
> **These are examples, not approved answers.** They were written to show the length and format. No subject expert has checked them. Each needs a subject lead to check or rewrite it, and a second person to approve it, before anyone publishes it.

One per subject, so each subject lead goes through the whole [path](systems.md#22-community-answers) once.

| | Physics | Chemistry | Economics |
| --- | --- | --- | --- |
| **Topic** | 9702 · 2 Kinematics | 9701 · 1 Atomic structure | 9708 · 2 The price system and the microeconomy |
| **Exam years** | 2025–2027 | 2025–2027 | 2026–2028 |
| **Title** | Why a heavier object doesn't fall faster | Why aluminium is easier to ionise than magnesium | Moving along a demand curve or shifting it |
| **Explanation** | Without air resistance, the only force is weight, *mg*. A heavier object has more weight, but it also has more mass to accelerate, in the same proportion. So *a = F/m = mg/m = g*: the mass cancels. With air resistance the forces no longer cancel this way, so a feather and a stone do fall differently. | The first ionisation energy usually rises across a period, because the nuclear charge grows while the shielding stays similar. From Mg to Al it drops. Magnesium loses a 3s electron. Aluminium loses a 3p electron, which is higher in energy and partly shielded by the full 3s subshell, so less energy is needed. | If only the price of the good changes, buyers move along the same curve: the quantity demanded changes. If something else changes, such as income, tastes or the price of a substitute, a different quantity is demanded at every price. The whole curve shifts: demand changes. |
| **Common mistake** | "Heavier means more force, so more acceleration." It leaves out that more mass also needs more force. | Writing only "aluminium has more protons". That would make its ionisation energy higher, not lower. | Writing "demand fell because the price rose". The quantity demanded fell; demand didn't change. |
| **Source to check against** | 9702 syllabus, topics 2 and 3 | 9701 syllabus, topic 1 | 9708 syllabus, topic 2 |
| **Review date** | 6 months | 6 months | 6 months |

**Steps**

1. [ ] **Helper** suggests the answer in `/helper` → **Reviewed answers**, in their own words.
2. [ ] **Subject lead** checks it against the syllabus and a textbook, and that it isn't copied. Request changes at least once, to try that step.
3. [ ] **Website owner** publishes the copy. A reviewer confirms the page.
4. [ ] **Anyone** finds it with `/resource` on a phone.
5. [ ] **Subject lead** corrects one of the three, and withdraws one at the end. Check that each leaves `/resource` within 15 seconds.

After four weeks, write down for each answer: minutes spent writing and reviewing, corrections needed, **Helpful** and **Still stuck** on its subject, and what **What students couldn't find** suggests next. Totals are per subject, not per answer. Go on only if reviewers have time for it.

## Acceptance examples

The expected behaviour depends on the test catalogue. Include both a published result and an absent result for each supported content type.

| Input or situation | Pass condition |
| --- | --- |
| `9702 2.1 practice` | Exact topic or an explicit fallback. A match for 12.1 or 2.10 fails. |
| `cie physics graphs` | Same course options as Cambridge Physics. Show the matching level or ask which level. |
| `P1` or `edexcel maths` | Ask which course or qualification applies before giving a paper. |
| `9702/21 mj22 ms` | Interpret May/June 2022, component 21. Only a matching released scheme or clearly labelled archive is acceptable. |
| `9708 evaluate 12 marks` | Offer a reviewed essay technique example or route to Economics helpers. No fabricated marks. |
| `/define term:half-life` with two subjects in the test data | Make the subject distinction visible. Let the member choose before a recall exercise. |
| `periodic table` on a phone | Offer a legible interactive table. Do not require opening a tiny chart attachment. |
| A student selects **Still stuck** and cancels the preview | No thread, role ping or public copy of the search appears. |
| Two helpers claim at once, then the bot restarts | One active owner. An abandoned claim returns to the queue. No double notification. |
| A student selects a helpful reply twice | One resolution. No automatic reputation. Reopening does not create a second question. |
| A subject locks after a card was opened | Old buttons and scheduled actions recheck policy. Another channel cannot be used to bypass the restriction. |
| One of two overlapping locks ends or a staff override is active | Public status remains restricted until every relevant restriction is cleared. No false all-clear. |
| Five people report one message | One staff case, five private acknowledgements, no public accusation and no cross-reporter visibility. |
| A student clears saved study data while a reminder is queued | Pending delivery is cancelled, status reflects deletion and a restart cannot restore the reminder. |

## Moderation and activity checks

Use these independent scenarios for the [Points](claude-build-plan.md#phase-points), [XP](claude-build-plan.md#phase-xp) and [Rooms](claude-build-plan.md#phase-rooms) phases. Use stubs for bans, role changes and deletions. Keep all test weights out of saved settings.

| Scenario | Required evidence |
| --- | --- |
| Replay an old guild configuration with the timeout split off | Identical enabled state, weights, threshold, notices, expiry dates and appeal settings. No action on configuration load |
| Issue a formal warning and two timeouts across the configured duration boundary | Each qualifying action appears once. The staff response, member notice and ledger agree. A verbal warning adds zero |
| Two simultaneous infractions cross the threshold | Correct active total, one confirmed ban outcome or a visible failure, no second ban on replay |
| Undo a timeout twice, expire a warning and unban a member | Original amounts reversed at most once. Audit rows survive. An unban resets active penalties for that member. XP and reputation never change |
| Chat across channels during a cooldown, then reach the daily cap | Message totals remain accurate. Duplicate events earn nothing. Booster credit applies only to eligible events. Penalties stay unchanged |
| Move between ranks 10–15 and back | Confirmed XP determines perks. Only the permitted channels allow previews and slowmode bypass. A colour swap keeps unrelated roles intact |
| A rank 15 booster loses their boost | The same text and voice pair remains. Confirm the converse too. Loss of both grants triggers cleanup of owned rooms only. Staff retain access while rooms exist |

**Engagement test** · Compare two matched weeks before and after the XP pilot, avoiding exam-week distortions. Track the share of eligible contributors who return on another day, the share that open **Perks**, time to first unlock, and spam reports per 1,000 messages. Use aggregate counts and disclose sample sizes. If message volume rises without more returning contributors, revisit the incentives. If spam rises, review earning controls before expanding. Pause for any incorrect penalty, unauthorised access or unintended room removal.

## Scorecard and decisions

These are proposed thresholds to agree before launch. They are not measured rates. Compare like weekdays and exam periods. Show each subject separately so Physics volume cannot hide weak Economics coverage.

| Question | Measure | Proposed decision |
| --- | --- | --- |
| Can the finder be trusted? | Correct first destination, clarification or fallback on 20 unseen cases. Count a fallback as wrong if the expected link exists. | Require at least 18/20, with zero wrong-board, wrong-variant or restricted disclosures. Retest new examples after tuning. |
| Is self-service helping? | First helpful vote per search divided by all rated searches. Also show rated searches divided by all searches, and no-match rate. | Aim for 70% positive among at least 30 rated searches per subject, with at least 20% feedback coverage. Otherwise extend the trial or interview volunteers. |
| Do people get answers? | Asker-confirmed solves within 24 hours divided by all valid requests at least 24 hours old. Include expired and unanswered requests. Compare unanswered rates against the manual baseline using the same definition of a substantive reply. | After 30 mature requests per subject, aim for a 20% relative drop in unanswered requests. If baseline is already near zero, focus on time saved. |
| Did volunteers benefit? | Compare role pings per valid request, median time to first substantive reply, and estimated helper minutes per answered request. Check the oldest open report each shift. | Aim to halve role pings without slower replies or a rise in volunteer minutes. If replies slow down, adjust shift coverage before adding channels. |
| Is revision worth expanding? | Number of saved items retried within seven days divided by items saved at least seven days ago. Also count reminder cancellations. | Try a second subject only if at least one in four items is retried across 40 eligible saves. Low uptake is a reason to simplify or stop. |

A [Discord link button](https://docs.discord.com/developers/components/reference) sends no interaction to the bot. Use explicit feedback buttons and optional aggregate website referral counts. A page visit alone does not establish that someone understood the answer.

**Stop immediately** if private material becomes public, an active restriction is bypassed or an incorrect exam time is presented. Disable the affected feature, alert the moderator lead, correct the source and rerun the failed scenario before reopening. If demand is simply too low to judge, keep the smallest useful version and collect more evidence.
