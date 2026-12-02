/**
 * A, B, C — which lanes a change selects, and what counts as proof.
 *
 * Together these answer one question in three parts: given a diff, what must
 * run? A says the right lanes are chosen in both directions — the lane is on for
 * a change that needs it and off for one that does not. B says every uncertainty
 * widens rather than narrows. C says an attestation only counts when it came
 * from a successful run of this repository's own pull-request workflow against
 * this exact source tree.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import {
    LANES,
    LANE_NAMES,
    attestationName,
    diffRange,
    isUsableAttestation,
    lanesForPath,
    readAttestations,
    selectLanes,
} from '../ci-plan.mjs';
import { REPO_ID, TREE, assert, chosen, here, workflow } from './test-support.mjs';

/* ========================================================================== */
console.log('\nA. Path selection');
/* ========================================================================== */

assert('A1. a Cloud Functions change runs only the functions lane',
    JSON.stringify(chosen(['functions/leads/onLead.js'])) === JSON.stringify(['functions']),
    JSON.stringify(chosen(['functions/leads/onLead.js'])));

// The catalog builds only the design system, so a feature change cannot alter it.
// The functions lane runs because its tests read feature files (A9).
assert('A2. a feature-only frontend change skips the rules and catalog lanes',
    JSON.stringify(chosen(['src/features/campaigns/CampaignCard.jsx']))
        === JSON.stringify(['frontend_build', 'frontend_e2e', 'frontend_unit', 'functions'].sort()),
    JSON.stringify(chosen(['src/features/campaigns/CampaignCard.jsx'])));

assert('A3. an e2e spec change runs the browser lane and the functions lane that scans it',
    JSON.stringify(chosen(['e2e/login.spec.cjs'])) === JSON.stringify(['frontend_e2e', 'functions']),
    JSON.stringify(chosen(['e2e/login.spec.cjs'])));

assert('A4. a documentation-only change runs no test lane',
    chosen(['docs/RUNBOOK.md', 'README.md', 'CLAUDE.md', '.claude/settings.json']).length === 0,
    JSON.stringify(chosen(['docs/RUNBOOK.md', 'README.md'])));

// The public site has no build step, so "static content is not tested" is an
// easy assumption to make — and this assertion used to encode it. It let a
// static-only commit select no lanes: CI was green while `main` served a homepage
// claiming MVR checks the product does not run. That site is gone; `web/` is the
// public Hosting root now, `src/tests/hostingConfig.test.js` covers it in the
// `frontend_unit` lane. The directory changed, the lesson did not.
assert('A5. a public-site change runs the lanes that hold its tests',
    JSON.stringify(chosen(['web/privacy.html'])) === JSON.stringify(['frontend_unit', 'functions']),
    JSON.stringify(chosen(['web/privacy.html'])));

assert('A5b. a public-site change still skips the rules, browser, build and catalog lanes',
    ['rules', 'frontend_e2e', 'frontend_build', 'storybook']
        .every((lane) => !chosen(['web/assets/css/news-foundation.css']).includes(lane)),
    JSON.stringify(chosen(['web/assets/css/news-foundation.css'])));

assert('A6. a mixed frontend + backend change runs both sides',
    JSON.stringify(chosen(['src/features/auth/Login.jsx', 'functions/auth/claims.js']))
        === JSON.stringify(['frontend_build', 'frontend_e2e', 'frontend_unit', 'functions'].sort()),
    JSON.stringify(chosen(['src/features/auth/Login.jsx', 'functions/auth/claims.js'])));

