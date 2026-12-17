import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@lib/firebase';

const LOAD_ERROR = "We couldn't load your team. Try again.";

/**
 * The company's team, as `listCompanyTeam` resolves it (Admin SDK + Firebase
 * Auth fallback, so a member is never reduced to a placeholder because their
 * profile document is absent or unreadable).
 *
 * It loads at once and again on every change to the company's `memberships`.
 * The listener is only the change signal: if it is denied the roster still
 * loads, it just stops following changes, and only a failed `listCompanyTeam`
 * shows an error. When answers overlap, only the newest may write.
 *
 * Returns `{ members, invalidMemberships, loading, error, reload }`.
 */
export function useTeamRoster(companyId) {
    const [state, setState] = useState({ members: [], invalidMemberships: [], loading: true, error: null });
    const latestRequest = useRef(0);
    const alive = useRef(true);

    const reload = useCallback(async () => {
        if (!companyId) return;
        const request = ++latestRequest.current;
        try {
            const { data } = await httpsCallable(functions, 'listCompanyTeam')({ companyId });
            if (!alive.current || request !== latestRequest.current) return;
            setState({
                members: data?.members || [],
                invalidMemberships: data?.invalidMemberships || [],
                loading: false,
                error: null,
            });
        } catch (e) {
            if (!alive.current || request !== latestRequest.current) return;
            console.error('Error loading team:', e);
            setState((prev) => ({ ...prev, loading: false, error: LOAD_ERROR }));
        }
    }, [companyId]);

    useEffect(() => {
        alive.current = true;
        if (!companyId) return undefined;
        reload();
        // The first answer only repeats what the load above is fetching.
        let first = true;
        const unsubscribe = onSnapshot(
            query(collection(db, 'memberships'), where('companyId', '==', companyId)),
            () => {
                if (first) { first = false; return; }
                reload();
            },
            (err) => console.error('Error watching memberships:', err),
        );
        return () => {
            alive.current = false;
            unsubscribe();
        };
    }, [companyId, reload]);

    return { ...state, reload };
}
