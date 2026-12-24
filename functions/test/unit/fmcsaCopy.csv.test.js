/**
 * The census file reader: the same rows, whatever pieces the file arrives in.
 */

const { createCsvReader, MAX_ROW_CHARS } = require('../../fmcsaCopy/csv');

/** Reads `text` in pieces of `size` characters and keeps the named columns. */
function read(text, columns, size) {
    const rows = [];
    let header = null;
    const reader = createCsvReader((fields, width) => {
        if (!header) {
            header = fields;
            return columns.map((column) => fields.indexOf(column));
        }
        rows.push({ fields, width });
        return undefined;
    });
    for (let at = 0; at < text.length; at += size) reader.write(text.slice(at, at + size));
    reader.end();
    return rows;
}

const FILE = [
    'dot,city,"legal ""name""",email',
    '12,Reno,"A, B ""AND"" C\nTRUCKING",a@example.com',
    '13,,,',
    '14,"","PLAIN",last@example.com',
].join('\n');

const EXPECTED = [
    { fields: ['A, B "AND" C\nTRUCKING', '12'], width: 4 },
    { fields: ['', '13'], width: 4 },
    { fields: ['PLAIN', '14'], width: 4 },
];

describe('the census file reader', () => {
    it.each([1, 2, 3, 7, 1000])('reads the chosen columns, in the chosen order, from pieces of %i characters', (size) => {
        expect(read(FILE, ['legal "name"', 'dot'], size)).toEqual(EXPECTED);
        expect(read(`${FILE}\n`, ['legal "name"', 'dot'], size)).toEqual(EXPECTED);
        expect(read(`${FILE.replace(/\n(?=\d|dot)/g, '\r\n')}\r\n\r\n`, ['legal "name"', 'dot'], size)).toEqual(EXPECTED);
    });

    it('tells how many fields a row has, so that a row cut short is seen', () => {
        expect(read('a,b,c\n1,2,3\n4', ['a'], 5)).toEqual([{ fields: ['1'], width: 3 }, { fields: ['4'], width: 1 }]);
    });

    it.each([1, 100])('keeps a row whole when a quote in it is stray (pieces of %i)', (size) => {
        expect(read('a,b\n1,"two"3,four\n5,"six" 7\n', ['b'], size)).toEqual([
            { fields: ['two3'], width: 3 }, { fields: ['six 7'], width: 2 },
        ]);
    });

    it('refuses a file that ends inside quotes', () => {
        expect(() => read('a,b\n1,"never closed', ['a'], 100)).toThrow(expect.objectContaining({ code: 'csv_cut_short' }));
    });

    it('refuses a quote that would swallow the rest of the file', () => {
        const text = `a,b\n1,"${'x'.repeat(MAX_ROW_CHARS + 10)}`;
        expect(() => read(text, ['a'], 300000)).toThrow(expect.objectContaining({ code: 'csv_row_too_long' }));
    });
});
