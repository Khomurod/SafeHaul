import { beforeEach, describe, expect, it, vi } from 'vitest';

const find = vi.fn();
const httpsCallable = vi.fn();
vi.mock('firebase/functions', () => ({ httpsCallable: (...args) => { httpsCallable(...args); return find; } }));
vi.mock('@lib/firebase', () => ({ functions: 'functions' }));

import { COPY_ANSWER_MS, carriersFromCopy } from './carriersFromCopy';

const PRIME = { dot_number: '3706', legal_name: 'NEW PRIME INC' };
const LOADED = '2026-12-24T16:50:00.000Z';
const queries = [{ dot: '3706', name: 'New Prime', state: 'Missouri' }, { dot: '', name: 'Atlantic', state: 'Newfoundland and Labrador' }];

beforeEach(() => { vi.resetAllMocks(); });

describe('asking our copy of the census', () => {
    it('sends the state as FMCSA writes it, with its country outside the US, and gives the server a limit', async () => {
        find.mockResolvedValue({ data: { loadedAt: LOADED, carriers: [[], []] } });
        await carriersFromCopy('company-1', queries);
        expect(httpsCallable).toHaveBeenCalledWith('functions', 'findFmcsaCarriers', { timeout: COPY_ANSWER_MS });
        expect(find).toHaveBeenCalledWith({
            companyId: 'company-1',
            employers: [
                { dot: '3706', name: 'New Prime', state: 'MO', country: '' },
                { dot: '', name: 'Atlantic', state: 'NL', country: 'CA' },
            ],
        });
    });

    it('puts the copy\'s day on every row, in the order asked', async () => {
        find.mockResolvedValue({ data: { loadedAt: LOADED, carriers: [[PRIME], []] } });
        await expect(carriersFromCopy('company-1', queries)).resolves.toEqual([[{ ...PRIME, copied_at: LOADED }], []]);
    });

    it.each([[undefined], [{ loadedAt: null, carriers: [] }]])('reads %j as no rows', async (data) => {
        find.mockResolvedValue({ data });
        await expect(carriersFromCopy('company-1', queries)).resolves.toEqual([[], []]);
    });
});
