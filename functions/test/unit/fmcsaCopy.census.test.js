/**
 * The census download: which address is asked when, and what is refused.
 *
 * A file that arrives incomplete without an error is the case to fear: it would
 * replace a good copy with one that lacks thousands of companies.
 */

const {
    COLUMNS, downloadCensus, countCarriers, liveCarriers, problemWith,
} = require('../../fmcsaCopy/census');
const {
    carrier, columnsCsv, csvAnswer, refusal, jsonAnswer, censusServer,
} = require('../helpers/fmcsaCensusServer');

const CARRIERS = Array.from({ length: 200 }, (_, index) => carrier(1000 + index));
CARRIERS[7] = carrier(1007, { legal_name: 'COMMA, "QUOTED" & SONS INC', dba_name: 'Перевозки' });

const sleep = jest.fn(async () => {});

/** Downloads from this server; `kept` is what the accepted file held. */
async function download(server, { usual = 200, minutes = 20 } = {}) {
    const result = await downloadCensus({
        startFiles: () => {
            const rows = [];
            return { rows, add: (row) => rows.push(row) };
        },
        deadlineAt: Date.now() + minutes * 60 * 1000,
        usual,
        fetchImpl: server.fetchImpl,
        sleep,
    });
    return { ...result, kept: result.files.rows };
}

const stored = CARRIERS.map((row) => COLUMNS.map((column) => row[column]));

beforeEach(() => {
    jest.clearAllMocks();
});

describe('downloading the census', () => {
    it('asks for our columns only, and keeps every carrier as FMCSA has it', async () => {
        const server = censusServer(CARRIERS);
        const { kept, stats, expected, tried } = await download(server);

        expect(kept).toEqual(stored);
        expect(expected).toBe(200);
        expect(stats).toEqual(expect.objectContaining({ source: 'columns', carriers: 200, named: 200, emails: 200, unreadable: 0 }));
        expect(tried).toEqual([]);
        expect(server.asked).toEqual(['columns', 'count']);
    });

    it('takes the full export when the first address refuses, and finds the same columns in it', async () => {
        const server = censusServer(CARRIERS, { columns: () => refusal(429) });
        const { kept, stats, tried } = await download(server);

        expect(kept).toEqual(stored);
        expect(stats.source).toBe('export');
        expect(tried).toEqual(['columns:http_429']);
    });

    it('reads a number the export writes with commas', async () => {
        const big = carrier(4000123, { dot_number: '4,000,123' });
        const { kept } = await download(censusServer([...CARRIERS, big]));
        expect(kept[200][0]).toBe('4000123');
    });

    it('starts from nothing after a download that broke off', async () => {
        const server = censusServer(CARRIERS, {
            columns: [() => csvAnswer(columnsCsv(CARRIERS), { breaksAfter: 5000 })],
            export: () => refusal(503),
        });
        const { kept, tried } = await download(server);

        expect(kept).toHaveLength(200);
        expect(tried).toEqual(['columns:broke_off', 'export:http_503']);
        expect(server.asked).toEqual(['columns', 'export', 'columns', 'count']);
    });

    it('does not ask an address again that no longer has our columns', async () => {
        const renamed = columnsCsv(CARRIERS).replace('"email_address"', '"contact"');
        const server = censusServer(CARRIERS, { columns: () => csvAnswer(renamed), export: [() => refusal(500)] });
        const { tried } = await download(server);

        expect(tried).toEqual(['columns:columns_missing', 'export:http_500']);
        expect(server.asked).toEqual(['columns', 'export', 'export', 'count']);
    });

    it('gives up when both addresses keep refusing, naming every try', async () => {
        const server = censusServer(CARRIERS, { columns: () => refusal(429), export: () => refusal(503) });

        await expect(download(server)).rejects.toMatchObject({
            code: 'http_503',
            tried: ['columns:http_429', 'export:http_503', 'columns:http_429', 'export:http_503', 'columns:http_429', 'export:http_503'],
        });
        expect(sleep).toHaveBeenCalledTimes(5);
    });

    it('starts no download that could not finish in time', async () => {
        const server = censusServer(CARRIERS);
        await expect(download(server, { minutes: 1 })).rejects.toMatchObject({ code: 'too_slow' });
        expect(server.asked).toEqual([]);
    });
});

