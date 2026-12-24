import { useEffect, useMemo } from 'react';
import { fmcsaLookupToken } from '@shared/services/fmcsaLookupToken';
import { carrierQueryFor, createCarrierMatches } from './carrierMatches';

/** Only an employer nobody has written to yet: a sent or answered row already has its recipient. */
const notStarted = (employer) => (employer?.verification?.status ?? 'Not Started') === 'Not Started';

/**
 * The tab's FMCSA lookups, started when it opens for the employers still to be
 * asked, so the request dialog opens with the carrier found.
 *
 * @param {Array<object>} employers
 * @param {boolean} enabled false asks nothing (the feature is off for this company)
 * @param {string} companyId whose record this is
 */
export function usePreparedCarrierMatches(employers, enabled, companyId) {
    const matches = useMemo(() => createCarrierMatches(companyId), [companyId]);

    useEffect(() => {
        const appToken = fmcsaLookupToken();
        if (!enabled || !appToken) return undefined;
        let open = true;
        matches.prepare(employers.filter(notStarted).map(carrierQueryFor), appToken, () => open);
        return () => { open = false; };
    }, [matches, employers, enabled]);

    return matches;
}
