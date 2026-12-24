/**
 * findFmcsaCarriers: past employers looked up in our own copy of FMCSA's census,
 * for the request dialog of Previous Employment. It never asks FMCSA itself, so
 * it answers at once also while FMCSA refuses.
 *
 * The company's team or a Super Admin may ask. The census is public: the check
 * keeps strangers from running lookups at our cost, not a secret.
 *
 * `{ companyId, employers: [{ dot, name, state }] }`, `state` as FMCSA writes it
 * ("TX"), answers `{ loadedAt, carriers }`: when the copy was made, and for each
 * employer, in the order asked, its rows as FMCSA's own answer has them. By the
 * USDOT number first, by name when the copy has no carrier of that number. An
 * empty list says only that the copy has none, or could not be read: the screen
 * then asks FMCSA.
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { assertCompanyAccessForRequest } = require('../shared/companyAccess');
const { carrierByDot, carriersByName } = require('./lookup');
const { copyInUse } = require('./state');

/** As many as one driver's record lists, and more: the screen sends the rest one by one. */
const MOST_EMPLOYERS = 25;
const LONGEST_NAME = 200;

const textOf = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, LONGEST_NAME) : '');

function companyIdOf(value) {
    if (typeof value !== 'string' || !value.trim() || value.length > 100 || value.includes('/')) {
        throw new HttpsError('invalid-argument', 'companyId is required.');
    }
    return value.trim();
}

function employersOf(value) {
    if (!Array.isArray(value) || value.length === 0 || value.length > MOST_EMPLOYERS) {
        throw new HttpsError('invalid-argument', `Between 1 and ${MOST_EMPLOYERS} employers are required.`);
    }
    return value.map((employer) => ({
        dot: textOf(employer?.dot), name: textOf(employer?.name), state: textOf(employer?.state),
    }));
}

/** One employer's carriers. A file of the copy that cannot be read costs the others nothing. */
async function find(place, { dot, name, state }) {
    try {
        const carrier = await carrierByDot(place, dot);
        return carrier ? [carrier] : await carriersByName(place, { name, state });
    } catch (error) {
        console.error(`[fmcsaCopy] lookup failed code=${error?.code || error?.name || 'unknown'}`);
        return [];
    }
}

exports.findFmcsaCarriers = onCall({ cors: true, memory: '512MiB', timeoutSeconds: 30 }, async (request) => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Login required.');
    const companyId = companyIdOf(request.data?.companyId);
    const employers = employersOf(request.data?.employers);
    const [, copy] = await Promise.all([
        assertCompanyAccessForRequest(request, companyId, 'findFmcsaCarriers'),
        copyInUse(),
    ]);
    if (!copy) return { loadedAt: null, carriers: employers.map(() => []) };
    return {
        loadedAt: copy.loadedAt,
        carriers: await Promise.all(employers.map((employer) => find(copy.place, employer))),
    };
});
