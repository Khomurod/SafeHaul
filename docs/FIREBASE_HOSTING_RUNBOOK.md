# SafeHaul Firebase Hosting runbook

This is the permanent source of truth for SafeHaul website hosting.

**SafeHaul has ONE active repository: `Khomurod/SafeHaul`.** It has two frontend
release channels — Testing and Production — that share one real Firebase backend.

`Khomurod/SafeHaul-for-Gemini-Antigravity` is **archived and inactive**. It is
kept for history and must never be developed or deployed from. Its deploy jobs
are guarded off by repository name, so even a manual "Run workflow" there does
nothing.

## What deploys where

| Channel | Application | Public site | How it updates |
|---|---|---|---|
| Testing | `truckerapp-system.web.app` | `safehaul-landing-testing.web.app` | automatically, on every merge to `main` |
| Production | `app.safehaul.io` | `safehaul.io`, `www.safehaul.io` | only by explicit promotion of a tested release |

The application builds into `dist/`. The public site is the static `web/` folder
— the home page (`index.html`, with its contact form), the fonts and images the
blog's pages use, and the standalone About and privacy pages. The marketing site that used
to live in `landing/` was removed, and the home page was later built fresh in
`web/`; the Hosting **targets** kept
their `landing-*` aliases because a Firebase Hosting site cannot be renamed, and
because `landing_version_id` is a field in the persisted release record that the
Production promotion gate reads. **The names are historical; what they serve is
`web/`.** `.firebaserc` maps four named deploy targets to four Firebase Hosting
sites, all inside the single Firebase project `truckerapp-system`.

**Testing is not a sandbox.** It runs against the same real Firestore, Auth,
Storage, Functions and integrations as Production. A driver who opens a Testing
application link is filing a real application. The only difference between the
channels is which frontend build is being served.

## Normal release process

```
feature branch → PR → full CI → merge to main
      → Testing deploys automatically   (truckerapp-system.web.app)
      → shared backend rolls out
      → release marked ready            ← the eligibility point
      → real-world testing
      → Super Admin → Releases → Release to Production
      → exact tested Hosting version cloned
      → Production                      (app.safehaul.io)
      → live verification
```

1. Open a PR into `main`. Required CI must be green.
2. Merge. `deploy-testing` in `.github/workflows/main.yml` builds the commit,
   deploys the Testing application and Testing public site, and records a
   GitHub Deployment for environment `testing` that pins the immutable Firebase
   Hosting version IDs it just created. **That record is created as
   `in_progress`, not `success`** — see the eligibility point below.
3. The shared backend rolls out in the same run: Firestore rules, Storage rules,
   Firestore indexes, Cloud Functions and the post-deploy smoke check.
4. `release-ready` runs last. It lists every deploy job in `needs:`, so it cannot
   start until all of them have passed, and its only job is to mark the Testing
   deployment `success`. **A release becomes promotable at that moment and not
   before.**
5. Verify Testing. The live commit is always readable without credentials:

   ```
   curl https://truckerapp-system.web.app/release.json
   ```

6. Release. In the app: **Super Admin → Releases → Release Testing version to
   Production**, confirm the dialog, and watch the screen follow the release to
   completion. Nothing else reaches production.

A merge to `main` never updates the Production frontend. No Vercel setting, no
downloaded Google key, and no manual `firebase deploy` is part of a normal
release.

### The eligibility point, and why it exists

Testing and Production run against **one** Firebase backend. If a release became
promotable the moment its frontend was on Testing, a frontend that depends on a
new Cloud Function, rule or index could be promoted to Production while that
backend change was still deploying — or after it had failed. Production would
then be serving a frontend whose backend never shipped.

So the Testing deployment record is written `in_progress` and is only promoted to
`success` by `release-ready`, after every deploy job has succeeded. The gate in
`functions/releaseManagement/eligibility.js` requires that `success`, and
separately requires every check in `REQUIRED_RELEASE_CHECKS` to be **present and
concluded `success`** — queued, in-progress, skipped and entirely absent all count
as refusals, because "has not failed yet" is not the same as "passed".

