/**
 * Which SafeHaul capability an article about SafeHaul explains, and from what
 * angle.
 *
 * The capability is the one covered least recently, by the `featureId` the
 * articles store (`store.featureCoverage`), among those the knowledge package
 * lets the blog write about (available or partial). One never covered comes
 * first, in the package's order. None is covered twice within 30 days: when
 * even the least recently covered was covered that recently, the theme has
 * nothing to write and passes the day on, as a theme with no fresh sources
 * does. It replaced a rotation by the date, which knew nothing of what was
 * published and could repeat a capability one turn later.
 *
 * The author is given the capability and an angle on it, never a headline to
 * fill in: a topic worded as a title ("…: what it does and where it stops") came
 * back as the title, with only its wording varied. The angles rotate with the
 * number of earlier articles on the capability, so it comes round a different
 * way each time.
 */

/** No capability is explained twice within this many days. */
const FEATURE_REPEAT_DAYS = 30;

const DAY_MS = 86400000;

/**
 * Ways into a capability, by the people who use it. Each says where to start
 * and keeps the package's rule: what it does, and plainly what it does not.
 */
const ANGLES = Object.freeze([
    (who) => `Start from a problem ${who} have without it: what goes wrong or takes too long, then what SafeHaul does about it and where it stops.`,
    (who) => `Follow the work ${who} do with it in a normal week: what it takes off their desk, and what still needs a person.`,
    (who) => `Help a carrier judge whether it fits their process: what it does, what it does not do, and what to have in place first.`,
    (who) => `Name a costly mistake or delay ${who} can make in this work, and how it helps avoid it, with its limits stated plainly.`,
]);

/** Days from one `YYYY-MM-DD` date to another, both as calendar days. */
function daysBetween(from, to) {
    return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);
}

function readableList(words) {
    const list = (Array.isArray(words) ? words : []).filter(Boolean);
    if (list.length <= 1) return list[0] || 'carriers';
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/**
 * The capability the next article about SafeHaul explains.
 *
 * @param {object} params
 * @param {object[]} params.features the writable capabilities, in the
 *   package's order (`availableFeatures()`)
 * @param {Array<{ featureId: string, publicationDate: string }>} params.coverage
 *   the articles that explained one, newest first
 * @param {string} params.publicationDate the day being written for
 * @returns {{ feature: object, timesCovered: number, lastCovered: string|null }
 *   | { feature: null, reason: string }}
 */
function chooseFeature({ features = [], coverage = [], publicationDate }) {
    const last = new Map();
    const times = new Map();
    for (const entry of Array.isArray(coverage) ? coverage : []) {
        if (typeof entry?.featureId !== 'string' || typeof entry.publicationDate !== 'string') continue;
        if (!last.has(entry.featureId)) last.set(entry.featureId, entry.publicationDate);
        times.set(entry.featureId, (times.get(entry.featureId) || 0) + 1);
    }

    const ranked = (Array.isArray(features) ? features : [])
        .map((feature, order) => ({ feature, order, lastCovered: last.get(feature.id) || null }))
        .sort((a, b) => {
            if (a.lastCovered === b.lastCovered) return a.order - b.order;
            if (a.lastCovered === null) return -1;
            if (b.lastCovered === null) return 1;
            return a.lastCovered < b.lastCovered ? -1 : 1;
        });

    const pick = ranked[0];
    if (!pick) return { feature: null, reason: 'no capability may be written about' };
    if (pick.lastCovered && daysBetween(pick.lastCovered, publicationDate) < FEATURE_REPEAT_DAYS) {
        return { feature: null, reason: `every capability was covered in the last ${FEATURE_REPEAT_DAYS} days` };
    }
    return { feature: pick.feature, timesCovered: times.get(pick.feature.id) || 0, lastCovered: pick.lastCovered };
}

/**
 * The topic an article about a capability is given: the capability, named as
 * the subject and never as a headline, and an angle on it.
 *
 * @param {object} feature a capability from the package
 * @param {number} timesCovered earlier articles that explained it
 * @returns {{ title: string, angle: string }}
 */
function capabilityTopic(feature, timesCovered = 0) {
    const who = readableList(feature.intendedUsers);
    const angle = ANGLES[(Number.isInteger(timesCovered) && timesCovered > 0 ? timesCovered : 0) % ANGLES.length](who);
    return {
        title: `The SafeHaul capability "${feature.name}"`,
        angle: `${angle} Describe only what the approved capability package says it does, and state its limitations plainly.`,
    };
}

module.exports = {
    FEATURE_REPEAT_DAYS,
    ANGLES,
    chooseFeature,
    capabilityTopic,
};
