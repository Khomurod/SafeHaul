#!/usr/bin/env node
/**
 * Renders the News & Insights product covers: every `.cover` in covers.html,
 * 1600 x 1000, to functions/blog/media/covers/<id>.png, where the blog
 * function serves them at /news/covers/<id>.png (functions/blog/publicApi.js).
 *
 *   node scripts/news-covers/render.mjs            # every cover
 *   node scripts/news-covers/render.mjs overview   # only the ones named
 *
 * The covers are made once and committed: nothing runs this in CI or on
 * deploy, and functions/test/unit/blogProductCovers.test.js checks the files
 * it wrote. A redrawn cover ships with the functions, at the merge. It uses
 * Playwright's Chromium, or the browser named by `PW_CHROMIUM_EXECUTABLE`, as
 * playwright.config.cjs does. The page is a local file with the site's own
 * fonts, and the render stops unless both faces loaded, so a cover never comes
 * out in a substitute font. One browser build renders the same bytes every
 * time.
 *
 * A screenshot is a full-colour PNG. The screens are flat colour and text, so
 * each is reduced here to a palette of at most 256 colours (median cut, each
 * colour the most common one in its box, which keeps the app's flat colours
 * exact) and written as an indexed PNG. That keeps every cover well under its
 * 200 KB budget without a new dependency: Node's zlib is the codec.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(here, 'covers.html');
const OUT_DIR = join(here, '../../functions/blog/media/covers');
const WIDTH = 1600;
const HEIGHT = 1000;
const MAX_BYTES = 200 * 1024;
const MAX_COLOURS = 256;

/* -------------------------------------------------------------------------- */
/* PNG: read Chromium's 8-bit RGB(A) output, write an indexed image            */
/* -------------------------------------------------------------------------- */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
}

function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
}

/** The pixels of a non-interlaced 8-bit RGB or RGBA PNG, as 0xRRGGBB numbers. */
function decodePng(png) {
    if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
    let width = 0;
    let height = 0;
    let channels = 0;
    const data = [];
    for (let at = 8; at < png.length;) {
        const length = png.readUInt32BE(at);
        const type = png.toString('ascii', at + 4, at + 8);
        const body = png.subarray(at + 8, at + 8 + length);
        if (type === 'IHDR') {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            channels = { 2: 3, 6: 4 }[body[9]] || 0;
            if (body[8] !== 8 || !channels || body[12] !== 0) throw new Error('unexpected PNG format');
        } else if (type === 'IDAT') {
            data.push(body);
        }
        at += 12 + length;
    }
    const raw = inflateSync(Buffer.concat(data));
    const stride = width * channels;
    const pixels = new Uint32Array(width * height);
    let previous = new Uint8Array(stride);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        const line = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
        for (let i = 0; i < stride; i += 1) {
            const left = i >= channels ? line[i - channels] : 0;
            const up = previous[i];
            const upLeft = i >= channels ? previous[i - channels] : 0;
            const add = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
            line[i] = (line[i] + add) & 0xff;
        }
        for (let x = 0; x < width; x += 1) {
            const i = x * channels;
            if (channels === 4 && line[i + 3] !== 255) throw new Error('a cover must be opaque');
            pixels[y * width + x] = (line[i] << 16) | (line[i + 1] << 8) | line[i + 2];
        }
        previous = line;
    }
    return { width, height, pixels };
}