The same module is imported by both the promotion workflow and the Super Admin
callables, so the two cannot drift apart.

### Why the required-check list is short

`main.yml` does not re-run a test on `main` when it can prove the identical source
tree already passed that test during the pull request. The proof is a git tree
hash, and the mechanism is described in `scripts/ci-plan.mjs`. So individual test
jobs — `frontend-quality`, the `frontend-e2e` shards, `rules-emulator`,
`test-functions`, `frontend-build`, the Storybook catalog — are routinely
**skipped** on a merge.

That is why they are not in `REQUIRED_RELEASE_CHECKS`. Listing them would force a
choice between blocking every optimised release and accepting `skipped` as a pass,
and accepting `skipped` for a required check means accepting a test that did not
happen.

Instead one required check vouches for all of them:

> **`Verify the release is fully validated`**

It is a separate job (`scripts/verify-release-validation.mjs`) that re-derives,
per lane, whether the lane ran green in this run, or was skipped with proof it
passed on this exact tree, or was skipped because nothing in the change can affect
it. Anything else fails it. It is declared `if: always()` so it reports even when
a lane failed or the run was cancelled, and both deploy jobs sit behind it — so a
release that cannot satisfy it never gets a Testing deployment record at all.

A red test lane still blocks a promotion even though lanes are not required: the
gate also sweeps every other check on the commit and refuses any that concluded
badly.

These properties are covered by `npm run check:release-scripts` and
`npm run check:ci-plan`, both of which run on every pull request and every merge
in the `callable-contract` job — which is itself never skippable, because the
checks that guard the optimisation must not be skippable by the optimisation.

### Branch protection: require the gate, not the lanes

Set the repository's required status checks to:

- `Verify the release is fully validated`
- `secret-scan`

and **not** to individual lanes. A lane can legitimately be skipped — a
documentation-only pull request runs no test lane at all — and GitHub treats a
required status check that never reports as permanently pending, so a rule naming
`frontend-quality` or `E2E shard 1 of 4 (Chromium)` would block that pull request
forever with nothing to fix.

The gate is the right thing to require because it is the thing that cannot be
skipped: it is declared `if: always()`, and it fails unless every lane ran or is
provably covered. Requiring it is equivalent to requiring all the lanes, without
the pending-forever trap.

One cosmetic note: a skipped matrix job is listed by GitHub under its unexpanded
name, so on a run where the browser lane is skipped you will see a check called
`E2E shard ${{ matrix.shard }} of 4 (Chromium)`. That is GitHub rendering an
un-expanded matrix, not a broken workflow. It is not required by anything.

**Status, 2026-09-02: `main` has no protection rule and no ruleset.** Read from
the GitHub API during the source-size closeout; the same session could not write
one, because its proxy refuses writes to the protection and ruleset endpoints.
Enabling it is a repository-settings action for an owner, and the minimal rule
is short — nothing here changes CI:

1. **Require a pull request before merging.** No approval-count requirement is
   needed for the gate to work; add one only if you want a second person on
   every merge.
2. **Require status checks to pass**, naming exactly the two above:
   `Verify the release is fully validated` and `secret-scan`. Leave "require
   branches to be up to date before merging" **off** — the gate already
   measures the pull request's own merge result, and turning it on would make
   every documentation-only pull request rebase for nothing. Both checks have
   reported on past pull requests, so the settings search finds them by name.
3. **Block force pushes and branch deletion** on `main`.
4. "Include administrators" is the owner's call. The gate does not depend on it.

Do not add `callable-contract` as a third required check: it is in
`ALWAYS_REQUIRED_JOBS`, so the gate already refuses any run in which it did not
succeed, and naming it twice buys nothing.

