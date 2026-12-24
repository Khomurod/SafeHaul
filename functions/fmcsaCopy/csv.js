/**
 * Reads a CSV that is far too big to hold (FMCSA's census is gigabytes), a
 * piece of text at a time: quoted fields, doubled quotes, line breaks inside
 * quotes, CRLF or LF.
 *
 * Only the chosen columns are cut out of a row. The census has 147 and the copy
 * keeps 13, so reading the rest would be most of the work.
 */

/** Longer than any real row: a quote that never closes would otherwise swallow the file. */
const MAX_ROW_CHARS = 1024 * 1024;

const QUOTE = 34;
const COMMA = 44;
const LF = 10;
const CR = 13;

class CsvError extends Error {
    /** @param {'csv_row_too_long'|'csv_cut_short'} code */
    constructor(code, message) {
        super(message);
        this.name = 'CsvError';
        this.code = code;
    }
}

/** Where an unquoted stretch ends: the next comma or line break, or the end of the text. */
function fieldEnd(text, from) {
    let at = from;
    while (at < text.length) {
        const code = text.charCodeAt(at);
        if (code === COMMA || code === LF || code === CR) break;
        at += 1;
    }
    return at;
}

/**
 * @param {(fields: string[], width: number) => (number[]|void)} onRow called with
 *   each row's chosen fields, in the chosen order, and how many fields the row
 *   has. For the first row, the header, every field is given, and the answer is
 *   the positions to choose from then on.
 * @returns {{ write: (text: string) => void, end: () => void }}
 */
function createCsvReader(onRow) {
    let rest = '';
    let chosen = null;

    /** Reads the row at `start`. The position after it, or -1 when it is not all there yet. */
    function readRow(text, start, isLast) {
        const fields = chosen ? new Array(chosen.count).fill('') : [];
        let at = start;
        let column = 0;
        for (;;) {
            let value = null;
            const place = chosen ? chosen.places[column] : column;
            if (text.charCodeAt(at) === QUOTE) {
                const opened = at + 1;
                let from = opened;
                let doubled = false;
                let close = text.indexOf('"', from);
                while (close !== -1 && text.charCodeAt(close + 1) === QUOTE) {
                    doubled = true;
                    from = close + 2;
                    close = text.indexOf('"', from);
                }
                // The last quote we hold may be the first of a doubled pair.
                if (close === -1 || (close === text.length - 1 && !isLast)) return -1;
                // A stray quote in a badly written file closes the field early: what
                // follows still belongs to it, and is no row of its own.
                at = fieldEnd(text, close + 1);
                if (place !== undefined) {
                    value = text.slice(opened, close);
                    if (doubled) value = value.replace(/""/g, '"');
                    value += text.slice(close + 1, at);
                }
            } else {
                const from = at;
                at = fieldEnd(text, at);
                if (place !== undefined) value = text.slice(from, at);
            }
            if (place !== undefined) fields[place] = value;
            column += 1;

            if (at >= text.length && !isLast) return -1;
            const after = text.charCodeAt(at);
            if (after === COMMA) {
                at += 1;
                continue;
            }
            if (after === CR) {
                if (at + 1 >= text.length && !isLast) return -1;
                at += 1;
            }
            const isBlank = column === 1 && (at === start || (after === CR && at === start + 1));
            if (text.charCodeAt(at) === LF) at += 1;
            // A blank line, as after the last row of some exports, is no row.
            if (!isBlank) finishRow(fields, column);
            return at;
        }
    }

    function finishRow(fields, width) {
        const positions = onRow(fields, width);
        if (chosen) return;
        const places = [];
        (positions || []).forEach((position, index) => { places[position] = index; });
        chosen = { places, count: (positions || []).length };
    }

    function read(text, isLast) {
        let at = 0;
        while (at < text.length) {
            const next = readRow(text, at, isLast);
            if (next === -1) break;
            at = next;
        }
        rest = text.slice(at);
        if (rest.length > MAX_ROW_CHARS) throw new CsvError('csv_row_too_long', 'A row of the file never ends.');
    }

    return {
        write(text) {
            read(rest + text, false);
        },
        end() {
            const last = rest;
            read(last, true);
            if (rest) throw new CsvError('csv_cut_short', 'The file ends in the middle of a row.');
        },
    };
}

module.exports = { createCsvReader, CsvError, MAX_ROW_CHARS };
