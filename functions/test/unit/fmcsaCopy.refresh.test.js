/**
 * The copy of FMCSA's census, from the download to a lookup in it.
 *
 * Pinned: a new copy is used only after it is whole and has been tried; whatever
 * fails, the copy in use stays and still answers; a new one is due after three
 * months; the owner is told once per reason. Storage and Firestore are in
 * memory, and the companies are made up.
 */

jest.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: jest.fn((_options, run) => run) }));

const { createFirestoreMock } = require('../helpers/firestoreMock');

const mockFirestore = createFirestoreMock();
const mockBucket = { files: new Map(), failsOn: null };
jest.mock('../../firebaseAdmin', () => ({
    admin: mockFirestore.admin,
    db: mockFirestore.db,
    storage: {
        bucket: () => ({
            file: (path) => ({
                save: async (bytes) => {
                    if (mockBucket.failsOn?.(path)) throw new Error('Storage is down');
                    mockBucket.files.set(path, bytes);
                },
                download: async () => {
                    if (!mockBucket.files.has(path)) throw new Error(`No such file: ${path}`);
                    return [mockBucket.files.get(path)];
                },
            }),
        }),
    },
}));

const mockSettings = { readSettings: jest.fn(), readBotToken: jest.fn() };
jest.mock('../../ops/alertSettings', () => mockSettings);
const mockSend = jest.fn();
jest.mock('../../ops/telegram', () => ({ sendMessage: (...args) => mockSend(...args) }));

const { refreshCopy, stateRef } = require('../../fmcsaCopy/refresh');
const { carrierByDot, carriersByName } = require('../../fmcsaCopy/lookup');
const {
    carrier, columnsCsv, csvAnswer, refusal, jsonAnswer, censusServer,
} = require('../helpers/fmcsaCensusServer');

const NOW = Date.parse('2026-12-25T10:50:00Z');
const DAY = 24 * 60 * 60 * 1000;

const HUNT = carrier(80806, { legal_name: 'J B HUNT TRANSPORT INC', phy_state: 'AR' });
const HUNT_LOCAL = carrier(900001, { legal_name: 'J.B. HUNT TRANSPORT SERVICES LLC', phy_state: 'TX' });
const PRIME_CLOSED = carrier(900002, { legal_name: 'PRIME LLC', phy_state: 'MO', status_code: 'I' });
const PRIME = carrier(3706, { legal_name: 'NEW PRIME INC', dba_name: 'PRIME INC', phy_state: 'MO' });
const PRIME_ELSEWHERE = carrier(900003, { legal_name: 'PRIME CO', phy_state: 'GA' });
// "T1255" and "AB" share a file, so "AB TRUCKING" is met there by chance.
const SHORT_NAMED = carrier(900004, { legal_name: 'AB TRUCKING', dba_name: 'T1255NAME' });
const NAMED = [HUNT, HUNT_LOCAL, PRIME_CLOSED, PRIME, PRIME_ELSEWHERE, SHORT_NAMED];
const CARRIERS = [...NAMED, ...Array.from({ length: 200 }, (_, index) => carrier(1000 + index))];

const sleep = async () => {};
const run = (server, now = NOW) => refreshCopy({
    now, deps: { fetchImpl: server.fetchImpl, sleep, sampleOneIn: 5, usualCarriers: 200 },
});
const state = async () => (await stateRef().get()).data();
const place = async () => (await state()).current.place;
const told = () => mockSend.mock.calls.map(([, , text]) => text);