## Releasing from Super Admin

**Super Admin → Releases** is the normal route to Production.

The screen shows the Testing version, when it was released, whether its checks
passed, whether the shared backend rollout completed, and whether it is eligible —
plus the current Production version and the previous one. When a release is not
eligible it says why in plain language rather than simply being unavailable.

There is deliberately **no field for typing a version**. The system already knows
which version Testing is serving; the server resolves it from the GitHub
Deployment records and re-verifies eligibility immediately before dispatching
anything. A version sent by a browser is never what gets released — the client's
`expectedSha` is compared against the server's own answer purely so that a
confirmation dialog which went stale (a newer Testing release landed while it was
open) is refused instead of silently releasing something nobody approved.

Both callables (`promoteTestingToProduction`, `rollbackProductionRelease`) require
an authenticated caller with exactly `globalRole === 'super_admin'` on the
verified ID token, plus a recent sign-in, plus a fail-closed rate limit. A role
claimed in the request payload means nothing.

Concurrency is handled twice: GitHub is asked whether a promotion run is already
active, and a Firestore lock covers the seconds before a dispatched run exists.
The workflow's own `concurrency` group queues rather than cancels, because
cancelling a half-finished production release is worse than making a second click
wait.

### How the backend authenticates to GitHub

A **GitHub App** installed on `Khomurod/SafeHaul` only, with Actions: write and
Contents / Deployments / Checks / Metadata: read. It cannot push code, merge,
change workflows, read repository secrets or touch any other repository.

Its App id, installation id and private key live in Google Secret Manager as
`RELEASE_GITHUB_APP_ID`, `RELEASE_GITHUB_INSTALLATION_ID` and
`RELEASE_GITHUB_PRIVATE_KEY`, are bound to the release callables with
`secrets: [...]`, and are inventoried in Super Admin → Environment &
Integrations like every other platform secret. The private key never leaves the
Cloud Functions runtime; what travels is a one-hour installation token minted on
demand and cached in memory only.

**No GitHub or Google deployment credential exists in the browser bundle**, in a
`VITE_*` variable, in Firestore, in localStorage or in any request payload. The
browser's entire vocabulary is "release the version you consider ready".

If the credential is not configured, the screen says so and every release action
is refused — it never falls back to a weaker path.

**Why the secrets carry a placeholder.** A Functions deploy binds each name in
`secrets: [...]` to `versions/latest`, so a secret with no version at all would
fail the deploy of every release callable — and, because they ship together, the
`deploy-functions` job with them. Each of the three therefore holds the literal
value `not-configured` as version 1. That is deliberately **not** a working
credential: `RELEASE_GITHUB_PRIVATE_KEY` fails the PEM check, so
`isCredentialConfigured()` returns false and the screen correctly reports that it
is not connected. Adding the real value as a new version supersedes it —

```
gcloud secrets versions add RELEASE_GITHUB_APP_ID --project truckerapp-system --data-file=-
gcloud secrets versions add RELEASE_GITHUB_INSTALLATION_ID --project truckerapp-system --data-file=-
gcloud secrets versions add RELEASE_GITHUB_PRIVATE_KEY --project truckerapp-system --data-file=<the .pem>
```

**Rotating the credential requires a deploy, not just a new secret version.** A
Functions deploy pins each bound secret to the version that existed *at deploy
time* — the Cloud Run service ends up with `secretKeyRef.key: '3'`, not `latest`.
Adding a new version therefore changes nothing at runtime on its own, and the
incremental deploy planner would not redeploy these functions either, because
rotating a credential touches no source file.

So the three release callables are listed in `DEPLOY_FUNCTIONS_ALWAYS_INCLUDE` in
`main.yml` and are redeployed on every push to `main`. To rotate: add the new
secret versions, then re-run the **CI/CD Pipeline** workflow on `main` and
confirm the new binding:

