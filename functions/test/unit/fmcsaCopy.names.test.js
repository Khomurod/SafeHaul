/** When two spellings of a carrier's name are one name. */

const { nameKey, nameShard } = require('../../fmcsaCopy/names');

describe('nameKey', () => {
    it.each([
        ['J.B. Hunt Transport, Inc.', 'J B HUNT TRANSPORT INC'],
        ['SAMPLE HAULERS OF OHIO LLC', 'Sample Haulers of Ohio, L.L.C.'],
        ['QX42 INC', 'qx42'],
        ['Smith & Sons Trucking Co., Inc', 'SMITH AND SONS TRUCKING'],
        ['The Trucking Company LLC', 'TRUCKING'],
        ["O'Neil Hauling L L C", 'ONEIL HAULING'],
        ['Transportes Muñoz', 'TRANSPORTES MUNOZ LTD'],
    ])('reads %s and %s as one name', (one, other) => {
        expect(nameKey(one)).toBe(nameKey(other));
        expect(nameKey(one)).not.toBe('');
    });

    it('keeps different names apart', () => {
        expect(nameKey('AMERICAN EAGLE LLC')).not.toBe(nameKey('AMERICAN EAGLE LINES LLC'));
    });

    it('keeps a name that is only a legal form or a small word', () => {
        expect(nameKey('CO')).toBe('CO');
        expect(nameKey('The')).toBe('THE');
    });

    it.each([null, undefined, '', '  ', '-- &'])('has nothing for %p', (name) => {
        expect(nameKey(name)).toBe('');
    });
});

describe('nameShard', () => {
    it('keeps names with the same beginning in one file, so that a beginning finds them all', () => {
        const shard = nameShard(nameKey('Schneider'), 2048);
        expect(nameShard(nameKey('SCHNEIDER NATIONAL CARRIERS INC'), 2048)).toBe(shard);
        expect(shard).toBeGreaterThanOrEqual(0);
        expect(shard).toBeLessThan(2048);
    });
});
