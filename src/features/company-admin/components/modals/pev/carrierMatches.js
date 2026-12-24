/**
 * What FMCSA has for the employers on one Previous Employment tab, looked up when
 * the tab opens, so the request dialog can show its carrier at once.
 *
 * SafeHaul's own copy of the census is asked first: it answers at once, also while
 * FMCSA refuses. FMCSA itself is asked for the employers the copy does not have, a
 * USDOT number it lacks among them, or when the copy gives no answer. About the
 * copy's own carriers it is asked too, in the background: for their rows of today
 * (`refreshCopied`) and, when none is surely the employer, for others the copy's
 * search cannot find (`more`).
 *
 * One store lives as long as its tab. It holds answers only: a lookup that failed
 * is not kept, so opening the dialog, or Try again, asks anew. Two askers for the
 * same employer share one lookup.
 */
import {
    FMCSA_SELECT_PEV,
    MAX_DOTS_PER_LOOKUP,
    fetchFmcsaCarrierCandidatesForPev,
    fetchFmcsaCarriersByDot,
    isCarrierNamed,
    normalizeEmployerStateToFmcsaPhyState,
} from '@shared/services/fmcsaEmployerSocrata';
import { fmcsaRegionOutsideUs } from '@shared/utils/northAmericanRegions';
import { MAX_EMPLOYERS_PER_REQUEST, carriersFromCopy } from './carriersFromCopy';

const MIN_NAME_LENGTH = 2;

/** A USDOT number without its leading zeros, or '' when it is not one. */
export function usableDot(value) {
    const digits = String(value ?? '').trim().replace(/^0+(?=\d)/, '');
    return /^\d{1,9}$/.test(digits) ? digits : '';
}

/** The name an employer row goes by; legacy rows hold it under `name`. */
export function employerDisplayName(employer) {
    return String(employer?.companyName || employer?.name || '').trim();
}

/**
 * What an employer is looked up by: its USDOT number first, its name and state
 * only when FMCSA has no carrier with that number.
 * @returns {{ name: string, state: string, dot: string }}
 */
export function carrierQueryFor(employer) {
    return {
        name: employerDisplayName(employer),
        state: String(employer?.state ?? '').trim(),
        dot: usableDot(employer?.dotNumber),
    };
}

/** False for an employer with neither a USDOT number nor a name to search by. */
export const canLookUp = (query) => Boolean(query.dot) || query.name.length >= MIN_NAME_LENGTH;

const keyOf = ({ name, state, dot }) => JSON.stringify([dot, name.toUpperCase(), state.toUpperCase()]);

const hasDot = (row, dot) => usableDot(row?.dot_number) === dot;

/** Whether the row has the employer's name and, when the employer's state is known, its state. */
function hasNameAndState(row, { name, state }) {
    const code = normalizeEmployerStateToFmcsaPhyState(state);
    const country = fmcsaRegionOutsideUs(state)?.country; // "NL" is in Canada and in Mexico
    return isCarrierNamed(row, name) && (!code || row.phy_state === code) && (!country || row.phy_country === country);
}

const byDots = (dots, appToken) => fetchFmcsaCarriersByDot(dots, { appToken, select: FMCSA_SELECT_PEV, persistent: true });