```
gcloud run services describe getreleasestatus --project truckerapp-system \
  --region us-central1 --format=yaml | grep -A2 RELEASE_GITHUB_PRIVATE_KEY
```

The `key:` in that output is the secret version actually in use. If it is not the
one you just added, the deploy did not happen and the old credential is still
live. `scripts/test-release-promotion.mjs` asserts the always-include list still
contains all three, so this cannot silently regress.

### Audit trail

Every promotion and rollback writes to `environment_audit_log`, the same
Admin-SDK-only collection the Environment & Integrations vault uses: who acted,
the released SHA, the previous Production SHA, the pinned Hosting version, the
request id and the outcome once the run finishes. Denials are recorded too.
Values, tokens and key material are never recorded — the audit writer accepts an
explicit field allowlist and drops everything else.

GitHub Deployments remain the authoritative record of *what is released*; the
audit log records *the human administrative action*.

### Why promotion copies a version, not a branch

The promotion workflow does **not** rebuild `main`. It resolves the candidate SHA
against its recorded Testing deployment and clones that exact immutable Hosting
version:

```
firebase hosting:clone truckerapp-system@VERSION_ID safehaul-app-production:live
```

So a commit merged after approval cannot ride along, and Production receives the
same bytes that were tested — not a fresh build that merely came from the same
commit. A candidate with no successful Testing release record, with an unfinished
backend rollout, or with any required check red, queued, running, skipped or
missing is refused before any Google credential is minted. Those refusals are
covered by `npm run check:release-scripts`.

The `@` in the source is not interchangeable with a colon. The pinned Firebase
CLI parses `<site>:<something>` as a *channel* source and only tries the version
parser when that split fails, so `site:@version` looks for a channel literally
named `@version` and errors out. `firebase hosting:clone --help` and the CLI's own
error message both give the two accepted forms: `<site>:<channel>` or
`<site>@<version>`.

The **public site is deployed from the approved SHA rather than cloned**, on
purpose. The two public targets have deliberately different Hosting config: the
testing site sends `X-Robots-Tag: noindex, nofollow` to stay out of search
results. Cloning it onto `safehaul.io` would carry that header across and
de-index the live site. `web/` is static, so deploying from the pinned commit is
still exactly reproducible.

The **application is cloned, so its two targets keep identical Hosting config**,
headers included. Testing's own `noindex` therefore lives in the bundle: on any
host but `app.safehaul.io` the app adds `<meta name="robots" content="noindex,
nofollow">` (`src/app/startup/searchIndexing.js`). Never add an `X-Robots-Tag`
header to the `testing` app target; the next promotion would de-index
`app.safehaul.io`.

## Rolling back Production

Rollback restores an exact previous release. Firebase keeps prior Hosting
versions, and each past release's version IDs stay recorded on its GitHub
Deployment, so releasing a previously released SHA restores that frontend
exactly. It rewrites no Git history and mutates no business data.

**Normal route.** Super Admin → Releases → **Roll back to previous release**. The
server chooses the target itself — the previous *successful* Production release on
record — so this action carries no version from the browser either. It goes
through the same eligibility gate as a forward release and is audited the same
way. The button is only offered when a previous release actually exists.

**Manual route**, if the app itself is what is broken: run the **Promote a tested
release to Production** workflow with that older 40-character SHA. Find it under
the repository's **Deployments → production**, or
`curl https://app.safehaul.io/release.json` for the current one.

**What rollback does not undo.** Testing and Production share one backend, so
rolling the frontend back does not roll back Cloud Functions, Firestore rules,
indexes or data. That is only safe because backend changes are required to be
backward compatible (below). If a backend change is not safely reversible, say so
in the PR rather than relying on rollback.

## Shared-backend rules (expand/contract)

There is one Firebase project. A backend change ships with the *Testing*
frontend while the *older Production* frontend is still live, so it must keep
working for both.