/*
 * A7 — each pixel spec runs in exactly one job, and a change to the spec, to its
 * baselines or to a helper it requires selects that job's lane. Read from the
 * folder and the workflow, so a new spec or a moved step is checked too.
 */
{
    const visualDir = resolvePath(here, '../e2e/visual');
    const specs = readdirSync(visualDir).filter((name) => name.endsWith('.spec.cjs'));
    const jobs = [...workflow.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)];
    const runs = [...workflow.matchAll(/^ +run: npm run test:visual\b(.*)$/gm)];
    const laneOf = (run) => {
        const job = jobs.filter((match) => match.index < run.index).at(-1)?.[1];
        return LANE_NAMES.find((lane) => LANES[lane].jobs.includes(job));
    };
    assert('A7. every pixel step runs exactly one named spec',
        specs.length > 0 && runs.length > 0
            && runs.every((run) => (run[1].match(/e2e\/visual\/[\w.-]+\.spec\.cjs/g) || []).length === 1),
        runs.map((run) => run[0].trim()).join(' | '));
    const laneBySpec = {};
    for (const spec of specs) {
        const steps = runs.filter((run) => run[1].includes(`e2e/visual/${spec}`));
        const lane = steps.length === 1 ? laneOf(steps[0]) : undefined;
        laneBySpec[spec] = lane;
        assert(`A7. ${spec} runs in one job, in a lane`, Boolean(lane), `${steps.length} step(s) run it`);
        const helpers = [...readFileSync(resolvePath(visualDir, spec), 'utf8').matchAll(/require\(['"]\.\/([^'"]+)['"]\)/g)]
            .map((match) => `e2e/visual/${match[1]}`);
        const missed = [`e2e/visual/${spec}`, `e2e/visual/__screenshots__/${spec}/any-desktop.png`, ...helpers]
            .filter((path) => !(lanesForPath(path) || LANE_NAMES).includes(lane));
        assert(`A7. a change to ${spec}, its baselines or its helpers selects ${lane}`,
            missed.length === 0, `not selected by: ${missed.join(', ')}`);
    }
    // The application screens render feature code.
    assert('A7. a feature change selects the lane that runs the application screens',
        chosen(['src/features/campaigns/CampaignCard.jsx']).includes(laneBySpec['app.spec.cjs']),
        `app.spec.cjs runs in ${laneBySpec['app.spec.cjs']}`);
}

assert('A8. an application-screen baseline runs the browser lane, not the catalog',
    JSON.stringify(chosen(['e2e/visual/__screenshots__/app.spec.cjs/company-leads-mobile.png']))
        === JSON.stringify(['frontend_e2e', 'functions']),
    JSON.stringify(chosen(['e2e/visual/__screenshots__/app.spec.cjs/company-leads-mobile.png'])));

assert('A8b. a catalog baseline runs the catalog lane, not the browser lane',
    JSON.stringify(chosen(['e2e/visual/__screenshots__/catalog.spec.cjs/button-desktop.png']))
        === JSON.stringify(['frontend_unit', 'functions', 'storybook']),
    JSON.stringify(chosen(['e2e/visual/__screenshots__/catalog.spec.cjs/button-desktop.png'])));

