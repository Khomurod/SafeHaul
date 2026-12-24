/**
 * The copy itself: small compressed files in the project's own Storage, under
 * `fmcsa-copy/`, which no Storage rule opens to a browser.
 *
 * One lookup reads one file. Each carrier is kept twice:
 * - `dot/<n>`: by USDOT number;
 * - `name/<n>`: by the beginning of its legal name and, where that leads to
 *   another file, of its trade name (`./names.js`).
 *
 * There are two places, `a` and `b`. The copy in use stays as it is while the
 * next one is written over the other, and `./refresh.js` then names the new one
 * as the copy in use. So nobody reads a half-written copy, and the one before
 * stays.
 */

const { promisify } = require('util');
const zlib = require('zlib');

const { storage } = require('../firebaseAdmin');
const { nameKey, nameShard } = require('./names');
const { COLUMNS } = require('./census');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

/** Changes with the shape of the files: a copy of another shape is not read, and is loaded again. */
const LAYOUT = 1;
const SHARDS = Object.freeze({ dot: 1024, name: 2048 });

const LEGAL = COLUMNS.indexOf('legal_name');
const TRADE = COLUMNS.indexOf('dba_name');

/** Files written or read at once. */
const AT_ONCE = 24;
/** Rows gathered as text before they are packed: millions of small strings would fill the memory. */
const ROWS_IN_PIECE = 100;
const WRITE_TRIES = 4;

const dotShard = (dot) => Number(dot) % SHARDS.dot;

const pathOf = (place, kind, shard) => `fmcsa-copy/${place}/${kind}/${String(shard).padStart(4, '0')}.json.gz`;

/** Runs `work` over the numbers 0 to `count` - 1, some at a time. */
async function forEachShard(count, work) {
    let next = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (next < count) {
            const shard = next;
            next += 1;
            await work(shard);
        }
    }));
}

/** One file's rows, gathered in memory. */
class Shard {
    constructor() {
        this.lines = [];
        this.pieces = [];
    }

    add(line) {
        this.lines.push(line);
        if (this.lines.length >= ROWS_IN_PIECE) this.pack();
    }

    pack() {
        if (this.lines.length === 0) return;
        this.pieces.push(Buffer.from(`${this.pieces.length > 0 ? ',\n' : ''}${this.lines.join(',\n')}`));
        this.lines = [];
    }

    toJson() {
        this.pack();
        return Buffer.concat([Buffer.from('['), ...this.pieces, Buffer.from(']')]);
    }
}

const emptyShards = (count) => Array.from({ length: count }, () => new Shard());

async function writeFile(path, bytes, sleep) {
    for (let turn = 1; ; turn += 1) {
        try {
            await storage.bucket().file(path).save(bytes, {
                resumable: false, contentType: 'application/gzip', metadata: { cacheControl: 'private, no-store' },
            });
            return;
        } catch (error) {
            if (turn >= WRITE_TRIES) throw error;
            await sleep(turn * 1000);
        }
    }
}

/** The rows of one file of a copy. */
async function readShard(place, kind, shard) {
    const [bytes] = await storage.bucket().file(pathOf(place, kind, shard)).download();
    return JSON.parse(await gunzip(bytes));
}

/** What changed between two sets of rows, by USDOT number. */
function countChanges(rows, before) {
    const old = new Map(before.map((row) => [row[0], JSON.stringify(row)]));
    const changes = { added: 0, changed: 0, removed: 0 };
    for (const row of rows) {
        const was = old.get(row[0]);
        if (was === undefined) changes.added += 1;
        else if (was !== JSON.stringify(row)) changes.changed += 1;
        old.delete(row[0]);
    }
    changes.removed = old.size;
    return changes;
}

/** A new copy, gathered row by row and then written whole. */
class CopyFiles {
    constructor() {
        this.dot = emptyShards(SHARDS.dot);
        this.name = emptyShards(SHARDS.name);
    }

    /** @param {string[]} row one carrier, its values in the order of `COLUMNS` */
    add(row) {
        this.dot[dotShard(row[0])].add(JSON.stringify(row));

        const legal = nameKey(row[LEGAL]);
        const trade = nameKey(row[TRADE]);
        // The keys go first in the row, so that a search does not work them out again.
        const line = JSON.stringify([legal, trade, ...row]);
        const shards = new Set([legal, trade].filter(Boolean).map((key) => nameShard(key, SHARDS.name)));
        for (const shard of shards) this.name[shard].add(line);
    }

    /**
     * Writes every file to `place`, letting go of each as it is written.
     * @param {string} place
     * @param {string|null} before the place of the copy in use, to count what changed
     * @returns {Promise<{ added: number, changed: number, removed: number }|null>}
     *   null with no copy in use, or when a file of it cannot be read: a damaged
     *   copy is the one that most needs replacing
     */
    async save(place, before, { sleep }) {
        let totals = before ? { added: 0, changed: 0, removed: 0 } : null;
        await forEachShard(SHARDS.dot, async (shard) => {
            const json = this.dot[shard].toJson();
            this.dot[shard] = null;
            const old = totals && await readShard(before, 'dot', shard).catch(() => null);
            if (!old) totals = null;
            // Another file may have failed while this one was read.
            if (totals) {
                const changes = countChanges(JSON.parse(json), old);
                for (const key of Object.keys(totals)) totals[key] += changes[key];
            }
            await writeFile(pathOf(place, 'dot', shard), await gzip(json), sleep);
        });
        await forEachShard(SHARDS.name, async (shard) => {
            const json = this.name[shard].toJson();
            this.name[shard] = null;
            await writeFile(pathOf(place, 'name', shard), await gzip(json), sleep);
        });
        return totals;
    }
}

module.exports = { LAYOUT, SHARDS, CopyFiles, countChanges, dotShard, readShard, pathOf };