Safe: add a new callable alongside the old one; add optional fields; accept old
and new payload shapes during a transition; put new behaviour behind a flag;
widen a schema before depending on it.

Not safe: rename or delete a callable before Production has been promoted past
it; remove fields the live Production UI still reads; tighten rules against
currently deployed Production behaviour; run an irreversible data migration to
support an experimental UI.

If a change cannot coexist with the currently released Production frontend,
split it into a compatible staged rollout: expand → promote → contract.

## URLs and DNS in plain language

- A path after the domain, such as `safehaul.io/example`, is controlled by files
  and rewrites in this repository. Dynadot does not need a change.
- An anchor such as `safehaul.io/#pricing` is also code-only.
- A hostname before the domain, such as `example.safehaul.io`, is a new DNS and
  TLS identity. Firebase requires that hostname to be explicitly connected to a
  Hosting site, and Dynadot needs one matching DNS record. This cannot safely be
  reduced to code-only on Firebase Hosting because an unmatched wildcard would
  not have the required Firebase domain mapping and certificate.

For a new marketing URL, prefer a path (`safehaul.io/example`). Reserve
subdomains for genuinely separate applications or environments.

Google verifies SafeHaul's sign-in and Gmail access only for domains SafeHaul
proves it owns in Google Search Console. `public/google79f8492dca742fb3.html`
proves `truckerapp-system.web.app` and `truckerapp-system.firebaseapp.com` (both
serve the Testing build); deleting or renaming it un-verifies them. `safehaul.io`
and its subdomains are proven by a TXT record at Dynadot instead.

## Landing lead form security

The home page's contact form (`web/index.html`) posts to `/api/contact`, which
both public targets rewrite to `submitWebsiteLead` (`functions/landing/websiteLead.js`).
It was **built fresh**: the retired `submitLandingLead` and its `/api/landing-lead`
route stay retired, and must not be revived. The bar it meets, and any change to
it must keep:

- accepts only the public site's own origins (`safehaul.io`, `www.safehaul.io`
  and the two `safehaul-landing-*` sites on `web.app` and `firebaseapp.com`), and
  only a POST of JSON (the page's
  script) or of a plain form (the page with JavaScript off, answered with a
  redirect to a note on the page);
- checks every field: name, email, company and a listed number of drivers are
  required; phone and message are optional; a value longer than the page allows
  is refused, not cut, and one far longer is refused before any work is done on
  it, since a request may carry megabytes;
- quietly drops honeypot spam: a filled hidden field (named so autofill leaves it
  alone) is answered as a success and nothing is stored or sent;
- enforces two fail-closed limits: 5 an hour per address and 60 an hour for the
  whole site. The per-address count is kept under a 20-bit hash that thousands of
  addresses share, so it cannot be turned back into an address. The site-wide
  limit is what keeps a flood out of the collection and the chat; while it holds,
  visitors are told to email info@safehaul.io instead;
- stores the lead in `landing_leads` **before** telling anyone, then sends a
  plain-text message through the operator alerts bot to the chat connected in
  Super Admin → System Health; with no chat connected the lead is stored as "Not
  sent". Telling the chat and recording how it went each have a deadline,
  counted from the start of the request, so a stored lead is answered inside
  the function's 30 s and the visitor has no reason to send it twice. Super Admin → Website Leads lists every lead either way,
  the visitor's message on a line under it;
- logs no lead detail: only codes. A lead from the Testing public site is marked
  as such in the message and in `sourceSite`, so a test is not mistaken for a
  customer.

**After the first release with the form, check one thing live:** send the form
twice from the Testing public site and confirm both arrive. The per-address limit
reads the address Hosting forwards to the function; if it ever proves to be shared
by all visitors, the limit still lets 5 requests an hour through and the page
tells anyone past it to email `info@safehaul.io`.

