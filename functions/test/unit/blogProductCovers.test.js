/**
 * Blog media: the drawn covers for articles about SafeHaul itself.
 *
 * Every capability the SafeHaul theme can write about has a drawing, and the
 * ones it may not describe have none; every record points at a real 1600 x 1000
 * PNG bundled with the functions, the bytes the blog serves; and every record
 * carries what a licence audit asks for, in the local fallback's shape. The
 * drawings come from `scripts/news-covers/`; nothing here renders them, and
 * `blogPipeline.covers.test.js` serves and uses them.
 *
 * Pure data and files: no mocks, no network.
 */

const fs = require('fs');
const path = require('path');
const knowledge = require('../../ai/knowledge/safehaulCapabilities');
const { FALLBACK_IMAGE, isLicenceComplete } = require('../../blog/media/imageProviders');
const {
    OVERVIEW, PRODUCT_COVERS, productCoverFor, productCoverBytes,
} = require('../../blog/media/productCovers');

const COVER_DIR = path.join(__dirname, '../../blog/media/covers');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const writable = knowledge.availableFeatures().map((feature) => feature.id);
const notWritable = knowledge.FEATURES
    .filter((feature) => feature.status === knowledge.STATUS.PLANNED || feature.status === knowledge.STATUS.RETIRED)
    .map((feature) => feature.id);
const records = Object.entries(PRODUCT_COVERS);

/** Width and height from a PNG's header: the signature, then IHDR first. */
function pngSize(file) {
    const bytes = fs.readFileSync(file);
    return {
        isPng: bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('ascii', 12, 16) === 'IHDR',
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
        bytes: bytes.length,
    };
}

describe('product covers: which capabilities have one', () => {
    it('knows the capabilities the SafeHaul theme writes about', () => {
        // A guard on the guard: an empty list would pass every check below.
        expect(writable.length).toBeGreaterThan(0);
        expect(notWritable.length).toBeGreaterThan(0);
    });

    it.each(writable)('has a drawing for %s', (featureId) => {
        expect(Object.keys(PRODUCT_COVERS)).toContain(featureId);
        expect(productCoverFor(featureId).imageUrl).toBe(`/news/covers/${featureId}.png`);
    });

    it('has none for a planned or retired capability', () => {
        for (const featureId of notWritable) {
            expect(Object.keys(PRODUCT_COVERS)).not.toContain(featureId);
        }
    });

    it('has nothing but the writable capabilities and the overview', () => {
        expect(Object.keys(PRODUCT_COVERS).sort()).toEqual([...writable, OVERVIEW].sort());
    });

    it('gives an unknown, missing or unwritable id the overview drawing', () => {
        const overview = PRODUCT_COVERS[OVERVIEW];
        expect(overview.imageUrl).toBe('/news/covers/overview.png');
        for (const featureId of ['no-such-feature', '', undefined, null, 42, '__proto__', 'constructor', ...notWritable]) {
            expect(productCoverFor(featureId)).toBe(overview);
        }
    });

    it('cannot be changed by a caller', () => {
        expect(Object.isFrozen(PRODUCT_COVERS)).toBe(true);
        for (const [, record] of records) expect(Object.isFrozen(record)).toBe(true);
    });
});

describe('product covers: the files', () => {
    it.each(records)('%s is served at /news/covers/ from a 1600 x 1000 PNG bundled with the functions', (id, record) => {
        expect(record.imageUrl).toBe(`/news/covers/${id}.png`);
        const file = path.join(COVER_DIR, `${id}.png`);
        expect(fs.existsSync(file)).toBe(true);
        const size = pngSize(file);
        expect(size.isPng).toBe(true);
        expect({ width: size.width, height: size.height }).toEqual({ width: 1600, height: 1000 });
        expect({ width: record.width, height: record.height }).toEqual({ width: 1600, height: 1000 });
        // The page budget: a cover is one image on a phone's index.
        expect(size.bytes).toBeLessThanOrEqual(200 * 1024);
    });

    it('has no drawing in the folder that no record names', () => {
        const named = records.map(([id]) => `${id}.png`).sort();
        const drawings = fs.readdirSync(COVER_DIR).filter((name) => name.endsWith('.png'));
        expect(drawings.sort()).toEqual(named);
    });

    it.each(records)('%s: the bytes served are the file, read once', (id) => {
        const served = productCoverBytes(id);
        expect(served.equals(fs.readFileSync(path.join(COVER_DIR, `${id}.png`)))).toBe(true);
        expect(productCoverBytes(id)).toBe(served);
    });

    it('names no file for anything but a cover id, compared exactly', () => {
        for (const value of ['no-such-feature', 'Overview', 'overview.png', '../overview', '', undefined, null, 42,
            '__proto__', 'constructor', 'hasOwnProperty', ...notWritable]) {
            expect(productCoverBytes(value)).toBeNull();
        }
    });
});

describe('product covers: licence and description', () => {
    it.each(records)('%s passes the licence check, as the local fallback does', (id, record) => {
        expect(isLicenceComplete(record)).toBe(true);
        expect(record).toMatchObject({
            provider: FALLBACK_IMAGE.provider,
            sourceUrl: 'https://safehaul.io/news',
            creator: 'SafeHaul',
            licenceName: 'SafeHaul owned asset',
            licenceUrl: 'https://safehaul.io/news',
            attributionText: 'Illustration by SafeHaul',
            hosted: true,
        });
        // Every field the fallback carries, and only the image's size besides.
        expect(Object.keys(record).sort()).toEqual([...Object.keys(FALLBACK_IMAGE), 'width', 'height'].sort());
    });

    it.each(records)('%s has alt text of its own that makes no prohibited claim', (id, record) => {
        expect(record.altText.length).toBeGreaterThan(40);
        expect(record.altText.length).toBeLessThanOrEqual(200);
        expect(knowledge.checkClaims(record.altText)).toEqual({ ok: true, violations: [] });
        const others = records.filter(([other]) => other !== id).map(([, other]) => other.altText);
        expect(others).not.toContain(record.altText);
    });
});
