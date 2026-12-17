/**
 * PEV — verification request creation.
 * Any member of the company's team (owner decision В4) triggers a Previous
 * Employment Verification: mints the token, stores the verification_requests
 * doc, and emails the previous employer.
 *
 * ## The request records WHICH employer, not just where it was
 *
 * `employerIndex` was the only pointer, and it is positional: delete or reorder an
 * employer and a request issued for one carrier writes its answer onto another.
 * Since employers became editable that is a supported workflow, so the request now
 * also records `employerId` — a stable identity minted on the row itself — and the
 * write-back resolves by it. See `shared/employerIdentity.js`.
 *
 * The id is resolved and, when the row does not yet have one, **stamped here**, so
 * a request is never issued against a row that cannot be found again. The index is
 * still stored, for the requests that predate this and for the audit record.
 */
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { admin, db } = require("../firebaseAdmin");
const { sendDynamicEmail } = require("../emailService");
const { assertCompanyAccessForRequest } = require("../shared/companyAccess");
const { randomId } = require('../shared/randomId');
const { logger } = require("firebase-functions");
const { buildVerificationEmailHTML } = require("./emailTemplates");
const { employerNameOf, resolveEmployerTarget, withEmployerIds } = require("../shared/employerIdentity");
const { fileRequestInDq, requestPdfPath, storeRequestPdf } = require("./requestAttachment");
const { releaseStatementFor } = require("../shared/employerReleaseAgreement");
const { isValidEmail } = require("../shared/isValidEmail");
const { LIVE_STATUSES, closeRequests, requestsForEmployer } = require("./requestLifecycle");
const { attemptEntry, mirrorAttempt, recordAttempt, withAttempt } = require("./attemptLog");
const { formatUsDate } = require("../shared/usDate");

/**
 * The applicant's release naming this employer, from the submission record the
 * application points at (`submissionRecord.snapshotId`): the record is what was
 * signed. Null when there is none, or it cannot be read; the request document
 * then prints the release in the Certification of Applicant.
 */
async function employerReleaseOf(appRef, application, employerName) {
    const snapshotId = application?.submissionRecord?.snapshotId;
    if (typeof snapshotId !== 'string' || !snapshotId) return null;
    try {
        const snap = await appRef.collection('submission').doc(snapshotId).get();
        return snap.exists ? releaseStatementFor(snap.data()?.agreements, employerName) : null;
    } catch (error) {
        logger.warn('[PEV] The submission record could not be read for the release; printing the certification release.', error);
        return null;
    }
}

/** The most people a request copies; the screen offers the same. */
const MAX_CC = 5;


/**
 * The company's own people a request copies: valid addresses, each once,
 * never the employer itself. A copy is the same email the employer gets,
 * portal link included — the company chose plain CC knowing that.
 */
function parseCcEmails(raw, employerEmail) {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new HttpsError('invalid-argument', 'CC must be a list of email addresses.');
    const employer = String(employerEmail || '').trim().toLowerCase();
    const seen = new Set();
    for (const entry of raw) {
        const email = String(entry ?? '').trim().toLowerCase();
        if (!email) continue;
        if (!isValidEmail(email)) throw new HttpsError('invalid-argument', `"${email.slice(0, 80)}" is not a valid CC address.`);
        if (email !== employer) seen.add(email);
    }
    if (seen.size > MAX_CC) throw new HttpsError('invalid-argument', `A request can copy at most ${MAX_CC} people.`);
    return [...seen];
}