The leads the removed marketing site captured are kept in the same collection and
listed with the new ones. The retired form read `LANDING_TELEGRAM_BOT_TOKEN` and
`LANDING_TELEGRAM_CHAT_ID`; both are now unbound and out of the vault registry, and
the stored ciphertext in `platform_settings/landing_page` was not deleted, so
**rotate that old bot token through BotFather** if that has not happened yet. The
new form uses only the operator alerts bot.

### Deleting retired callables from the project

Retiring a function in `functions/index.js` does not remove it from Cloud. The
deploy scripts (`scripts/deploy-functions-*.mjs`) only ever run
`--only functions:<name>` for functions that still exist, so the six callables
`LD-R3` retired on 2026-08-29 — `submitLandingLead` (v2 `onRequest`),
`getLandingPageSettings`, `updateLandingTelegramConfig`,
`setLandingTelegramEnabled`, `sendLandingTelegramTest` and
`retryLandingLeadDelivery` (v2 `onCall`), all in `us-central1` — **were still
deployed on 2026-09-06**, verified without a credential: a deployed function
answers on its public URL,
`https://us-central1-truckerapp-system.cloudfunctions.net/<name>` (a callable
returns `400 INVALID_ARGUMENT` to a bare GET; the `onRequest` returns `405`),
while a name that does not exist gets Cloud's `404 Page not found`.

**Since 2026-09-06 the deletion is the last step of `promote-production.yml`**,
not a manual procedure. It is the *contract* half of expand → promote → contract
(see "Shared-backend rules" below), and it runs at the one moment it is safe:
after the promoted release is verified live on `app.safehaul.io` and recorded,
so no Production frontend still calls what it deletes. `scripts/retire-functions.mjs`
lists each retirement (`RETIREMENTS`): its functions and `since`, the commit that
removed their last caller. The step runs it as it is on `main`, not as in the
release being promoted: a rollback checks out a release older than the list, or
than the script. It does, in order:

1. **Proves the promoted release carries each `since`** (`git merge-base
   --is-ancestor <since> <sha>`; the promotion checkout has full history for
   this). A release that predates one — a rollback to the 2026-08-10 build, say —
   still calls those functions, so they are not deleted and the step says so.
   "Cannot prove" is treated the same way.
2. **Probes each of their names** by URL and plans to delete only the ones that
   still answer, so a re-run after a partial failure finishes the job instead of
   erroring on names already gone.
3. **Deletes only those**, region-qualified, `--force --non-interactive`.
   `listLandingLeads` is never in the set: it is the only path to the archive.
4. **Verifies**: every one of them must now return `404`, and
   `listLandingLeads` must still answer. Either failing fails the step — after
   the release is already live and recorded, which is the right order.
5. **Touches no data.** The `landing_leads` collection and `platform_settings/
   landing_page` are preserved by owner ruling; deleting a function deletes no
   documents, and nothing in this procedure does either.

The list: `LD-R3`'s six; `runMigration` (since `7aaca38`, which removed the
Deep Diagnostic); `deleteApplicationDraft` (since `2d76227`, when the
unfinished-applications page moved to `purgeApplicationDraft`); and
`trackVerificationOpen` (since `9f26637`, which removed the PEV email's pixel,
whose path the app host had always answered with the app page); the two Smart
Segments triggers (since `5c9427e`, their own removal); `updateBulkSessionStatus`
(since `bf07bf6`); `executeReactivationBatch` (since `46989c1`);
`syncSystemStructure` and `runSecurityAudit` (since `7aaca38`);
`listCompanyPreparedApplications` (since `0702dc9`); and the
`onDriverProfileCreated` trigger (since `a2f5b5b`, its own removal). To retire
another callable, remove it from `functions/index.js` and add an entry.
`scripts/test-release-promotion.mjs` scenarios 19–22 pin the planning rules, that
no retired name is still exported (19f), and that the workflow runs the step
after `record-release.mjs`, guarded by `already_live`, from `main`'s copy (22e). **Manual fallback**, if the step fails and cannot be re-run
through a promotion (it is skipped when Production already serves the release):
`firebase functions:delete <the names that still answer> --region us-central1
--project truckerapp-system --force`, then probe as in step 4.

