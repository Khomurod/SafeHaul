import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@shared/services/fmcsaEmployerSocrata', () => ({
    FMCSA_SELECT_PEV: 'pev-columns',
    MAX_DOTS_PER_LOOKUP: 25,
    fetchFmcsaCarrierCandidatesForPev: vi.fn(),
    fetchFmcsaCarriersByDot: vi.fn(),
    isCarrierNamed: (row, name) => row.legal_name === name.toUpperCase(),
    normalizeEmployerStateToFmcsaPhyState: (state) => ({ Arizona: 'AZ', Arkansas: 'AR', 'Newfoundland and Labrador': 'NL' })[state] ?? '',
}));
vi.mock('./carriersFromCopy', () => ({ MAX_EMPLOYERS_PER_REQUEST: 25, carriersFromCopy: vi.fn() }));

import { fetchFmcsaCarrierCandidatesForPev, fetchFmcsaCarriersByDot } from '@shared/services/fmcsaEmployerSocrata';
import { carriersFromCopy } from './carriersFromCopy';
import { canLookUp, carrierQueryFor, createCarrierMatches, usableDot } from './carrierMatches';

const PRIME = { dot_number: '3706', legal_name: 'NEW PRIME INC' };
const KX77 = { dot_number: '9990077', legal_name: 'KX77 INC' };
const SWIFT = { dot_number: '54283', legal_name: 'SWIFT', phy_state: 'AZ' };

const prime = carrierQueryFor({ companyName: 'New Prime', dotNumber: '3706', state: 'Missouri' });
const kx77 = carrierQueryFor({ companyName: 'KX77', dotNumber: '09990077', state: 'Illinois' });
const swift = carrierQueryFor({ companyName: 'Swift', state: 'Arizona' });
const wanted = () => true;

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchFmcsaCarriersByDot.mockImplementation(async (dots) => [PRIME, KX77].filter((row) => dots.includes(row.dot_number)));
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
        await matches.prepare([prime, kx77, swift, prime], 'tok', wanted);

        expect(fetchFmcsaCarriersByDot).toHaveBeenCalledTimes(1);
        expect(fetchFmcsaCarriersByDot.mock.calls[0][0]).toEqual(['3706', '9990077']);
        expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledTimes(1);
        expect(matches.known(prime)).toEqual([PRIME]);
        expect(matches.known(kx77)).toEqual([KX77]);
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
        const preparing = matches.prepare([prime, kx77], 'tok', wanted);
        const opened = matches.find(prime, 'tok');
        await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
        answer([PRIME, KX77]);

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