function encodeIndexedPng({ width, height, palette, indices }) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // bit depth
    header[9] = 3; // indexed colour
    const plte = Buffer.alloc(palette.length * 3);
    palette.forEach((colour, i) => {
        plte[i * 3] = colour >> 16;
        plte[i * 3 + 1] = (colour >> 8) & 0xff;
        plte[i * 3 + 2] = colour & 0xff;
    });
    const raw = Buffer.alloc(height * (width + 1));
    for (let y = 0; y < height; y += 1) {
        raw[y * (width + 1)] = 0; // no filter: the best choice for palette rows
        raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
    }
    return Buffer.concat([
        SIGNATURE,
        chunk('IHDR', header),
        chunk('PLTE', plte),
        chunk('IDAT', deflateSync(raw, { level: 9, memLevel: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

/* -------------------------------------------------------------------------- */
/* Median cut                                                                  */
/* -------------------------------------------------------------------------- */

const channel = (colour, c) => (colour >> (16 - 8 * c)) & 0xff;

function boxOf(entries) {
    const low = [255, 255, 255];
    const high = [0, 0, 0];
    let count = 0;
    for (const [colour, n] of entries) {
        count += n;
        for (let c = 0; c < 3; c += 1) {
            low[c] = Math.min(low[c], channel(colour, c));
            high[c] = Math.max(high[c], channel(colour, c));
        }
    }
    const ranges = high.map((h, c) => h - low[c]);
    const widest = ranges.indexOf(Math.max(...ranges));
    return { entries, count, widest, range: ranges[widest] };
}

/** At most `limit` colours for the image, each the most common one in its box. */
function medianCut(pixels, limit) {
    const counts = new Map();
    for (const colour of pixels) counts.set(colour, (counts.get(colour) || 0) + 1);
    const boxes = [boxOf([...counts])];
    while (boxes.length < limit) {
        // Split the box where a cut does most: many pixels over a wide range.
        let pick = -1;
        for (let i = 0; i < boxes.length; i += 1) {
            const box = boxes[i];
            if (box.entries.length < 2) continue;
            if (pick < 0 || box.range * Math.sqrt(box.count) > boxes[pick].range * Math.sqrt(boxes[pick].count)) pick = i;
        }
        if (pick < 0) break;
        const { entries, widest } = boxes[pick];
        const sorted = [...entries].sort((a, b) => (channel(a[0], widest) - channel(b[0], widest)) || (a[0] - b[0]));
        const half = boxes[pick].count / 2;
        let seen = 0;
        let cut = 1;
        for (; cut < sorted.length - 1; cut += 1) {
            seen += sorted[cut - 1][1];
            if (seen >= half) break;
        }
        boxes.splice(pick, 1, boxOf(sorted.slice(0, cut)), boxOf(sorted.slice(cut)));
    }
    const palette = boxes.map((box) => box.entries.reduce((best, entry) => (
        entry[1] > best[1] || (entry[1] === best[1] && entry[0] < best[0]) ? entry : best
    ))[0]);
    return { palette, colours: [...counts.keys()] };
}

function quantise({ width, height, pixels }) {
    const { palette, colours } = medianCut(pixels, MAX_COLOURS);
    const nearest = new Map();
    let worst = 0;
    for (const colour of colours) {
        let best = 0;
        let bestDistance = Infinity;
        palette.forEach((entry, i) => {
            let distance = 0;
            for (let c = 0; c < 3; c += 1) distance += (channel(colour, c) - channel(entry, c)) ** 2;
            if (distance < bestDistance) {
                best = i;
                bestDistance = distance;
            }
        });
        nearest.set(colour, best);
        worst = Math.max(worst, Math.sqrt(bestDistance));
    }
    const indices = new Uint8Array(pixels.length);
    pixels.forEach((colour, i) => {
        indices[i] = nearest.get(colour);
    });
    return { png: encodeIndexedPng({ width, height, palette, indices }), colours: palette.length, worst };
}

/* -------------------------------------------------------------------------- */
/* Render                                                                      */
/* -------------------------------------------------------------------------- */

const wanted = new Set(process.argv.slice(2));
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_EXECUTABLE || undefined });
let failed = false;
try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const missing = [];
    page.on('requestfailed', (request) => missing.push(request.url()));
    await page.goto(pathToFileURL(SOURCE).href, { waitUntil: 'load' });
    const faces = await page.evaluate(async () => {
        const loaded = [
            ...await document.fonts.load('600 16px "Cover Inter"'),
            ...await document.fonts.load('500 16px "Cover Geist Mono"'),
        ];
        await document.fonts.ready;
        return loaded.filter((face) => face.status === 'loaded').map((face) => face.family);
    });
    if (faces.length !== 2 || missing.length) {
        throw new Error(`fonts or files did not load (faces: ${faces.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'})`);
    }

    mkdirSync(OUT_DIR, { recursive: true });
    const ids = await page.locator('section.cover').evaluateAll((covers) => covers.map((cover) => cover.id));
    const seen = new Set(ids);
    for (const id of ids) {
        if (wanted.size && !wanted.has(id)) continue;
        // One cover on the page at a time, at the top of the viewport: a cover
        // further down, screenshotted after a scroll, came out with its zoomed
        // window cut short.
        await page.evaluate((shown) => {
            for (const cover of document.querySelectorAll('section.cover')) cover.hidden = cover.id !== shown;
        }, id);
        const shot = decodePng(await page.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, animations: 'disabled', caret: 'hide' }));
        if (shot.width !== WIDTH || shot.height !== HEIGHT) throw new Error(`${id} is ${shot.width} x ${shot.height}`);
        const { png, colours, worst } = quantise(shot);
        writeFileSync(join(OUT_DIR, `${id}.png`), png);
        const over = png.length > MAX_BYTES;
        failed ||= over;
        console.log(`${over ? 'TOO BIG' : 'ok'}  ${id}.png  ${(png.length / 1024).toFixed(1)} KB  ${colours} colours  worst shift ${worst.toFixed(1)}`);
    }
    const unknown = [...wanted].filter((id) => !seen.has(id));
    if (unknown.length) throw new Error(`no cover named ${unknown.join(', ')}`);
} finally {
    await browser.close();
}
if (failed) {
    console.error(`A cover is over ${MAX_BYTES / 1024} KB: reduce its detail, or its colours, and render it again.`);
    process.exit(1);
}
