# Firestore Data Model

Derived from [`src/firestore.rules`](../src/firestore.rules) (deployed with hosting) and backend usage in `functions/`. This document reflects **security-rule coverage** and **observed collection paths** in code—not an exhaustive audit of every field on every document.

**Legend**

| Access | Meaning |
|--------|---------|
| **public** | Unauthenticated read allowed |
| **team** | `isCompanyTeam(companyId)` — `company_admin`, `hr_user`, `recruiter`, or super admin |
| **admin** | `isCompanyAdmin(companyId)` or super admin |
| **owner** | Document owner (`request.auth.uid`) |
| **server** | No client rule match → default **deny**; Cloud Functions use Admin SDK |
| **super** | `isSuperAdmin()` only |

---

## Entity relationship (high level)

```mermaid
erDiagram
  companies ||--o{ applications : has
  companies ||--o{ leads : has
  companies ||--o{ bulk_sessions : has
  companies ||--o{ signing_requests : has
  companies ||--o{ segments : has
  companies ||--o{ team : has
  companies ||--o{ integrations : has
  companies ||--o{ settings : has
  companies ||--o{ feature_alerts : has

  applications ||--o{ dq_files : has
  applications ||--o{ activity_logs : has
  applications ||--o{ internal_notes : has

  leads ||--o{ activity_logs : has
  leads ||--o{ dq_files : has

  signing_requests ||--o| secrets : has

  drivers ||--o{ drafts : has
  drivers ||--o{ documents : has

  users ||--o{ memberships : linked_via
  companies ||--o{ memberships : scoped_to

  public_profiles ||--|| companies : mirrors_safe_fields
```

---

## Top-level collections

| Collection | Document ID | Client access (summary) | Purpose |
|------------|-------------|-------------------------|---------|
| `companies` | `companyId` | **get:** team or super · **list:** super only · **create/delete:** super · **update:** admin+ | Tenant root: branding, `features`, `featureSchedules`, `applicationConfig`, `applicationRules`, `applicationIntegrations`, quotas, etc. Contact and registration details are `contact`, `address` and `legal`; a company the older Create screen made also holds them flat (`address` then the street line), which readers fall back to and saves keep in step (`companyDetails.js`, `snapshotCompanyDetails`) |
| `public_profiles` | `companyId` | **read:** public · **write:** server (`syncPublicProfile` trigger) | Sanitized mirror for `/apply/:slug` (no revenue/internal fields) |
| `drivers` | `driverId` (= Auth uid) | **get:** owner, super, or any staff · **list:** owner or super only · **write:** owner or super | Master driver profile |
| `users` | `userId` | **read:** owner, super, staff · **create:** self · **update:** owner (no role/companyId) or super | HR/admin portal user profile |
| `memberships` | auto | **read:** self, super, company admin of tenant · **create/update:** super only (company admins go through `createPortalUser`) · **delete:** super or company admin of tenant | Links `userId` ↔ `companyId` + role |
| `notifications` | auto | **read/update/delete:** recipient · **create:** denied (server-only) | Unused: nothing writes or reads it |
| `verification_requests` | token | **read:** super only · **write:** denied | PEV; all portal access via callables. `attempts[]` is the authoritative log of every attempt (`{ kind, at, ok, by?, step?, method?, note?, recordedAt?, error? }`: sent, send_failed, reminder, opened, response, manual_result, no_response, and the call / fax / note `recordVerificationAttempt` adds, at most 50 of those), appended with `arrayUnion`; `attemptRecordPath` is the day-30 PDF of it (`…/pev_requests/PEV_ATTEMPTS_…`, also `dq_files/pev_attempts_<requestId>`). The employer row's `verification.history` mirrors a short entry (`attempt`, `ok`, `note`, `recordedBy`), never `error`, the token or an address. The dashboard's Needs attention counts a company's live and `no_response` requests on the server (`getDashboardAttention`: `companyId` and `status` equality) |
| `verification_requests/{token}/responses` | `responseId` | same as parent | PEV responses |
| `change_reviews` | token | **read:** super only · **write:** denied | The driver's "approve changes" link (`/review-change/:token`, 30-day TTL, newest only: `open`, `completed` or `revoked`), written only by the change-review callables. `delivery` records the server emailing it (`createChangeReview` with `deliver: 'email'`): `{ channel, status: sending\|sent\|failed, to (masked), claimId, claimedAt, by, sentAt, failedAt }` — never the link or the full address |
| `analytics` | `docId` | **read:** super · **write:** denied | Platform analytics |
| `system_settings` | `settingId` | **read, write:** super | Global settings |
| `recruiter_links` | `code` | **read:** public · **create/update:** super, or team **of the company stamped on the link** (`companyId` immutable) · **delete:** super | Recruiter attribution URLs (`?r=<code>`). A new code is 8 characters and never overwrites an existing link. A submitted application is assigned (`assignedTo`, `assignedToName`) only to a member of the application's company: the link's owner, or the user of an older `?recruiter=<uid>` link (`shared/recruiterAssignment.js`). A campaign's `[Application Link]` and an automated text's `{application link}` carry the record's assignee's code for that company (`companyId` and `userId` equality, `shared/applicationLink.js`). Hold nothing personal here: the collection is publicly readable |
| `job_posts` | `postId` | **server** (no rule → default deny) | **Retired.** The public job board was removed (commit `5a4c8dd`) and the former public-read / company-team-write rules were **deleted**. Historical documents are left unreachable rather than deleted. `firestore.rules.security.test.js` has a default-deny regression test |

