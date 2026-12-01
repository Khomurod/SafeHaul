/**
 * The drawn covers for articles about SafeHaul itself.
 *
 * The `safehaul-education` theme explains one capability at a time from
 * `../../ai/knowledge/safehaulCapabilities.js`. Its cover is a drawing of the
 * app screen that capability lives on, not a stock photo: drawn like the
 * landing page's product screens, with made-up people, rendered once by
 * `scripts/news-covers/render.mjs` into `./covers/`. A SafeHaul-owned asset, so
 * there is no licence to check and nobody real in the picture. `overview`, the
 * Applications list, covers an article about SafeHaul with no single capability.
 *
 * The blog function serves them at `/news/covers/<id>.png`
 * (`../publicApi.js`), not the public site's `web/`: functions deploy at the
 * merge, while `web/` reaches safehaul.io only when a release is promoted, so a
 * stored address under `web/` would show a broken image on the live news page
 * until then. Both public sites send `/news/**` to the function.
 *
 * Every record has the shape of `FALLBACK_IMAGE` in `./imageProviders.js`, plus
 * the image's size, so it passes `isLicenceComplete` wherever an image record
 * does. The alt text describes the drawing, not an article.
 * `test/unit/blogProductCovers.test.js` holds the map to the capability list
 * and to the files.
 */

const fs = require('fs');
const path = require('path');

const OVERVIEW = 'overview';
const WIDTH = 1600;
const HEIGHT = 1000;
const COVER_DIR = path.join(__dirname, 'covers');

/**
 * Each drawing, by capability id: where it is served and what it shows. The
 * address is written out whole, file name included, because the functions
 * deploy redeploys the code that names a changed file in a string
 * (`scripts/deploy-functions-resolve.mjs`): a redrawn cover then ships with the
 * function that serves it.
 */
const COVERS = Object.freeze({
    [OVERVIEW]: {
        imageUrl: '/news/covers/overview.png',
        altText: 'Drawing of the SafeHaul Applications list: drivers with a status such as New, In Process or Hired, their freight type and state, the day they applied and who is assigned.',
    },
    'applicant-tracking': {
        imageUrl: '/news/covers/applicant-tracking.png',
        altText: 'Drawing of one driver\'s application in SafeHaul: the status and assignee, the Call, Log call and Email buttons, the record\'s sections and the contact details.',
    },
    'offline-application': {
        imageUrl: '/news/covers/offline-application.png',
        altText: 'Drawing of a phone with no signal on SafeHaul\'s driver application: the application is saved on the device as Not sent yet, under a You\'re offline notice.',
    },
    'document-management': {
        imageUrl: '/news/covers/document-management.png',
        altText: 'Drawing of a driver\'s DQ file in SafeHaul: each document shown as In file, Expiring soon or Missing, with an Upload link beside the missing one.',
    },
    'edoc-signing': {
        imageUrl: '/news/covers/edoc-signing.png',
        altText: 'Drawing of SafeHaul\'s signing page in a browser: a driver\'s signature and the date on an employment agreement, beside a Finish & Submit button.',
    },
    'ai-field-assistant': {
        imageUrl: '/news/covers/ai-field-assistant.png',
        altText: 'Drawing of SafeHaul\'s document editor: suggested signature, date and name fields on a form, two accepted and one pending in the AI Field Assistant panel.',
    },
    'cdl-autofill': {
        imageUrl: '/news/covers/cdl-autofill.png',
        altText: 'Drawing of a phone on SafeHaul\'s driver application: the name and date of birth filled in from a photo of the CDL, with a notice asking the driver to review them.',
    },
    'employment-verification': {
        imageUrl: '/news/covers/employment-verification.png',
        altText: 'Drawing of the Previous Employment tab in SafeHaul: three previous employers, one Completed, one Sent and one No Response (Good Faith Documented).',
    },
    'bulk-messaging': {
        imageUrl: '/news/covers/bulk-messaging.png',
        altText: 'Drawing of SafeHaul\'s Campaigns page: a text message to a list of leads still sending and an email to another list completed, each with its progress.',
    },
    'lead-intake': {
        imageUrl: '/news/covers/lead-intake.png',
        altText: 'Drawing of SafeHaul\'s Leads list, with Import leads and Add lead buttons and leads marked New, Contact Attempt 1, In Process or Interested.',
    },
    'analytics': {
        imageUrl: '/news/covers/analytics.png',
        altText: 'Drawing of the SafeHaul dashboard: the counts of applications, company leads, leads assigned to the user and hired drivers.',
    },
    'multi-tenant': {
        imageUrl: '/news/covers/multi-tenant.png',
        altText: 'Drawing of SafeHaul\'s Choose Company dialog: one person on the teams of three companies, with a role in each.',
    },
    'audit-logging': {
        imageUrl: '/news/covers/audit-logging.png',
        altText: 'Drawing of a driver\'s Activity tab in SafeHaul: a status change, a logged call and a note, each dated and signed by the team member who made it.',
    },
    'dq-expiry-monitoring': {
        imageUrl: '/news/covers/dq-expiry-monitoring.png',
        altText: 'Drawing of SafeHaul\'s in-app notifications open over the dashboard, led by a DQ document expires soon notice about a hired driver\'s medical card.',
    },
});

function coverRecord({ imageUrl, altText }) {
    return Object.freeze({
        provider: 'safehaul-local',
        sourceUrl: 'https://safehaul.io/news',
        imageUrl,
        creator: 'SafeHaul',
        licenceName: 'SafeHaul owned asset',
        licenceUrl: 'https://safehaul.io/news',
        attributionText: 'Illustration by SafeHaul',
        altText,
        width: WIDTH,
        height: HEIGHT,
        hosted: true,
    });
}

/** Capability id (and `overview`) → image record. */
const PRODUCT_COVERS = Object.freeze(Object.fromEntries(
    Object.entries(COVERS).map(([id, cover]) => [id, coverRecord(cover)]),
));

const isCoverId = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PRODUCT_COVERS, id);

/**
 * The cover for an article about one capability; the `overview` cover for an
 * id with no drawing of its own, so a SafeHaul article never goes without one.
 *
 * @param {string} featureId a capability id from safehaulCapabilities.js
 * @returns {object} an image record in the shape of FALLBACK_IMAGE
 */
function productCoverFor(featureId) {
    return isCoverId(featureId) ? PRODUCT_COVERS[featureId] : PRODUCT_COVERS[OVERVIEW];
}

/** Each cover's bytes, read from the bundled file once per instance. */
const loaded = new Map();

/**
 * The PNG for one cover id, or null for any other value: only a key of
 * PRODUCT_COVERS, compared exactly, ever names a file.
 *
 * @param {string} id
 * @returns {Buffer|null}
 */
function productCoverBytes(id) {
    if (!isCoverId(id)) return null;
    if (!loaded.has(id)) {
        loaded.set(id, fs.readFileSync(path.join(COVER_DIR, path.basename(PRODUCT_COVERS[id].imageUrl))));
    }
    return loaded.get(id);
}

module.exports = {
    OVERVIEW,
    PRODUCT_COVERS,
    productCoverFor,
    productCoverBytes,
};