/** @param {string} [companyId] whose team is asking; the copy is not asked without it */
export function createCarrierMatches(companyId) {
    const answers = new Map();
    const running = new Map();
    /** Employer to what the copy has for it, once asked. */
    const copied = new Map();
    /** Employer to the search for carriers beyond the copy's. */
    const adding = new Map();
    /** USDOT number to its rows, for the numbers asked for together. */
    const together = new Map();
    /** USDOT numbers of the copy's rows whose rows of today are being asked for. */
    const refreshing = new Set();
    /** Settled once the tab has read the copy and sent its request for the numbers left. */
    let started = Promise.resolve();

    /**
     * Asks for these USDOT numbers in one request, which a dialog opened meanwhile
     * waits for instead of sending its own. A failure is not kept.
     */
    async function askTogether(dots, appToken) {
        const batch = byDots(dots, appToken);
        for (const dot of dots) {
            const own = batch.then((rows) => rows.filter((row) => hasDot(row, dot)));
            own.catch(() => {}); // reported once, through `batch`
            together.set(dot, own);
        }
        try {
            await batch;
        } catch (error) {
            for (const dot of dots) together.delete(dot);
            throw error;
        }
    }

    /**
     * The copy's rows for each of these employers, asked for in one request, which
     * a dialog opened meanwhile waits for. It never fails: without an answer there
     * are no rows. It is asked again only once FMCSA has failed too (`askFmcsa`).
     */
    function inCopy(queries) {
        const asked = new Map(queries.map((query) => [keyOf(query), query]).filter(([key]) => !copied.has(key)));
        if (companyId && asked.size > 0) {
            const answer = carriersFromCopy(companyId, [...asked.values()]).catch((error) => {
                console.warn('[carrierMatches] our copy of the census did not answer', error);
                return [];
            });
            [...asked.keys()].forEach((key, index) => copied.set(key, answer.then((found) => found[index] ?? [])));
        }
        return Promise.all(queries.map((query) => copied.get(keyOf(query)) ?? []));
    }

    /** Whether the copy's rows will do without FMCSA: not when they lack the employer's own USDOT number. */
    const answersFor = (kept, { dot }) => kept.length > 0 && (!dot || kept.some((row) => hasDot(row, dot)));

    async function ask(query, appToken) {
        const [kept] = await inCopy([query]);
        if (answersFor(kept, query)) return kept;
        await started;
        return askFmcsa(query, appToken);
    }

    /**
     * FMCSA's rows, by USDOT number and then by name; the copy's of a like name when
     * FMCSA has none. A failure carries those as `error.rows`, to show beside it.
     */
    async function askFmcsa(query, appToken) {
        const { name, state, dot } = query;
        const kept = (await copied.get(keyOf(query))) ?? [];
        try {
            const rows = dot ? await (together.get(dot) ?? byDots([dot], appToken)) : [];
            if (rows.length > 0) return rows;
            const named = name.length < MIN_NAME_LENGTH ? []
                : await fetchFmcsaCarrierCandidatesForPev(name, { appToken, employerState: state });
            return named.length > 0 ? named : kept;
        } catch (error) {
            if (kept.length === 0) copied.delete(keyOf(query));
            throw Object.assign(new Error(error.message, { cause: error }), { rows: kept });
        }
    }

    /** The kept rows, or null when this employer has not been answered for yet. */
    const known = (query) => answers.get(keyOf(query)) ?? null;

    /** One lookup at a time for one employer; its answer is kept. */
    async function once(query, lookUp) {
        const key = keyOf(query);
        if (answers.has(key)) return answers.get(key);
        if (!running.has(key)) {
            running.set(key, lookUp()
                .then((rows) => { answers.set(key, rows); return rows; })
                .finally(() => { running.delete(key); }));
        }
        return running.get(key);
    }

    /** The rows for one employer: kept, already being asked for, or asked for now. */
    const find = (query, appToken) => once(query, () => ask(query, appToken));

    /**
     * The carriers FMCSA finds by name beyond the copy's, to list below them: the copy
     * finds only names that begin as the employer's does, FMCSA also "J B HUNT
     * TRANSPORT" for "Hunt Transport". None when the copy had a carrier of exactly that
     * name in the employer's state, and none when FMCSA does not answer.
     */
    async function more(query, appToken) {
        const key = keyOf(query);
        const kept = (await copied.get(key)) ?? [];
        if (query.dot || kept.length === 0 || kept.some((row) => hasNameAndState(row, query))) return [];
        if (!adding.has(key)) {
            const listed = new Set(kept.map((row) => usableDot(row.dot_number)));
            adding.set(key, askFmcsa(query, appToken).then(
                (found) => {
                    const extra = found.filter((row) => !listed.has(usableDot(row.dot_number)));
                    answers.set(key, [...answers.get(key), ...extra]);
                    adding.set(key, []); // from now on they are among the known rows
                    return extra;
                },
                (error) => {
                    console.warn('[carrierMatches] FMCSA did not add to our copy', error);
                    adding.delete(key);
                    return [];
                },
            ));
        }
        return adding.get(key);
    }

    /**
     * Puts FMCSA's rows of now in place of the copy's: an email may have changed
     * since the copy was made. A dialog already open keeps what it shows. True
     * unless FMCSA failed: the copy's rows then stay, with their day.
     */
    async function refreshCopied(appToken) {
        const dots = [...new Set([...answers.values()].flat().filter((row) => row.copied_at).map((row) => usableDot(row.dot_number)))]
            .filter((dot) => !refreshing.has(dot));
        for (let from = 0; from < dots.length; from += MAX_DOTS_PER_LOOKUP) {
            const asked = dots.slice(from, from + MAX_DOTS_PER_LOOKUP);
            asked.forEach((dot) => refreshing.add(dot));
            try {
                const today = await byDots(asked, appToken);
                for (const [key, rows] of answers) {
                    answers.set(key, rows.map((row) => (row.copied_at && today.find((live) => hasDot(live, usableDot(row.dot_number)))) || row));
                }
            } catch (error) {
                console.warn('[carrierMatches] FMCSA did not answer for the rows of our copy', error);
                return false;
            } finally {
                asked.forEach((dot) => refreshing.delete(dot));
            }
        }
        return true;
    }

    /**
     * Looks these employers up ahead of the dialog, in the copy and then, for those
     * it does not have, in FMCSA: the USDOT numbers in one request, then by name,
     * one after another, those it did not find. It stops that at FMCSA's first
     * failure, silently: the dialog asks again and says so if that fails too. The
     * copy's own rows are then brought up to date, whatever became of the others.
     * @param {() => boolean} stillWanted false once the tab is gone
     */
    async function prepare(queries, appToken, stillWanted) {
        const unanswered = queries.filter((query) => canLookUp(query) && !known(query));
        const asked = unanswered.slice(0, MAX_EMPLOYERS_PER_REQUEST);
        let waiting = [];
        let batch;
        started = inCopy(asked).then((kept) => {
            kept.forEach((rows, index) => {
                if (answersFor(rows, asked[index])) answers.set(keyOf(asked[index]), rows);
            });
            if (!stillWanted()) return;
            waiting = unanswered.filter((query) => !known(query));
            const dots = [...new Set(waiting.map(({ dot }) => dot))]
                .filter((dot) => dot && !together.has(dot))
                .slice(0, MAX_DOTS_PER_LOOKUP);
            if (dots.length > 0) batch = askTogether(dots, appToken);
        });
        await started;
        try {
            await batch;
            const found = new Set();
            for (const query of waiting) {
                if (query.dot && (await together.get(query.dot))?.length > 0) found.add(query);
            }
            // The found ones first: they need no further request.
            for (const query of [...found, ...waiting.filter((each) => !found.has(each))]) {
                if (!stillWanted()) return;
                await once(query, () => askFmcsa(query, appToken));
            }
        } catch (error) {
            console.warn('[carrierMatches] FMCSA lookup ahead of the dialog', error);
            // The copy may be back by the time a dialog asks.
            for (const query of waiting) {
                if (!known(query)) copied.delete(keyOf(query));
            }
        }
        if (!stillWanted() || !(await refreshCopied(appToken))) return;
        for (const query of asked) {
            if (!stillWanted()) return;
            await more(query, appToken);
        }
    }

    return { known, find, more, refreshCopied, prepare };
}
