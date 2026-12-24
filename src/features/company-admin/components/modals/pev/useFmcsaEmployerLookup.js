// src/features/company-admin/components/modals/pev/useFmcsaEmployerLookup.js
//
// The FMCSA carrier candidates of the PEV request dialog: loading/error/rows
// state over the lookups `carrierMatches.js` keeps for the whole tab, so an
// employer already looked up shows its carrier in the dialog's first frame.

import { useState, useEffect, useCallback, useMemo } from 'react';
import { canLookUp, carrierQueryFor, createCarrierMatches } from './carrierMatches';

const NOTHING = Object.freeze({ loading: false, error: null, rows: [] });
const SEARCHING = Object.freeze({ loading: true, error: null, rows: [] });

/** What to show before anything is asked: the kept rows, or the search under way. */
function startOf(matches, query, searchable) {
    if (!searchable) return NOTHING;
    const rows = matches.known(query);
    return rows ? { loading: false, error: null, rows } : SEARCHING;
}

/**
 * @param {object} params
 * @param {object} params.employer  The employer row: its USDOT number, name and state.
 * @param {string} [params.socrataToken]  Socrata app token; lookup is skipped without it.
 * @param {string} [params.companyId]  Whose team is asking.
 * @param {ReturnType<typeof createCarrierMatches>} [params.matches]  The tab's lookups; the
 *   dialog keeps its own when it is opened without one.
 * @param {() => void} [params.onRowsLoaded]  Called after a successful lookup (memoize it).
 * @returns {{ fmcsaLoading: boolean, fmcsaError: string|null, fmcsaRows: any[], retryFmcsa: () => void }}
 */
export function useFmcsaEmployerLookup({ employer, socrataToken, companyId, matches, onRowsLoaded }) {
    const [ownMatches] = useState(() => createCarrierMatches(companyId));
    const store = matches || ownMatches;
    const { name, state: region, dot } = carrierQueryFor(employer);
    const query = useMemo(() => ({ name, state: region, dot }), [name, region, dot]);
    const searchable = Boolean(socrataToken) && canLookUp(query);

    const [attempt, setAttempt] = useState(0);
    const [shown, setShown] = useState(() => startOf(store, query, searchable));

    useEffect(() => {
        setShown(startOf(store, query, searchable));
        if (!searchable) return undefined;

        let live = true;
        store.find(query, socrataToken).then(
            (rows) => {
                if (!live) return;
                setShown({ loading: false, error: null, rows });
                onRowsLoaded?.();
                // For the next time this dialog opens: one the tab did not prepare, such as Resend's.
                store.refreshCopied(socrataToken);
                // Below the rows already shown, so that nothing moves under a finger.
                store.more(query, socrataToken).then((extra) => {
                    if (live && extra.length > 0) setShown((now) => ({ ...now, rows: [...now.rows, ...extra] }));
                });
            },
            (error) => {
                if (!live) return;
                console.warn('[PEVRequestModal] FMCSA lookup', error);
                setShown({ loading: false, error: 'Could not load FMCSA registry suggestions.', rows: error?.rows ?? [] });
            },
        );
        return () => { live = false; };
    }, [store, query, searchable, socrataToken, onRowsLoaded, attempt]);

    const retryFmcsa = useCallback(() => setAttempt((count) => count + 1), []);

    return { fmcsaLoading: shown.loading, fmcsaError: shown.error, fmcsaRows: shown.rows, retryFmcsa };
}

export default useFmcsaEmployerLookup;
