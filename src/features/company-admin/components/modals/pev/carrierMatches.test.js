import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@shared/services/fmcsaEmployerSocrata', () => ({
    FMCSA_SELECT_PEV: 'pev-columns',
    MAX_DOTS_PER_LOOKUP: 25,
    fetchFmcsaCarrierCandidatesForPev: vi.fn(),
    fetchFmcsaCarriersByDot: vi.fn(),
}));

import { fetchFmcsaCarrierCandidatesForPev, fetchFmcsaCarriersByDot } from '@shared/services/fmcsaEmployerSocrata';
import { canLookUp, carrierQueryFor, createCarrierMatches, usableDot } from './carrierMatches';

const PRIME = { dot_number: '3706', legal_name: 'NEW PRIME INC' };
const MN89 = { dot_number: '2954920', legal_name: 'MN89 INC' };
const SWIFT = { dot_number: '54283', legal_name: 'SWIFT' };

const prime = carrierQueryFor({ companyName: 'New Prime', dotNumber: '3706', state: 'Missouri' });
const mn89 = carrierQueryFor({ companyName: 'MN89', dotNumber: '02954920', state: 'Illinois' });
const swift = carrierQueryFor({ companyName: 'Swift', state: 'Arizona' });
const wanted = () => true;

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchFmcsaCarriersByDot.mockImplementation(async (dots) => [PRIME, MN89].filter((row) => dots.includes(row.dot_number)));
    fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([SWIFT]);
});

describe('what an employer is looked up by', () => {
    it('reads the row as the dossier shows it, a legacy name included', () => {
        expect(carrierQueryFor({ name: ' Legacy Hauling ', state: 'TX', dotNumber: 'MC-12' })).toEqual({ name: 'Legacy Hauling', state: 'TX', dot: '' });
        expect(carrierQueryFor(undefined)).toEqual({ name: '', state: '', dot: '' });
    });

    it.each([['00042', '42'], [42, '42'], [' 3706 ', '3706'], ['MC-12', ''], ['1234567890', ''], [null, '']])('reads %j as the USDOT number "%s"', (value, dot) => {
        expect(usableDot(value)).toBe(dot);
    });

    it('needs a USDOT number or a name of two characters', () => {
        expect(canLookUp(carrierQueryFor({ companyName: 'S' }))).toBe(false);
        expect(canLookUp(carrierQueryFor({ companyName: 'S', dotNumber: '42' }))).toBe(true);
        expect(canLookUp(carrierQueryFor({ companyName: 'SW' }))).toBe(true);
    });
});

describe('looking one employer up', () => {
    it('asks by USDOT number first, and lists only that carrier', async () => {
        await expect(createCarrierMatches().find(prime, 'tok')).resolves.toEqual([PRIME]);
        expect(fetchFmcsaCarriersByDot).toHaveBeenCalledWith(['3706'], { appToken: 'tok', select: 'pev-columns', persistent: true });
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
    });

    it('falls back to the name when FMCSA has no carrier with that number', async () => {
        await expect(createCarrierMatches().find({ ...swift, dot: '99' }, 'tok')).resolves.toEqual([SWIFT]);
        expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledWith('Swift', { appToken: 'tok', employerState: 'Arizona' });
    });

    it('asks by name alone when the row has no USDOT number', async () => {
        await expect(createCarrierMatches().find(swift, 'tok')).resolves.toEqual([SWIFT]);
        expect(fetchFmcsaCarriersByDot).not.toHaveBeenCalled();
    });

    it('asks once for two askers, and never again once answered', async () => {
        const matches = createCarrierMatches();
        expect(matches.known(swift)).toBeNull();
        await Promise.all([matches.find(swift, 'tok'), matches.find(swift, 'tok')]);
        await matches.find(swift, 'tok');

        expect(matches.known(swift)).toEqual([SWIFT]);
        expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledTimes(1);
    });

    it('keeps "FMCSA has none" as an answer', async () => {
        fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([]);
        const matches = createCarrierMatches();
        await matches.find(swift, 'tok');
        expect(matches.known(swift)).toEqual([]);
    });

    it('does not keep a failure: the next asker asks anew', async () => {
        fetchFmcsaCarrierCandidatesForPev.mockRejectedValueOnce(new Error('refused'));
        const matches = createCarrierMatches();
        await expect(matches.find(swift, 'tok')).rejects.toThrow('refused');
        expect(matches.known(swift)).toBeNull();
        await expect(matches.find(swift, 'tok')).resolves.toEqual([SWIFT]);
    });

    it('keeps the same name in two states apart', async () => {
        const matches = createCarrierMatches();
        await matches.find(swift, 'tok');
        expect(matches.known({ ...swift, state: 'Ohio' })).toBeNull();
    });
});

