import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

vi.mock('@shared/services/fmcsaEmployerSocrata', () => ({
    FMCSA_SELECT_PEV: 'pev-columns',
    MAX_DOTS_PER_LOOKUP: 25,
    fetchFmcsaCarrierCandidatesForPev: vi.fn(),
    fetchFmcsaCarriersByDot: vi.fn(),
    isCarrierNamed: () => false,
    normalizeEmployerStateToFmcsaPhyState: (state) => state,
}));
vi.mock('./carriersFromCopy', () => ({ MAX_EMPLOYERS_PER_REQUEST: 25, carriersFromCopy: vi.fn() }));

import { fetchFmcsaCarrierCandidatesForPev, fetchFmcsaCarriersByDot } from '@shared/services/fmcsaEmployerSocrata';
import { carriersFromCopy } from './carriersFromCopy';
import { carrierQueryFor, createCarrierMatches } from './carrierMatches';
import { useFmcsaEmployerLookup } from './useFmcsaEmployerLookup';

const ROWS = [{ dot_number: '42', legal_name: 'Swift LLC' }];
const SWIFT = { companyName: 'Swift Transportation', state: 'AZ' };

/** The hook, with every render's state kept, so a first frame can be checked. */
function renderLookup(initialProps) {
    const frames = [];
    const view = renderHook((props) => {
        const lookup = useFmcsaEmployerLookup({ socrataToken: 'tok', ...props });
        frames.push(lookup);
        return lookup;
    }, { initialProps });
    return { ...view, frames };
}

