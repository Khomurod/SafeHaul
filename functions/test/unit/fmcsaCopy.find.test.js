/**
 * findFmcsaCarriers: past employers looked up in our own copy of FMCSA's census.
 *
 * Pinned: only the company's team is answered; the rows come from the copy in use
 * and in the order asked; no copy, a copy of another layout and an unreadable
 * file all answer "none", which sends the screen to FMCSA. Storage and Firestore
 * are in memory, and the companies are made up.
 */

jest.mock('firebase-functions/v2/https', () => ({
    onCall: (_options, run) => run,
    HttpsError: class HttpsError extends Error {
        constructor(code, message) {
            super(message);
            this.code = code;
        }
    },
}));

const { createFirestoreMock } = require('../helpers/firestoreMock');

const mockFirestore = createFirestoreMock();
const mockFiles = new Map();
jest.mock('../../firebaseAdmin', () => ({
    admin: mockFirestore.admin,
    db: mockFirestore.db,
    storage: {
        bucket: () => ({
            file: (path) => ({
                save: async (bytes) => { mockFiles.set(path, bytes); },
                download: async () => {
                    if (!mockFiles.has(path)) throw Object.assign(new Error(`No such file: ${path}`), { code: 404 });
                    return [mockFiles.get(path)];
                },
            }),
        }),
    },
}));
const mockAccess = jest.fn();
jest.mock('../../shared/companyAccess', () => ({ assertCompanyAccessForRequest: (...args) => mockAccess(...args) }));

const { HttpsError } = require('firebase-functions/v2/https');
const { findFmcsaCarriers } = require('../../fmcsaCopy/find');
const {
    LAYOUT, CopyFiles, dotShard, pathOf,
} = require('../../fmcsaCopy/files');
const { COLUMNS } = require('../../fmcsaCopy/census');
const { stateRef } = require('../../fmcsaCopy/state');
const { carrier } = require('../helpers/fmcsaCensusServer');

const LOADED = '2026-12-24T16:50:00.000Z';
const PRIME = carrier(3706, { legal_name: 'NEW PRIME INC', phy_state: 'MO', email_address: 'hr@prime.example.com' });
const SWIFT_AZ = carrier(54283, { legal_name: 'SWIFT TRANSPORTATION LLC', phy_state: 'AZ' });
const SWIFT_TX = carrier(900001, { legal_name: 'SWIFT TRANSPORTATION INC', phy_state: 'TX' });
const names = ({ carriers }) => carriers.map((rows) => rows.map((row) => row.legal_name));

const ask = (employers, more = {}) => findFmcsaCarriers({
    auth: { uid: 'recruiter-1' }, data: { companyId: 'company-1', employers }, ...more,
});

beforeEach(async () => {
    jest.resetAllMocks();
    mockAccess.mockResolvedValue({});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockFiles.clear();
    const files = new CopyFiles();
    for (const row of [PRIME, SWIFT_AZ, SWIFT_TX]) files.add(COLUMNS.map((column) => row[column] ?? ''));
    await files.save('b', null, { sleep: async () => {} });
    await stateRef().set({ current: { place: 'b', layout: LAYOUT, loadedAt: LOADED, carriers: 3 } });
});

afterEach(() => jest.restoreAllMocks());