beforeEach(async () => {
    jest.resetAllMocks();
    mockBucket.files.clear();
    mockBucket.failsOn = null;
    await stateRef().delete();
    mockSettings.readSettings.mockResolvedValue({ telegram: { chatId: 222 } });
    mockSettings.readBotToken.mockResolvedValue('test-token');
    mockSend.mockResolvedValue(undefined);
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('the first copy', () => {
    it('is loaded, tried, compared with the live census and put in use', async () => {
        const attempt = await run(censusServer(CARRIERS));

        expect(attempt).toEqual(expect.objectContaining({ status: 'done', carriers: 206, expected: 206, changes: null }));
        expect(attempt.check.companies).toBeGreaterThan(10);
        expect(attempt.check.byNumber).toBe(attempt.check.companies);
        expect(attempt.live).toEqual({ asked: attempt.check.companies, same: attempt.check.companies, different: {} });
        expect(await state()).toEqual(expect.objectContaining({
            current: { place: 'a', layout: 1, loadedAt: new Date(NOW).toISOString(), carriers: 206 },
            failures: 0, retryAt: 0, leaseUntil: 0,
        }));
        expect(told()).toEqual([expect.stringContaining('копия базы FMCSA загружена. Компаний: 206, у самой FMCSA 206.')]);
    });

    it('is on record as done from the moment it is in use', async () => {
        let recorded = null;
        await run(censusServer(CARRIERS, {
            live: async () => {
                recorded = recorded || await state();
                return refusal(429);
            },
        }));
        expect(recorded.current.place).toBe('a');
        expect(recorded.attempt).toEqual(expect.objectContaining({ status: 'done', carriers: 206 }));
        expect(recorded.untold).toContain('Компаний: 206');
        expect((await state()).untold).toBeNull();
    });

    it('is put in use also when the live census will not answer', async () => {
        const attempt = await run(censusServer(CARRIERS, { count: () => refusal(429), live: () => refusal(429) }));

        expect(attempt).toEqual(expect.objectContaining({ status: 'done', expected: null, live: { asked: 0, same: 0, different: {} } }));
        expect(told()).toEqual([expect.stringContaining('она не ответила')]);
    });

    it('names the columns in which the live census differs, and is still used', async () => {
        const server = censusServer(CARRIERS, {
            live: (url) => jsonAnswer(CARRIERS
                .filter((row) => url.includes(row.dot_number))
                .map((row) => ({ ...row, email_address: 'new@example.com' }))),
        });
        const { live, check } = await run(server);
        expect(live).toEqual({ asked: check.companies, same: 0, different: { email_address: check.companies } });
        expect(await place()).toBe('a');
    });

    it('is not needed again for three months', async () => {
        await run(censusServer(CARRIERS));
        const later = censusServer(CARRIERS);

        await expect(run(later, NOW + 89 * DAY)).resolves.toEqual({ status: 'not_due' });
        expect(later.asked).toEqual([]);
        await expect(run(later, NOW + 90 * DAY)).resolves.toEqual(expect.objectContaining({ status: 'done' }));
    });
});

describe('looking companies up in the copy', () => {
    beforeEach(async () => {
        await run(censusServer(CARRIERS));
    });

    it('finds one by its USDOT number, as FMCSA answers it', async () => {
        await expect(carrierByDot('a', ' 0080806 ')).resolves.toEqual(HUNT);
        await expect(carrierByDot('a', 81830)).resolves.toBeNull();
        await expect(carrierByDot('a', 'none')).resolves.toBeNull();
    });

    it('finds one however its name is written, the exact name first', async () => {
        await expect(carriersByName('a', { name: 'J.B. Hunt Transport, Inc.', state: 'TX' })).resolves.toEqual([HUNT, HUNT_LOCAL]);
        await expect(carriersByName('a', { name: 'JB Hunt', state: 'TX' })).resolves.toEqual([HUNT_LOCAL, HUNT]);
    });

    it('finds one by its trade name, and puts the state and then an open business first', async () => {
        await expect(carriersByName('a', { name: 'Prime Inc', state: 'MO' })).resolves.toEqual([PRIME, PRIME_CLOSED, PRIME_ELSEWHERE]);
        await expect(carriersByName('a', { name: 'New Prime' })).resolves.toEqual([PRIME]);
    });

    it('takes a short name only for the whole name', async () => {
        await expect(carriersByName('a', { name: 'AB' })).resolves.toEqual([]);
        await expect(carriersByName('a', { name: 'AB Trucking' })).resolves.toEqual([SHORT_NAMED]);
    });

    it('offers five at most, and nothing for a name it does not have', async () => {
        await expect(carriersByName('a', { name: 'Sample Carrier' })).resolves.toHaveLength(5);
        await expect(carriersByName('a', { name: 'Nobody Knows This Company' })).resolves.toEqual([]);
        await expect(carriersByName('a', { name: ' .. ' })).resolves.toEqual([]);
    });
});

describe('the next copy', () => {
    const RENEWED = [
        ...CARRIERS.filter((row) => row !== HUNT_LOCAL).map((row) => (row === HUNT ? { ...HUNT, email_address: 'new@example.com' } : row)),
        carrier(4000001), carrier(4000002),
    ];

    beforeEach(async () => {
        await run(censusServer(CARRIERS));
        mockSend.mockClear();
    });

    it('goes beside the one in use, counts what changed and takes its place', async () => {
        const attempt = await run(censusServer(RENEWED), NOW + 90 * DAY);

        expect(attempt.changes).toEqual({ added: 2, changed: 1, removed: 1 });
        expect(await place()).toBe('b');
        await expect(carrierByDot('b', 80806)).resolves.toEqual(expect.objectContaining({ email_address: 'new@example.com' }));
        // The one before stays as it was.
        await expect(carrierByDot('a', 80806)).resolves.toEqual(HUNT);
        expect(told()).toEqual([expect.stringContaining('Новых: 2, изменились: 1, исчезли: 1.')]);
    });

    it('replaces one that has a damaged file, without the count of changes', async () => {
        const damaged = [...mockBucket.files.keys()].find((path) => path.startsWith('fmcsa-copy/a/dot/'));
        mockBucket.files.delete(damaged);
        const attempt = await run(censusServer(RENEWED), NOW + 90 * DAY);

        expect(attempt).toEqual(expect.objectContaining({ status: 'done', changes: null }));
        expect(await place()).toBe('b');
    });

    it('stops comparing with a slow FMCSA before the time is up, and is reported as done', async () => {
        const clock = jest.spyOn(Date, 'now');
        const server = censusServer(RENEWED, {
            live: (url) => {
                clock.mockReturnValue(Number.MAX_SAFE_INTEGER);
                return jsonAnswer(RENEWED.filter((row) => url.includes(row.dot_number)));
            },
        });
        const { status, check, live } = await run(server, NOW + 90 * DAY);

        expect(status).toBe('done');
        expect(check.companies).toBeGreaterThan(25);
        expect(live.asked).toBe(25);
        expect((await state()).attempt.status).toBe('done');
    });

    it.each([
        ['FMCSA refuses', () => censusServer(RENEWED, { columns: () => refusal(429), export: () => refusal(429) }), 'http_429'],
        ['the file lacks companies', () => censusServer(RENEWED, { columns: () => csvAnswer(columnsCsv(RENEWED.slice(0, 200))), export: () => refusal(503) }), 'http_503'],
        ['Storage fails halfway', () => {
            mockBucket.failsOn = (path) => path.startsWith('fmcsa-copy/b/name/');
            return censusServer(RENEWED);
        }, 'error_Error'],
    ])('does not replace the one in use when %s', async (_what, serverFor, code) => {
        const before = (await state()).current;
        const attempt = await run(serverFor(), NOW + 90 * DAY);

        expect(attempt).toEqual(expect.objectContaining({ status: 'failed', code }));
        expect((await state()).current).toEqual(before);
        await expect(carrierByDot(await place(), 80806)).resolves.toEqual(HUNT);
        expect(told()).toEqual([expect.stringContaining('Работает прежняя копия.')]);
    });

    it('does not replace the one in use when it differs from the file', async () => {
        const save = mockBucket.files.set.bind(mockBucket.files);
        // Every file of the new place holds what the old place holds: nothing new arrived.
        jest.spyOn(mockBucket.files, 'set').mockImplementation((path) => save(path, mockBucket.files.get(path.replace('/b/', '/a/'))));
        const changedAll = CARRIERS.map((row) => ({ ...row, phone: '5550109999' }));

        await expect(run(censusServer(changedAll), NOW + 90 * DAY)).resolves.toEqual(expect.objectContaining({ code: 'copy_differs' }));
        expect(await place()).toBe('a');
    });
});

describe('after a failure', () => {
    const refusing = () => censusServer(CARRIERS, { columns: () => refusal(429), export: () => refusal(429) });

    it('tries again later and later, and tells of one reason once', async () => {
        let now = NOW;
        const waits = [];
        for (let failure = 0; failure < 5; failure += 1) {
            await expect(run(refusing(), now)).resolves.toEqual(expect.objectContaining({ status: 'failed' }));
            const { retryAt } = await state();
            waits.push((retryAt - now) / (60 * 60 * 1000));
            await expect(run(refusing(), retryAt - 1)).resolves.toEqual({ status: 'not_due' });
            now = retryAt;
        }
        expect(waits).toEqual([5, 24, 24, 168, 168]);
        expect(told()).toEqual([expect.stringContaining('FMCSA отказала: слишком много запросов')]);

        await expect(run(censusServer(CARRIERS), now)).resolves.toEqual(expect.objectContaining({ status: 'done' }));
        expect(await state()).toEqual(expect.objectContaining({ failures: 0, toldFailure: null }));
    });

    it('starts no second run beside one that is still going', async () => {
        await stateRef().set({ leaseUntil: NOW + 1000, attempt: { status: 'running' } });
        await expect(run(censusServer(CARRIERS))).resolves.toEqual({ status: 'not_due' });
    });

    it('tells of a run that was stopped before it could say so', async () => {
        await stateRef().set({ leaseUntil: NOW - 1, retryAt: NOW - 1, failures: 1, attempt: { status: 'running' } });
        await expect(run(censusServer(CARRIERS))).resolves.toEqual(expect.objectContaining({ status: 'done' }));
        expect(told()[0]).toContain('загрузка не успела закончиться');
    });

    it('works the same with no chat connected, or one that will not take a message', async () => {
        mockSettings.readSettings.mockResolvedValue({});
        await expect(run(refusing())).resolves.toEqual(expect.objectContaining({ status: 'failed' }));
        expect(mockSend).not.toHaveBeenCalled();

        mockSettings.readSettings.mockResolvedValue({ telegram: { chatId: 222 } });
        mockSend.mockRejectedValue(Object.assign(new Error('blocked'), { code: 'blocked' }));
        await expect(run(censusServer(CARRIERS), NOW + DAY)).resolves.toEqual(expect.objectContaining({ status: 'done' }));
    });

    it('sends a message that did not arrive at the next look, once', async () => {
        mockSend.mockRejectedValueOnce(Object.assign(new Error('down'), { code: 'unreachable' }));
        await run(censusServer(CARRIERS));
        mockSend.mockClear();

        await expect(run(censusServer(CARRIERS), NOW + DAY)).resolves.toEqual({ status: 'not_due' });
        await run(censusServer(CARRIERS), NOW + 2 * DAY);
        expect(told()).toEqual([expect.stringContaining('копия базы FMCSA загружена')]);
    });
});
