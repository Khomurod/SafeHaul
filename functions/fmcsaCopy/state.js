/** What is known of the copy: `system_jobs/fmcsaCopy`, written by `./refresh.js` alone. */

const { db } = require('../firebaseAdmin');
const { LAYOUT } = require('./files');

const stateRef = () => db.collection('system_jobs').doc('fmcsaCopy');

/** The copy this code can read, of what is stored: `{ place, loadedAt, carriers }`, or null. */
const usableCopy = (stored) => (stored?.current?.layout === LAYOUT ? stored.current : null);

/** The copy in use now, or null before the first one. */
async function copyInUse() {
    const snapshot = await stateRef().get();
    return usableCopy(snapshot.exists ? snapshot.data() : null);
}

module.exports = { copyInUse, stateRef, usableCopy };