describe('a file that is not whole', () => {
    const whole = columnsCsv(CARRIERS);
    const failing = (text, answers) => censusServer(CARRIERS, { columns: () => csvAnswer(text), export: () => refusal(404), ...answers });
    const rows = (count) => `${whole.split('\n').slice(0, count + 1).join('\n')}\n`;

    it('is refused when it ends in the middle of a row', async () => {
        await expect(download(failing(whole.slice(0, -40)))).rejects.toMatchObject({
            tried: expect.arrayContaining(['columns:csv_cut_short']),
        });
    });

    it('is refused when it ends early between two rows', async () => {
        await expect(download(failing(rows(198)))).rejects.toMatchObject({
            code: 'too_few_carriers', tried: expect.arrayContaining(['columns:too_few_carriers:198']),
        });
    });

    it('is refused when it is a little short and FMCSA will not say how many there are', async () => {
        await expect(download(failing(rows(198), { count: () => refusal(429) }))).rejects.toMatchObject({ code: 'too_few_carriers' });
        await expect(download(failing(whole, { count: () => refusal(429) }))).resolves.toMatchObject({ expected: null });
    });

    it('is refused when it is empty', async () => {
        await expect(download(failing(''))).rejects.toMatchObject({ code: expect.stringMatching(/columns_missing|http_404/) });
    });
});

describe('problemWith', () => {
    const stats = { carriers: 1000, named: 1000, emails: 660, unreadable: 0 };

    it('accepts a whole file', () => {
        expect(problemWith(stats, { usual: 1000, expected: 1001 })).toBeNull();
        expect(problemWith(stats, { usual: 1000 })).toBeNull();
    });

    it('refuses one a little short of FMCSA\'s own count', () => {
        expect(problemWith(stats, { usual: 1000, expected: 1003 })).toBe('too_few_carriers');
    });

    it('accepts a list FMCSA has cleaned up, by its own count, but not one that lost a fifth', () => {
        expect(problemWith(stats, { usual: 1100, expected: 1000 })).toBeNull();
        expect(problemWith(stats, { usual: 1100 })).toBe('too_few_carriers');
        expect(problemWith(stats, { usual: 1300, expected: 1000 })).toBe('too_few_carriers');
    });

    it.each([
        ['names', { named: 500 }, 'columns_empty'],
        ['emails', { emails: 10 }, 'columns_empty'],
        ['readable rows', { unreadable: 5 }, 'unreadable_rows'],
    ])('refuses one that lost its %s', (_what, lost, problem) => {
        expect(problemWith({ ...stats, ...lost }, { usual: 1000 })).toBe(problem);
    });
});

describe('small questions to the live census', () => {
    it('counts the carriers', async () => {
        await expect(countCarriers({ ...censusServer(CARRIERS), sleep })).resolves.toBe(200);
    });

    it('asks again after a refusal, and has no answer when FMCSA keeps refusing', async () => {
        const patient = censusServer(CARRIERS, { count: [() => refusal(429), () => { throw new TypeError('fetch failed'); }] });
        await expect(countCarriers({ ...patient, sleep })).resolves.toBe(200);
        expect(patient.asked).toHaveLength(3);

        const refused = censusServer(CARRIERS, { count: () => refusal(429), live: () => refusal(429) });
        await expect(countCarriers({ ...refused, sleep })).resolves.toBeNull();
        await expect(liveCarriers(['1000'], { ...refused, sleep })).resolves.toBeNull();
    });

    it('lets go of every request, the refused ones too', async () => {
        const server = censusServer(CARRIERS, { count: [() => refusal(503)] });
        const signals = [];
        const fetchImpl = (url, options) => {
            signals.push(options.signal);
            return server.fetchImpl(url);
        };
        await countCarriers({ fetchImpl, sleep });
        expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    });

    it('has no count when the answer is not a number', async () => {
        const server = censusServer(CARRIERS, { count: () => jsonAnswer([]) });
        await expect(countCarriers({ ...server, sleep })).resolves.toBeNull();
    });
});
