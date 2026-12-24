/**
 * Asks SafeHaul's own copy of FMCSA's census (`functions/fmcsaCopy/find.js`) for
 * past employers. It answers at once also while FMCSA refuses; what FMCSA has
 * changed since the copy was made is not in it, so every row says its day.
 */
import { httpsCallable } from 'firebase/functions';
import { functions } from '@lib/firebase';
import { normalizeEmployerStateToFmcsaPhyState } from '@shared/services/fmcsaEmployerSocrata';
import { fmcsaRegionOutsideUs } from '@shared/utils/northAmericanRegions';

/** As many employers as the server takes in one request. */
export const MAX_EMPLOYERS_PER_REQUEST = 25;

/** Past this FMCSA itself is asked instead. */
export const COPY_ANSWER_MS = 8000;

/**
 * @param {string} companyId
 * @param {Array<{ name: string, state: string, dot: string }>} queries
 * @returns {Promise<Array<Array<Record<string, unknown>>>>} each employer's rows, in
 *   the order asked, as FMCSA's own answer has them, plus `copied_at`, when the
 *   copy was made
 */
export async function carriersFromCopy(companyId, queries) {
    const { data } = await httpsCallable(functions, 'findFmcsaCarriers', { timeout: COPY_ANSWER_MS })({
        companyId,
        employers: queries.map(({ dot, name, state }) => ({
            dot,
            name,
            state: normalizeEmployerStateToFmcsaPhyState(state),
            country: fmcsaRegionOutsideUs(state)?.country || '', // "NL" is in Canada and in Mexico
        })),
    });
    return queries.map((_query, index) => (data?.carriers?.[index] || []).map((row) => ({ ...row, copied_at: data.loadedAt })));
}