describe('useFmcsaEmployerLookup', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        fetchFmcsaCarrierCandidatesForPev.mockResolvedValue(ROWS);
        fetchFmcsaCarriersByDot.mockResolvedValue([]);
    });

    it.each([
        ['there is no Socrata token', { employer: SWIFT, socrataToken: '' }],
        ['the company name is too short', { employer: { companyName: 'S' } }],
    ])('skips the lookup when %s', async (_why, props) => {
        const { result } = renderLookup(props);
        await Promise.resolve();
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
        expect(result.current).toMatchObject({ fmcsaLoading: false, fmcsaError: null, fmcsaRows: [] });
    });

    it('is searching from the first frame, never "nothing found" before it asked', async () => {
        const { result, frames } = renderLookup({ employer: SWIFT });
        expect(frames[0]).toMatchObject({ fmcsaLoading: true, fmcsaRows: [] });
        await waitFor(() => expect(result.current.fmcsaRows).toEqual(ROWS));
    });

    it('fetches rows and calls onRowsLoaded on success', async () => {
        const onRowsLoaded = vi.fn();
        const { result } = renderLookup({ employer: SWIFT, onRowsLoaded });

        await waitFor(() => expect(result.current.fmcsaRows).toEqual(ROWS));
        expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledWith(
            'Swift Transportation',
            expect.objectContaining({ appToken: 'tok', employerState: 'AZ' }),
        );
        expect(onRowsLoaded).toHaveBeenCalledTimes(1);
        expect(result.current).toMatchObject({ fmcsaLoading: false, fmcsaError: null });
    });

    it('shows what the tab already found in the first frame, asking nothing', async () => {
        const matches = createCarrierMatches();
        await matches.find(carrierQueryFor(SWIFT), 'tok');
        fetchFmcsaCarrierCandidatesForPev.mockClear();

        const { frames } = renderLookup({ employer: SWIFT, matches });
        expect(frames[0]).toMatchObject({ fmcsaLoading: false, fmcsaRows: ROWS });
        await act(async () => {});
        expect(frames.every((frame) => frame.fmcsaRows === ROWS && !frame.fmcsaLoading)).toBe(true);
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
    });

    it('surfaces an error, and Try again asks anew', async () => {
        fetchFmcsaCarrierCandidatesForPev.mockRejectedValueOnce(new Error('boom'));
        const { result } = renderLookup({ employer: SWIFT });

        await waitFor(() => expect(result.current.fmcsaError).toMatch(/Could not load FMCSA/i));
        expect(result.current).toMatchObject({ fmcsaRows: [], fmcsaLoading: false });

        act(() => result.current.retryFmcsa());
        expect(result.current).toMatchObject({ fmcsaError: null, fmcsaLoading: true });
        await waitFor(() => expect(result.current.fmcsaRows).toEqual(ROWS));
        expect(result.current.fmcsaError).toBeNull();
    });

    // The service gives a stalled request up itself, as an AbortError: that is a failure to report.
    it('surfaces a request given up for taking too long', async () => {
        fetchFmcsaCarrierCandidatesForPev.mockRejectedValueOnce(new DOMException('aborted', 'AbortError'));
        const { result } = renderLookup({ employer: SWIFT });
        await waitFor(() => expect(result.current.fmcsaError).toMatch(/Could not load FMCSA/i));
        expect(result.current.fmcsaLoading).toBe(false);
    });

    it('ignores the answer for an employer no longer on screen', async () => {
        let answerFirst;
        fetchFmcsaCarrierCandidatesForPev.mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }));
        const { result, rerender } = renderLookup({ employer: SWIFT });
        rerender({ employer: { companyName: 'Knight', state: 'AZ' } });
        await waitFor(() => expect(result.current.fmcsaRows).toEqual(ROWS));
        await act(async () => answerFirst([{ dot_number: '1', legal_name: 'LATE' }]));
        expect(result.current.fmcsaRows).toEqual(ROWS);
    });

    it('shows our copy\'s rows at once, and adds FMCSA\'s others below them without starting over', async () => {
        const kept = { dot_number: '7', legal_name: 'SWIFT TRANSPORTATION SERVICES', copied_at: '2026-12-24T16:50:00.000Z' };
        carriersFromCopy.mockResolvedValue([[kept]]);
        let answer;
        fetchFmcsaCarrierCandidatesForPev.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        const onRowsLoaded = vi.fn();
        const { result } = renderLookup({ employer: SWIFT, companyId: 'company-1', onRowsLoaded });

        await waitFor(() => expect(result.current).toMatchObject({ fmcsaRows: [kept], fmcsaLoading: false }));
        await waitFor(() => expect(answer).toBeTypeOf('function'));
        await act(async () => answer(ROWS));
        expect(result.current.fmcsaRows).toEqual([kept, ...ROWS]);
        // `onRowsLoaded` clears the chosen carrier: not again for rows added below it.
        expect(onRowsLoaded).toHaveBeenCalledTimes(1);
    });

    it('says FMCSA did not answer for the USDOT number, beside our copy\'s companies of a like name', async () => {
        const alike = { dot_number: '7', legal_name: 'SWIFT TRANSPORTATION', copied_at: '2026-12-24T16:50:00.000Z' };
        carriersFromCopy.mockResolvedValue([[alike]]);
        fetchFmcsaCarriersByDot.mockRejectedValueOnce(new Error('refused')).mockResolvedValue(ROWS);
        const { result } = renderLookup({ employer: { ...SWIFT, dotNumber: '42' }, companyId: 'company-1' });

        await waitFor(() => expect(result.current.fmcsaError).toMatch(/Could not load FMCSA/i));
        expect(result.current.fmcsaRows).toEqual([alike]);
        act(() => result.current.retryFmcsa());
        await waitFor(() => expect(result.current).toMatchObject({ fmcsaRows: ROWS, fmcsaError: null }));
    });

    it('brings a copied row up to date for the next opening, leaving this one as it is', async () => {
        const kept = { dot_number: '42', legal_name: 'Swift LLC', copied_at: '2026-12-24T16:50:00.000Z' };
        carriersFromCopy.mockResolvedValue([[kept]]);
        fetchFmcsaCarriersByDot.mockResolvedValue(ROWS);
        const employer = { ...SWIFT, dotNumber: '42' };
        const matches = createCarrierMatches('company-1');
        const { result, unmount } = renderLookup({ employer, matches });

        await waitFor(() => expect(matches.known(carrierQueryFor(employer))).toEqual(ROWS));
        expect(result.current.fmcsaRows).toEqual([kept]);
        unmount();
        expect(renderLookup({ employer, matches }).frames[0].fmcsaRows).toEqual(ROWS);
        await act(async () => {});
        expect(fetchFmcsaCarriersByDot).toHaveBeenCalledTimes(1);
    });
});