describe('looking the tab\'s employers up ahead', () => {
    it('asks for every USDOT number in one request, and by name only for the rest', async () => {
        const matches = createCarrierMatches();
        await matches.prepare([prime, mn89, swift, prime], 'tok', wanted);

        expect(fetchFmcsaCarriersByDot).toHaveBeenCalledTimes(1);
        expect(fetchFmcsaCarriersByDot.mock.calls[0][0]).toEqual(['3706', '2954920']);
        expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledTimes(1);
        expect(matches.known(prime)).toEqual([PRIME]);
        expect(matches.known(mn89)).toEqual([MN89]);
        expect(matches.known(swift)).toEqual([SWIFT]);
    });

    it('asks nothing for employers it cannot search by or already knows', async () => {
        const matches = createCarrierMatches();
        await matches.find(swift, 'tok');
        fetchFmcsaCarrierCandidatesForPev.mockClear();
        await matches.prepare([swift, carrierQueryFor({ companyName: 'S' })], 'tok', wanted);
        expect(fetchFmcsaCarriersByDot).not.toHaveBeenCalled();
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
    });

    it('stops at the first failure, says nothing, and leaves the rest to the dialog', async () => {
        fetchFmcsaCarriersByDot.mockRejectedValueOnce(new Error('refused'));
        const matches = createCarrierMatches();
        await expect(matches.prepare([prime, swift], 'tok', wanted)).resolves.toBeUndefined();
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
        await expect(matches.find(prime, 'tok')).resolves.toEqual([PRIME]);
    });

    it('goes straight to the name for a number the one request did not find, after those it did', async () => {
        const matches = createCarrierMatches();
        const missing = { ...swift, dot: '99' };
        let primeKnownFirst = false;
        fetchFmcsaCarrierCandidatesForPev.mockImplementation(async () => {
            primeKnownFirst = matches.known(prime) !== null;
            return [SWIFT];
        });
        await matches.prepare([missing, prime], 'tok', wanted);

        expect(fetchFmcsaCarriersByDot.mock.calls.map(([dots]) => dots)).toEqual([['99', '3706']]);
        expect(primeKnownFirst).toBe(true);
        expect(matches.known(missing)).toEqual([SWIFT]);
    });

    it('lets a dialog opened meanwhile wait for the one request', async () => {
        let answer;
        fetchFmcsaCarriersByDot.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        const matches = createCarrierMatches();
        const preparing = matches.prepare([prime, mn89], 'tok', wanted);
        const opened = matches.find(prime, 'tok');
        answer([PRIME, MN89]);

        await expect(opened).resolves.toEqual([PRIME]);
        await preparing;
        expect(fetchFmcsaCarriersByDot).toHaveBeenCalledTimes(1);
    });

    it('does not take a number left out of the one request for one FMCSA lacks', async () => {
        const many = Array.from({ length: 26 }, (_each, index) => carrierQueryFor({ companyName: 'S', dotNumber: 1000 + index }));
        fetchFmcsaCarriersByDot.mockImplementation(async (dots) => dots.map((dot) => ({ dot_number: dot })));
        const matches = createCarrierMatches();
        await matches.prepare(many, 'tok', wanted);
        expect(fetchFmcsaCarriersByDot.mock.calls.map(([dots]) => dots.length)).toEqual([25, 1]);
        expect(matches.known(many[25])).toEqual([{ dot_number: '1025' }]);
    });

    it('stops once the tab is gone', async () => {
        const matches = createCarrierMatches();
        await matches.prepare([swift, { ...swift, state: 'Ohio' }], 'tok', () => fetchFmcsaCarrierCandidatesForPev.mock.calls.length === 0);
        expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledTimes(1);
    });
});