/*
 * A9 — a change to anything a Cloud Functions test reads selects the functions
 * lane. The set is read from the tests: one that climbs to the repository root
 * names what it reads there as a path (`'../../../web/index.html'`), as segments
 * (`'..', '..', '..', 'src', 'app'`) or relative to the root (`path.join(REPO_ROOT,
 * 'src')`, a list of roots to scan). A named file must select the lane, and so
 * must every tracked file in a named directory but its Markdown, which no such
 * test reads and which affects no lane. A literal that only looks like a path
 * errs towards demanding more.
 */
{
    const root = resolvePath(here, '..');
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    const named = new Map();
    for (const test of tracked.filter((file) => file.startsWith('functions/test/') && file.endsWith('.js'))) {
        const depth = test.split('/').length - 1;
        const up = '../'.repeat(depth);
        const source = readFileSync(resolvePath(root, test), 'utf8');
        const literals = [...source.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map((match) => match[2]);
        const climb = new RegExp(`(?:(['"])\\.\\.\\1\\s*,\\s*){${depth}}((?:(['"])[^'"\\n]+\\3\\s*,?\\s*)*)`, 'g');
        const climbs = [...source.matchAll(climb)];
        if (climbs.length === 0 && !literals.some((literal) => `${literal}/`.startsWith(up))) continue;
        const joined = climbs.map((match) => [...match[2].matchAll(/['"]([^'"]+)['"]/g)].map((part) => part[1]).join('/'));
        const relative = literals.map((literal) => (literal.startsWith(up) ? literal.slice(up.length) : literal));
        for (const raw of [...relative, ...joined]) {
            const path = raw.replace(/\/+$/, '');
            if (!path || path.includes('${') || /^(functions|node_modules)(\/|$)/.test(path)) continue;
            if (!tracked.some((file) => file === path || file.startsWith(`${path}/`))) continue;
            named.set(path, [...(named.get(path) || []), test]);
        }
    }
    const read = [...named.keys()].flatMap((path) => (tracked.includes(path)
        ? [path]
        : tracked.filter((file) => file.startsWith(`${path}/`) && !file.endsWith('.md'))));
    const missed = read.filter((file) => !(lanesForPath(file) ?? LANE_NAMES).includes('functions'));
    const readers = (file) => [...new Set([...named].filter(([path]) => file === path || file.startsWith(`${path}/`))
        .flatMap(([, tests]) => tests))].join(', ');
    const areas = ['e2e/', 'src/features/', 'web/'];
    assert('A9. the scan finds the Cloud Functions tests that read e2e/, src/features/ and web/',
        areas.every((area) => read.some((file) => file.startsWith(area))),
        `not found: ${areas.filter((area) => !read.some((file) => file.startsWith(area))).join(', ')}`
            + ' — if no test reads it any more, the planner may leave it out of the functions lane');
    assert(`A9. every file a Cloud Functions test reads outside functions/ selects its lane (${read.length} files)`,
        missed.length === 0,
        `${missed.length} without it, among them ${missed.slice(0, 4).map((file) => `${file} (read by ${readers(file)})`).join('; ')}`);
}

// The change sets that once left it out: the planner selected no lane that runs
// the inventory test, CI stayed green, and `main` broke.
for (const path of ['e2e/login.spec.cjs', 'e2e/visual/app.spec.cjs', 'src/features/campaigns/CampaignCard.jsx', 'web/index.html']) {
    assert(`A9b. a change touching only ${path} runs the functions lane`,
        chosen([path]).includes('functions'), JSON.stringify(chosen([path])));
}

/* ========================================================================== */
console.log('\nB. Conservative fallback to the full suite');
/* ========================================================================== */

const forcesFull = [
    ['a dependency lockfile', 'package-lock.json'],
    ['the frontend manifest', 'package.json'],
    ['the functions lockfile', 'functions/package-lock.json'],
    ['build configuration', 'vite.config.js'],
    ['test-runner configuration', 'vitest.config.js'],
    ['Playwright configuration', 'playwright.config.cjs'],
    ['lint configuration', 'eslint.config.js'],
    ['Firebase project configuration', 'firebase.json'],
    ['Firestore security rules', 'src/firestore.rules'],
    ['Storage security rules', 'src/storage.rules'],
    ['Firestore indexes', 'firestore.indexes.json'],
    ['a CI workflow', '.github/workflows/main.yml'],
    ['a release script', 'scripts/record-release.mjs'],
    ['the CI planner itself', 'scripts/ci-plan.mjs'],
    ['the test setup the rules suites run under', 'src/tests/setup.js'],
    ['a Firestore rules suite', 'src/tests/firestoreRules.tenancy.security.test.js'],
    ['the rules suites\' shared harness', 'src/tests/firestoreRules.support.js'],
    ['the Storage rules suite', 'src/tests/storage.rules.security.test.js'],
    ['the PDF worker asset', 'public/pdf.worker.min.mjs'],
    ['an unrecognised top-level file', 'Dockerfile'],
    ['an unrecognised directory', 'terraform/main.tf'],
];

for (const [label, path] of forcesFull) {
    const { full, lanes } = selectLanes({ changedFiles: [path] });
    assert(`B. ${label} (${path}) forces the full suite`,
        full === true && LANE_NAMES.every((lane) => lanes[lane]),
        `full=${full} lanes=${JSON.stringify(lanes)}`);
}

/*
 * B36 — a shared `src/` change the rules suites cannot read runs every lane but
 * rules. The suites import nothing from `src/` but their own harness, so the
 * lane runs for the rules, the suites, the Vitest setup, and the CI and
 * dependency files above.
 */
const everyLaneButRules = [
    ['shared UI', 'src/shared/components/form/InputField.jsx'],
    ['the design system', 'src/design-system/Button.jsx'],
    ['a shared hook', 'src/hooks/useCompany.js'],
    ['shared library code', 'src/lib/applicationWrite.js'],
    ['the app shell', 'src/app/routes.jsx'],
    ['the app entry point', 'src/main.jsx'],
    ['another test under src/tests', 'src/tests/hostingConfig.test.js'],
    ['the shared application/PDF architecture', 'src/features/applications/services/applicationPdfService.js'],
    ['anything PDF-named', 'src/features/signing/pdfOverlay.js'],
];
for (const [label, path] of everyLaneButRules) {
    const { lanes } = selectLanes({ changedFiles: [path] });
    assert(`B36. ${label} (${path}) runs every lane but rules`,
        !lanes.rules && LANE_NAMES.filter((lane) => lane !== 'rules').every((lane) => lanes[lane]),
        JSON.stringify(lanes));
}
{
    // The runner's own list: a suite added there but not under a rules input
    // would be one this lane stopped running for the changes that touch it.
    const runner = readFileSync(resolvePath(here, 'run-rules-stress.mjs'), 'utf8');
    const suites = [...(runner.match(/const rulesTestArgs = \[([^\]]*)\]/)?.[1] ?? '').matchAll(/'(src\/[^']+)'/g)]
        .map((match) => match[1]);
    assert('B36b. every suite the rules runner runs selects the rules lane',
        suites.length > 0 && suites.every((suite) => lanesForPath(suite) === null),
        suites.filter((suite) => lanesForPath(suite) !== null).join(', ') || `${suites.length} suite(s) read`);
    assert('B36c. a rules file among shared ones still forces the full suite',
        selectLanes({ changedFiles: ['src/shared/components/form/InputField.jsx', 'src/firestore.rules'] }).full === true);
}

