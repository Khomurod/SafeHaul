/**
 * Guest application submission via callable function.
 * Uses Admin SDK writes, so Firestore client rules do not block guest intake.
 */

const functions = require('firebase-functions/v1');
const { admin, db, storage } = require('./firebaseAdmin');
const { assertCompanyAcceptingIntake } = require('./shared/companyTenant');
const {
    applicantReferenceDay,
    assertApplicationRules,
    assertLockedEmployers,
    assertRequiredUnpersistedFields,
    assertRequiredUploads,
    buildApplicationDoc,
} = require('./shared/buildApplicationDoc');
const { normalizeApplicationAnswers } = require('./shared/applicationRules');
const { upsertApplicationDoc } = require('./shared/upsertApplicationDoc');
const { buildApplicationDefinition } = require('./shared/applicationDefinition');
const { CURRENT_AGREEMENT_VERSION, submittableVersions } = require('./shared/legalAgreements');
const { isCompanyVersion, resolveAgreementVersions } = require('./shared/companyAgreementWording');
const { loadCompanyAgreementWording } = require('./applicationAgreements');

/** Versions a fresh submission may claim. Never a retired `legacy-*` one. */
const KNOWN_SUBMITTABLE_VERSIONS = submittableVersions();
const { buildSubmissionSnapshot } = require('./shared/submissionSnapshot');
const { writeSubmissionSnapshot } = require('./shared/writeSubmissionSnapshot');
const { decodeStoredSnapshot } = require('./shared/submissionSnapshotStorage');
const {
    buildFailedStatus,
    buildRecordedStatus,
    stampSubmissionRecordStatus,
} = require('./shared/submissionRecordStatus');
const { preserveApplicationPdf } = require('./shared/preserveApplicationPdf');
const { assertCompanyEditsSeen, seenRevisionOf } = require('./shared/companyEdits');
const { markSubmittedUploads } = require('./shared/guestUploads');
const { stepLimit, withinStep } = require('./shared/withinStep');
const { observedLegacyIp } = require('./shared/clientIp');
const { notifyPreparer, preparerAssignment } = require('./shared/preparedApplicationOwner');

/**
 * The submission answers within this, of the function's 30 s. Past the function's
 * own limit the driver is shown no confirmation number for an application that
 * was filed, and the browser sends it again.
 */
const ANSWER_WITHIN_MS = 24000;
/**
 * At most this for the application PDF, the one step that may be cut short: it
 * is rendered from the frozen record alone, so `reconstructHistoricalApplications`
 * can render it again, byte for byte, and `pdfPreserved: false` says it is owed.
 */
const PDF_STEP_MS = 15000;

/**
 * The agreement version the applicant was actually shown.
 *
 * The consent step records the version alongside every acceptance. Rebuilding
 * the definition at the server's CURRENT version instead would bind the
 * applicant's signature to whatever wording happens to be deployed at the
 * moment the submission lands — which, if the legal text were advanced while
 * their consent page sat open, is text they never read.
 *
 * Only a single version agreed across every acceptance is trusted. A mixed or
 * unrecognised set is not evidence of anything specific, so it falls back to the
 * current version rather than guessing which of them to honour.
 */
function agreementVersionFromAcceptances(acceptances) {
    if (!acceptances || typeof acceptances !== 'object') return CURRENT_AGREEMENT_VERSION;

    const reported = new Set(
        Object.values(acceptances)
            .filter((evidence) => evidence && typeof evidence === 'object')
            .map((evidence) => evidence.version)
            // A company's own wording carries its own `c-…` version per agreement
            // (resolved separately by `resolveAgreementVersions`); only the
            // platform wording has a single set-wide version.
            .filter((version) => typeof version === 'string' && version && !isCompanyVersion(version)),
    );

    if (reported.size !== 1) return CURRENT_AGREEMENT_VERSION;

    const [version] = reported;
    // Never take a version id from the client on trust: an unknown one would
    // throw deep inside the registry, and a `legacy-*` one would let a caller
    // attribute a brand-new submission to retired wording.
    return KNOWN_SUBMITTABLE_VERSIONS.has(version) ? version : CURRENT_AGREEMENT_VERSION;
}

