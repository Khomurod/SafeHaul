/**
 * What FMCSA has for the employers on one Previous Employment tab, looked up when
 * the tab opens, so the request dialog can show its carrier at once.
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
} from '@shared/services/fmcsaEmployerSocrata';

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

export function createCarrierMatches() {
    const answers = new Map();
    const running = new Map();
    /** USDOT number to its rows, for the numbers asked for together. */
    const together = new Map();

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

    async function ask({ name, state, dot }, appToken) {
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
     * Looks these employers up ahead of the dialog: the USDOT numbers in one
     * request, then by name, one after another, those it did not find. It stops at
     * the first failure, silently: the dialog asks for its own employer again and
     * says so if that fails too.
     * @param {() => boolean} stillWanted false once the tab is gone
     */
    async function prepare(queries, appToken, stillWanted) {
        const waiting = queries.filter((query) => canLookUp(query) && !known(query));
        const dots = [...new Set(waiting.map(({ dot }) => dot))]
            .filter((dot) => dot && !together.has(dot))
            .slice(0, MAX_DOTS_PER_LOOKUP);
        try {
            if (dots.length > 0) await askTogether(dots, appToken);
            const found = new Set();
            for (const query of waiting) {
                if (query.dot && (await together.get(query.dot))?.length > 0) found.add(query);
            }
            // The found ones first: they need no further request.
            for (const query of [...found, ...waiting.filter((each) => !found.has(each))]) {
                if (!stillWanted()) return;
                await find(query, appToken);
            }
        } catch (error) {
            console.warn('[carrierMatches] FMCSA lookup ahead of the dialog', error);
        }
    }

    return { known, find, prepare };
}