// ============================================================
// 1. SEND VERIFICATION REQUEST (Called from PEVTab)
// ============================================================
// The secret decrypts an SMTP password stored encrypted (emailService.js).
exports.sendVerificationRequest = onCall({ cors: true, secrets: ['SMS_ENCRYPTION_KEY'] }, async (request) => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Login required.');

    const {
        companyId,
        applicationId,
        collectionName = 'applications',
        employerIndex,
        employerName,
        employerEmail,
        applicantName,
        employmentStartDate,
        employmentEndDate,
        deliveryMethod = 'email'
    } = request.data || {};

    // Validate required fields
    if (!companyId || !applicationId || employerIndex === undefined || !applicantName) {
        throw new HttpsError('invalid-argument', 'Missing required fields.');
    }

    if (deliveryMethod === 'email' && !employerEmail) {
        throw new HttpsError('invalid-argument', 'Employer email is required for email delivery.');
    }

    // PEV-SEC-2 FIX: Whitelist collectionName to prevent path injection attacks.
    const ALLOWED_COLLECTIONS = ['applications', 'leads'];
    if (!ALLOWED_COLLECTIONS.includes(collectionName)) {
        throw new HttpsError('invalid-argument', `Invalid collection: ${collectionName}`);
    }

    // PEV-VAL-2 FIX: Validate employer email format server-side using RFC 5322 compatible check.
    if (deliveryMethod === 'email' && employerEmail && !isValidEmail(employerEmail)) {
        throw new HttpsError('invalid-argument', 'Invalid employer email address format.');
    }
    // Copies go with the email; a request delivered by hand copies no one.
    const ccEmails = deliveryMethod === 'email' ? parseCcEmails(request.data?.ccEmails, employerEmail) : [];

    // PEV-VAL-3 FIX: Validate employerIndex is a non-negative integer.
    const empIndex = Number(employerIndex);
    if (!Number.isInteger(empIndex) || empIndex < 0) {
        throw new HttpsError('invalid-argument', 'employerIndex must be a non-negative integer.');
    }

    // PEV-SEC-1 FIX: Verify the caller actually belongs to the specified company.
    const checkedCompany = await assertCompanyAccessForRequest(request, companyId, 'PEV/sendVerificationRequest');

    try {
        // Get company name: the company the access check read; a super admin's
        // check may hand back none.
        const companyDoc = checkedCompany || await db.collection('companies').doc(companyId).get();
        if (!companyDoc.exists) throw new HttpsError('not-found', 'Company not found.');
        const companyData = companyDoc.data();
        const companyName = companyData.companyName || companyData.name || 'Prospective Employer';

        /**
         * Which employer this request is for, as an identity rather than a position.
         *
         * Resolved server-side against the application itself: the client may pass
         * an `employerId` it already knows, and the server still has to find the
         * row. A row with no id yet is stamped now — because a request issued
         * against a row that cannot be found again is a result with nowhere safe to
         * go.
         *
         * ## Why a transaction, and not a read followed by an update
         *
         * `withEmployerIds` mints an id for every row that lacks one and the write
         * is the whole array, so two recruiters sending requests for two different
         * employers on the same unstamped application at the same time each mint a
         * *different* set of ids and each write all of them. The second write wins,
         * and the first request is left recording an `employerId` that is no longer
         * on the document — which `recordVerificationResponse` then cannot resolve,
         * so the answer that comes back has nowhere to go. Exactly the orphaning the
         * identity was introduced to prevent, arriving by a different door.
         *
         * Reading and stamping inside one transaction makes the loser retry against
         * the winner's array, find the ids already there, and stamp nothing.
         *
         * The application document is where employers live; a `leads` record uses
         * the same shape and the same allowlisted collection names.
         */
        const appRef = db.collection('companies').doc(companyId)
            .collection(collectionName).doc(applicationId);
        const { target, employerId, employers: stamped, application } = await db.runTransaction(async (tx) => {
            const appSnap = await tx.get(appRef);
            if (!appSnap.exists) throw new HttpsError('not-found', 'Application not found.');
            const stored = Array.isArray(appSnap.data()?.employers) ? appSnap.data().employers : [];
            const { employers: withIds, changed } = withEmployerIds(stored);

            const found = resolveEmployerTarget(withIds, {
                employerId: request.data?.employerId,
                employerIndex: empIndex,
                // The name the caller is sending the request about, so the legacy
                // index route has something to check against. `employerName` may be
                // absent from the payload, in which case the stored row's own name is
                // what the request records.
                employerName: employerName || employerNameOf(withIds[empIndex]),
            });
            // Refused before anything is written: an id stamped for a request that
            // cannot be issued is a change nobody asked for.
            if (!found) {
                throw new HttpsError(
                    'not-found',
                    'That employer is no longer on this application. Refresh and try again.',
                );
            }
            if (changed) tx.update(appRef, { employers: withIds });
            return {
                target: found,
                employerId: withIds[found.index].employerId,
                employers: withIds,
                application: appSnap.data() || {},
            };
        });

        // Generate unique token
        const token = randomId();
        const now = admin.firestore.Timestamp.now();
        const expiresAt = admin.firestore.Timestamp.fromMillis(now.toMillis() + (30 * 24 * 60 * 60 * 1000)); // 30 days
        // As the employer reads it, in the email and the request PDF: MM/DD/YYYY, the UTC day.
        const deadlineDate = formatUsDate(expiresAt);

        // Determine base URL
        const baseUrl = companyData.appUrl || 'https://app.safehaul.io';

        // The request document: the applicant's signed release, for the email and the record.
        const row = stamped[target.index] || {};
        const resolvedEmployerName = employerName || employerNameOf(row) || 'Former Employer';
        const requestId = randomId();
        const employerRelease = await employerReleaseOf(appRef, application, resolvedEmployerName);
        const requestPdf = await storeRequestPdf({
            path: requestPdfPath({
                companyId, collectionName, applicationId, employerName: resolvedEmployerName, requestId,
            }),
            company: companyData,
            application,
            employer: {
                name: resolvedEmployerName,
                email: employerEmail || row.companyEmail || null,
                address: row.address,
                city: row.city,
                state: row.state,
                phone: row.phone,
                position: row.position,
                startDate: employmentStartDate || row.startDate,
                endDate: employmentEndDate || row.endDate,
            },
            applicantName,
            deadlineDate,
            sentAt: now.toMillis(),
            emailed: deliveryMethod === 'email',
            employerRelease,
        });
        // Create verification request document
        const verificationData = {
            token,
            // The request's name in records the team reads; the token never is.
            requestId,
            companyId,
            applicationId,
            collectionName,
            employerIndex: target.index,
            // The identity the write-back resolves by. `employerIndex` above stays
            // for the audit record and for nothing else.
            employerId,
            employerName: resolvedEmployerName,
            employerEmail: employerEmail || null,
            ccEmails,
            // The document reminders attach again; null when it could not be made.
            requestPdfPath: requestPdf?.path || null,
            requestRelease: requestPdf?.release || null,
            applicantName,
            employmentStartDate: employmentStartDate || 'N/A',
            employmentEndDate: employmentEndDate || 'N/A',
            companyName,
            deliveryMethod,
            status: 'sent',
            createdAt: now,
            expiresAt,
            openedAt: null,
            completedAt: null,
            reminderCount: 0,
            lastReminderAt: null,
            createdBy: request.auth.uid,
            // The attempt log (./attemptLog.js). A request handed over by fax or
            // by hand is issued now; an emailed one is logged once the email goes.
            attempts: deliveryMethod === 'email'
                ? []
                : [attemptEntry('sent', { at: now, by: request.auth.uid, method: deliveryMethod })],
        };

        // Store in verification_requests collection (global, indexed by token)
        const verificationRef = db.collection('verification_requests').doc(token);
        await verificationRef.set(verificationData);

        // Send email if delivery method is email
        let emailResult = { success: true, message: 'Manual delivery - no email sent.' };
        if (deliveryMethod === 'email' && employerEmail) {
            const emailHTML = buildVerificationEmailHTML({
                applicantName,
                employerName: employerName || 'Former Employer',
                companyName,
                employmentDates: `${formatUsDate(employmentStartDate) || 'N/A'} to ${formatUsDate(employmentEndDate) || 'N/A'}`,
                token,
                baseUrl,
                deadlineDate,
                requestRelease: requestPdf?.release || null,
            });

            const subject = `Previous Employment Verification Request – ${applicantName}`;
            try {
                emailResult = await sendDynamicEmail(companyId, employerEmail, subject, emailHTML, {
                    ...(ccEmails.length > 0 ? { cc: ccEmails } : {}),
                    ...(requestPdf ? { attachments: [requestPdf.attachment] } : {}),
                });
            } catch (sendError) {
                // Nothing was attempted, so nothing may be reminded or marked "no
                // response" later: `send_failed` is outside the live statuses.
                // The code only: a mail server's reply can name the employer's address. The reason is recorded below.
                logger.error('[PEV] The request email did not go out; the request is marked not sent.', {
                    code: sendError?.code || sendError?.responseCode || 'error',
                });
                const failed = attemptEntry('send_failed', { ok: false, by: request.auth.uid, error: sendError });
                await verificationRef.update(withAttempt({
                    status: 'send_failed',
                    sendFailedAt: admin.firestore.FieldValue.serverTimestamp(),
                    sendError: String(sendError?.message || sendError).slice(0, 300),
                }, failed));
                await mirrorAttempt(verificationData, failed);
                return { success: false, error: 'the email to the employer could not be sent' };
            }
            // The email went out: a failed log write is tried once more, never by
            // sending again (a caller retry would email the employer twice).
            const sent = attemptEntry('sent', { by: request.auth.uid, method: 'email' });
            if (!(await recordAttempt(verificationRef, sent))) await recordAttempt(verificationRef, sent);
        }

        // The employer's earlier live requests stop here: they would keep
        // reminding, and their day-30 mark would overwrite this row.
        try {
            const earlier = (await requestsForEmployer({ companyId, collectionName, applicationId }, stamped, target.index))
                .filter((doc) => doc.id !== token);
            await closeRequests(earlier, LIVE_STATUSES, {
                status: 'superseded',
                supersededAt: now,
                supersededBy: requestId,
            });
        } catch (supersedeError) {
            logger.error('[PEV] Earlier requests for this employer could not be closed.', supersedeError);
        }

        // Filed once the request exists and went out, so a failed send leaves no
        // DQ entry for a request that was never made.
        const requestPdfFiled = requestPdf ? await fileRequestInDq(appRef, {
            requestId, path: requestPdf.path, employerName: resolvedEmployerName, applicantName,
        }) : false;

        // No token here: whoever reads the logs could answer as the employer.
        logger.info(`[PEV] Verification request created. Applicant: ${applicantName}, Employer: ${employerName}`);

        return {
            success: true,
            emailResult,
            // PEV-SEC-3: the link goes only to a sender who delivers it by hand
            // or by fax. An emailed request reaches the employer directly, and
            // the bare token is never returned.
            ...(deliveryMethod === 'email' ? {} : { verificationUrl: `${baseUrl}/verify/${token}` }),
            // The stored request document, for the PEV tab and the DQ file; null
            // when it could not be made, which the screen reports.
            requestPdfPath: requestPdf?.path || null,
            // Whether it is in the DQ file too; the screen says when it is not.
            requestPdfFiled,
            // So the caller writing the initial mirror can find the row this
            // request was actually filed against, rather than the index it
            // pressed on. See `PEVTab.writeVerification`.
            employerId,
        };

    } catch (error) {
        // An `HttpsError` raised in here is a decision, not a fault: "that employer
        // is no longer on this application" and "company not found" both carry a
        // sentence the recruiter can act on, and re-wrapping them as `internal`
        // replaced it with "Failed to send verification request". `responses.js`
        // already re-throws this way.
        if (error instanceof HttpsError) throw error;
        logger.error('[PEV] Error sending verification request:', error);
        throw new HttpsError('internal', `Failed to send verification request: ${error.message}`);
    }
});