### Server-only top-level (no rules → client denied)

Used by Cloud Functions with Admin SDK:

| Collection | Purpose |
|------------|---------|
| `blacklist/{phone}` | Global SMS opt-out |
| `rate_limits/{key}` | Token-bucket rate limiting |
| `company_api_keys/{keyId}` | A company's API keys: `companyId`, `name`, `hash` (SHA-256 of the key; the key itself is never stored), `scopes`, `createdAt`/`createdBy`/`createdByName`, `lastUsedAt`, `revokedAt`/`revokedBy`/`revokedByName`. Denied to every client, **including Super Admins**; written only by [`companyApi/keyCallables.js`](../functions/companyApi/keyCallables.js) |
| `api_audit/{id}` | One record per company-API request: `keyId`, `companyId`, `route`, `status`, `applicationId`, `version`, `documents` (count), `ssnIncluded`, `address`, `at`. No driver data. Deleted 90 days on by the TTL policy on `expiresAt` |
| `oauth_states/{sha256(state)}` | One pending "Connect Gmail": `kind`, `companyId`, `uid`, `codeVerifier`, `redirectUri`, `expiresAt`. Taken once by [`gmailConnection.js`](../functions/gmailConnection.js); deleted ten minutes on by the TTL policy on `expiresAt` |
| `gmail_grants/{sub}` | The companies holding a Gmail token for one Google account (`companyIds`), so a token is revoked at Google only when the last one lets go. Emptied, it stays one minute as the revoke window (`revokingUntil`), then the TTL policy on `expiresAt` deletes it |
| `processing_status/{id}` | Trigger idempotency (e.g. `app_{companyId}_{appId}`) |
| `orphaned_signature_cleanup` | Digital sealing maintenance |
| `environment_audit_log/{id}` | Super Admin Environment & Integrations vault audit trail. Written only by the vault callables; `src/firestore.rules` denies every client read and write, **including Super Admins**, so it cannot be forged or read around the callable. Fields: `actorUid`, `actorEmail`, `action`, `result`, `entryId`, `key`, `integration`, `scope`, `companyId`, `source`, `category`, `sensitivity`, `availability`, `reason`, `valueLength`, `timestamp`. It never stores a plaintext value, ciphertext, a partial value or a token fragment — see [`functions/environmentVault/audit.js`](../functions/environmentVault/audit.js). |

---

## `companies/{companyId}` subcollections

| Subcollection | Access (summary) | Notes |
|---------------|------------------|-------|
| `templates/{id}` | read: team · write: admin | Hiring offer/form templates; `fields` as on a signing request (below) |
| `message_templates/{id}` | read: team · write: admin | Campaign message templates |
| `bulk_sessions/{id}` | read/write: team | Bulk SMS/email sessions; `progress.unconfirmedInARow` counts texts the SMS provider never answered since the last sent one (3 pause the session) |
| `bulk_sessions/{id}/logs/{id}` | read: team | Per-message send logs; an SMS keeps RingCentral's `providerMessageId` and its `delivery` state; `sendUnconfirmed: true` marks a failed send the provider never answered (it may have gone out; Retry failed leaves it out) |
| `campaign_drafts/{id}` | read/write: team; no client writes `launchClaim`, nor changes `launchedAt`/`sessionId` once launched | Campaign wizard persistence; `launchClaim` (a launch running), `launchedAt` and `sessionId` are written by `initBulkSession` |
| `segments/{id}` | read: team · write: admin | Smart segments |
| `segments/{id}/members/{id}` | read: team · write: admin | Segment membership |
| `stats_daily/{dateId}` | read: team | Old daily call counts; no screen reads them and the app's code no longer writes them (the still-deployed triggers do until they are deleted) |
| `internal_stats/{docId}` | read: team · write: **denied** | Dashboard KPI rollups (server-only writes) |
| `notifications/{id}` | read: team · create: admin · update: team · delete: admin | The bell; who sees it and who has read it below |
| `feature_alerts/{id}` | read/write: team or super | Scheduled deactivation warning analytics |
| `system_settings/email_config` | server only | SMTP settings, or the connected Gmail (`provider: 'gmail'`) and its `gmailStatus`; the password and the Gmail refresh token encrypted (`enc:v1:`) |
| `settings/{docId}` | read: team · write: admin | Custom questions, ATS SMS templates, etc. |
| `signing_requests/{id}` | read: team, recipient, super · create: team · update: team or recipient (limited fields) · delete: admin | E-sign envelopes; company signature and `signedCopy` below |
| `signing_requests/{id}/secrets/{id}` | create: team · read/update/delete: **denied** | `accessToken`; Functions only after create |
| `applications/{applicationId}` | see below | Core applicant record |
| `leads/{leadId}` | team read/write with `companyId` immutability + ATS status enums | CRM leads |
| `referral_links/{code}` | read: team · create: team, as `createdBy`, `code` = id, `active` true, listed fields only · update: creator or admin, only `active` → false and `deactivatedAt` · delete: none | Driver referral links: `{ companyId, code, referrerName, referrerPhone?, createdBy, createdByName, active, createdAt, deactivatedAt? }`. A lead or application that came through one carries `referral: { code, referrerName }` |
| `team/{userId}` | read: team · write: admin | The member's `role`, read by the server's access check ([`companyAccess.js`](../functions/shared/companyAccess.js)). Older records may still carry two retired numbers, `callGoal` and `contactGoal`, that nothing reads |
| `integrations/{integrationId}` | read/update: admin · create/delete: super | Encrypted SMS provider config |