describe('findFmcsaCarriers', () => {
    it('answers for each employer in the order asked, as FMCSA would, with the copy\'s day', async () => {
        const answer = await ask([
            { dot: '', name: 'Swift Transportation', state: 'TX' },
            { dot: '3706', name: '', state: '' },
            { dot: '', name: 'Nobody Knows Them', state: '' },
        ]);
        expect(answer.loadedAt).toBe(LOADED);
        expect(names(answer)).toEqual([['SWIFT TRANSPORTATION INC', 'SWIFT TRANSPORTATION LLC'], ['NEW PRIME INC'], []]);
        expect(answer.carriers[1][0]).toMatchObject({ dot_number: '3706', phy_state: 'MO', email_address: 'hr@prime.example.com' });
    });

    it('goes by the name when the copy has no carrier of that number', async () => {
        expect(names(await ask([{ dot: '777', name: 'New Prime, Inc.', state: 'MO' }]))).toEqual([['NEW PRIME INC']]);
    });

    it('ranks a region by its country too: "NL" is in Canada and in Mexico', async () => {
        const files = new CopyFiles();
        for (const row of [
            carrier(1, { legal_name: 'ATLANTIC NORTE', phy_state: 'NL', phy_country: 'MX' }),
            carrier(2, { legal_name: 'ATLANTIC HAULAGE', phy_state: 'NL', phy_country: 'CA' }),
        ]) files.add(COLUMNS.map((column) => row[column] ?? ''));
        await files.save('b', null, { sleep: async () => {} });
        const employer = { dot: '', name: 'Atlantic', state: 'NL' };
        const answer = await ask([{ ...employer, country: 'CA' }, { ...employer, country: 'MX' }]);
        expect(names(answer).map(([first]) => first)).toEqual(['ATLANTIC HAULAGE', 'ATLANTIC NORTE']);
    });

    it('answers for a full list, each in its place', async () => {
        const employers = Array.from({ length: 25 }, (_, index) => ({ dot: index % 2 ? '3706' : '54283' }));
        expect(names(await ask(employers))).toEqual(employers.map(({ dot }) => [dot === '3706' ? 'NEW PRIME INC' : 'SWIFT TRANSPORTATION LLC']));
    });

    it('reads a value that is no text as none', async () => {
        expect(names(await ask([{ dot: { a: 1 }, name: ['x'], state: null }, null]))).toEqual([[], []]);
    });

    it.each([
        ['there is no copy yet', () => stateRef().delete()],
        ['the copy is laid out for other code', () => stateRef().set({ current: { place: 'b', layout: LAYOUT + 1, loadedAt: LOADED } })],
    ])('answers "none" when %s', async (_why, arrange) => {
        await arrange();
        await expect(ask([{ dot: '3706', name: 'New Prime', state: '' }])).resolves.toEqual({ loadedAt: null, carriers: [[]] });
    });

    it('answers "none" when it cannot read which copy is in use', async () => {
        jest.spyOn(mockFirestore.db, 'collection').mockImplementation(() => { throw Object.assign(new Error('Firestore is down'), { code: 14 }); });
        await expect(ask([{ dot: '3706' }])).resolves.toEqual({ loadedAt: null, carriers: [[]] });
        expect(console.error.mock.calls).toEqual([['[fmcsaCopy] state not read code=14']]);
    });

    it('loses one employer, not the others, to a file it cannot read', async () => {
        mockFiles.delete(pathOf('b', 'dot', dotShard('3706')));
        const answer = await ask([{ dot: '3706', name: 'New Prime', state: '' }, { dot: '', name: 'Swift Transportation', state: 'AZ' }]);
        expect(names(answer)).toEqual([[], ['SWIFT TRANSPORTATION LLC', 'SWIFT TRANSPORTATION INC']]);
        // The code alone: a name in the log would be a driver's past employer.
        expect(console.error.mock.calls).toEqual([['[fmcsaCopy] lookup failed code=404']]);
    });

    it('answers nobody outside the company', async () => {
        await expect(ask([{ dot: '3706' }], { auth: null })).rejects.toMatchObject({ code: 'unauthenticated' });
        mockAccess.mockRejectedValue(new HttpsError('permission-denied', 'No access.'));
        await expect(ask([{ dot: '3706' }])).rejects.toMatchObject({ code: 'permission-denied' });
        expect(mockAccess).toHaveBeenCalledWith(expect.objectContaining({ auth: { uid: 'recruiter-1' } }), 'company-1', 'findFmcsaCarriers');
    });

    it.each([
        ['no company', { companyId: '', employers: [{ dot: '1' }] }],
        ['a path for a company', { companyId: 'a/b', employers: [{ dot: '1' }] }],
        ['no list', { companyId: 'company-1' }],
        ['an empty list', { companyId: 'company-1', employers: [] }],
        ['more than 25 employers', { companyId: 'company-1', employers: Array(26).fill({ dot: '1' }) }],
    ])('refuses %s', async (_what, data) => {
        await expect(ask([], { data })).rejects.toMatchObject({ code: 'invalid-argument' });
    });
});
