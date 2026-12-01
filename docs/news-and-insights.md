# SafeHaul News & Insights

An automated blog. Three articles publish a week, on Monday, Wednesday and
Friday, each day with a theme of its own, generated through the
[shared AI platform](./ai-platform.md) from researched sources and an approved
capability package, once an AI editor has scored it at or above a quality bar
that rises with the blog and comes down while no article publishes.

- [Themes and schedule](#themes-and-schedule)
- [Why the timezone work matters](#why-the-timezone-work-matters)
- [Idempotency](#idempotency)
- [Research source policy](#research-source-policy)
- [SafeHaul knowledge package](#safehaul-knowledge-package)
- [Generation pipeline](#generation-pipeline)
- [Formats and the one structure](#formats-and-the-one-structure)
- [The editor](#the-editor)
- [Duplicate prevention](#duplicate-prevention)
- [Image licensing](#image-licensing)
- [Content safety](#content-safety)
- [Firestore model](#firestore-model)
- [Public routes and SEO](#public-routes-and-seo)
- [Presentation](#presentation)
- [The removed landing strip](#the-removed-landing-strip)
- [Deletion behaviour](#deletion-behaviour)
- [Super Admin operation](#super-admin-operation)
- [Testing](#testing)
- [Limitations](#limitations)

## Themes and schedule

| Slot | Theme | Its day | Sources required | Primary source required |
| --- | --- | --- | --- | --- |
| 0 | Industry news and regulation | Monday | 2, or 1 primary | Yes |
| 1 | Recruiting and retention | Wednesday | 1 | No |
| 2 | SafeHaul and product education | Friday | 0 (uses the knowledge package) | No |

Articles publish on **Monday, Wednesday and Friday**, each day opening at
**07:00 America/Chicago**, because the audience is the US trucking industry
(`PUBLICATION_DAYS` in `pipeline/themes.js`). On any other day nothing is due:
a run returns at once, reads nothing and records nothing, and the manual check
says so.

The scheduler runs **hourly at minute 15**. On a publication day each run asks
whether the day has its article and, if not, offers the day to one theme: the
07:15 run to the day's own, each later run to the next in the order industry
news, recruiting, SafeHaul (so Friday's goes on to industry news, then
recruiting). A theme with nothing to publish
(no current sources, only repeats, a refused draft) passes the day on an hour
later instead of holding it, and a run makes one attempt at most, which fits the
function's 540-second timeout. Once any of the day's three slots holds an article,
a deleted one included, every later run that day does nothing. That provides four
properties without extra machinery: it is idempotent, retry-safe, it recovers a
day missed during a provider outage (the day stays open until midnight), and it
never publishes two articles in a day. A day also closes with no article when
the editor scored its draft below the bar after one revision
([The editor](#the-editor)); nothing else a run refuses closes it.

It was three a day, one per theme at 07:00, 12:00 and 17:00, until the owner
chose fewer articles in October 2026, then one a day, the themes rotating by
date, until December 2026. Article keys did not change.

It never reaches into a previous day. A missed Monday is not published on the
Tuesday, nor under Wednesday's date.

## Why the timezone work matters

The publication day is the America/Chicago calendar day. Deriving that by
subtracting a fixed offset from UTC is wrong twice a year: on the spring-forward
day one local hour does not exist, and on the fall-back day one local hour happens
twice. Either mistake produces a duplicate slot or a missing date.

`functions/blog/pipeline/themes.js` uses `Intl.DateTimeFormat` with an explicit
`timeZone`, which asks the platform's own timezone database what the local
wall-clock date and hour are at a given instant. That is correct across both
transitions by construction. The weekday is read off that Chicago date, never off
the instant: 23:30 on a Chicago Sunday is Monday in UTC, and nothing is due.
`blogPipeline.scheduling.test.js` pins both 2026 transitions, which fall on
Sundays: spring-forward keeps one date while the local hour jumps 01→03,
fall-back produces identical slot keys for both occurrences of 01:30, neither
Sunday has anything due, and the Monday after each opens at 07:00 local time
(12:00 UTC in March, 13:00 in November).

## Idempotency

The unique key for a publication is `${publicationDate}_${themeId}`, and that key
**is the Firestore document id**. Creation is a transaction that reads the day's
three keys and creates the post only if none exists, so a scheduler retry, a
duplicated delivery, a catch-up run and two manual runs either side of an hour all
lose the race rather than producing a second article. There is no check-then-write
window to lose. The scheduler also treats the day as closed once any of its three
keys exists, before it spends anything on generation.

## Research source policy

An AI model that generates text is not thereby a trustworthy source of current
events. Everything factual in an article must trace to an entry in
`functions/blog/research/sources.js`.

**Primary** — official feeds and APIs. A claim about a law, rule or government
action requires one of these; a regulatory article sourced only from trade
coverage is refused however many outlets reported it.

| Source | Publisher | Kind |
| --- | --- | --- |
| `federal-register-fmcsa` | Federal Register (FMCSA documents) | JSON API |
| `federal-register-dot` | Federal Register (DOT documents) | JSON API |
| `fmcsa-newsroom` | FMCSA | RSS |
| `dot-briefing-room` | US Department of Transportation | RSS |
| `bls-news-releases` | Bureau of Labor Statistics | RSS |
| `bts-news` | Bureau of Transportation Statistics | RSS |
| `ntsb-news` | National Transportation Safety Board | RSS |

**Secondary** — reputable trade press with a public feed. These can corroborate
and can suggest what is newsworthy, but cannot alone support a claim about a rule.

| Source | Publisher | Kind |
| --- | --- | --- |
| `ttnews` | Transport Topics | RSS |
| `freightwaves` | FreightWaves | RSS |
| `ccj` | Commercial Carrier Journal | RSS |
| `overdrive` | Overdrive | RSS |

### Rules this encodes

- **RSS, Atom and official JSON only.** No arbitrary HTML scraping.
- **No paywall circumvention**, and no republication: SafeHaul reads headlines
  and summaries to decide what to write about, writes its own article, and links
  back.
- **Requests identify SafeHaul** as `SafeHaulNewsBot/1.0` with a contact URL, so
  a publisher who wants to block us can.
- **A refusal is respected.** A 403 or 429 is recorded and the source skipped,
  not retried around.
- **Corroboration where practical.** Two sources is the target; a single
  *primary* source already satisfies the intent, because an article written from
  the rule itself is better evidenced than one written from two summaries of it.
  A single *secondary* source is never enough.
- **One unreachable publisher does not stop publication.** Failures are recorded
  per source and the run continues.

Provider-native web grounding may be used only as an additional aid where
officially supported. It never replaces saved source evidence.

## SafeHaul knowledge package

`functions/ai/knowledge/safehaulCapabilities.js` is the **only** thing the
generator may know about SafeHaul. It was verified against source files —
deliberately *not* against the marketing homepage, which at the time made several claims
the code did not support. `npm run check:public-claims` now runs the same
checker over the shipped marketing HTML, so the page follows the package rather
than the other way round.

Each entry records name, status, verified description, intended users, business
benefit, limitations, supporting source files, documentation, approved claims,
and the commit it was last verified against. Only `available` and `partial`
features reach the generator; `planned` and `retired` entries appear solely in a
"do not claim" list, so there is nothing for a model to write from.

Each article about SafeHaul explains one capability: the one covered least
recently, by the `featureId` the latest 200 articles store (deleted ones
included, as the capability was still covered; one never covered first, in the
package's order), and never one covered in the last 30 days. With none left the
theme has nothing to write and passes the day on (`skipped_all_duplicates`), as
with no sources (`pipeline/featureChoice.js`). This replaced a rotation by date,
which under three articles a week would have repeated capabilities. The author
is given the capability as the subject and an angle on it, which rotates with
how often it was covered, never a headline: a topic worded as one ("…: what it
does and where it stops") came back as the headline, only its wording varied.

`PROHIBITED_CLAIMS` records claims that must never be made, with reasons —
including several the landing page once made: "free forever" (contradicted by
the published pricing), Firebase App Check (deliberately removed, risk formally
accepted), complete DQ expiry monitoring (only a daily in-app notice is built),
MVR/PSP/Clearinghouse checks (roadmap), a job board (does not exist), GDPR data
export (not implemented), speed-to-lead and drip campaigns (roadmap), lead
distribution (removed), Telegram intake (retired), guaranteed compliance, and
legal advice.

A **deterministic pattern check** enforces this on every draft, ahead of the AI
verification step, because it is free and cannot be talked out of a verdict. It
applies to every theme — a news article that mentions SafeHaul in passing is
checked too. It reads sentence by sentence and clause by clause
(`functions/ai/knowledge/claimScope.js`):

- **A phrase is a claim where SafeHaul is its subject.** In the SafeHaul theme and
  on the marketing pages, every sentence. In a news or recruiting article, a
  sentence that names SafeHaul and the one after it, so advice such as "run an
  MVR check on every applicant" is not read as a claim that SafeHaul runs one.
- **A limitation is not a claim.** A phrase denied earlier in its clause ("does
  not send renewal reminders", "is not legal advice") or by its own predicate
  ("drip sequences are not available") passes. The package requires articles to
  state those limitations, and the check used to refuse every one that did.
- **It is a backstop, not a parser.** "Not only does SafeHaul run MVR checks"
  reads as a denial; the AI fact-check is the second line.

`KNOWLEDGE_VERSION` is stamped onto every published article, so any claim can be
traced back to the package that authorised it. **Bump it whenever the entries
change**, and re-verify the package when a meaningful feature change ships.

## Generation pipeline

`functions/blog/pipeline/generate.js`, one slot in, one published article or one
recorded refusal out:

1. Gather current source items for the theme's topics.
2. Drop stale and duplicate items.
3. Choose a candidate topic, and the article's format
   ([below](#formats-and-the-one-structure)) — **deterministic, not an AI call**. Candidates are
   ranked primary-source-first, then by document length, then by recency, and
   filtered to those that can satisfy the theme's sourcing bar, so the first one
   is already the judgement the model used to be asked for. It was also the third
   sequential AI call in a run and it overran Groq's 8,000-tokens-per-minute
   budget, causing generation to be rejected *after* selection had succeeded.
   The old `selectTopic` task is gone. Claim verification was **not** dropped:
   that one is a safety control, not a convenience.
4. Compare against the last 60 days.
5. Build a fact package from the lead item plus topically-related corroboration.
6. Generate a structured draft through the shared router, with its format, the
   last 10 headlines, the editor's standing notes and the two best recent
   articles as examples.
7. Validate title, slug, meta description, excerpt, structure and word count.
8. Check SafeHaul claims deterministically against the knowledge package, the
   key points included.
9. Verify factual claims against the sources — a **separate** AI request, because
   a model asked to check its own work in the same breath tends to approve it.
10. Check originality against recent articles.
11. The editor: score the draft against the bar and check the house rules; below
    the bar or breaking one, one revision that passes steps 7 to 10 and the rules
    again and is scored again ([The editor](#the-editor)).
12. Choose the image: an article about SafeHaul gets its capability's drawn
    cover; any other, a licensed photo that fits, checked by an AI, or the
    SafeHaul illustration ([Image licensing](#image-licensing)).
13. Sanitize.
14. Save.

Steps 7 to 10 are one function (`pipeline/checks.js`) and step 11 its own module
(`pipeline/editor.js`, with `pipeline/standards.js`), so a revision passes exactly
the checks its draft did.

**Refusing to publish is a valid, recorded outcome.** No path fills a slot with a
fabricated topic, an unsupported claim or an unlicensed image to fill a
publication day. Recorded outcomes: `published`, `skipped_no_sources`,
`skipped_all_duplicates`, `skipped_validation`, `skipped_unsupported_claims`,
`skipped_prohibited_claim`, `skipped_not_original`, `skipped_quality`,
`skipped_unreviewed`, `skipped_slot_taken` and `failed_generation`. Rows from
before one article a day may also carry `deferred_to_next_run`: a second due
slot held for the next hour.

If the verification step itself cannot run, the article is **not** published.
Publishing unverified factual claims is the failure mode the pipeline exists to
avoid. A verdict that lists unsupported claims refuses the article whatever its
`supported` flag says.

### The run ledger: which stage refused, and why

Those outcomes used to exist only as a `console.log` in the scheduler. Nothing was
persisted per run or per slot, so "the transaction succeeded and no article
published" had no answer anywhere in the product — and the two AI transactions a
run makes both reported `success`, because a provider *had* replied in shape.

`blog_runs` now records one row per slot per run, on every path, scheduled and
manual:

| Field | Notes |
| --- | --- |
| `outcome` | one of the values above |
| `stage` | `scheduling`, `sourcing`, `generation`, `validation`, `claim_check`, `verification`, `originality`, `editor`, `image`, `publication` |
| `slotKey`, `themeId`, `publicationDate`, `trigger` | which slot, and whether the schedule or an operator started it |
| `detail` | the safe reason, bounded. On an article published with the SafeHaul illustration, why no photo was used (stage `image`) |
| `slug` | present when something published |
| `generationTransactionId`, `verificationTransactionId` | join keys into AI Integrations' Log tab: the draft that decided the run and its fact-check, so a revision's once there is one; a fact-check that could not run keeps its own |
| `editorTransactionIds`, `firstDraftTransactionIds` | the editor's reviews, and the draft it sent back for revision (its generation and fact-check); empty on rows from before the editor |
| `verificationSupported`, `unsupportedClaimCount` | the latest fact-check's own answer, separate from its transaction succeeding |
| `providerId`, `model`, `fallbackCount` | who served the generation |
| `createdAt`, `expiresAt` | 30-day TTL, following the `ai_telemetry` precedent |

`claim_check` and `verification` are deliberately distinct stages: the first is
the deterministic SafeHaul claim check, the second the source-backed AI
fact-check. They refuse for different reasons and an operator's next step
differs — one means the draft over-claimed about SafeHaul, the other that a
factual claim was not supported by its sources.

Writing a ledger row can never fail a run: `recordSlotRun` swallows its own
errors. A publication that happened must not be reported as a failure because its
bookkeeping did not land.

## Formats and the one structure

**Formats** (`pipeline/formats.js`): a news analysis, a checklist, a step-by-step
guide, or questions and answers, each with its own structure in the author's
prompt (and named to the editor, so a checklist's lists are judged as one). An
article takes the first format after its theme's previous article's, in that
order, that fits its story, so it differs from it; `format` is stored. An
article from before formats counts as an analysis, as they all were. An article
about SafeHaul is never an analysis: there is no news to analyse. **A regulation
story may stay an analysis**: one led by a Federal Register document that is
neither a rule nor a proposed rule (a notice of an exemption, a waiver, an
information collection or a meeting) reports a decision or a procedural step,
with nothing for a carrier to tick off or follow step by step and too little to
answer a set of questions without padding, so it is an analysis even after one.

**The one structure**, whatever the format: `keyPoints`, three short sentences
shown above the body as "Key points"; the body under h2 headings; a section
headed "What this means for your fleet", the body's last h2 (h3s inside it are
fine), with a list of three to five concrete steps; the sources, listed by the
page itself. The author's schema takes two to four key points or none, so a
wrong count does not fail the draft over to another service; after cleaning
(bullets and numbers stripped, a full stop added, repeats dropped) there must
be exactly three, each one sentence (read as summaries are, below) of 3 to 40
words and 240 characters at most. The key points pass the SafeHaul claim check
and the fact-check with the body.

**Whole summaries.** The excerpt is cut to 320 characters and the meta
description to 165 after the last whole sentence that fits (a stop after an
initial, "U.S." or a month, after "No." before a number or a code ("Docket No.
FMCSA-2026-0101"), or before a word in lower case, ends none; "said no." does),
else after the last whole word with an ellipsis, and the prompt asks for whole
sentences under those lengths. A plain cut at those lengths put "compliance ch" and "the tool's li" on
the cards. Stored excerpts were not rewritten.

## The editor

A second AI request after the author, `article_editor_review` in the `blog` job
(`functions/ai/tasks/articleEditorReview.js`), scores every draft that passed
steps 7 to 10, before its image is chosen.

- **The rubric.** Six points, each a whole number from 1 to 10 on one scale with
  a line per level: usefulness to a carrier; specifics (numbers, dates, rule
  citations); clarity; novelty against the recently published titles; the
  headline; sources. 7 is a solid article a carrier would be glad to read; 9 and
  10 are rare. An article about SafeHaul, written from the capability package,
  is told not to lose points for citing no outside source, and is given the
  package's description of its own capability (not the whole package) to score
  "sources" against; without one, the editor is not asked for that fidelity,
  which the claim check and the fact-check hold it to. Temperature 0. The
  answer also holds up to five concrete remarks and up to three short standing
  rules for the author ("lessons"). The overall score is the mean of the six, to
  one decimal, worked out in code: the schema allows no overall, and the bar is
  not in the prompt.
- **The bar.** The average overall score of the 10 most recent published
  articles that have one, never below 7 and never above 8.5
  (`pipeline/quality.js`). Older articles have no score and do not count;
  deleted ones never do. The cap matters because only published articles
  count, so the bar can only ratchet up: a bar above what the editor gives most
  drafts would refuse every draft and no new score would bring it down.
- **It comes down while no article publishes.** The bar a draft is judged
  against is that average's less 0.25 for each day the editor closed for
  quality (`blog_days`) since the newest published article, by publication
  date, whatever happened on the days between, never below 7. The first article
  that publishes ends it. The article records the bar it met as `bar`, and
  `barDecay` (`base`, `closedDays`, `reduction`) while it was lowered; Blog Posts
  says so ("Lowered by 0.5 after 2 days without an article"). A failed read of
  the closed days judges against the average's own bar, and is logged.
- **The house rules** (`pipeline/standards.js`), checked without an AI: the
  headline must not repeat the pattern of one of the last 10 (the same words
  after a colon, or the same first or last three words, case and stop words
  aside; the author is shown the 10 and the rule); exactly three key points; a
  "What this means for your fleet" section, the last h2, with three to five
  steps. Each broken rule is a failed point beside the six scores.
- **At or above the bar, no rule broken,** the article goes on to its image and
  publishes.
- **Below it, or a rule broken: one revision.** The author is asked again with
  the same brief, the broken rules then the editor's remarks, and its previous
  draft; the revision passes validation, the SafeHaul claim check, the fact-check
  and originality again, whole, then the house rules, and the editor scores it
  again. Never a second revision, and never an unchecked one. A revision a check
  refuses is recorded under that check's outcome, its `detail` starting
  `revision:`; one that cannot be written is `failed_generation`. One still
  breaking a rule is refused before a second review: a repeated headline as
  `skipped_not_original`, a missing structure as `skipped_validation`. That is
  not the editor's verdict, so the day stays open and the bar does not come
  down.
- **Still below: `skipped_quality`**, stage `editor`, its `detail` naming both
  scores and the bar. When the first draft was below the bar too, the scheduler
  then writes `blog_days/{publicationDate}` and every later run that day does
  nothing, as for a published day
  (`dayState` in `scheduler.js`); `createPost` reads the same document in its
  transaction, so an article written meanwhile stands down too. The next
  publication day opens as usual, its bar a step lower. A failed write leaves
  the day open and says so in the row. A draft that met the bar and was sent
  back only for a house rule leaves the day open instead, its revision's score
  notwithstanding: that is not two verdicts below the bar.
- **No review: `skipped_unreviewed`**, stage `editor`: no service answered, the
  answer had no score, the bar could not be read (checked before any paid
  request), or no time was left. Never published unreviewed. The day stays open,
  as after a failed generation, so a later run tries again.
- **Time.** A run has the function's 540 seconds and the image step may take
  about 100. The run's time counts from the scheduler's start, or the manual
  check's, so their own reads count too. A review is capped at 60 s (30 s a
  service); a revision's three requests each get what is left before 420 s, up
  to their own ceilings (180, 120, 60 s), less the least the later ones need. A
  revision there is no time for is not started: `skipped_quality`, or the broken
  rule's outcome, with the day left open.
- **Standing notes.** Each review's lessons are merged into
  `blog_settings/editorLessons` in a transaction: duplicates merge by their
  words (case, punctuation and contractions aside), the newest wording first,
  at most 20, the ones not repeated for longest dropped. The author gets them as
  "Editor's standing notes", framed as writing guidance to apply where it fits,
  never a source of claims, with the titles and first sentences of the two
  highest-scored of the latest 10 scored articles as the standard expected.
  Every later prompt carries a lesson, so one that carries a link, an address
  or a domain, names SafeHaul, or asks to promote, endorse, sell or recommend
  something by name is dropped. A notes read or write that fails is logged and
  never fails the run.

The editor's answer and its verdict reach the Log tab like the fact-check's:
`meets_bar`, or `below_bar` in the warning tone. Nothing about the editor
reaches a public page, card or feed.

## Duplicate prevention

Three articles a week is over 150 a year, and the same handful of stories recur
constantly in trade coverage. Four independent checks over the last
**60 days**, because each catches what the others miss:

1. **Canonical source URL** — the same underlying article, however retitled.
   Scheme, `www.`, tracking parameters, fragment and trailing slash are stripped.
2. **Normalized title** — the same headline with different punctuation or casing.
3. **Topic fingerprint** — a SHA-256 of canonical sources plus title terms, so
   the same event from two publishers is caught with no shared URL.
4. **Token overlap** — a Jaccard similarity ≥ 0.6 over significant terms.

The window includes **tombstoned** articles: a deleted article still means the
topic was covered, so deleting one does not invite the generator to rewrite it
the same day.

With one article a publication day there is no day's set to keep distinct; the
duplicate window above keeps successive days off one story. `themesAreDistinct` in
`dedupe.js`, a check for a day's set of three, is exported and tested but **not
wired into the pipeline**. This document used to describe it as an enforced rule,
which is worse than not having it — a documented safeguard that does not run is
one nobody re-examines.

## Image licensing

SafeHaul never takes an image from a news article or an arbitrary website, and
never publishes a photo nobody looked at.

| Provider | Licence | Hosting | Attribution | Credential |
| --- | --- | --- | --- | --- |
| Pexels | Pexels License | Permitted | "Photo by … on Pexels", linking the photo, the photographer and Pexels | API key |
| Unsplash | Unsplash License | **Hotlink only**, per API terms | **Required**: photographer and Unsplash, linked with `utm_source=safehaul&utm_medium=referral` | Access key |
| Openverse | Per item (CC0, PDM, CC BY, CC BY-SA) | Hotlink | **Required** | Optional token |

### Articles about SafeHaul: a drawn cover

An article in the SafeHaul theme explains one capability, and its image is a
drawing of the app screen that capability lives on: drawn like the home page's
product screens, with made-up people, one per capability the theme may write
about plus `overview` (`functions/blog/media/productCovers.js`). SafeHaul owns
them, so that theme runs no photo search and no photo check, and its ledger row
notes nothing about the image. The record has the illustration's fields plus the
drawing's size, 1600×1000, and the article keeps `featureId`, the capability it
explains. `functions/test/unit/blogProductCovers.test.js` fails while a
capability the theme can write about has no drawing, or one it no longer can
still has one.

The blog function serves them at `/news/covers/{id}.png` from the PNGs bundled
with it (`functions/blog/media/covers/`), not from `web/`: functions deploy at
the merge, while `web/` reaches safehaul.io only when a release is promoted, so
a stored address under `web/` would show a broken image on the live news page
until then. To redraw one, change `scripts/news-covers/covers.html` and run
`node scripts/news-covers/render.mjs {id}` (it uses Playwright's Chromium); the
new PNG ships with the functions at the next merge and reaches visitors as cached
copies expire: a day in browsers, a week at the CDN.

### How a photo is chosen

`pickArticleImage` (`functions/blog/media/pickImage.js`) takes an article (title,
summary, theme name, key facts, photo searches) and returns its image record, or
the illustration and the reason. It assumes no slot, schedule or date, so it can
be run over old articles too.

1. **Searches from the facts.** The draft returns `imageQueries`: one to three
   concrete searches grounded in its facts and US setting ("US school bus driver
   skills test"). `imageQuery`, the older two-to-four-word search, is tried last;
   it is the one photo field a draft must have, so a missing hint never costs an
   article.
   Key facts are the first sentence of the first paragraph and the sources'
   titles, which every stored article has.
2. **Several candidates.** Pexels and Unsplash, each only with its key, are asked
   for five landscape results per search (Unsplash with `content_filter=high`).
   Results are merged rank by rank, duplicates dropped, at most six kept.
   Openverse (Flickr, Wikimedia) is searched only when Pexels and Unsplash leave
   nothing to look at, and its photos go through the same check.
3. **No repeats.** A photo used by any of the 30 most recent articles, deleted
   ones included, is never offered. They are counted in articles with no date
   cutoff (`recentImages`), so a quiet stretch cannot shorten the window. A
   photo is matched by library and photo id, or by page or image address for
   older records; an address keeps its query, except on Pexels' and Unsplash's
   image hosts, where the query only picks a size.
4. **An AI looks at them.** A small copy of each photo goes to the
   `article_image_selection` task, in its own AI job, *Choose article photos*
   ([`ai-platform.md`](./ai-platform.md#a-job-can-have-its-own-order)), three to a
   request, with the article's title, theme, summary and key facts, all its
   requests within a minute; a failed request ends the check. Copies come only
   from `images.pexels.com`, `images.unsplash.com` and Openverse's thumbnail
   service: https, no redirects, 8 seconds, at most 1.5 MB, and a JPEG, PNG or
   WebP by its own first bytes. The answer is the photo it chooses or none, a fit
   from 1 to 10, a short reason, and alt text for that photo in that article.
5. **The rules**, in the prompt and enforced by the score (breaking one scores 3
   or less): the photo shows the article's actual subject; a US setting; North
   American trucks (long-nose conventional tractors, US school buses), never a
   European cab-over truck; no military vehicles or war zones, and no police,
   fire or ambulance vehicles unless the article is about them; no visible logos
   or brand names; no recognisable faces in close-up; no screenshots, text-heavy
   images or watermarks; sharp, well lit, landscape.
6. **The bar is 7.** The first photo scored 7 or more is published, whole, as
   the check saw it, with the check's alt text; `image.selection` keeps the
   score and the reason. Neither reaches a public page or card.

### When nothing fits

No candidates, a check that fails or cannot run, or no score of 7: the article
publishes with the approved local fallback (`web/assets/images/news-fallback.svg`)
— SafeHaul-owned, 1200×630 so it also serves as the social card, referencing no
external resource, and described as itself in its alt text. Its ledger row is
filed under the `image` stage with the reason ("Photo: no photo scored 7 or more
(best 5/10: …). The SafeHaul illustration was used."). It never falls back to an
unchecked photo. **Filling a publication day is never a reason to publish an
image we do not have the right to use.**

### Older articles: a new picture

Articles published before the photo check have the first result of an unseen
search. **Blog Posts → Pictures of older articles** gives each the picture a new
article would get, at once and with no review, the owner's decision
(`replaceArticleImages`, `functions/blog/backfill/`).

- **Which.** Every article, deleted ones included, whose image has no check
  verdict (`image.selection`) and is not a drawn cover, and that the job has not
  replaced (`imageBackfill`); newest first. Chosen by the data's state, so a
  round cut short is resumed by the next and a repeat finds nothing.
- **About SafeHaul:** its capability's cover, and `featureId`. The capability is
  the one named word for word in the title, else in the summary (exactly one),
  else a small AI question whose answer can only be a capability id or
  `overview` (`article_cover_choice`). The date rotation is not replayed: the
  capability list has changed since.
- **Any other:** `pickArticleImage`, with the same rules, check and bar as a new
  article. Old articles stored no photo searches, so an AI writes one to three
  from the title, theme, summary and key facts, as a draft does
  (`article_image_queries`), and two are used. Nothing fits: the illustration.
- **No repeats.** No photo any article shows or showed (`image`,
  `previousImages`), nor one given earlier in the round.
- **Nothing is lost.** The old record is appended to `previousImages`;
  `imageBackfill` says when, why, which kind of picture it became, how the
  capability was found, its AI requests and what each library was asked. The
  stored social-card fields and `modifiedAt` follow the picture.
- **The illustration only on an answer**: the photo check judged the photos it
  saw, or every library asked had nothing new. An article whose check failed, or
  that saw no photo at all while a library refused, failed or was left out, is
  left for a later round.
- **Limits.** Pexels allows 200 requests an hour and a new Unsplash key 50,
  download events included. The job keeps to 150 and 35 over the last hour,
  counted from what each article cost, changed or not (`imageBackfill`,
  `imageBackfillAttempts`), which leaves a new article room. A library
  without room is not asked; one that refused (429) is left alone for 15
  minutes, across rounds, and one that failed for the rest of the round, each
  named in the answer. Articles are searched in the libraries left, as a new
  article is in those with a key: past Unsplash's budget, in Pexels alone. With a
  key set and no keyed library left, photo articles wait rather than search
  Openverse alone; with no key, Openverse is the only source, which the screen
  warns of.
- **Rounds.** At most 10 articles, none started without 140 s left of a 480 s
  budget inside the function's 540 s. Each answers what it did, what is left,
  why it stopped and how long to wait (`stopped`, `waitSeconds`), and the screen
  asks for the next while the page is open, with Stop. One round at a time
  (`maxInstances: 1`, `concurrency: 1`), and each write re-reads its article in a
  transaction, so none is replaced twice.
- **Access.** Exact Super Admin. `check` writes nothing and needs no fresh
  sign-in; `run` needs a sign-in within 15 minutes, so the page asks for the
  password again on a long run, and leaves a value-free audit record
  (`integration: Blog images`, `setting: replace-old-pictures`, the count,
  `done`, why it stopped).

### Licence compliance

Every stored photo records provider, photo id, source URL, image URL, creator and
creator URL, licence name and URL, attribution text, alt text and retrieval date,
and for Pexels and Unsplash the library's name and link. `isLicenceComplete`
refuses anything missing a field a licence audit needs. Openverse items whose
licence code we do not recognise, or marked mature, are **rejected rather than
guessed at**; so is one whose original is not on https, which the page could not
show; an item's own Creative Commons deed and version are kept, so a CC BY 2.0
photo links the 2.0 deed; the search asks only for commercially-usable,
modifiable work.

- **Unsplash:** the page hotlinks the API's `urls` image. Once one is chosen, the
  server sends Unsplash's download event (`links.download_location` with the
  access key, 5 seconds, a failure ignored). Unsplash+ photos, which its licence
  does not cover, are skipped.
- **Pexels:** "Photo by {photographer} on Pexels", linking the photo's page, the
  photographer and Pexels.

Attribution renders whenever the licence requires it *or* whenever we have it:
crediting a photographer who did not demand it costs nothing, and omitting one who
did is a licence breach. Records stored before the credit links keep their
attribution text.

## Content safety

The generator returns **structured blocks**, never HTML or Markdown, and
`functions/blog/pipeline/sanitize.js` builds the markup itself. That inverts the
trust: nothing a model writes is ever interpreted as markup, because the markup is
ours and only the text is theirs.

Consequences: no script executes, no event handler attaches, no `javascript:` or
`data:` link is followed, no iframe or object embeds, and no unclosed tag escapes
the article container — because none of those constructs survive as anything but
escaped text. Unknown block types are dropped; heading levels are clamped to h2/h3
so an article cannot introduce a competing document title; control characters are
stripped.

## Firestore model

`blog_posts/{publicationDate}_{themeId}` — **server-only**, denied to every
client including Super Admins.

| Field | Notes |
| --- | --- |
| `id`, `title`, `slug`, `excerpt` | `slug` is lowercase ASCII with single hyphens |
| `keyPoints` | Three short sentences, the "Key points" box. Articles from before December 2026 have none |
| `contentBlocks` | Sanitized structured blocks. Never raw model HTML |
| `theme`, `publicationDate`, `status` | `published` or `deleted` |
| `format` | `analysis`, `checklist`, `guide` or `qa` ([Formats](#formats-and-the-one-structure)); none on older articles |
| `featureId` | The capability a SafeHaul-theme article explains, which chose its cover. Only on that theme's articles; an older one gets it when its picture is replaced, `overview` when it explains none in particular |
| `sources[]` | title, publisher, url, summary, publishedAt, sourceId, tier, retrievedAt |
| `image` | Full licence metadata and the credit's links (see above); a drawn cover adds its `width` and `height`; `selection` holds the photo check's verdict (chosen or not, score, reason, transaction ids), internal. Older records have neither |
| `previousImages` | The image records the article showed before, each with `replacedAt` and `reason`; appended, never removed. Internal |
| `imageBackfill` | Only once [its older picture was replaced](#older-articles-a-new-picture): `replacedAt`, `reason`, `outcome` (`photo`, `cover`, `illustration`), `coverMatch`, `transactionIds`, `libraryRequests`, `refused`. Internal |
| `imageBackfillAttempts` | An older article searched and left as it was: each attempt's `at`, `libraryRequests` and `refused`, the last hour's only, for the hourly budget. Internal |
| `editorReview` | [The editor](#the-editor)'s verdict on the published text: `scores` (the six), `overall`, the `bar` it was judged against (`barDecay`: `base`, `closedDays`, `reduction`, while days without an article lowered it), `revised`, `remarks`, `transactionIds`; when revised, `firstReview` (`scores`, `overall`, `remarks`, and `houseRules`, the rules its draft broke) and `firstDraftTransactionIds`. Internal. Older articles have none |
| `seo` | canonicalUrl, metaDescription, openGraph, twitter, author, publicationDate |
| `generation` | provider, model, fallbackCount, wordCount, verification summary, claim-check result, originality similarity, source count, hasPrimarySource, and the generation/verification `transactionId`s |
| `knowledgeVersion` | Which knowledge package authorised the SafeHaul claims |
| `normalizedTitle`, `topicTokens`, `sourceFingerprint` | Duplicate prevention |
| `publishedAt`, `modifiedAt`, `deletedAt` | |

`generation` stores **safe structured evidence only** — sources, checks and
validation results. No hidden chain-of-thought is stored.

The document is server-only even though the article content is public, because it
also carries tombstones, source fingerprints and provider/model records. The
public surface is the server-rendered routes, which filter and strip —
`publicApi.js` serves no generation metadata at all, so the transaction ids stay
internal.

The article keeps its own copy of the transaction ids because it outlives the
ledger row: `blog_runs` expires after 30 days and a published article does not.

`blog_settings/editorLessons` (`lessons`: `text`, `addedAt`, `lastSeenAt`,
`times`; `updatedAt`) and `blog_days/{publicationDate}` (`publicationDate`,
`closed`, `reason: 'quality'`, `slotKey`, `themeId`, `detail`, `closedAt`) are
server-only too: no rule names them, so every client is refused, and only the
Admin SDK writes them. `blog_days` is read by a range on `publicationDate` alone,
and the article that bounds it by the published list's index, so the bar's step
down needs no new index (`blogFirestoreIndexes.test.js`).

`blog_runs/{runId}` — also **server-only** (`allow read, write: if false`), read
through the `listBlogRuns` callable. Fields are listed under
[The run ledger](#the-run-ledger-which-stage-refused-and-why). Its query is a
single `orderBy('createdAt', 'desc')` so it needs no composite index; the stage
filter is applied client-side.

## Public routes and SEO

One `onRequest` handler, `serveBlogPublic`, serves everything behind Firebase
Hosting rewrites:

| Path | Response |
| --- | --- |
| `/news` | Index of the latest 30 published articles: the newest large, the rest as cards |
| `/news/{slug}` | Full article HTML with metadata and JSON-LD |
| `/news/covers/{id}.png` | A SafeHaul article's drawn cover, only for an id in `productCovers.js` ([Image licensing](#articles-about-safehaul-a-drawn-cover)) |
| `/news/feed.xml` | Atom feed (latest 20) |
| `/sitemap.xml` | Static pages plus every published article |
| `/api/news/latest?limit=3` | JSON cards. Its consumer was the removed landing strip; kept for a rebuild |

`/robots.txt` is **not** in that table. Hosting resolves it before it consults
rewrites, so a rewrite to the function was deployed and never fired — both
public sites returned an empty `404`. It is now the static file
`web/robots.txt`. The function keeps a `/robots.txt` branch as a backstop for
a direct hit on its own URL; `src/tests/hostingConfig.test.js` pins the two to
the same content and fails if the dead rewrite is reintroduced.

Both public targets deploy the same `web/` directory and therefore the same
permissive `robots.txt`, so `landing-testing` (the alias is historical — a
Firebase Hosting site cannot be renamed) carries an
`X-Robots-Tag: noindex, nofollow` response header. A per-site header is the only
way to keep the test site from competing with production as duplicate content.

Server-rendered rather than client-rendered, because articles are created after
deployment and a crawler must receive complete HTML on the first request.
Committing static files would mean a deploy per article, which an automatically
published blog cannot do.

Each article page carries a unique SEO title, meta description, canonical URL,
Open Graph title/description/image, Twitter card, published and modified times,
`SafeHaul Editorial Team` as author, `BlogPosting` JSON-LD, linked sources,
descriptive image alt text, a clean h1→h2 heading structure, links to the home
page and the product, and a plain statement that the article is general
information, not legal advice.
Open Graph, the Twitter card and JSON-LD give the image's whole address: a stored
path, such as a cover's or the illustration's, gets `https://safehaul.io` in
front, because a crawler fetches it from elsewhere. The page itself and the JSON
cards keep the path.

### Rewrite ordering

On both public targets, in order: `/api/contact` (the home page's contact form),
`/news`, `/news/**`, `/api/news/**`, `/sitemap.xml`. `/api/landing-lead` led this
list until the page that posted to it was removed, and a `**` catch-all followed it
until the homepage it pointed at was removed too. `/` is the static home page,
`web/index.html`, with no redirect in front of it. **If a catch-all is ever added back
it must stay last** or it swallows the specific rules and returns the wrong page —
`hostingConfig.test.js` keeps that assertion, conditionally, for that reason. Hosting's documented priority is reserved namespaces →
redirects → exact-match static content → rewrites, and within `rewrites` the
first matching source wins. `src/tests/hostingConfig.test.js` asserts the order.

### Required Firestore indexes

`blog_posts` needs two composite indexes, both declared in
`firestore.indexes.json` and deployed by the production repository only:

| Fields | Used by |
| --- | --- |
| `status` ASC, `publicationDate` DESC | `listPublished`, `listPublishedSlugs` |
| `slug` ASC, `status` ASC | `findPublishedBySlug` |

The first one is not optional and its absence is not a quiet degradation.
Firestore rejects an equality filter combined with an `orderBy` on a different
field with `FAILED_PRECONDITION` **even against an empty collection**, so
without it `/news`, `/news/feed.xml`, `/sitemap.xml` and `/api/news/latest` all
return `500` from the moment they are deployed. That is what happened on the
first production rollout.

Neither the unit suite nor the rules emulator can catch this: the unit tests stub
the Firestore client, and the emulator creates composite indexes on demand and
never raises `FAILED_PRECONDITION`. `functions/test/unit/blogFirestoreIndexes.test.js`
closes the gap statically — it parses the query chains out of
`functions/blog/store.js`, works out which need a composite index, and asserts
each is declared. A new query with a new filter/order combination fails there
rather than in production.

`recentForDeduplication` filters and orders on `publicationDate` alone, and
`recentImages` only orders on it, so neither needs a composite index; the guard
asserts that too, so nobody adds dead configuration for them.

### Public security

Only `status === 'published'` articles are ever returned, so a deleted article is
indistinguishable from one that never existed. Slugs from the URL are validated
against the pattern the generator can produce, then used only for an equality
query; an invalid slug gets the same 404 as an unknown one, so probing tells an
attacker nothing. A 404 is `noindex, follow` so a removed article is not indexed
at its old URL. Non-GET methods get 405. No generation metadata, provider name or
model is ever exposed. Responses set an explicit content type, a short cache
policy (a cover's is a day in browsers and a week at the CDN: it changes only
when redrawn) and the same hardening headers as the rest of the public site. A
cover is served only for an id `productCovers.js` names, compared exactly; any
other address under `/news/covers/`, traversal and encodings included, gets the
same 404 as an unknown page.

## Presentation

The News pages wear the home page's look (`web/index.html`, `home.css`):
monochrome, the app's Inter with Geist Mono for labels, 8 px corners on buttons
and 12 px on cards, no gradients. They carry its header (Product, Security and
FAQ lead to the home page's sections; News is marked as the current page or
section) and its footer, and end on its dark call-to-action band, "Book a
walkthrough" leading to the home page's contact form. They ship no script: on a
phone the header is the home page's (logo, Log in, the button), and an article
leads back to `/news`. The owner chose this design as variant A of the
2026-12 mock-ups (`functions/blog/publicApi/`: `pages.js` assembles, `parts.js`
draws the pieces, `chrome.js` the page around them).

- **Index.** The section's label and one heading, the newest article large (its
  picture loaded first), then "Latest", the rest as cards: picture, theme, date,
  reading time, title, excerpt. A card's title link covers the card. On a phone
  the cards are rows of a small picture, theme, date and title. There are no
  theme filters and no older-articles link: no route serves either.
- **Article.** Back link, theme, date and reading time, title, excerpt, byline
  with the number of sources, the picture with its credit, "Key points" (only
  when the article stores a non-empty `keyPoints` list of strings: every article
  from December 2026 has three, older ones none), the body, its sources and the
  line "General information, not legal advice." (kept on an article with no
  sources), "In SafeHaul" (only on an article about SafeHaul:
  its capability's first approved claim from the knowledge package, with its
  first limitation when the capability is partial; for `overview`, or a
  capability not built today, the home page's one-line summary of the product),
  "Read next" (the three newest other articles; left out when that list cannot
  be read, the article still served), and the band.
- **Theme labels.** The page shows "Industry news", "Recruiting" and "Product
  guide"; JSON-LD, `article:section` and the JSON cards keep the stored names.
- **Pictures.** Every picture box is 16:10, the drawn covers' shape: a photo is
  cropped to fill it, a SafeHaul drawing (a cover, the illustration) is shown
  whole. Each `<img>` keeps its width and height; the article's picture and the
  index's lead load at once, every other lazily. A card's picture has empty alt
  text, because its title names the article; the article's own keeps the
  check's alt text. An article without a usable picture takes the whole width.
  Excerpts show whole: CSS line clamping cuts mid-word in Chromium, and the
  pipeline cuts an excerpt over 320 characters after a whole sentence
  ([Whole summaries](#formats-and-the-one-structure)).

### The stylesheet is inside each page

`functions/blog/publicApi/news.css` is read once per instance and put, comments
stripped, in a `<style>` element of every HTML page `serveBlogPublic` serves
(`publicApi/styles.js`). Pages and their look must change together, and they
deploy differently from the site around them: functions deploy at the merge, on
both public sites at once, while `web/` reaches safehaul.io only when a release
is promoted. So:

- **Not in `web/`**, as the five `news-*.css` files were: new markup would meet
  old rules (or none) on safehaul.io until a promotion.
- **Not a second route of the function** such as
  `/news/assets/news.<hash>.css`: a page stays cached for about 10 minutes at
  the CDN after a deploy, and would ask for a stylesheet name the new function no
  longer serves; a refused name means an unstyled page.
- **In the page**, markup and rules are one response, on both sites, through
  every cache. It also saves the render-blocking request a first visit would
  make. The cost is the sheet's bytes (about 13 KB, 3 KB compressed) on every
  page instead of once per visitor.

The file name is written out in `styles.js` so the incremental deploy
(`scripts/deploy-functions-resolve.mjs`) redeploys `serveBlogPublic` when the
sheet changes. The fonts, logo and illustration still come from `web/` at paths
both sites serve. The sheet's header, buttons and footer copy `home.css`;
change both together. The public site sends no Content-Security-Policy; one
that ever does must allow this `<style>` (its hash or `'unsafe-inline'`) on
`/news`.

`news-foundation`, `news-chrome`, `news-footer` and `news-responsive.css`, with
the Archivo font, now dress only the About and Privacy pages, which keep the old
look. `news-article.css` is unused and goes in the next change: a merge deploys
`web/` and the functions side by side, and until the new function is live the
Testing site still serves the old article HTML, which links it.

## The removed landing strip

**This is history, kept because a rebuild will want it.** `landing/index.html`
carried a **SafeHaul News & Insights** section, a navigation link and a footer
link. That page went with the rest of the marketing site; `/api/news/latest` still
serves, with no consumer.

What the strip got right, and a rebuild should copy: cards were fetched at runtime
rather than committed, because articles publish after deployment and a static site
has no build step to regenerate them. Every fetched value was inserted with
`textContent` or `setAttribute`, **never `innerHTML`** — the endpoint already
escapes its output, but the page must not depend on that. A failed fetch degraded
to a link rather than an error, and a placeholder meant the section was never
empty and never shifted layout.

## Deletion behaviour

Deleting an article tombstones it: `status` becomes `deleted` and `deletedAt` is
stamped, but the row survives.

**Immediately public-invisible** — `/news`, the article page
(404 + noindex), the sitemap and the feed all filter on `status`, so a single
write removes it from every surface at once.

**Internally retained** for the audit trail and for duplicate prevention. A
soft-delete is what stops the generator rewriting the same topic the same day.

Deletion requires the exact super-admin role, recent authentication, the shared
confirmation dialog naming the article, server-side authorization, and a
value-free audit record.

**A deleted slot is not regenerated, and this is now said out loud.** `slotIsFilled`
tests only whether the document exists, and a tombstone exists, so the
`{date, theme}` slot stays filled for good. Deleting a bad article does not
produce a replacement. The ledger records a row saying exactly that when an
article is deleted, so the behaviour is visible instead of being discovered.

Freeing the slot safely was considered and **deliberately not done here.** The
transaction that reads the day's keys and `create()`s on that document id is the
*only* thing preventing a double publication, and the tombstone is also what
stops the generator rewriting the same topic the same day. Reopening a slot means
a transaction that removes the post while moving the duplicate-prevention record
somewhere that survives, which is a change to the anti-double-publish guarantee
and needs its own justification and its own tests. Until then: delete removes
the article from every public surface, and that day has no article.

## Super Admin operation

**Super Admin → Blog Posts** is deliberately minimal: article titles, a
publication date to disambiguate similar titles, the editor's score ("8.2 / 10",
with the bar it met and "revised"; "—" for an article from before the editor),
and Delete. Above the list, two tiles say the bar a new article must
reach (to two decimals when a step down needs them, with "Lowered by 0.5 after
2 days without an article. The step-down ends when an article publishes, and
the bar is worked out again from the latest scores." while it is lowered; no
figure for after, as that article's score moves the average too) and the
average of the last 10 scored articles, with how the latest moved it, and
**Editor's standing notes** opens the standing notes, read-only. No editor, no
approval queue, no status workflow — publishing is automatic and the articles are
not meant to be hand-edited, so every one of those additions would be surface
area with no user.

**Run today's publication check** invokes the same idempotent path the schedule
uses, so it cannot double-publish. It is useful for publishing the day's article
after a provider outage without waiting for the next hour, and it offers the day
to the theme that hour's scheduled run would. A run that publishes nothing is
usually correct — the day's article is out, or not due before 07:00, or today
is not a publication day (`notPublicationDay`, with the next one named from
`nextPublicationDate`), or the editor closed the day (`daySkipped`) — and is
reported as information, not as a failure. Until a release is promoted,
Production's older screen knows neither: it calls a closed day's check
"already published" and a day with no article "nothing is due yet";
Publication runs says what happened. It also shows a lowered bar under the
average's own description, as `bar` is the bar a new article must reach.

**Publication runs** reads the ledger: one row per slot per run, with the stage
that refused, the safe detail, the trigger, and the fact-check's own verdict where
there was one. Filterable by stage, with published runs hidden by default because
the reason to open the panel is usually that something did not publish. This is
the screen that answers "generation succeeded, so where is the article?" — a
question the product previously could not answer at all.

Article titles link to the live article. They pointed at `/news/undefined`,
because `listBlogPosts` did not return `slug` while the contract-test fixture
included one — a fixture asserting a field the server never sent.

**Image sources**, the last card, is where the keys of
[the image providers](#image-licensing) live: each source in the order an
article tries it, whether it can be used, and its key, masked as `********` and
never revealed. Add and Replace (`saveMediaCredential`) and Delete
(`deleteMediaCredential`) need a recent sign-in, like article deletion, and are
audited without the value; Delete asks for the source's name typed back, a
guard in the dialog only (the callable takes no name). The list
(`listMediaProviders`) is read once when the page opens and after a key changes.
They are not AI providers, so AI Integrations does not show them.

**Pictures of older articles**, under it, counts the articles whose picture was
chosen before the photo check, the SafeHaul ones apart, when the page opens and
after a key changes, and warns when neither a Pexels nor an Unsplash key is set.
**Replace pictures** confirms, then asks for
[round after round](#older-articles-a-new-picture) while the page is open: a
progress bar, each round in a live region, **Stop** in the button's place, a wait
as long as a round asks, and a summary of new photos, SafeHaul screens and
illustrations with the commonest reasons. It stops by itself after three rounds
that a failure left empty. It is here rather than on Maintenance because it needs
the keys above it.

## Testing

The `functions/test/unit/blogPipeline.*.test.js` suites, `claimScope.test.js`,
`articleFactCheck.test.js`, for the editor `articleEditorReview.test.js`,
`blogQuality.test.js`, `articleGeneration.prompt.test.js` and
`blogPipeline.editor.test.js` (on the screen `BlogPostsView.contract.quality.test.jsx`), for photos `blogMedia.*.test.js` and
`articleImageSelection.test.js`, for covers `blogProductCovers.test.js`, for
variety and the one structure `blogVariety.test.js` and
`blogPipeline.variety.test.js`, and for the watcher `opsWatcher.test.js`. No
test contacts a real feed, AI provider or image provider.

The rhythm: Monday, Wednesday and Friday, each with its own theme first and the
others after; nothing due, read or recorded on any other day, and the manual
check saying so and naming the next day; the weekday read off the Chicago date,
across both 2026 clock changes; a missed Monday never published on the Tuesday;
the watcher silent on a day with no article due, raising a missed publication
day at its 23:40 check, staying down quietly after it and clearing on the next
article.

The bar's step down: 0.25 a closed day, never below 7, the cap kept; only the
editor's closures after the newest published article, a deleted one not it;
back to the average once an article publishes; `bar` and `barDecay` on the
article; a failed read judged against the average's bar; the screen's tile.

Variety and the one structure: a headline repeating a recent pattern revised
though it scored above the bar, and refused when the revision repeats it, the
day open, as when such a revision scores below the bar; three key points
cleaned (a leading figure kept), counted, fact-checked, stored and shown
escaped; the fleet section; formats rotating per theme, never an analysis about
SafeHaul, a Federal Register notice kept an analysis; the capability covered
least recently, deleted articles counted, none within 30 days; excerpts and
meta descriptions cut after a sentence or a word, never inside one.

The editor: the rubric, six whole scores and nothing else in the schema, the
overall worked out in code and a model-written one ignored; the bar with its
floor, its cap and no scored articles; one revision guided by the remarks,
checked again in full and scored again, never a second; the day closed after
it, offered to no other theme, and an article written meanwhile standing down;
an editor that cannot answer, a revision a check refuses and one there is no
time for leaving the day open; the lessons merged, deduplicated and kept to 20;
the notes and examples in the author's prompt; nothing of it on a public page;
and the callables' added fields.

Covers: a drawing for each capability the SafeHaul theme can write about and no
other, each a 1600×1000 PNG of at most 200 KB with complete licence fields; the
route serving exactly those ids, to GET and HEAD, and the same 404 for anything
else, traversal and encodings included; a SafeHaul article given its
capability's cover with no photo search or check, the other themes unchanged;
and whole image addresses in Open Graph, the Twitter card and JSON-LD.

Older articles (`blogBackfill.*.test.js`, `articleImageQueries.test.js`,
`articleCoverChoice.test.js`, and on the screen
`BlogPostsView.contract.olderPictures.test.jsx`): selection by state, newest
first, deleted ones included; the capability by name, by AI among the ids, or
`overview`; two of the searches the AI wrote; no photo any article shows or
showed, nor two the same in a round; the old record kept; a refusal leaving the
library out, for 15 minutes across rounds, and an article that saw no photo as it
was; every attempt's cost counted; the hourly budget and the wait; the post
cap and the time budget, each resumed by the next round; the AI's failures; Super
Admin, recent sign-in and the audit record; and the screen's count, warning,
confirmation, rounds, Stop, wait, summary, failure and password prompt.

Photos: each library's results normalised with their credit and licence; the
searches' parameters; Openverse only when Pexels and Unsplash leave nothing; no
repeat of a recent or deleted article's photo; the thumbnail host allowlist, size
cap, timeout and image check; three photos a request; no photo under 7, nor one
the check could not see; the illustration and the ledger's `image` row when none
fits or the check fails; the Unsplash download event; and the credit links on
the page.

Proven: exactly three themes; publication date derived in America/Chicago; both
2026 DST transitions handled without a duplicate or missing date; a publication
day opens at 07:00 and is offered to one theme per hourly run, starting with the
day's own; one article a publication day, a deleted one closing the day too; no
duplicate after a retry; a day missed in the morning published later; never
publishing for a previous day; publication continuing when a publisher is
unreachable; the 60-day window; all four duplicate checks; tombstones still
counted; distinct themes; a primary source required for regulation; corroboration
required; sources saved with title, publisher, URL and date; SafeHaulNewsBot
identification; a 403 respected; unsupported SafeHaul claims rejected, while
advice to carriers and the package's own limitations are not; publication refused
when verification cannot run or lists an unsupported claim; unsafe HTML escaped;
unknown blocks dropped;
heading levels clamped; slug traversal rejected; complete image licence metadata;
the local fallback; unrecognised Openverse licences rejected; canonical metadata
and JSON-LD present; deleted articles gone from every public surface; unpublished
articles never exposed; invalid slugs answered identically to unknown ones; write
methods refused; and the Super Admin callables' authorization, recent-auth,
malformed-id and tombstone behaviour.

Also proven, and worth naming because their absence is what let "success" mean
two different things: every refusal writes a ledger row naming its stage — the
suite previously asserted refusals only against a return value, so it would have
passed with no ledger at all; a fact-check verdict of `supported: false` is
recorded as a verdict and not as an unqualified success; a published article
carries its generation and verification transaction ids; and the deletion path
records that the slot stays filled.

Pages (`blogPublicPages.test.js`): one h1 and headings in order, the skip link,
the home page's header, footer and band on each page and the 404 and error
pages; the index's lead and cards, newest first, whole excerpts, no filter or
paging control, and the owner's removed line absent; an article's parts in
order, sources only with a usable address, the legal line without sources;
"Key points" only from a non-empty list of strings, escaped; "In SafeHaul" only
on an article about SafeHaul, in the package's words, a partial capability with
its limitation, and never another capability's words; each kind of picture and
credit; an article without a picture at full width; "Read next" without the
article itself, read only for an article that exists, and without failing it;
no generation record, photo verdict, picture history or capability id on a page; every stored value escaped; the JSON cards'
fields unchanged; the chrome's text through `checkClaims`; and the stylesheet in
one `<style>` on every page, comment-free, with no `<`, no import, only the two
fonts both sites serve, and no route that serves it.

`src/tests/landingNewsSection.test.js` covered the strip with 24 tests — links
present, no committed cards, no React or app code pulled in, no `innerHTML`, alt
text always set, graceful degradation, brand tokens reused, breakpoints at
1024/768/480, visible focus, no body text under 11px, and the fallback SVG's
accessible name and self-containment. **It went with the page it tested.** The
list is kept as the specification a rebuilt strip should be held to.

## Limitations

Stated honestly rather than omitted:

- **Short-headline duplicate blind spot.** Token overlap needs three shared
  significant terms, so two short headlines about the same rule can slip through
  when they share only two. The canonical-URL and fingerprint checks catch that
  case in practice; the residual gap is asserted in
  `blogPipeline.scheduling.test.js` so it cannot change silently.
- **Feed availability is not guaranteed.** Publishers change or withdraw feeds.
  A source that starts failing is recorded per run but does not raise an alert.
- **No visual-regression baselines** for the article or index pages; the roadmap
  item for screenshot baselines is still open, so layout is reviewed by eye.
- **No "On this page" list** beside an article, which the mock-up drew: it needs
  anchors on the body's headings, which the pipeline's block renderer does not
  emit.
- **About and Privacy keep the old look** and its stylesheets until they are
  moved to the home page's.
- **The removed landing card strip needed JavaScript.** With JS disabled it showed
  its placeholder and the link to `/news`, which is itself server-rendered and
  fully crawlable.
- **First-publication verification is a production step.** Nothing in CI proves
  that a real provider produces a publishable article, because no test may call
  one.
- **A deleted slot stays filled.** See [Deletion behaviour](#deletion-behaviour).
  Deleting an article does not cause a replacement to be written, so that day has
  none, and reopening the slot was deliberately left out of the change that added
  the ledger.
- **Replacing older pictures needs the page open.** The screen asks for each
  round, so closing it stops the run after the round in progress, and a long run
  asks for the password every 15 minutes. Its no-repeat rule covers the whole
  blog; a new article avoids only the 30 latest articles' photos, so in time it
  may use a photo an older article was given.
- **The photo check is an AI's judgement.** The rules are in its prompt and only
  its score enforces them, so a photo that breaks one can still pass if the
  model misjudges it; no test can prove a real model's eye. Openverse photos are
  only as well described as their uploaders made them.
- **The editor is an AI's judgement.** Its scale is anchored in its prompt and
  only its scores decide; a model that scores generously or harshly moves the
  bar with it, within 7 to 8.5. A day can pass with no article: that is the
  owner's choice ("skip the day"), and the hourly watcher reports it in Telegram
  at the day's 23:40 check like any publication day without one. On Groq's free
  tier the review, a third request after the writing and the fact-check, does
  not fit the same minute's tokens, so it fails over or the article waits for a
  later run.
- **The headline rule is word for word.** It catches a formula repeated in the
  same words (after a colon, or the same opening or ending); a paraphrase passes,
  and only the prompt asks against it. **The format is asked for, not checked**:
  only the editor's score holds an article to it.
- **The enforced word floor is 150**, a long way below the 700–1,200 words
  originally specified. That is a recorded owner decision taken three times
  against free-tier provider limits, not drift. Raising a provider tier is what
  reverses it.

## Related files

- [`functions/blog/`](../functions/blog/)
- [`functions/ai/knowledge/safehaulCapabilities.js`](../functions/ai/knowledge/safehaulCapabilities.js)
- [`scripts/news-covers/`](../scripts/news-covers/), where the covers are drawn
- [`docs/ai-platform.md`](./ai-platform.md)
- [`docs/FIREBASE_HOSTING_RUNBOOK.md`](./FIREBASE_HOSTING_RUNBOOK.md)
- [`docs/firestore-data-model.md`](./firestore-data-model.md)