Never place Telegram credentials in HTML, browser JavaScript, `.env` files that
are committed, GitHub secrets, or GitHub Actions. **This rule does not retire with
the form.** The old Landing-page
repository exposed its bot token publicly; rotate that token through BotFather
after the Firebase endpoint is verified. Adding a new Secret Manager version is
not enough unless the token itself is newly generated.

## Provider ownership

- GitHub owns source history and starts deployments.
- Google Workload Identity Federation authenticates GitHub without a JSON key.
- A narrowly scoped GitHub App authenticates SafeHaul's backend *to* GitHub, so
  the Super Admin Releases screen can start a release without any credential
  reaching the browser.
- Google Secret Manager owns runtime secrets.
- Firebase Hosting serves the four sites and certificates.
- Firebase Performance Monitoring holds real-user speed data: one custom trace,
  `page_load`, per page load on Testing and Production, with the attributes
  `route` (pattern, never the address), `site`, `release` and `nav`
  (`src/lib/monitoring/pageLoadTrace.js`). Read it in Firebase console →
  Performance → Custom traces → `page_load`, filtered by `site`; if the console
  lists more than one web app, check each, since Production's Hosting config
  may name another. It needs, once per project: Performance enabled in the
  console; the Firebase Installations API and the Firebase Remote Config API
  enabled in Google Cloud (APIs & Services); and the browser API key, where it
  is restricted to a list of APIs, allowed both. Without them the SDK sends
  nothing and reports no error. Accepted loss: a page closed within seconds of
  becoming idle, hidden before the SDK is ready, or opened in a background tab
  does not report. `/verify/:token`, `/review-change/:token` and `/oauth/` never record.
- Dynadot owns only domain registration and DNS.
- Vercel is not part of the active SafeHaul architecture after migration.

## Recovery

If a release fails, do not change Dynadot first — a failed release is almost
never a DNS problem.

**A Testing deploy failed.** The previous Testing release stays live; Firebase
only swaps a site to a new version after a successful upload. Fix the failing
test or deploy and merge again. The failed commit has no successful Testing
release record, so it is not promotable in the meantime.

**The backend rollout failed but the Testing frontend deployed.** This is the case
the eligibility point exists for. The Testing site is serving the new frontend,
but its release record is still `in_progress`, so the Releases screen shows the
version as *not ready* and names the unfinished work. Fix the backend failure and
merge again; the next successful run produces a promotable release. Do not force a
release past this state — Production shares that backend.

**A release failed.** The Releases screen says so and states that Production was
not changed. Check which step failed in the workflow run:

- Failed at *Resolve and verify the tested release*: nothing was deployed and no
  Google credential was minted. The message states why the candidate was
  refused.
- Failed at *Promote the application* or *Verify the live production release*:
  Production may still be on the previous version. Confirm what is actually live
  with `curl https://app.safehaul.io/release.json`, then either re-run the
  promotion or promote the previous known-good SHA.

Releasing is idempotent: asking for the SHA already live is a no-op, so a
double-click or a retry is safe. A second release while one is running is refused
rather than queued behind an unknown state.

**The Releases screen says it is not connected to the deployment pipeline.** The
GitHub App credential is missing from Secret Manager or from the deployed
functions' `secrets:` binding. Nothing is broken and nothing is at risk; the
release path is simply closed until the credential is configured. Use the manual
workflow route meanwhile.

**Emergency: Production is broken and CI is unavailable.** Promote the previous
good SHA (rollback, above) — it needs only the promotion workflow. If GitHub
Actions itself is down, a holder of the `safehaul-github-deployer` identity can
run the same clone by hand:

```
firebase hosting:clone truckerapp-system@VERSION_ID safehaul-app-production:live \
  --project truckerapp-system
```