### Server-only company subcollections (no rules)

| Path | Purpose |
|------|---------|
| `companies/{id}/blacklist/{phone}` | Company opt-out list, keyed by E.164: `reason`, `timestamp`; a STOP reply's `originalMessageId`, a team entry's `addedBy`/`addedByName`/`source: 'team'`. Written by `handleOptOut` and [`smsOptOuts.js`](../functions/smsOptOuts.js) |
| `companies/{id}/inbound_messages/{id}` | Inbound SMS (STOP handling trigger) |
| `companies/{id}/application_drafts/{applicantKey}` | An unfinished driver application, saved after each Next — **or** one a carrier prepared (`origin: 'company'`, `status: prepared\|sent\|driver_in_progress`, `preparedBy`, `inviteTokenHash`, `inviteClaimedAt`, `inviteDelivery`, `lockedEmployers`). See below |
| `companies/{id}/application_draft_audit/{id}` | Value-free records of resume-match attempts and discards, and of a Company Admin's views, edits and deletions; a deleted draft's removal mark; files a deletion has still to remove |
| `companies/{id}/legal_agreements/{agreementId}` | Company-published agreement wording: `{ activeVersion, versions: { 'c-<hash>': { body, createdAt, createdBy, note } } }`. Callables only; publish/revert is Super Admin only |

### Company signature and the signed copy (`templates`, `signing_requests`)

A `fields` entry of `type: 'company_signature'` places the company's own signature image:
`{ id, type, label: 'Company Signature', pageNumber, xPosition, yPosition, width, height, required: false, readOnly: true, prefillPolicy: 'locked', bindingKey: '', prefillGroupKey: '', defaultValue: '', fontSize: 'Auto', companySignaturePath }`.

| Field | Notes |
|-------|-------|
| `companySignaturePath` | Storage path of the image, `secure_documents/{companyId}/originals/company-signatures/<name>.png\|.jpg\|.jpeg`, uploaded by the team. May be empty on a template (set per document); a sent request needs one, and a template auto-sent after an application is refused without one. Sealing draws it from here only (PNG or JPEG by its bytes) and fails `error_sealing` without a readable image of this company; it never deletes it. `getPublicEnvelope` replaces it with a one-hour `companySignatureUrl`; the path never reaches the signer, and a signer's value for the field is refused |
| `signedCopy` | Server-written by `sendSignedDocumentCopy`, the team's approval to email the signer the sealed PDF: `{ state: 'sending' \| 'sent' \| 'failed', approvedBy, approvedByName, approvedAt, sentTo, sentAt?, messageId?, error? }` (`approvedAt`, `sentAt`: timestamps). Claimed in a transaction before the one send: `sent` refuses another, `sending` under ten minutes old refuses another, `failed` may be approved again. The record of who approved it; documents have no activity log |

### The bell (`notifications`) and who changed a record

The rules let the whole team read and update every notification, so the fields below only decide what each person's bell shows: a notification holds names, stages and counts, never contact details or anything private.