assert('B27. one cross-cutting file among many harmless ones still forces the full suite',
    selectLanes({ changedFiles: ['docs/a.md', 'package-lock.json', 'web/i.html'] }).full === true);

assert('B28. an undeterminable change set forces the full suite',
    selectLanes({ changedFiles: null }).full === true
        && selectLanes({ changedFiles: undefined }).full === true);

assert('B29. an empty change set forces the full suite rather than skipping everything',
    selectLanes({ changedFiles: [] }).full === true,
    'an empty diff means the diff was wrong, not that nothing needs testing');

assert('B30. an unclassifiable path is cross-cutting, not harmless',
    lanesForPath('') === null && lanesForPath(undefined) === null);

/* -- the diff range, which is where "could not be determined" comes from ---- */

assert('B31. a pull request diffs against its base',
    diffRange({ eventName: 'pull_request', event: { pull_request: { base: { sha: 'abc' } } } })
        ?.base === 'abc');

assert('B32. a pull request with no base sha has no usable range',
    diffRange({ eventName: 'pull_request', event: {} }) === null);

assert('B33. a push diffs against its previous head',
    diffRange({ eventName: 'push', event: { before: 'def' } })?.base === 'def');

assert('B34. a push with no previous head (new branch / force push) has no usable range',
    diffRange({ eventName: 'push', event: { before: '0'.repeat(40) } }) === null
        && diffRange({ eventName: 'push', event: {} }) === null);

