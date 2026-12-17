/**
 * CDL auto-fill callable.
 *
 * The callable name `parseCdlWithGroq` is retained deliberately. It names a
 * vendor that is now only the *first* provider the shared router tries, but
 * deployed driver-application clients call it by this name and renaming it
 * would break every browser that has not reloaded. It is a compatibility
 * alias; the routing decision lives in `functions/ai/`.
 *
 * What this file owns: authentication posture, tenant admission, rate
 * limiting, payload validation and the response contract.
 * What it no longer owns: which AI vendor answers, which model is used, and
 * how that vendor's wire format looks. Those moved to the shared AI platform.
 *
 * Privacy: the submitted image is a photograph of a real driver's licence.
 * Nothing derived from its content — not the model's output, not an excerpt,
 * not a provider error body — is ever logged here.
 */

const functions = require("firebase-functions/v1");
const { db } = require("./firebaseAdmin");
const { checkRateLimit } = require("./shared/rateLimiter");
const { assertCompanyAcceptingIntake } = require("./shared/companyTenant");
const { extractCdlFields, CDL_JSON_SCHEMA, normalizeFields } = require("./ai/tasks/cdlExtraction");
const { extractJsonObject } = require("./ai/validation/schema");
const { failureKind } = require("./ai/router/errors");
const { observedLegacyIp } = require("./shared/clientIp");

/**
 * Server-side ceiling on the submitted image.
 *
 * The browser already refuses anything over 8 MB before upload, so this
 * rejects nothing a well-behaved client would send; it exists because the
 * callable is reachable by unauthenticated guests and the server should not
 * depend on the client's limit. Base64 inflates by about 4/3, so 12 MB of
 * characters is roughly a 9 MB image.
 */
const MAX_IMAGE_CHARS = 12 * 1024 * 1024;

/**
 * The image formats every vision provider in the registry accepts.
 *
 * This callable used to admit any `data:image/*`, which let an unauthenticated
 * guest hand a vendor an SVG, TIFF or AVIF payload. Two reasons that matters
 * beyond tidiness: `image/svg+xml` is a markup format, not a raster one, and
 * forwarding attacker-controlled markup to a third party is not something an
 * OCR path should do; and the exotic raster formats are simply rejected by the
 * vendors, so they spend a request and a rate-limit slot to fail.
 *
 * The E-Doc callable has always had this allowlist. The two paths take the same
 * kind of input from less-trusted callers, so they now agree.
 */
const IMAGE_DATA_URL_PREFIX = /^data:image\/(png|jpeg|jpg|webp);base64,/;

/**
 * How long this function may run, in seconds.
 *
 * Named rather than inlined because the AI task's `totalDeadlineMs` has to stay
 * *below* it, and that relationship was broken while both numbers were literals
 * sitting in different files: the router used its 120s default inside a
 * function that dies at 60. `cdlParser.test.js` asserts the two against each
 * other so they cannot drift apart again.
 */
const FUNCTION_TIMEOUT_SECONDS = 60;

/**
 * Maps a shared-platform failure onto an HttpsError and the sentence the driver
 * reads. The wizard shows the message as it is, so the wording is the product.
 */
function toHttpsError(error) {
    const category = error?.category;
    switch (category) {
        case "not_configured":
        case "capability_unavailable":
            return new functions.https.HttpsError(
                "failed-precondition",
                "AI auto-fill is not configured on the server.",
            );
        // Deliberately *not* the string above, even though both are a
        // `failed-precondition`. `useCdlAutoFill` shows this message verbatim to
        // the driver, and "not configured on the server" is both wrong and
        // useless to them when the real fault is that the runtime cannot read a
        // credential that exists. They need to know the photo was fine and what
        // to do next; the operator learns the actual cause from the category in
        // telemetry and from AI Integrations.
        case "credential_error":
            return new functions.https.HttpsError(
                "failed-precondition",
                "AI auto-fill is temporarily unavailable. Please enter your licence details manually.",
                { category },
            );
        case "timeout":
        case "network":
        case "deadline_exceeded":
            return new functions.https.HttpsError("unavailable", "Could not reach AI service. Please retry.");
        case "malformed_response":
        case "schema_validation_failed":
            return new functions.https.HttpsError("internal", "AI returned unreadable data. Please retry.");
        default:
            // Every provider was tried and failed, or every one able to read a
            // photo is resting after recent failures. That is the services, not
            // the photo: "retry with a clearer photo" sent drivers to retake a
            // licence photo that was fine. A photo too unclear to read comes back
            // as a blank read, which has its own message below.
            switch (failureKind(error)) {
                case "unreadable":
                    return new functions.https.HttpsError("internal", "AI returned unreadable data. Please retry.");
                case "unavailable":
                    return new functions.https.HttpsError(
                        "unavailable",
                        "AI auto-fill is temporarily unavailable. Please try again in a few minutes, or enter your licence details manually.",
                    );
                default:
                    return new functions.https.HttpsError(
                        "internal",
                        "AI auto-fill did not work this time. Please try again, or enter your licence details manually.",
                    );
            }
    }
}

exports.parseCdlWithGroq = functions
    .runWith({ memory: "512MB", timeoutSeconds: FUNCTION_TIMEOUT_SECONDS })
    .https.onCall(async (data, context) => {
        const { companyId, imageDataUrl, storagePath } = data || {};

        if (!companyId || typeof companyId !== "string") {
            throw new functions.https.HttpsError("invalid-argument", "companyId is required.");
        }
        if (!imageDataUrl || typeof imageDataUrl !== "string" || !IMAGE_DATA_URL_PREFIX.test(imageDataUrl)) {
            throw new functions.https.HttpsError(
                "invalid-argument",
                "imageDataUrl must be a base64 PNG, JPEG or WebP data URL.",
            );
        }
        if (imageDataUrl.length > MAX_IMAGE_CHARS) {
            throw new functions.https.HttpsError("invalid-argument", "Image is too large. Please upload a smaller photo.");
        }

        await assertCompanyAcceptingIntake(db, companyId);

        const clientIp = observedLegacyIp(context.rawRequest, "cdl_ocr") || "unknown_guest";
        const isAllowed = await checkRateLimit(`cdl_ocr_${clientIp}`, 6, 60, "closed");
        if (!isAllowed) {
            throw new functions.https.HttpsError(
                "resource-exhausted",
                "Too many auto-fill attempts. Please wait a minute and try again."
            );
        }

        let result;
        try {
            result = await extractCdlFields({ imageDataUrl });
        } catch (error) {
            // Category and provider id only. A provider's error body can quote
            // the submitted licence back at us, so it never reaches a log.
            console.error(
                `[parseCdlWithGroq] AI task failed category=${error?.category || "internal"} provider=${error?.providerId || "none"}`,
            );
            throw toHttpsError(error);
        }

        const normalized = result.fields;
        if (!normalized.firstName && !normalized.lastName && !normalized.cdlNumber) {
            throw new functions.https.HttpsError(
                "failed-precondition",
                "Could not read enough CDL data. Please upload a clearer, straight-on photo."
            );
        }

        return {
            success: true,
            fields: normalized,
            // Still the model that actually produced the answer — it is simply
            // no longer guaranteed to be a Groq one.
            sourceModel: result.model,
            provider: result.providerId,
            storagePath: storagePath || null,
            schema: CDL_JSON_SCHEMA,
        };
    });

exports.__private = {
    normalizeOutput: normalizeFields,
    extractJsonObject,
    MAX_IMAGE_CHARS,
    IMAGE_DATA_URL_PREFIX,
    FUNCTION_TIMEOUT_SECONDS,
    toHttpsError,
};