Record what was done afterwards, because a manual clone leaves no GitHub
Deployment record and the release history will otherwise be wrong.

The former Vercel project, the separate `Landing-page` repository, and
`SafeHaul-for-Gemini-Antigravity` may be retained as inactive history, but they
must not own `safehaul.io` or deploy anything.


## News & Insights routes

The public targets serve the home page, the automated blog, and the About and
privacy pages. Rewrites on **both** `landing-testing` and `landing-production`
(historical aliases), in this order:

1. `/api/contact` -> `submitWebsiteLead` (the home page's contact form, above)
2. `/news` -> `serveBlogPublic`
3. `/news/**` -> `serveBlogPublic`
4. `/api/news/**` -> `serveBlogPublic`
5. `/sitemap.xml` -> `serveBlogPublic`

Rule 3 also serves `/news/covers/{id}.png`, the drawn cover of an article about
SafeHaul. The PNGs ship with the functions (`functions/blog/media/covers/`), not
`web/`, so a new cover is live on both sites once the merge deploys the
functions, with no promotion. A cover is cached a day in browsers and a week at
the CDN, so a redrawn one can take that long to reach every visitor. An id the
blog does not know gets its 404 page.

**The News pages' look ships the same way.** Each page `serveBlogPublic`
renders holds its stylesheet in a `<style>` element
(`functions/blog/publicApi/news.css`), so a redesign is live on both sites at
the merge, page and look together, with no stylesheet route and no file in
`web/` to wait for a promotion. The pages still load from `web/` the two fonts
(`/assets/fonts/inter-variable-latin.woff2`, `geist-mono-variable.woff2`), the
logo and the illustration, at paths both sites already serve. To move one, add
the new file first, and change the pages to name it only once a promotion has
put it on safehaul.io.

`/` is the static `web/index.html`, and **there must be no redirect for `/`**:
Hosting applies redirects before static files, so one would hide the home page.
While `web/` had no `index.html`, a `/` -> `/news` redirect kept the apex from
404ing; it went when the home page arrived. A `**` -> `/index.html` catch-all
belonged to the removed marketing site and is not needed: Hosting serves
`index.html` for `/` on its own.

`/robots.txt` is **not** a rewrite — it is the static `web/robots.txt`, and
Hosting serves a real file in preference to any rewrite. (An earlier revision of
this list claimed a `serveBlogPublic` rewrite for it; `firebase.json` has never
had one. The behaviour was always correct; the documentation was not.)

**The order matters, if a catch-all ever comes back.** A `**` rule placed above
the specific ones swallows them and returns the wrong page for every article URL
and sitemap request. `src/tests/hostingConfig.test.js` keeps that assertion
conditionally — it does not require a catch-all, but it fails one that is not
last.

This also fixes a pre-existing soft-404: `safehaul.io/sitemap.xml` previously
returned the homepage with HTTP 200. It is now a real response generated from
published articles. `/robots.txt` was already a real static file.

Nothing about the app targets (`testing`, `production`) changed, so
`app.safehaul.io` is unaffected. No new subdomain is introduced, so **no Dynadot
change is required** — `/news` is a path on the existing public site.

Verification after a production deploy:

- `https://safehaul.io/news` returns an index page in the home page's look (or
  the empty-state copy before the first article publishes).
- `https://safehaul.io/sitemap.xml` and `/news/feed.xml` return XML, not HTML.
- `https://safehaul.io/api/news/latest?limit=3` returns JSON.
- `https://safehaul.io/news/covers/overview.png` returns a PNG (`image/png`), and
  `/news/covers/nothing.png` the blog's 404 page.
- `https://safehaul.io/` shows the home page, and its contact form sends: the
  request appears in Super Admin → Website Leads.
- `https://www.safehaul.io/news` behaves identically.
- `https://app.safehaul.io` is unchanged.