/**
 * Stamp the observed request IP onto each agreement acceptance.
 *
 * The browser reports its own user agent, which is fine — it is self-description.
 * It must NOT report its own IP: a client-supplied address is trivially forged,
 * and acceptance evidence that can be forged by the party it incriminates is not
 * evidence. The address observed by the server is substituted unconditionally,
 * overwriting anything the client sent.
 */
function stampAcceptanceOrigin(acceptances, clientIp) {
    if (!acceptances || typeof acceptances !== 'object') return acceptances;

    const stamped = {};
    for (const [agreementId, evidence] of Object.entries(acceptances)) {
        if (!evidence || typeof evidence !== 'object') continue;
        stamped[agreementId] = { ...evidence, ip: clientIp };
    }
    return stamped;
}

/**
 * Removes the in-progress draft once its application has been submitted.
 *
 * The draft and the application share the deterministic applicant key, so this is
 * a direct delete rather than a search — which is the practical dividend of not
 * having invented a second identity scheme for drafts.
 *
 * A resubmission (the browser retried, or the offline queue replayed) finds
 * nothing to delete and says nothing about it. That is correct: the submission
 * itself is idempotent, and so is this.
 */
/**
 * The employers the carrier locked, but only for a driver who actually saw them.
 *
 * A carrier that started this application from the driver's PSP report fixed the
 * identity of the employers that report names. Enforcing that here is what makes
 * it a rule rather than a disabled input — but it must reach only the driver the
 * carrier prepared it for. Someone who never opened the link never saw those rows,
 * and refusing their application for leaving out an employer nobody showed them
 * would be refusing them for the carrier's homework. `inviteClaimedAt` is stamped
 * by the exchange, so it is exactly the record of "this driver was shown this".
 *
 * Returns an empty list for every ordinary submission, which is nearly all of
 * them: the field does not exist on a draft the driver started themselves.
 */
function lockedEmployersForSubmission(draftData) {
    if (!draftData?.inviteClaimedAt) return [];
    return Array.isArray(draftData.lockedEmployers) ? draftData.lockedEmployers : [];
}

/**
 * The unfinished draft this submission completes, or null when there is none.
 *
 * Read once, for both rules submission takes from it: the employers the carrier
 * locked, and a Company Admin's edits the browser has not yet taken.
 */
async function draftForSubmission(companyId, applicationId) {
    try {
        const doc = await db.collection('companies').doc(String(companyId))
            .collection('application_drafts').doc(String(applicationId))
            .get();
        return doc.exists ? (doc.data() || {}) : null;
    } catch (error) {
        // A draft that cannot be read is not a reason to refuse a signed
        // application: every other protection still applies, and the carrier can
        // see what was submitted. Recorded, not enforced.
        console.error(`[submitGuestApplication] Could not read the draft for ${applicationId}: ${error?.message || 'unknown'}`);
        return null;
    }
}

async function discardDraftForApplication(companyId, applicationId) {
    try {
        await db.collection('companies').doc(String(companyId))
            .collection('application_drafts').doc(String(applicationId))
            .delete();
    } catch (error) {
        console.error(`[submitGuestApplication] Could not discard the draft for ${applicationId}: ${error?.message || 'unknown'}`);
    }
}