assert('B35. a manual dispatch has no change set, so it runs everything',
    diffRange({ eventName: 'workflow_dispatch', event: {} }) === null);

/* ========================================================================== */
console.log('\nC. Provenance — what counts as proof');
/* ========================================================================== */

const name = attestationName(TREE, 'frontend_e2e');
const goodArtifact = {
    name,
    expired: false,
    workflow_run: { id: 77, repository_id: REPO_ID, head_repository_id: REPO_ID },
};
const goodRun = { status: 'completed', conclusion: 'success', event: 'pull_request' };

assert('C1. accepts an attestation from a successful pull-request run of this repo',
    isUsableAttestation(goodArtifact, goodRun, { name, repositoryId: REPO_ID }).ok === true,
    JSON.stringify(isUsableAttestation(goodArtifact, goodRun, { name, repositoryId: REPO_ID })));

const rejects = [
    ['an expired artifact', { ...goodArtifact, expired: true }, goodRun],
    ['a different artifact name', { ...goodArtifact, name: `${name}-x` }, goodRun],
    ['another repository', { ...goodArtifact, workflow_run: { ...goodArtifact.workflow_run, repository_id: 999 } }, goodRun],
    ['a fork', { ...goodArtifact, workflow_run: { ...goodArtifact.workflow_run, head_repository_id: 999 } }, goodRun],
    ['an unreadable run', goodArtifact, null],
    ['a still-running run', goodArtifact, { ...goodRun, status: 'in_progress', conclusion: null }],
    ['a failed run', goodArtifact, { ...goodRun, conclusion: 'failure' }],
    ['a cancelled run', goodArtifact, { ...goodRun, conclusion: 'cancelled' }],
    ['a run that was never a pull request', goodArtifact, { ...goodRun, event: 'workflow_dispatch' }],
];

for (const [label, artifact, run] of rejects) {
    assert(`C. rejects ${label}`,
        isUsableAttestation(artifact, run, { name, repositoryId: REPO_ID }).ok === false);
}

// The tree hash is the identity. An attestation for a different tree is simply a
// different artifact name and can never be found by a lookup for this one.
assert('C11. an attestation is bound to one exact source tree',
    attestationName('a'.repeat(40), 'rules') !== attestationName('b'.repeat(40), 'rules'));

{
    // A lookup that 404s, times out or returns junk must leave the lane unproven.
    const attested = await readAttestations({
        treeSha: TREE,
        lanes: ['frontend_e2e', 'rules'],
        repositoryId: REPO_ID,
        api: async () => { throw new Error('502 Bad Gateway'); },
    });
    assert('C12. an attestation lookup that errors leaves every lane unproven',
        attested.frontend_e2e === false && attested.rules === false,
        JSON.stringify(attested));
}

{
    // Defence in depth: if the API ever stops honouring the `name` filter and
    // hands back everything, the local name check must still reject.
    const attested = await readAttestations({
        treeSha: TREE,
        lanes: ['rules'],
        repositoryId: REPO_ID,
        api: async (path) => (path.startsWith('/actions/artifacts')
            ? { artifacts: [{ ...goodArtifact, name: attestationName('0'.repeat(40), 'rules') }] }
            : goodRun),
    });
    assert('C13. an unfiltered artifact list cannot smuggle in a foreign tree',
        attested.rules === false, JSON.stringify(attested));
}

{
    const attested = await readAttestations({
        treeSha: TREE,
        lanes: ['rules'],
        repositoryId: REPO_ID,
        api: async (path) => (path.startsWith('/actions/artifacts')
            ? { artifacts: [{ ...goodArtifact, name: attestationName(TREE, 'rules') }] }
            : goodRun),
    });
    assert('C14. a matching, successful attestation is accepted', attested.rules === true);
}

/* ========================================================================== */