| Field | Notes |
|-------|-------|
| `recipientId` | Shown to that person only: a callback reminder; a status change on their assigned application (`onApplicationStatusChanged`); an application or lead assigned to them (`onApplicationAssigned`, `onLeadAssigned`); their import summary (`leads_assigned`, `count`, written by the importing admin's browser); a document's sender told it was signed or failed to seal; a PEV request's sender; the recruiter who prepared an application; a lead's recruiter told the lead applied (`lead_applied_<applicationId>`); a hired driver's assignee told of a DQ deadline (`dq_expiring_…`, `dq_expired_…`, `notifyDqExpiry`; with no assignee on the team, the team). Index `recipientId` + `createdAt` serves the bell's own read |
| `actorId` | The person whose action it reports. A notification without `recipientId` is not shown to them; one that has it is never written for its actor (a callback reminder is for the recruiter who logged it, by design) |
| `readBy` | The uids who have read it (`arrayUnion` of the reader's uid; "Mark all read" adds only the reader). Unread for a reader means not in `readBy` |
| `read` | Written `false` at creation for older screens. `true` is from before read state was per person (or an older screen) and counts as read for everyone |

On `applications` and `leads`, the dossier and the call result write `statusChangedBy` (uid) and `statusChangedAt` (server time) with every status they set; the dossier and Assign Leads write `assignmentChangedBy` and `assignmentChangedAt` with every assignment (`src/shared/utils/changeStamps.js`). The triggers trust a stamp only when its time changed in the same write (`functions/shared/notificationAudience.js`), so a later change by a screen or server path that stamps nothing names nobody. Team members may write these fields (the rules check only `status` and `companyId`), so they decide whom the bell tells, never who may do what.

### A driver record's documents (`signing_requests`, `dq_files`)

The dossier's Documents tab lists the requests linked to the record it shows, by one equality query on its link field (no composite index):

| Field | Notes |
|-------|-------|
| `sourceApplicationId` | The application a request is for. Post-application forms write it, both from the thank-you page and from Send to driver; the template wizard writes it when the recruiter picked an applicant (while the recipient is still that applicant) |
| `sourceLeadId` | The lead a request is for, when the recruiter picked a lead in the template wizard. A request carries one of the two at most; neither is a security boundary (the team may write any request field) |
| `templateId` | The template it was made from; a required post-application form with no linked request carrying its template (but for someone's voided copy) shows as *Not started* |
| id `postapp_<applicationId>_<templateId>` | A post-application form: one document per application and form, whoever makes it first (`functions/shared/postApplicationRequest.js`). `source`: `post_application_success` (thank-you page: `sendEmail`/`sendSms` false, `deliveryMethod: 'in_app_post_submit'`, `senderId: null`) or `post_application_team` (Send to driver: the flags, `deliveryMethod` and `senderId`/`senderName` of the team member) or `post_application_auto` (the automatic send after submission, `autoSendPostApplicationForms`: the flags, `deliveryMethod`, `senderId: 'system:post-application'` and the company's name as `senderName`). Send to driver, or the automatic send, on one made by the page turns the flags on and sets `deliveryMethod` and the sender; `source` stays the page's. A `system:` sender is nobody the bell tells (`sealNotifications.js`) |
| `expiresAt` | When the link stops working. "Link expired" is derived in the browser (`status: 'sent'` and `expiresAt` past), never stored, so it has no server count or index; the Documents workspace counts it as awaiting a signature. A reminder sets it seven days ahead again |
| `emailStatus`, `emailError`, `smsStatus`, `smsError`, `smsNote` | How the last send on each channel went, server-written by the senders: `'sent'` or `'failed'` with the error. A text not sent to an opted-out number is `smsStatus: 'skipped'` with the reason in `smsNote` when the request also goes by email, else `'failed'` with it in `smsError`. A failure counts (Needs attention, *Not delivered*) only while the request is `sent` (or the older `opened`). Correct deletes a channel's fields when it turns that channel off |
| `reminders` | Server-written by `remindSigner` ("Remind") and the automatic reminder (`remindUnsignedSigners`), the same rules for both (`functions/shared/signerReminder.js`): `{ count, lastAt, lastBy }` (`lastAt`: timestamp; `lastBy`: the team member's uid, or `'system:auto-reminder'`). Written with the claim, before the link is sent again; a reminder within ten minutes of `lastAt` is refused; one whose every send failed is put back. The send itself is recorded as every send is (`emailStatus`/`emailSentAt`, `smsStatus`/`smsSentAt`, `linkSentTo`) |
| `autoReminder` | Server-written by `remindUnsignedSigners`, once per request: `{ sentAt, outcome }`. `sentAt` (timestamp) is the claim, written with `reminders` before anything is sent, so no run sends a second automatic reminder; `outcome` (`'sent'` \| `'failed'`) follows the sends. Absent: none was sent, including a request the job skipped (a message in the last day, no channel, no link) |
| `sealAttempts` | Server-written by `retrySealDocument` ("Retry seal"), one entry per retry: `{ at, by, previousStatus: 'error_sealing' \| 'pending_seal', previousError }` (`at`: timestamp; `previousError`: the `errorLog` it cleared, or null). `sealDocument` seals when a request enters `pending_seal`, or when a new entry is added while it is there (a seal left unfinished), and only while the stored request is on that attempt. `errorLog` and `missingFields` are what the last failed seal wrote; a retry clears them |
| `dq_files/{id}.expirationDate` | A record's valid-until date, `YYYY-MM-DD`, or absent. A driver's synced CDL, medical card or TWIC upload copies the application's `cdlExpiration` / `medCardExpiration` / `twicExpiration` when it is filed, and again when that answer changes (`onApplicationUpdated`, `syncDqExpirations` in `functions/shared/dqUploads.js`); a removed record and a team upload keep theirs. The DQ tab sets it on a team upload of type CDL, Medical Card or MVR (Annual), and sets or clears it on any record of those kinds or a TWIC card (logged `dq_file_updated`). Never written back to the application |
| `dq_files/signed_{requestId}` | Under the linked application or lead, written by `sealDocument` once the request is `signed` (`functions/sealedDocumentDq.js`): `{ type: 'signed_document', fileType, label, fileName, storagePath: 'secure_documents/{companyId}/completed/{requestId}_signed.pdf', url: null, source: 'signed_document', isSynced: true, signingRequestId, sha256Checksum, uploadedBy: 'e_docs', uploadedAt, createdAt, applicationId, applicantId, driverId, userId, ownerUserIds }`. The path of the one sealed PDF, never a copy. Created once (a repeat or a removed entry changes nothing); removing it on the DQ tab sets `removedAt`. Nothing is filed for a record missing in this company |

---

## `applications/{applicationId}` (under company)

| Operation | Who |
|-----------|-----|
| **create** | **Signed-in** driver with deterministic ID (`applicationId == applicantId` and `companyId` matching the path); or company team / super (manual entry, also tenant-bound). **Guests have no create branch at all** (SEC-004) |
| **read** | Team, applicant/owner driver, email-verified owner, super |
| **update** | Team (ATS status in allowlist); driver self-update on **allowlisted fields** only, with allowed status transitions; super. `companyId` is immutable for everyone |
| **delete** | Admin or super |

**Subcollections**

| Subcollection | Access |
|---------------|--------|
| `dq_files`, `general_documents` | read: team, super, or owner fields on doc · write: team, super |
| `internal_notes`, `activity_logs` | read/write: team, super |
| `activities` (legacy log, kept for reading) | read: team, super; write: none |
| `pending_changes/{fieldKey}` | read: team, super · **write: denied**. Company-proposed edits awaiting driver approval; written only by the `proposeApplicationChanges` / `submitChangeResolution` callables |
| `submission/{version}` | read: team, super, owner · **write: denied**. The frozen snapshot of exactly what the driver saw, answered and accepted. Server-only (Admin SDK) — this denial is what makes it immutable rather than merely intended to be |

**Earliest valid-until date:** `dqExpiresNext` (`YYYY-MM-DD`) is the earliest `expirationDate` among the record's `dq_files` that are not removed and have one, absent when none has. Server-written only: `onDqFileWritten` (`functions/dqExpiresNext.js`) recomputes it in a transaction when a DQ write can move it and writes it only when it changes; `syncDqFiles` puts it right when the DQ tab opens and the stored value disagrees with the files (records filed before it existed). Read with a single-field range query; it is not a security boundary (the team may write any application field).

**Hire date:** `hiredAt` (Timestamp) is the time of the write by which the status last entered `Hired` or `Approved` (the trigger's event time), by any path (`onApplicationWrittenDashboardRollup`, `functions/shared/hireDate.js`). A save while hired leaves it; leaving hired keeps it; coming back sets it again. Recorded from 2026-11-06 only: absent on records hired before, never backfilled or inferred from other dates. Leads have none. Read with a single-field range query (the dashboard's "This month" count and the list it opens). Not a security boundary (the team may write any application field).

**Link to a lead:** `fromLeadId` names the company's lead the submitted application was matched to (server-written by `onApplicationSubmitted`, `functions/shared/leadApplicationLink.js`); the lead holds the other half (below).

**Deterministic IDs:** doc ID = truncated SHA-256 of `companyId:email:phone` (see [`src/lib/applicationId.js`](../src/lib/applicationId.js)), which makes offline-queue retries idempotent upserts instead of duplicates. **Guest submissions go exclusively through the `submitGuestApplication` callable** (Admin SDK, which bypasses these rules); there is no unauthenticated client-write fallback.

---

## `application_drafts/{applicantKey}` (under company)

An application in progress. **Server-only** — `allow read, write: if false` for
every client including Super Admins — reached only through the four guest
callables in [`functions/applicationDrafts.js`](../functions/applicationDrafts.js)
and the staff-facing `listApplicationDrafts`.

It is a **separate collection from `applications` on purpose.** Four triggers fire
on `create` under `companies/{id}/applications/{appId}`:
`onNewApplicationNotification`, `onNewApplicationEmailConfirmation`,
`onApplicationSubmitted` (driver sync: the company added to a driver profile's `companyIds`) and the stats rollup.
Writing drafts there would email every half-finished applicant "we received your
application", and driver sync would mark each unsigned one `validation_error`.

The document id is the **existing deterministic applicant key** —
`sha256(companyId:email:phone)` truncated to 20 hex, from
[`functions/shared/buildApplicationDoc.js`](../functions/shared/buildApplicationDoc.js)
— so a draft and the application it becomes share one identity and repeated saves
merge idempotently. No new identity scheme was introduced.

| Field | Notes |
| --- | --- |
| `companyId`, `applicantKey`, `applicantKeyFull` | Tenant binding and the id, as `applications` stores them |
| `contactEmail`, `contactPhone` | Normalized, so a resume can require one of them without reading the whole document |
| `identityKey` | **A keyed HMAC** of company + normalized last name + date of birth + SSN digits, derived server-side from `SMS_ENCRYPTION_KEY` under its own purpose string. Null when the identity is incomplete |
| `formData` | The answers so far, allowlisted and size-capped. `ssn` and `signature` are stripped **at every depth** |
| `lastStep`, `lastSemanticStep` | Where to return the applicant. The semantic id is what survives a company's custom-questions step being present or absent |
| `clientSeq` | The browser's own write counter for the copy this save carried. The client compares it with the sequence *it* believes is synced, which is how an older server draft is stopped from overwriting newer local work — without either side comparing a phone clock to a Firestore timestamp. Null for a draft written before the field existed; the client falls back to comparing progress |
| `resumeTokenHash` | A hash of the bearer token issued to a browser. Compared in constant time; the token itself is never stored |
| `priorResumeTokenHashes` | Up to two superseded hashes, so a rotation by a resume lookup is not mistaken for the draft being deleted. Liveness evidence only — never authorization |
| `companyRevision`, `companyEdits`, `companyEditedAt` | A Company Admin's edits (`saveApplicationDraftEdits`): the latest one's revision (a millisecond time, so always later than the one before, even across a draft deleted and started again), each edited answer's, and when the latest was made. A browser's save or submission from an older revision is refused, and so is a save landing on the same driver's other edited draft (`functions/shared/companyEdits.js`). Absent on a draft nobody edited, and carried to the new id when a corrected email or phone moves the draft |
| `inviteDelivery` | The last time the server emailed this draft's link to its `contactEmail` (`mintApplicationInvite` with `deliver: 'email'`), written with the new invite hash: `{ channel, status: sending\|sent\|failed, to (masked), claimId, claimedAt, by, sentAt, failedAt }`. A claim being sent or sent less than a minute ago refuses another email. Never the token, the link or the full address. Not carried to a new id |
| `status`, `createdAt`, `updatedAt`, `expiresAt` | 30-day TTL declared in `firestore.indexes.json`, whose override also leaves `expiresAt` unindexed: every write sets it 30 days after `updatedAt`, so expiry is read from `updatedAt` (the Unfinished page's "Removed in", the dashboard's Needs attention count). When the TTL policy deletes a draft, `deleteExpiredDraftFiles` (`functions/drafts/expired.js`) deletes its uploads by the checks `purgeApplicationDraft` makes, trying twice more within its run when it could not finish; the functions' own deletions (a submission, a superseding save, Start Over) leave them |

**The draft never holds an SSN.** It is stripped in three independent places — the
local browser draft, the client payload, and again on arrival — and the identity
match uses the HMAC. On resume the applicant must re-enter it, and that is enforced
at submission rather than assumed: `submitGuestApplication` refuses a submission
missing a required field the draft never carried
(`assertRequiredUnpersistedFields`), driven off this strip list and `resolveGate`
so a company that hides the question or marks it Optional is respected.

**Writing a new draft is open; changing an existing one is not.** A progress save
is unauthenticated by necessity, but that allowed anyone holding an applicant's
email and phone to overwrite an existing draft, and anyone holding their name, date
of birth and SSN digits to have it superseded. A save that would modify an existing
document now requires either the `resumeTokenHash` match for this device or the full
`identityKey`; superseding *other* drafts additionally requires a token that
resolves to the same identity. The check and the write share one transaction, so
nothing can change the document between them. An unauthorized attempt consumes a
refusal budget kept per caller and per targeted draft — keyed on the applicant key,
which a caller cannot vary without attacking a different draft, and on its own keys
so it cannot exhaust the budget the real applicant needs — is audited as
`draft_write_refused` / `unauthorized_write`, and returns the same
`{ saved: false }` shape a network failure returns, so the refusal does not confirm
the document exists.

**At most one live draft per (company, identity).** A returning applicant who
retypes their email derives a second document id, and leaving both would make
"continue" a coin flip, so a save retires the others — specifically, the ones whose
own resume token the caller presents, since deleting a draft needs proof of owning
*that* draft. `startNewApplication` deletes only the draft its token resolved
to: sweeping the identity would let anyone holding the three identity facts create a
draft of their own, be given a token for it, and delete the real applicant's. That collapse is why the resume lookup runs *before* the
first save — see
[`useApplicationResume.js`](../src/features/driver-app/hooks/useApplicationResume.js).

**A save presenting a resume token that opens no live draft is refused.** The token
means "I am writing the draft I already own"; once that draft has been deleted — Start
Over in another tab, or submission — the payload predates the deletion and writing it
recreates a discarded application. "Opens" means the current `resumeTokenHash` **or one
of the two hashes it superseded**, kept in `priorResumeTokenHashes`: a resume lookup
rotates the token on a live draft before the applicant has chosen anything, so a second
device merely reaching the prompt would otherwise make the first device's every
subsequent save look like a write against a deleted draft. Those prior generations answer
liveness only and authorize nothing — changing an existing draft still needs the current
hash or the full identity. Resolution is cheapest-first: the target document,
then the key the request names in `resumeApplicantKey`, then the identity's drafts,
then a bounded recent scan when no `identityKey` can be derived, all inside the same
transaction that authorizes the write. Each step falls through rather than deciding.
`resumeApplicantKey` is a hint only — the named document is accepted solely on its own
`resumeTokenHash` match, so naming another applicant's draft gains nothing — and it
exists for the save that corrects a contact field and an identity field at once, where
neither the new document id nor the new `identityKey` finds the draft the token opens.
Audited as `stale_token`.

**That resolution also decides where a carrier's facts live.** It returns the
document, not just a verdict, because the same move it exists to permit — an
applicant correcting the email or phone that derives the id — is what would
otherwise strand a prepared application's `origin`, `preparedBy`, `invitedAt`,
`inviteClaimedAt` and `lockedEmployers` on a key nobody writes to again. Those
five are copied onto the new id (`carriedPreparedFields`), and the status becomes
`driver_in_progress` there as it would have at the old one. `submitGuestApplication`
reads the locks from the key it derives from the *submitted* contact details, so
without the copy correcting a typo would unlock every employer the carrier locked.
The invite token hashes deliberately stay behind: they address one document, and
two live drafts answering one link is worse than a claimed link that has to be
re-sent.

**The lookup's token rotation happens in a transaction that re-reads the draft.** A
merge-set creates what it cannot find, so a Start Over landing between the query that
chose the candidate and the write that rotates its token would be undone — the document
coming back as a stub with a token and two timestamps and no answers, which the same call
would then offer as the applicant's unfinished application. When the re-read finds it
gone the answer is the uniform `NO_MATCH`, which is also what keeps the response from
disclosing that a draft existed a moment earlier.

A successful submission discards the draft (`discardDraftForApplication`), so a
completed application never leaves a resumable copy behind. That holds for a
submission the browser had queued offline as well: the client closes the draft's local
life — copy, resume token and cross-tab mark — when the replay actually reaches this
function, not when the applicant pressed Submit, because until then the draft is still
the only record of their work.

Composite index: `identityKey` ASC + `updatedAt` DESC.

`application_draft_audit/{id}` records `action` (`resume_match_attempted` for a
lookup, `draft_write_refused` for a refused update, whose `outcome` distinguishes
`unauthorized_write` from the ordinary multi-tab `stale_token`), `outcome`, `at` and
`expiresAt` —
and nothing else. Not the name, the date of birth, the SSN, the identity hash or
the contact detail. What matters operationally is how many resume attempts a
company's apply page is seeing and how many matched; a spike is visible and
nothing about a person is retained.

A Company Admin's actions are the exception that says who and which:
`company_viewed_draft` (`getApplicationDraft`), `company_edited_draft`
(`saveApplicationDraftEdits`) and `company_purged_draft` (`purgeApplicationDraft`)
add `actorUid` (the staff account), `applicantKey` (the draft's id, already a
hash) and the draft's `origin` and `status`; an edit adds the ids of the answers
it changed (`fields`) and its `revision`, and a draft purged with another names
it (`withApplicantKey`) — still nothing the driver or the admin typed. They
expire with the rest, after 30 days.

Two more kinds of entry, written by `purgeApplicationDraft` (the second by `deleteExpiredDraftFiles` too):

- **`removed_{applicantKey}`**, `action: 'draft_removed'`: the SHA-256 hashes of
  every token the deleted draft held (`tokenHashes`: the resume token and its
  prior ones, the one a link's opening minted, every live link), so a save, a
  restore or a link presenting one is told the application was removed
  (`functions/drafts/removalMarks.js`). A later deletion at the same key adds to
  it.
- **`draft_files_pending`**: the upload `paths` a deletion could not remove, with
  the drafts' `applicantKeys`, `attempts` and when they were checked
  (`checkedAt`), and no answers, though a path ends in the name the file had on
  the driver's device; the next deletion at the company checks them again,
  against the applications changed since as well, and finishes them
  (`functions/drafts/draftFiles.js`). A record changes only once its retry is
  done: it goes when its files do, is updated in place otherwise, and is given
  up after five attempts once it is a day old. Files whose check failed are not
  recorded: they stay. An expired draft's cleanup tries twice more first, and
  records only what its last try left, once per deletion (`files_{event id}`).

---

## `leads/{leadId}` (under company)

| Operation | Who |
|-----------|-----|
| **create/update** | Team or super; `companyId` must match path and stay immutable |
| **delete** | Team or super |

Same activity/DQ/note subcollections as applications (team/super), and the same server-written `dqExpiresNext`.

**Match keys:** `normalizedPhone` (digits, `normalizeSearchPhone`) and `emailNormalized` (the email trimmed and lowercased, `normalizeSearchEmail`; `email` itself stays as typed). Every lead creator writes both; older leads get them from Data cleanup → Old lead fields.

**Link to an application:** when the lead's driver applies, the server sets `applicationId` (the application's document id) and `appliedAt`, leaves `status` alone, adds an `activity_logs/applied_<applicationId>` entry, and writes `fromLeadId` on the application. A lead campaign built from filters (its preview and launch) leaves out a lead with `applicationId`; leads picked by hand stay. Deleting either record (`deleteApplication`) removes the other's half.

---

## `drivers/{driverId}` subcollections

| Subcollection | Access |
|---------------|--------|
| `drafts`, `documents` | owner or super |
| `saved_jobs` | **Retired.** The driver saved-jobs / job-board feature was deleted (commit `5a4c8dd`) and its rule was removed, so the path is now default-deny |
| `pending_updates` | **Retired.** Driver sync once staged each lead and application here (name, email, phone, licence); nothing read it and nothing writes it now. No rule, so default-deny. Older documents remain: Data cleanup clears only an SSN in them, and deleting them is the owner's decision |

---

## Collection group queries

Rules at end of `firestore.rules` allow cross-tenant queries when scoped by claims:

| Group | Read allowed when |
|-------|-------------------|
| `{path=**}/applications/{appId}` | super; applicant/owner; team for `resource.data.companyId` |
| `{path=**}/leads/{leadId}` | super; team for company; lead `userId` == auth uid |
| `{path=**}/activity_logs/{id}` | super; team if `companyId` is string on doc |
| `{path=**}/signing_requests/{id}` | super; recipient; team for `companyId` |

Server-only (Admin SDK, no client rule): `{path=**}/submission/{version}` by `companyId` and `submittedAt`, the company API's submissions feed.

---

## RBAC helpers (rules)

| Helper | Grants |
|--------|--------|
| `isSuperAdmin()` | `globalRole == 'super_admin'` (token or nested legacy) |
| `isCompanyAdmin(companyId)` | super or `roles[companyId] == 'company_admin'` |
| `isCompanyTeam(companyId)` | super, admin, or `hr_user` / `recruiter` |
| `isStaff()` | any user with non-empty `roles` map |

Custom claims are set via `onMembershipWrite` and `onCompanyActivationChange` ([`functions/hrAdmin.js`](../functions/hrAdmin.js)). A deactivated company's role is left out of its staff's claims, never a super admin's.

---

## Shared AI platform and News & Insights (server-only)

All of these are denied to every client, including Super Admins. The consoles
read them through narrow callables, so no browser needs a direct read and none
can forge a record.

| Collection | Contents | Why closed |
| --- | --- | --- |
| `ai_provider_config/{providerId}` | enabled flag, non-secret settings (Cloudflare account id, model overrides), health, consecutive failures, cooldown, last-test result | Holds no credential value, but still reveals which vendors a deployment uses and which are failing |
| `ai_telemetry/{id}` | one document per AI transaction: task type, required capabilities, outcome, latency, fallback count, final provider/model, a shape-only `inputSummary`, and a bounded `attempts[]` array recording each provider's turn (category, HTTP status, vendor code, latency, schema validity, token counts). `expiresAt` drives the 30-day TTL declared in `firestore.indexes.json`. Never prompts, images, response text or credentials | Diagnostic only; a client could otherwise forge entries or enumerate failures. Read by Super Admin through `listAiTelemetry` |
| `blog_posts/{publicationDate}_{themeId}` | title, slug, excerpt, key points (`keyPoints`), sanitized content blocks, theme, format (`format`), status, sources, image licence metadata, the images it replaced (`previousImages`) and the replacement's records (`imageBackfill`, `imageBackfillAttempts`), SEO, generation record, the editor's scores (`editorReview`), knowledge version, duplicate-prevention fingerprints, timestamps | The article *content* is public, but the document also carries tombstones, source fingerprints and provider/model records. The public surface is the server-rendered `/news` routes, which filter to published and strip metadata |
| `blog_settings/editorLessons` | the blog editor's standing notes, at most 20, newest first: `text`, `addedAt`, `lastSeenAt`, `times` | Internal working state of the blog; no rule names it, so clients are refused. Read by Super Admin through `listBlogPosts` |
| `blog_days/{publicationDate}` | a day the editor closed without an article: `closed`, `reason`, `slotKey`, `themeId`, `detail`, `closedAt` | The scheduler's record of a skipped day; no rule names it, so clients are refused |
| `blog_runs/{runId}` | one document per publication slot per run: `outcome`, the pipeline `stage` that refused, `slotKey`, `themeId`, `publicationDate`, `trigger`, safe `detail`, `slug` when something published, the generation and verification `transactionId`s, the editor's (`editorTransactionIds`) and a revised article's first draft's (`firstDraftTransactionIds`), the fact-check's own `verificationSupported` verdict, provider/model/fallback count, `createdAt` and `expiresAt` (30-day TTL) | Diagnostic only, and forgeable if a client could write it. Read by Super Admin through `listBlogRuns` |

`blog_posts` uses `${publicationDate}_${themeId}` as its id deliberately: that
pair is the uniqueness constraint, so `create()` refusing a duplicate *is* the
idempotency guarantee for the publication scheduler.

No AI credential value is ever stored in Firestore. Credentials live in Google
Secret Manager - see [`docs/ai-platform.md`](./ai-platform.md).

## Related files

| File | Role |
|------|------|
| [`firestore.indexes.json`](../firestore.indexes.json) | Composite indexes |
| [`src/storage.rules`](../src/storage.rules) | Storage paths (`guest_uploads/`, company assets) |
| [`functions/companyAdmin.js`](../functions/companyAdmin.js) | `buildPublicProfileDto` — fields synced to `public_profiles` |

---

## `public_profiles` field whitelist

Synced from `companies` on write (not readable from full company doc by guests):

- `companyName`, `appSlug`, `logoUrl`, `brandColor`
- `applicationConfig` (subset of keys in `PUBLIC_APPLICATION_CONFIG_KEYS`)
- `applicationRules` (resolved against the platform defaults — DTO v3)
- `applicationIntegrations` (`{ psp: { enabled }, mvr: { enabled } }`, booleans only — DTO v3)
- `customQuestions`
- `updatedAt`

`features` and `featureSchedules` are **not** exposed on public profiles.