describe('our own copy of the census', () => {
    const DAY = '2026-12-24T16:50:00.000Z';
    const copy = (row) => ({ ...row, copied_at: DAY });
    /** The copy has these rows, by the employer's name. */
    const copyHas = (byName) => carriersFromCopy.mockImplementation(async (_companyId, queries) => queries.map(({ name }) => byName[name] ?? []));
    const refuse = () => {
        fetchFmcsaCarriersByDot.mockRejectedValue(new Error('refused'));
        fetchFmcsaCarrierCandidatesForPev.mockRejectedValue(new Error('refused'));
    };
    const dotsAsked = () => fetchFmcsaCarriersByDot.mock.calls.map(([dots]) => dots);

    it('answers for the whole tab in one request, also while FMCSA refuses', async () => {
        copyHas({ 'New Prime': [copy(PRIME)], KX77: [copy(KX77)], Swift: [copy(SWIFT)] });
        refuse();
        const matches = createCarrierMatches('company-1');
        await matches.prepare([prime, kx77, swift, prime], 'tok', wanted);

        expect(carriersFromCopy.mock.calls).toEqual([['company-1', [prime, kx77, swift]]]);
        expect([prime, kx77, swift].map(matches.known)).toEqual([[copy(PRIME)], [copy(KX77)], [copy(SWIFT)]]);
        await expect(matches.find(prime, 'tok')).resolves.toEqual([copy(PRIME)]);
    });

    it('is asked by a dialog on its own, without FMCSA', async () => {
        copyHas({ Swift: [copy(SWIFT)] });
        await expect(createCarrierMatches('company-1').find(swift, 'tok')).resolves.toEqual([copy(SWIFT)]);
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
    });

    it('lets a dialog opened meanwhile wait for the one request', async () => {
        let answer;
        carriersFromCopy.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        const matches = createCarrierMatches('company-1');
        const preparing = matches.prepare([prime, kx77], 'tok', wanted);
        const opened = matches.find(kx77, 'tok');
        answer([[copy(PRIME)], []]);

        await expect(opened).resolves.toEqual([KX77]);
        await preparing;
        expect(carriersFromCopy).toHaveBeenCalledTimes(1);
        // KX77 for the tab and the dialog together, then the copy's PRIME for its row of today.
        expect(dotsAsked()).toEqual([['9990077'], ['3706']]);
    });

    it.each([
        ['does not have them', () => copyHas({})],
        ['fails', () => carriersFromCopy.mockRejectedValue(new Error('deadline-exceeded'))],
    ])('leaves the employers to FMCSA when it %s', async (_why, prepareCopy) => {
        prepareCopy();
        const matches = createCarrierMatches('company-1');
        await matches.prepare([prime, swift], 'tok', wanted);
        expect(matches.known(prime)).toEqual([PRIME]);
        expect(matches.known(swift)).toEqual([SWIFT]);
    });

    it('is asked again after a failure, and not again after an answer', async () => {
        refuse();
        carriersFromCopy.mockRejectedValueOnce(new Error('unavailable'));
        const matches = createCarrierMatches('company-1');
        await expect(matches.find(swift, 'tok')).rejects.toThrow('refused');

        copyHas({ Swift: [copy(SWIFT)] });
        await expect(matches.find(swift, 'tok')).resolves.toEqual([copy(SWIFT)]);
        await matches.find(swift, 'tok');
        expect(carriersFromCopy).toHaveBeenCalledTimes(2);
    });

    it('takes the first 25 employers; the tab asks FMCSA for the rest', async () => {
        copyHas({});
        const many = Array.from({ length: 26 }, (_each, index) => carrierQueryFor({ companyName: 'S', dotNumber: 1000 + index }));
        await createCarrierMatches('company-1').prepare(many, 'tok', wanted);
        expect(carriersFromCopy.mock.calls.map(([, queries]) => queries.length)).toEqual([25]);
        expect(dotsAsked().flat()).toHaveLength(26);
    });

    it('is not waited for again, employer by employer, once it has failed', async () => {
        carriersFromCopy.mockRejectedValue(new Error('deadline-exceeded'));
        const matches = createCarrierMatches('company-1');
        await matches.prepare([prime, kx77, swift], 'tok', wanted);
        expect([prime, kx77, swift].map(matches.known)).toEqual([[PRIME], [KX77], [SWIFT]]);
        expect(carriersFromCopy).toHaveBeenCalledTimes(1);
    });

    it('is asked anew by the dialog when FMCSA failed as well', async () => {
        refuse();
        carriersFromCopy.mockRejectedValueOnce(new Error('unavailable'));
        const matches = createCarrierMatches('company-1');
        await matches.prepare([prime], 'tok', wanted);
        copyHas({ 'New Prime': [copy(PRIME)] });
        await expect(matches.find(prime, 'tok')).resolves.toEqual([copy(PRIME)]);
    });

    it('gives way to FMCSA\'s rows of today, for a dialog opened later', async () => {
        const moved = { ...PRIME, email_address: 'new@prime.example.com' };
        copyHas({ 'New Prime': [copy(PRIME)], Swift: [copy(SWIFT)] });
        fetchFmcsaCarriersByDot.mockResolvedValue([moved]);
        const matches = createCarrierMatches('company-1');
        await matches.prepare([prime, swift], 'tok', wanted);

        expect(dotsAsked()).toEqual([['3706', '54283']]);
        expect(matches.known(prime)).toEqual([moved]);
        // FMCSA said nothing of this one: the copy's row stays, with its day.
        expect(matches.known(swift)).toEqual([copy(SWIFT)]);
    });

    it('is refreshed for every employer, however many carriers were found by name', async () => {
        const row = (number) => ({ dot_number: String(number), legal_name: 'S' });
        const many = Array.from({ length: 6 }, (_each, index) => carrierQueryFor({ companyName: `Swift ${index}` }));
        copyHas(Object.fromEntries(many.map(({ name }, index) => [name, Array.from({ length: 5 }, (_each, nth) => copy(row(100 * index + nth + 1)))])));
        fetchFmcsaCarriersByDot.mockImplementation(async (dots) => dots.map(row));
        fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([]);
        const matches = createCarrierMatches('company-1');
        await matches.prepare(many, 'tok', wanted);
        expect(dotsAsked().map((dots) => dots.length)).toEqual([25, 5]);
        expect(many.flatMap(matches.known).some(({ copied_at: day }) => day)).toBe(false);
    });

    it('is refreshed although FMCSA failed for another employer', async () => {
        const moved = { ...PRIME, email_address: 'new@prime.example.com' };
        copyHas({ 'New Prime': [copy(PRIME)] });
        fetchFmcsaCarrierCandidatesForPev.mockRejectedValue(new Error('refused'));
        fetchFmcsaCarriersByDot.mockResolvedValue([moved]);
        const matches = createCarrierMatches('company-1');
        await matches.prepare([swift, prime], 'tok', wanted);
        expect(matches.known(swift)).toBeNull();
        expect(matches.known(prime)).toEqual([moved]);
    });

    it('is refreshed once for two askers, and keeps its rows when FMCSA fails', async () => {
        copyHas({ 'New Prime': [copy(PRIME)] });
        refuse();
        const matches = createCarrierMatches('company-1');
        await matches.find(prime, 'tok');
        await expect(Promise.all([matches.refreshCopied('tok'), matches.refreshCopied('tok')])).resolves.toEqual([false, true]);
        expect(dotsAsked()).toEqual([['3706']]);
        expect(matches.known(prime)).toEqual([copy(PRIME)]);
    });

    describe('when it has no carrier of that USDOT number', () => {
        const query = { ...swift, dot: '99' };
        const REGISTERED_SINCE = { dot_number: '99', legal_name: 'SWIFT', phy_state: 'AZ' };
        beforeEach(() => { copyHas({ Swift: [copy(SWIFT)] }); });

        it.each([['the dialog', (matches) => matches.find(query, 'tok')], ['the tab', (matches) => matches.prepare([query], 'tok', wanted)]])(
            'has %s ask FMCSA for it, and lists only that carrier',
            async (_who, look) => {
                fetchFmcsaCarriersByDot.mockResolvedValue([REGISTERED_SINCE]);
                const matches = createCarrierMatches('company-1');
                await look(matches);
                expect(matches.known(query)).toEqual([REGISTERED_SINCE]);
            },
        );

        it('offers its carriers of a like name when FMCSA has none', async () => {
            fetchFmcsaCarriersByDot.mockResolvedValue([]);
            fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([]);
            await expect(createCarrierMatches('company-1').find(query, 'tok')).resolves.toEqual([copy(SWIFT)]);
        });

        it('says that FMCSA did not answer, and hands those over with it', async () => {
            refuse();
            const matches = createCarrierMatches('company-1');
            await expect(matches.find(query, 'tok')).rejects.toMatchObject({ message: 'refused', rows: [copy(SWIFT)] });
            expect(matches.known(query)).toBeNull();
        });
    });

    describe('when it has no carrier of exactly that name', () => {
        const hunt = carrierQueryFor({ companyName: 'Hunt Transport', state: 'Arkansas' });
        const NEAR = { dot_number: '11', legal_name: 'HUNT TRANSPORTATION INC' };
        const CONTAINS = { dot_number: '12', legal_name: 'J B HUNT TRANSPORT INC' };

        it('shows what it has, and FMCSA\'s others below it once found', async () => {
            copyHas({ 'Hunt Transport': [copy(NEAR)] });
            fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([NEAR, CONTAINS]);
            const matches = createCarrierMatches('company-1');
            await expect(matches.find(hunt, 'tok')).resolves.toEqual([copy(NEAR)]);

            const both = await Promise.all([matches.more(hunt, 'tok'), matches.more(hunt, 'tok')]);
            expect(both).toEqual([[CONTAINS], [CONTAINS]]);
            expect(matches.known(hunt)).toEqual([copy(NEAR), CONTAINS]);
            // Among the known rows by now: a dialog opened later does not list it twice.
            await expect(matches.more(hunt, 'tok')).resolves.toEqual([]);
            expect(fetchFmcsaCarrierCandidatesForPev).toHaveBeenCalledTimes(1);
        });

        it('has the tab look for the others too', async () => {
            copyHas({ 'Hunt Transport': [copy(NEAR)] });
            fetchFmcsaCarriersByDot.mockResolvedValue([NEAR]);
            fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([CONTAINS]);
            const matches = createCarrierMatches('company-1');
            await matches.prepare([hunt], 'tok', wanted);
            expect(matches.known(hunt)).toEqual([NEAR, CONTAINS]);
        });

        it('looks in the employer\'s own state although it has that very name in another', async () => {
            const elsewhere = { dot_number: '13', legal_name: 'HUNT TRANSPORT', phy_state: 'OH' };
            copyHas({ 'Hunt Transport': [copy(elsewhere)] });
            fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([CONTAINS]);
            const matches = createCarrierMatches('company-1');
            await matches.find(hunt, 'tok');
            await expect(matches.more(hunt, 'tok')).resolves.toEqual([CONTAINS]);
            await matches.find({ ...hunt, state: '' }, 'tok');
            await expect(matches.more({ ...hunt, state: '' }, 'tok')).resolves.toEqual([]);
        });

        it('tells regions of one code apart by their country', async () => {
            const mexican = { dot_number: '14', legal_name: 'ATLANTIC', phy_state: 'NL', phy_country: 'MX' };
            const canadian = { ...mexican, dot_number: '15', phy_country: 'CA' };
            const query = carrierQueryFor({ companyName: 'Atlantic', state: 'Newfoundland and Labrador' });
            copyHas({ Atlantic: [copy(mexican)] });
            fetchFmcsaCarrierCandidatesForPev.mockResolvedValue([canadian]);
            const matches = createCarrierMatches('company-1');
            await matches.find(query, 'tok');
            await expect(matches.more(query, 'tok')).resolves.toEqual([canadian]);
        });

        it('keeps what it has when FMCSA refuses, and asks again next time', async () => {
            copyHas({ 'Hunt Transport': [copy(NEAR)] });
            fetchFmcsaCarrierCandidatesForPev.mockRejectedValueOnce(new Error('refused')).mockResolvedValue([CONTAINS]);
            const matches = createCarrierMatches('company-1');
            await matches.find(hunt, 'tok');
            await expect(matches.more(hunt, 'tok')).resolves.toEqual([]);
            expect(matches.known(hunt)).toEqual([copy(NEAR)]);
            await expect(matches.more(hunt, 'tok')).resolves.toEqual([CONTAINS]);
        });
    });

    it('needs no others when it has the carrier, or when FMCSA answered itself', async () => {
        copyHas({ Swift: [copy(SWIFT)] });
        const matches = createCarrierMatches('company-1');
        await matches.find(swift, 'tok');
        await matches.find(prime, 'tok');
        fetchFmcsaCarriersByDot.mockClear();
        await expect(matches.more(swift, 'tok')).resolves.toEqual([]);
        await expect(matches.more(prime, 'tok')).resolves.toEqual([]);
        expect(fetchFmcsaCarrierCandidatesForPev).not.toHaveBeenCalled();
        expect(fetchFmcsaCarriersByDot).not.toHaveBeenCalled();
    });
});
