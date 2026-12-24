/**
 * FMCSA's census for tests: a `fetch` that answers the four addresses the copy
 * asks, in the shapes data.transportation.gov uses. Companies are made up.
 */

const { COLUMNS } = require('../../fmcsaCopy/census');

/** One made-up carrier; `values` replaces its columns. */
function carrier(dot, values = {}) {
    return {
        dot_number: String(dot),
        legal_name: `SAMPLE CARRIER ${dot} LLC`,
        dba_name: '',
        phy_street: `${dot} TEST ROAD`,
        phy_city: 'SPRINGFIELD',
        phy_state: 'OH',
        phy_country: 'US',
        phone: '5550100100',
        cell_phone: '',
        email_address: `office${dot}@example.com`,
        status_code: 'A',
        phy_zip: '45501',
        fax: '',
        ...values,
    };
}

const quoted = (value) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The file as FMCSA's full export has it: upper-case headings, and columns the copy does not keep. */
function exportCsv(carriers) {
    const columns = ['mcs150_date', ...COLUMNS.slice().reverse(), 'nbr_power_unit'];
    const rows = carriers.map((row) => columns.map((column) => quoted(row[column] ?? '1')).join(','));
    return `${[columns.map((column) => column.toUpperCase()).join(','), ...rows].join('\n')}\n`;
}

/** The file as the columns-only address has it. */
function columnsCsv(carriers) {
    const rows = carriers.map((row) => COLUMNS.map((column) => quoted(row[column])).join(','));
    return `${[COLUMNS.map((column) => `"${column}"`).join(','), ...rows].join('\n')}\n`;
}

/** An answer whose body arrives in small pieces and, with `breaksAfter`, breaks off. */
function csvAnswer(text, { breaksAfter = null } = {}) {
    const bytes = Buffer.from(text);
    return {
        status: 200,
        body: (async function* pieces() {
            for (let at = 0; at < bytes.length; at += 1000) {
                if (breaksAfter !== null && at >= breaksAfter) throw new TypeError('terminated');
                yield bytes.subarray(at, at + 1000);
            }
        }()),
    };
}

const refusal = (status) => ({ status, body: null });
const jsonAnswer = (rows) => ({ status: 200, json: async () => rows });

/** Which of the four questions this address asks. */
function questionOf(url) {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('export.csv')) return 'export';
    if (pathname.endsWith('.csv')) return 'columns';
    return searchParams.get('$select') === 'count(*)' ? 'count' : 'live';
}

/**
 * @param {object[]} carriers what the census holds
 * @param {object} [answers] by question (`columns`, `export`, `count`, `live`): a
 *   function of the address, or a list of them, one per time it is asked
 */
function censusServer(carriers, answers = {}) {
    const asked = [];
    const usual = {
        columns: () => csvAnswer(columnsCsv(carriers)),
        export: () => csvAnswer(exportCsv(carriers)),
        count: () => jsonAnswer([{ count: String(carriers.length) }]),
        live: (url) => {
            const wanted = new URL(url).searchParams.get('$where').match(/\d+/g);
            return jsonAnswer(carriers.filter((row) => wanted.includes(row.dot_number)));
        },
    };
    const fetchImpl = async (url) => {
        const question = questionOf(url);
        asked.push(question);
        const planned = answers[question];
        const answer = Array.isArray(planned) ? planned.shift() : planned;
        return (answer || usual[question])(url);
    };
    return { asked, fetchImpl };
}

module.exports = { carrier, columnsCsv, exportCsv, csvAnswer, refusal, jsonAnswer, censusServer };