exports.submitGuestApplication = functions
    .runWith({ memory: '256MB', timeoutSeconds: 30 })
    .https.onCall(async (data, context) => {
        const answerBy = Date.now() + ANSWER_WITHIN_MS;
        const { checkRateLimit } = require('./shared/rateLimiter');
        const clientIp = observedLegacyIp(context.rawRequest, 'guest_submit') || 'unknown';
        const allowed = await checkRateLimit(`guest_submit_${clientIp}`, 5, 60, 'closed');
        if (!allowed) {
            throw new functions.https.HttpsError(
                'resource-exhausted',
                'Too many submissions. Please try again in a minute.'
            );
        }

        const { companyId, email, phone, signature, formData: rawFormData } = data || {};
        let normalizedFormData = rawFormData && typeof rawFormData === 'object' ? rawFormData : {};

        if (!companyId || typeof companyId !== 'string') {
            throw new functions.https.HttpsError('invalid-argument', 'Missing or invalid companyId.');
        }

        if (data?.companyId && data.companyId !== companyId) {
            throw new functions.https.HttpsError(
                'invalid-argument',
                'companyId in payload must match submission target.'
            );
        }

        if (normalizedFormData.companyId && normalizedFormData.companyId !== companyId) {
            throw new functions.https.HttpsError(
                'invalid-argument',
                'companyId in payload must match submission target.'
            );
        }

        if (!email && !phone) {
            throw new functions.https.HttpsError('invalid-argument', 'At least one of email or phone is required.');
        }

        if (!signature) {
            throw new functions.https.HttpsError('invalid-argument', 'Signature is required.');
        }

        // The intake check and the public projection are independent reads: both
        // start now, and the check still decides first.
        const companyCheck = assertCompanyAcceptingIntake(db, companyId);
        const publicProfileRead = Promise.resolve()
            .then(() => db.collection('public_profiles').doc(companyId).get())
            .then((snapshot) => ({ snapshot }), (error) => ({ error }));
        const companyData = await companyCheck;
        let companyName = companyData.companyName || 'Unknown Company';
        let applicationConfig = companyData.applicationConfig || null;
        let applicationRules = companyData.applicationRules || null;
        // Questions as the DRIVER saw them. The public apply page renders from
        // public_profiles, so that projection — not the company document — is the
        // faithful record of what was asked. Falls back to the company document
        // only when no public profile exists.
        let customQuestions = Array.isArray(companyData.customQuestions) ? companyData.customQuestions : [];

        try {
            const { snapshot: publicSnap, error } = await publicProfileRead;
            if (error) throw error;
            if (publicSnap.exists) {
                const publicData = publicSnap.data() || {};
                companyName = publicData.companyName || companyName;
                applicationConfig = publicData.applicationConfig ?? applicationConfig;
                applicationRules = publicData.applicationRules ?? applicationRules;
                if (Array.isArray(publicData.customQuestions)) {
                    customQuestions = publicData.customQuestions;
                }
            }
        } catch (err) {
            console.error('[submitGuestApplication] Public profile lookup error:', err);
        }

        // An explicit "no violations" / "no accidents" drops any leftover rows, and
        // a legacy payload with rows but no answer reads as Yes — the same
        // normalisation the review step and the browser's pre-flight apply, so the
        // stored record is the one the driver confirmed.
        normalizedFormData = normalizeApplicationAnswers(normalizedFormData);

        assertRequiredUploads(applicationConfig, normalizedFormData);
        // A resumed applicant never revisits the page that collects these, and the
        // draft deliberately never carried them, so this is the only place that can
        // catch a required Social Security Number going missing.
        assertRequiredUnpersistedFields(applicationConfig, normalizedFormData);
        // The company's Application Rules, from its own record — never the client —
        // judged on the applicant's day when it is within one of ours: the wizard
        // asked for "the last seven days" by their calendar, and this runs on UTC.
        assertApplicationRules(
            applicationRules,
            applicationConfig,
            normalizedFormData,
            applicantReferenceDay(data?.applicantToday),
        );
        const {
            applicantKeyFull,
            applicationId,
            confirmationNumber,
            applicationDoc,
            now,
        } = buildApplicationDoc({
            companyId,
            companyName,
            email,
            phone,
            signature,
            formData: normalizedFormData,
        });

        // Both read from the draft, never from the payload, where the party they
        // bind could edit them, and only once the application id is known, since
        // the draft and the application share that key. A Company Admin's edits
        // this browser has not taken are checked first: until it takes them, the
        // driver has not been shown what they are about to sign.
        const submittedDraft = await draftForSubmission(companyId, applicationId);
        assertCompanyEditsSeen(seenRevisionOf(data?.seenRevision), submittedDraft);
        // Employers the carrier locked from the driver's own safety record.
        assertLockedEmployers(lockedEmployersForSubmission(submittedDraft), normalizedFormData);
        // Marks its files as a submitted application's, and sends back a copy that
        // outlived them; last of the checks, so a refused submission marks nothing.
        await markSubmittedUploads({
            storage, companyId, formData: normalizedFormData, applicationConfig, customQuestions,
            HttpsError: functions.https.HttpsError,
        });
        // The recruiter who prepared it, from the draft, owns it unless someone already does.
        const preparer = await preparerAssignment(db, companyId, submittedDraft);

        try {
            const { assigned, ...result } = await upsertApplicationDoc({
                db,
                companyId,
                applicationId,
                applicantKeyFull,
                applicationDoc,
                now,
                logLabel: 'submitGuestApplication',
                assignIfUnassigned: preparer,
            });
            // The application exists, so the unfinished draft has served its
            // purpose. Gone now rather than after the PDF: a submission that ran out
            // of time on the PDF left the company an unfinished copy of an
            // application it had received. Best-effort; a draft that outlives its
            // submission is untidy and expires on its own. The *unsuffixed* key:
            // `upsertApplicationDoc` can suffix the final id on a hash collision,
            // and the draft was written under the plain applicant key.
            await discardDraftForApplication(companyId, applicationId);
            await notifyPreparer(db, companyId, { preparer, applicationId: result.applicationId, assigned, formData: normalizedFormData });
            // Freeze exactly what this driver saw, answered, accepted and signed.
            //
            // Built AFTER the upsert so it records the final application id (the
            // upsert can suffix it on hash collision). Company identity details
            // (address, DOT/MC) come from the company document because the public
            // profile deliberately does not expose them, while the questions and
            // config come from the public projection the driver actually rendered.
            //
            // Best-effort: a snapshot failure must not lose an application the
            // driver has already submitted. It is logged loudly, and Stage 8's
            // reconstruction job can rebuild what is recoverable.
            //
            // The attempt id makes redelivery idempotent: the browser retries
            // three times and the offline queue replays the identical payload,
            // and neither may turn one submission into two preserved records.
            const submissionAttemptId = typeof normalizedFormData.submissionAttemptId === 'string'
                ? normalizedFormData.submissionAttemptId.trim() || null
                : null;

            let submissionSnapshot = null;
            try {
                // The wording they actually saw, not whatever is current now: the
                // platform version the acceptances agree on, and — where this
                // company publishes its own wording — the company version each
                // acceptance names, verified against the company's own record.
                const platformVersion = agreementVersionFromAcceptances(normalizedFormData.agreementAcceptances);
                const companyWording = await loadCompanyAgreementWording(companyId);
                const definition = buildApplicationDefinition({
                    company: {
                        ...companyData,
                        companyName,
                        applicationConfig,
                        applicationRules,
                        customQuestions,
                    },
                    agreementVersion: platformVersion,
                    agreementVersions: resolveAgreementVersions({
                        platformVersion,
                        acceptances: normalizedFormData.agreementAcceptances,
                        wordingDocs: companyWording,
                    }),
                });

                const snapshot = buildSubmissionSnapshot({
                    definition,
                    formData: normalizedFormData,
                    acceptances: stampAcceptanceOrigin(
                        normalizedFormData.agreementAcceptances,
                        clientIp
                    ),
                    signature: {
                        image: signature,
                        type: normalizedFormData.signatureType || 'drawn',
                        capturedAt: new Date().toISOString(),
                    },
                    submittedAt: new Date().toISOString(),
                    companyWording,
                });

                submissionSnapshot = await writeSubmissionSnapshot({
                    db,
                    companyId,
                    applicationId: result.applicationId,
                    snapshot,
                    ownerIds: {
                        applicantId: result.applicationId,
                        driverId: result.applicationId,
                    },
                    submissionAttemptId,
                    logLabel: 'submitGuestApplication',
                });

                // Render and preserve the official PDF from the record that was
                // actually stored — which is not always the one just built.
                //
                // A redelivery (a browser retry, an offline replay) is recognised
                // by its attempt id and returns the EXISTING snapshot. Rendering
                // the freshly rebuilt in-memory one would stamp a different
                // submission and signature time, and could pick up company or
                // question changes made since, so the preserved PDF would not be
                // the application it claims to represent. Reading the frozen
                // document back is what makes them the same thing.
                let sourceSnapshot = snapshot;
                if (submissionSnapshot.deduplicated) {
                    const storedSnap = await db
                        .collection('companies').doc(companyId)
                        .collection('applications').doc(result.applicationId)
                        .collection('submission').doc(submissionSnapshot.snapshotId)
                        .get();
                    // Decoded out of its storage representation: the PDF renderer
                    // reads rows as arrays of cells, not as stored row maps.
                    if (storedSnap.exists) sourceSnapshot = decodeStoredSnapshot(storedSnap.data());
                }

                // Separately best-effort: a storage hiccup must not cost the
                // driver their application, and the PDF can be rebuilt from the
                // snapshot later, byte-identically, because the snapshot is the
                // only input.
                let preservedPdf = null;
                try {
                    preservedPdf = await withinStep(preserveApplicationPdf({
                        db,
                        storage,
                        serverTimestamp: admin.firestore.FieldValue.serverTimestamp(),
                        companyId,
                        applicationId: result.applicationId,
                        snapshot: sourceSnapshot,
                        snapshotId: submissionSnapshot.snapshotId,
                        sequence: submissionSnapshot.sequence,
                        signatureImage: signature,
                        ownerIds: {
                            applicantId: result.applicationId,
                            driverId: result.applicationId,
                        },
                        logLabel: 'submitGuestApplication',
                    }), stepLimit(PDF_STEP_MS, answerBy));
                } catch (pdfError) {
                    console.error(
                        '[submitGuestApplication] Preserving the application PDF failed for '
                        + `${result.applicationId} (company ${companyId}):`,
                        pdfError
                    );
                }

                await stampSubmissionRecordStatus({
                    db,
                    companyId,
                    applicationId: result.applicationId,
                    submissionRecord: {
                        ...buildRecordedStatus({
                            result: submissionSnapshot,
                            snapshot,
                            submissionAttemptId,
                        }),
                        // Queryable, so a repair pass can find submissions whose
                        // PDF is missing without re-reading every snapshot.
                        pdfPreserved: Boolean(preservedPdf),
                    },
                    logLabel: 'submitGuestApplication',
                });
            } catch (snapshotError) {
                console.error(
                    '[submitGuestApplication] Submission snapshot failed for application '
                    + `${result.applicationId} (company ${companyId}):`,
                    snapshotError
                );
                // Leave a queryable marker. A log line cannot be enumerated, and
                // the reconstruction job needs to find exactly these.
                await stampSubmissionRecordStatus({
                    db,
                    companyId,
                    applicationId: result.applicationId,
                    submissionRecord: buildFailedStatus({
                        error: snapshotError,
                        submissionAttemptId,
                    }),
                    logLabel: 'submitGuestApplication',
                });
            }

            return {
                ...result,
                confirmationNumber: result.confirmationNumber || confirmationNumber,
                snapshotId: submissionSnapshot ? submissionSnapshot.snapshotId : null,
            };
        } catch (writeError) {
            if (writeError instanceof functions.https.HttpsError) {
                throw writeError;
            }
            console.error('[submitGuestApplication] Firestore write failed:', writeError);
            throw new functions.https.HttpsError(
                'internal',
                'Failed to save application. Please try again.'
            );
        }
    });
