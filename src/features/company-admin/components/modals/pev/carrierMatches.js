/**
 * What FMCSA has for the employers on one Previous Employment tab, looked up when
 * the tab opens, so the request dialog can show its carrier at once.
 *
 * SafeHaul's own copy of the census is asked first: it answers at once, also while
 * FMCSA refuses. FMCSA itself is asked for the employers the copy does not have,
 * or when the copy gives no answer. Of the copy's own carriers it is asked too, in
 * the background: for their rows of today (`refreshCopied`) and, when none has
 * exactly the employer's name, for others the copy's search cannot find (`more`).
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
} from '@shared/services/fmcsaEmployerSocrata';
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
    /** Settled once the tab has read the copy and sent its request for the numbers left. */
    let started = Promise.resolve();

    /**
     * Asks for these USDOT numbers in one request, which a dialog opened meanwhile
     * waits for instead of sending its own. A failure is not kept.
     */
    async function askTogether(dots, appToken) {
        const batch = byDots(dots, appToken);
        for (const dot of dots) {
            const own = batch.then((rows) => rows.filter((row) => usableDot(row?.dot_number) === dot));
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
     * are no rows, and the next asker asks the copy again.
     */
    function inCopy(queries) {
        const asked = new Map(queries.map((query) => [keyOf(query), query]).filter(([key]) => !copied.has(key)));
        if (companyId && asked.size > 0) {
            const answer = carriersFromCopy(companyId, [...asked.values()]).catch((error) => {
                console.warn('[carrierMatches] our copy of the census did not answer', error);
                for (const key of asked.keys()) copied.delete(key);
                return [];
            });
            [...asked.keys()].forEach((key, index) => copied.set(key, answer.then((found) => found[index] ?? [])));
        }
        return Promise.all(queries.map((query) => copied.get(keyOf(query)) ?? []));
    }

    async function ask(query, appToken) {
        const [kept] = await inCopy([query]);
        if (kept.length > 0) return kept;
        await started;
        return askFmcsa(query, appToken);
    }

    async function askFmcsa({ name, state, dot }, appToken) {
        const rows = dot ? await (together.get(dot) ?? byDots([dot], appToken)) : [];
        if (rows.length > 0 || name.length < MIN_NAME_LENGTH) return rows;
        return fetchFmcsaCarrierCandidatesForPev(name, { appToken, employerState: state });
    }

    /** The kept rows, or null when this employer has not been answered for yet. */
    const known = (query) => answers.get(keyOf(query)) ?? null;

    /** The rows for one employer: kept, already being asked for, or asked for now. */
    async function find(query, appToken) {
        const key = keyOf(query);
        if (answers.has(key)) return answers.get(key);
        if (!running.has(key)) {
            running.set(key, ask(query, appToken)
                .then((rows) => { answers.set(key, rows); return rows; })
                .finally(() => { running.delete(key); }));
        }
        return running.get(key);
    }

    /**
     * The carriers FMCSA finds beyond the copy's, to list below them. The copy has no
     * carrier registered since, and finds only names that begin as the employer's does;
     * FMCSA also finds "J B HUNT TRANSPORT" for "Hunt Transport". None when the copy
     * had the carrier of that number, or without a number of exactly that name, and
     * none when FMCSA does not answer.
     */
    async function more(query, appToken) {
        const key = keyOf(query);
        const kept = (await copied.get(key)) ?? [];
        const isTheOne = (row) => (query.dot ? usableDot(row.dot_number) === query.dot : isCarrierNamed(row, query.name));
        if (kept.length === 0 || kept.some(isTheOne)) return [];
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
     * Puts FMCSA's rows of now in place of the copy's, in one request: an email may
     * have changed since the copy was made. A dialog already open keeps what it shows.
     */
    async function refreshCopied(appToken) {
        const dots = [...new Set([...answers.values()].flat().filter((row) => row.copied_at).map((row) => usableDot(row.dot_number)))]
            .slice(0, MAX_DOTS_PER_LOOKUP);
        if (dots.length === 0) return;
        const today = new Map((await byDots(dots, appToken)).map((row) => [usableDot(row.dot_number), row]));
        for (const [key, rows] of answers) {
            answers.set(key, rows.map((row) => (row.copied_at && today.get(usableDot(row.dot_number))) || row));
        }
    }

    /**
     * Looks these employers up ahead of the dialog, in the copy and then, for those
     * it does not have, in FMCSA: the USDOT numbers in one request, then by name,
     * one after another, those it did not find. It stops at FMCSA's first failure,
     * silently: the copy's rows stay, and for the others the dialog asks again and
     * says so if that fails too.
     * @param {() => boolean} stillWanted false once the tab is gone
     */
    async function prepare(queries, appToken, stillWanted) {
        const unanswered = queries.filter((query) => canLookUp(query) && !known(query));
        const asked = unanswered.slice(0, MAX_EMPLOYERS_PER_REQUEST);
        let waiting = [];
        let batch;
        started = inCopy(asked).then((kept) => {
            kept.forEach((rows, index) => {
                if (rows.length > 0) answers.set(keyOf(asked[index]), rows);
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
                await find(query, appToken);
            }
            if (!stillWanted()) return;
            await refreshCopied(appToken);
            for (const query of asked) {
                if (!stillWanted()) return;
                await more(query, appToken);
            }
        } catch (error) {
            console.warn('[carrierMatches] FMCSA lookup ahead of the dialog', error);
        }
    }

    return { known, find, more, prepare };
}
