// firestore.rules security, strengthening pass (RU-1): negative and positive
// coverage for client-reachable surfaces the original 1106-line suite never
// touched — token-gated documents, the company messaging/campaign
// subcollections, notifications' split write rules, the email config, the
// team roster and the encrypted integrations. Every assertion pins the rules
// AS THEY ARE TODAY; this suite is the owner-required safety net for RU-2.
// The shared harness lives in `firestoreRules.support.js`; the describe name
// matches the sibling suites deliberately.
import { afterAll, beforeAll, beforeEach, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { describeFirestore, createRulesTestEnv } from './firestoreRules.support.js';

let testEnv;

describeFirestore('firestore.rules security regressions', () => {
  beforeAll(async () => {
    testEnv = await createRulesTestEnv('surfaces');
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  const superCtx = () => testEnv.authenticatedContext('super-1', { globalRole: 'super_admin' }).firestore();
  const teamOf = (companyId, role = 'recruiter') => testEnv.authenticatedContext(`staff-${companyId}-${role}`, {
    roles: { [companyId]: role },
    companyTeamIds: [companyId],
  }).firestore();
  const guestCtx = () => testEnv.unauthenticatedContext().firestore();

  async function seed(path, data = { seeded: true }) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), ...path), data);
    });
  }

  it('SURFACE: verification_requests are super-admin read-only, never client-writable', async () => {
    await seed(['verification_requests', 'tok-1'], { employerIndex: 0 });
    await seed(['verification_requests', 'tok-1', 'responses', 'r1'], { answer: 'yes' });

    await assertSucceeds(getDoc(doc(superCtx(), 'verification_requests', 'tok-1')));
    await assertSucceeds(getDoc(doc(superCtx(), 'verification_requests', 'tok-1', 'responses', 'r1')));
    await assertFails(getDoc(doc(teamOf('company-a'), 'verification_requests', 'tok-1')));
    await assertFails(getDoc(doc(guestCtx(), 'verification_requests', 'tok-1')));
    await assertFails(setDoc(doc(superCtx(), 'verification_requests', 'tok-2'), { forged: true }));
    await assertFails(setDoc(doc(superCtx(), 'verification_requests', 'tok-1', 'responses', 'r2'), { forged: true }));
  });

  it('SURFACE: change_reviews are super-admin read-only, never client-writable', async () => {
    await seed(['change_reviews', 'tok-9'], { applicationId: 'app-1' });

    await assertSucceeds(getDoc(doc(superCtx(), 'change_reviews', 'tok-9')));
    await assertFails(getDoc(doc(teamOf('company-a'), 'change_reviews', 'tok-9')));
    await assertFails(setDoc(doc(superCtx(), 'change_reviews', 'tok-9'), { resolved: true }));
  });

  it('SURFACE: public_profiles read publicly but writable by nobody, super admin included', async () => {
    await seed(['public_profiles', 'company-a'], { name: 'Sanitized Co' });

    await assertSucceeds(getDoc(doc(guestCtx(), 'public_profiles', 'company-a')));
    await assertFails(setDoc(doc(superCtx(), 'public_profiles', 'company-a'), { name: 'Edited' }));
  });

  it('SURFACE: message_templates read by team, written only by the company admin', async () => {
    await seed(['companies', 'company-a', 'message_templates', 't1'], { body: 'hello' });

    await assertSucceeds(getDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'message_templates', 't1')));
    await assertFails(getDoc(doc(teamOf('company-b'), 'companies', 'company-a', 'message_templates', 't1')));
    await assertFails(setDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'message_templates', 't2'), { body: 'x' }));
    await assertSucceeds(setDoc(doc(teamOf('company-a', 'company_admin'), 'companies', 'company-a', 'message_templates', 't2'), { body: 'x' }));
  });

  it('SURFACE: bulk_sessions are tenant-bound and their logs are client read-only', async () => {
    await seed(['companies', 'company-a', 'bulk_sessions', 's1'], { status: 'running' });
    await seed(['companies', 'company-a', 'bulk_sessions', 's1', 'logs', 'l1'], { sent: 1 });

    const team = teamOf('company-a');
    await assertSucceeds(getDoc(doc(team, 'companies', 'company-a', 'bulk_sessions', 's1')));
    await assertSucceeds(updateDoc(doc(team, 'companies', 'company-a', 'bulk_sessions', 's1'), { status: 'done' }));
    await assertFails(getDoc(doc(teamOf('company-b'), 'companies', 'company-a', 'bulk_sessions', 's1')));
    await assertSucceeds(getDoc(doc(team, 'companies', 'company-a', 'bulk_sessions', 's1', 'logs', 'l1')));
    await assertFails(setDoc(doc(team, 'companies', 'company-a', 'bulk_sessions', 's1', 'logs', 'l2'), { sent: 2 }));
  });

  it('SURFACE: campaign_drafts are tenant-bound', async () => {
    await seed(['companies', 'company-a', 'campaign_drafts', 'd1'], { step: 2 });

    await assertSucceeds(updateDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'campaign_drafts', 'd1'), { step: 3 }));
    await assertFails(getDoc(doc(teamOf('company-b'), 'companies', 'company-a', 'campaign_drafts', 'd1')));
  });

  // The server claims a draft for one launch and marks it launched
  // (functions/bulkActions/helpers/launchClaim.js). A client that could drop
  // the claim or the mark could launch the same campaign twice.
  it('SURFACE: campaign_drafts — no client writes the launch claim, at create or after', async () => {
    const team = teamOf('company-a');
    const draft = (id) => doc(team, 'companies', 'company-a', 'campaign_drafts', id);
    const claim = { by: 'admin-1', sessionId: 's1', at: Timestamp.fromMillis(1800000000000) };
    await seed(['companies', 'company-a', 'campaign_drafts', 'claimed'], { step: 2, launchClaim: claim });

    await assertFails(setDoc(draft('forged'), { step: 1, launchClaim: claim }));
    await assertSucceeds(setDoc(draft('fresh'), { step: 1 }));
    await assertFails(updateDoc(draft('fresh'), { launchClaim: claim }));
    await assertFails(updateDoc(draft('claimed'), { launchClaim: deleteField() }));
    await assertFails(updateDoc(draft('claimed'), { 'launchClaim.sessionId': 's2' }));
    // The editor's autosave leaves the claim out, or writes back what it read.
    await assertSucceeds(setDoc(draft('claimed'), { step: 3 }, { merge: true }));
    await assertSucceeds(setDoc(draft('claimed'), { step: 4, launchClaim: claim }, { merge: true }));
    await assertSucceeds(deleteDoc(draft('claimed')));
  });

  it('SURFACE: campaign_drafts — a launched draft stays launched, by its session', async () => {
    const team = teamOf('company-a');
    const draft = (id) => doc(team, 'companies', 'company-a', 'campaign_drafts', id);
    const launchedAt = Timestamp.fromMillis(1800000000000);
    await seed(['companies', 'company-a', 'campaign_drafts', 'sent'], { step: 4, launchedAt, sessionId: 's1' });
    await seed(['companies', 'company-a', 'campaign_drafts', 'open'], { step: 4 });

    await assertFails(updateDoc(draft('sent'), { launchedAt: deleteField() }));
    await assertFails(updateDoc(draft('sent'), { launchedAt: Timestamp.fromMillis(1800000000001) }));
    await assertFails(updateDoc(draft('sent'), { sessionId: 's2' }));
    await assertFails(updateDoc(draft('sent'), { sessionId: deleteField() }));
    await assertFails(setDoc(draft('sent'), { step: 1 }));
    await assertSucceeds(setDoc(draft('sent'), { step: 5, launchedAt, sessionId: 's1' }, { merge: true }));
    await assertSucceeds(updateDoc(draft('sent'), { name: 'Spring drive' }));
    // Production's screens mark their own launch until a release ships the server's mark.
    await assertSucceeds(updateDoc(draft('open'), { launchedAt: serverTimestamp(), sessionId: 's9' }));
    await assertSucceeds(deleteDoc(draft('sent')));
  });

  it('SURFACE: stats_daily and internal_stats are client read-only, super admin included', async () => {
    await seed(['companies', 'company-a', 'stats_daily', '2026-09-01'], { hires: 2 });
    await seed(['companies', 'company-a', 'internal_stats', 'kpis'], { open: 4 });

    const team = teamOf('company-a');
    await assertSucceeds(getDoc(doc(team, 'companies', 'company-a', 'stats_daily', '2026-09-01')));
    await assertSucceeds(getDoc(doc(team, 'companies', 'company-a', 'internal_stats', 'kpis')));
    await assertFails(setDoc(doc(team, 'companies', 'company-a', 'stats_daily', '2026-09-02'), { hires: 9 }));
    await assertFails(setDoc(doc(superCtx(), 'companies', 'company-a', 'internal_stats', 'kpis'), { open: 0 }));
  });

  it('SURFACE: notifications split by verb — team reads/updates, only admins create/delete', async () => {
    await seed(['companies', 'company-a', 'notifications', 'n1'], { read: false });

    const recruiter = teamOf('company-a');
    const admin = teamOf('company-a', 'company_admin');
    await assertSucceeds(getDoc(doc(recruiter, 'companies', 'company-a', 'notifications', 'n1')));
    await assertSucceeds(updateDoc(doc(recruiter, 'companies', 'company-a', 'notifications', 'n1'), { read: true }));
    await assertFails(setDoc(doc(recruiter, 'companies', 'company-a', 'notifications', 'n2'), { read: false }));
    await assertFails(deleteDoc(doc(recruiter, 'companies', 'company-a', 'notifications', 'n1')));
    await assertSucceeds(setDoc(doc(admin, 'companies', 'company-a', 'notifications', 'n2'), { read: false }));
    await assertSucceeds(deleteDoc(doc(admin, 'companies', 'company-a', 'notifications', 'n1')));
    await assertFails(getDoc(doc(teamOf('company-b'), 'companies', 'company-a', 'notifications', 'n2')));
  });

  it('SURFACE: the email config is server-only — not even the company admin reads it', async () => {
    await seed(['companies', 'company-a', 'system_settings', 'email_config'], { host: 'smtp.example.test' });

    await assertFails(getDoc(doc(teamOf('company-a', 'company_admin'), 'companies', 'company-a', 'system_settings', 'email_config')));
    await assertFails(setDoc(doc(teamOf('company-a', 'company_admin'), 'companies', 'company-a', 'system_settings', 'email_config'), { smtpPass: 'x' }));
    await assertFails(getDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'system_settings', 'email_config')));
    await assertFails(getDoc(doc(teamOf('company-b', 'company_admin'), 'companies', 'company-a', 'system_settings', 'email_config')));
    await assertFails(getDoc(doc(guestCtx(), 'companies', 'company-a', 'system_settings', 'email_config')));
  });

  it('SURFACE: the team roster reads for the team, writes only for admins', async () => {
    await seed(['companies', 'company-a', 'team', 'user-1'], { role: 'recruiter' });

    await assertSucceeds(getDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'team', 'user-1')));
    await assertFails(setDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'team', 'user-1'), { role: 'company_admin' }));
    await assertSucceeds(setDoc(doc(teamOf('company-a', 'company_admin'), 'companies', 'company-a', 'team', 'user-1'), { role: 'recruiter' }));
    await assertFails(getDoc(doc(teamOf('company-b'), 'companies', 'company-a', 'team', 'user-1')));
    // The company's own admin may list every team record in one read; another company's may not.
    await assertSucceeds(getDocs(collection(teamOf('company-a', 'company_admin'), 'companies', 'company-a', 'team')));
    await assertFails(getDocs(collection(teamOf('company-b', 'company_admin'), 'companies', 'company-a', 'team')));
  });

  it('SURFACE: integrations are admin read/update, but create and delete stay super-admin-only', async () => {
    await seed(['companies', 'company-a', 'integrations', 'sms_provider'], { defaultNumber: '+15550100' });

    const admin = teamOf('company-a', 'company_admin');
    await assertSucceeds(getDoc(doc(admin, 'companies', 'company-a', 'integrations', 'sms_provider')));
    await assertSucceeds(updateDoc(doc(admin, 'companies', 'company-a', 'integrations', 'sms_provider'), { defaultNumber: '+15550101' }));
    await assertFails(getDoc(doc(teamOf('company-a'), 'companies', 'company-a', 'integrations', 'sms_provider')));
    await assertFails(setDoc(doc(admin, 'companies', 'company-a', 'integrations', 'email_provider'), { host: 'x' }));
    await assertFails(deleteDoc(doc(admin, 'companies', 'company-a', 'integrations', 'sms_provider')));
    await assertSucceeds(setDoc(doc(superCtx(), 'companies', 'company-a', 'integrations', 'email_provider'), { host: 'x' }));
  });

  // Company-specific legal wording is versioned by content hash, and the
  // guarantee that "publishing only ever adds a version" holds only if no
  // client can touch the documents at all. There is deliberately no rule for
  // this subcollection: default deny, for every role, both directions. Reads
  // and writes go through `listCompanyAgreementWording` and the super-admin
  // publish/revert callables.
  it('SURFACE: company legal wording is unreachable from every client — read and write, super admin included', async () => {
    await seed(['companies', 'company-a', 'legal_agreements', 'fcraDisclosure'], { currentVersion: 'c-1', versions: {} });

    for (const ctx of [guestCtx(), teamOf('company-a'), teamOf('company-a', 'company_admin'), superCtx()]) {
      await assertFails(getDoc(doc(ctx, 'companies', 'company-a', 'legal_agreements', 'fcraDisclosure')));
      await assertFails(setDoc(doc(ctx, 'companies', 'company-a', 'legal_agreements', 'mvrAuthorization'), { currentVersion: 'c-2', versions: {} }));
      await assertFails(updateDoc(doc(ctx, 'companies', 'company-a', 'legal_agreements', 'fcraDisclosure'), { currentVersion: 'c-9' }));
      await assertFails(deleteDoc(doc(ctx, 'companies', 'company-a', 'legal_agreements', 'fcraDisclosure')));
    }
  });
});
