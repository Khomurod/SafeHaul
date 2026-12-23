import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  CENSUS_REQUEST_MS,
  CENSUS_RETRY_PAUSES_MS,
  FMCSA_SELECT_PEV,
  buildFmcsaPevSearchUrls,
  fmcsaPrefixTokenFromCompanyName,
  escapeSoqlStringLiteral,
  sanitizeEmployerSearchPrefix,
  fetchFmcsaEmployerSuggestions,
  fetchFmcsaCarrierCandidatesForPev,
  fetchFmcsaCarriersByDot,
  mapFmcsaRowToEmployerFields,
  mapFmcsaRowToPevContact,
  normalizeEmployerStateToFmcsaPhyState,
} from './fmcsaEmployerSocrata';

const whereOf = (url) => new URL(String(url)).searchParams.get('$where');

describe('fmcsaEmployerSocrata', () => {
  it('escapeSoqlStringLiteral doubles single quotes', () => {
    expect(escapeSoqlStringLiteral("O'Brien")).toBe("O''Brien");
  });

  it('sanitizeEmployerSearchPrefix trims length and removes risky chars', () => {
    expect(sanitizeEmployerSearchPrefix('  Acme & Co.  ')).toBe('Acme & Co.');
    expect(sanitizeEmployerSearchPrefix("Test'; DROP--")).not.toContain(';');
  });

  it('normalizeEmployerStateToFmcsaPhyState maps full name and 2-letter codes', () => {
    expect(normalizeEmployerStateToFmcsaPhyState('Illinois')).toBe('IL');
    expect(normalizeEmployerStateToFmcsaPhyState('il')).toBe('IL');
    expect(normalizeEmployerStateToFmcsaPhyState('')).toBe('');
  });

  it('normalizeEmployerStateToFmcsaPhyState asks for a territory by the code FMCSA files it under', () => {
    expect(normalizeEmployerStateToFmcsaPhyState('Puerto Rico')).toBe('PR');
    expect(normalizeEmployerStateToFmcsaPhyState('U.S. Virgin Islands')).toBe('VI');
    expect(normalizeEmployerStateToFmcsaPhyState('District of Columbia')).toBe('DC');
    expect(normalizeEmployerStateToFmcsaPhyState('Ontario')).toBe('ON');
  });

  it('fmcsaPrefixTokenFromCompanyName uses first significant word', () => {
    expect(fmcsaPrefixTokenFromCompanyName('Intercontinental Carriers LLC')).toBe(
      'Intercontinental',
    );
  });

  it('mapFmcsaRowToPevContact maps census columns (Transportation.gov uses `phone`, not `telephone`)', () => {
    expect(
      mapFmcsaRowToPevContact({
        legal_name: 'X LLC',
        dot_number: '1',
        phy_city: 'Dallas',
        phy_state: 'TX',
        phone: '214',
        fax: '215',
        email_address: 'x@y.com',
      }),
    ).toMatchObject({
      legalName: 'X LLC',
      dotNumber: '1',
      phyCity: 'Dallas',
      phyState: 'TX',
      phone: '214',
      fax: '215',
      email: 'x@y.com',
    });
  });

  it('mapFmcsaRowToPevContact accepts legacy telephone field if present', () => {
    expect(
      mapFmcsaRowToPevContact({ telephone: '214', legal_name: 'A', dot_number: '1' }).phone,
    ).toBe('214');
  });

  it('asks for the census column `phone`: FMCSA has no `telephone` column', () => {
    expect(FMCSA_SELECT_PEV).toMatch(/(^|,)phone(,|$)/);
    expect(FMCSA_SELECT_PEV).not.toContain('telephone');
  });

  it('mapFmcsaRowToEmployerFields maps API columns', () => {
    const m = mapFmcsaRowToEmployerFields(
      {
        dot_number: '12345',
        legal_name: 'Acme Trucking LLC',
        phy_street: '1 Main St',
        phy_city: 'Dallas',
        phy_state: 'TX',
        phone: '214-555-0100',
        email_address: 'dispatch@acme.com',
      },
      ['Texas'],
    );
    expect(m).toEqual({
      companyName: 'Acme Trucking LLC',
      dotNumber: '12345',
      address: '1 Main St',
      city: 'Dallas',
      state: 'Texas',
      phone: '214-555-0100',
      companyEmail: 'dispatch@acme.com',
    });
  });

  // DC is on the shared state list, so a DC carrier's state fills in.
  it('maps a District of Columbia carrier to the name the pickers list', async () => {
    const { US_STATE_NAMES } = await import('@shared/utils/usStates');
    const m = mapFmcsaRowToEmployerFields(
      { dot_number: 100, legal_name: 'CAPITOL HAULING LLC', phy_city: 'Washington', phy_state: 'DC' },
      US_STATE_NAMES,
    );
    expect(m.state).toBe('District of Columbia');
    expect(normalizeEmployerStateToFmcsaPhyState('District of Columbia')).toBe('DC');
  });

  it('mapFmcsaRowToEmployerFields maps phy_state abbr to full name when allowlist uses full names', () => {
    const m = mapFmcsaRowToEmployerFields(
      {
        dot_number: 2523551,
        legal_name: 'STL TRUCKERS LLC',
        phy_street: '100 Industrial Pkwy',
        phy_city: 'St Charles',
        phy_state: 'MO',
      },
      ['Missouri', 'Texas'],
    );
    expect(m.state).toBe('Missouri');
    expect(m.city).toBe('St Charles');
    expect(m.companyName).toBe('STL TRUCKERS LLC');
    expect(m.phone).toBe('');
    expect(m.companyEmail).toBe('');
  });

  it('mapFmcsaRowToEmployerFields picks cell_phone and legacy email when primary fields missing', () => {
    const m = mapFmcsaRowToEmployerFields(
      {
        legal_name: 'X',
        dot_number: '1',
        phy_street: '',
        phy_city: '',
        phy_state: '',
        cell_phone: '  8001112222  ',
        email: 'legacy@x.com',
      },
      [],
    );
    expect(m.phone).toBe('8001112222');
    expect(m.companyEmail).toBe('legacy@x.com');
  });

  describe('fetchFmcsaEmployerSuggestions', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve({
            ok: true,
            json: () => Promise.resolve([{ legal_name: 'X', dot_number: '1' }]),
          }),
        ),
      );
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // The driver's lookup and how it lists carriers: `fmcsaEmployerSocrata.driver.test.js`.
    it('sends X-App-Token header and returns array', async () => {
      const rows = await fetchFmcsaEmployerSuggestions('Ab', {
        appToken: 'test-token',
      });
      expect(rows).toHaveLength(1);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('az4n-8mr2.json'),
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-App-Token': 'test-token',
          }),
        }),
      );
    });
  });

  it('fetchFmcsaEmployerSuggestions returns empty without app token (no network)', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.reject(new Error('should not run')),
    );
    const rows = await fetchFmcsaEmployerSuggestions('Ab', {});
    expect(rows).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  describe('the verification request\'s search by name', () => {
    const wheresFor = (name, state) => buildFmcsaPevSearchUrls(name, state).map(whereOf);
    const starts = (text) => `(starts_with(upper(legal_name), upper('${text}')) OR starts_with(upper(dba_name), upper('${text}')))`;
    const contains = (text) => `(upper(legal_name) like '%${text}%' OR upper(dba_name) like '%${text}%')`;
    const inMissouri = " and upper(trim(phy_state)) = upper('MO')";

    it('looks for the whole name in the state, then anywhere, and for the first word last', () => {
      expect(wheresFor('New Prime, Inc.', 'Missouri')).toEqual([
        starts('New Prime') + inMissouri,
        contains('NEW PRIME') + inMissouri,
        starts('New Prime'),
        contains('NEW PRIME'),
        starts('New') + inMissouri,
        starts('New'),
      ]);
    });

    // FMCSA answers `like(column, text)` with 400: it reads LIKE as an operator only.
    it('writes LIKE as an operator', () => {
      for (const where of wheresFor('New Prime Inc', 'Missouri')) expect(where).not.toMatch(/like\s*\(/i);
    });

    it('sends no query twice', () => {
      expect(wheresFor('Swift')).toEqual([starts('Swift'), contains('SWIFT')]);
      expect(wheresFor('Swift Transportation LLC')).toEqual([
        starts('Swift Transportation'), contains('SWIFT TRANSPORTATION'), starts('Swift'),
      ]);
    });

    it.each([
      ['NEW PRIME INC', 'NEW PRIME'],
      ['Acme Freight, L.L.C.', 'Acme Freight'],
      ['Knight Trucking Co. LLC', 'Knight Trucking'],
      ['Baker & Co', 'Baker'],
      ['Inc', 'Inc'],
      ['Coastal', 'Coastal'],
      ['Lincoln', 'Lincoln'],
    ])('reads "%s" as the name "%s"', (typed, name) => {
      expect(wheresFor(typed)[0]).toBe(starts(name));
    });

    it('keeps an apostrophe inside its literal', () => {
      expect(wheresFor("O'Neill Trucking").slice(0, 2)).toEqual([starts("O''Neill Trucking"), contains("O''NEILL TRUCKING")]);
    });

    it('does not ask for names containing two or three letters, and asks nothing for one', () => {
      expect(wheresFor('ABF LLC')).toEqual([starts('ABF')]);
      expect(wheresFor('A')).toEqual([]);
    });

    // A code is unique only within a country ("NL" is in Canada and in Mexico),
    // so a region outside the US is asked for with its country; a US state alone.
    it.each([
      ['Ontario', "upper(trim(phy_state)) = upper('ON') and upper(trim(phy_country)) = upper('CA')"],
      ['Nuevo León', "upper(trim(phy_state)) = upper('NL') and upper(trim(phy_country)) = upper('MX')"],
      ['Illinois', "upper(trim(phy_state)) = upper('IL')"],
    ])('looks in %s first', (employerState, filter) => {
      expect(wheresFor('Northern Line', employerState)[0]).toBe(`${starts('Northern Line')} and ${filter}`);
    });
  });

  describe('fetchFmcsaCarrierCandidatesForPev', () => {
    const answer = (rows) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(rows) });
    const refuse = (status) => Promise.resolve({ ok: false, status, text: () => Promise.resolve('refused') });

    beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('returns empty without app token', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      await expect(fetchFmcsaCarrierCandidatesForPev('Swift Trucking', {})).resolves.toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('stops at the first query that finds a carrier', async () => {
      const fetchMock = vi.fn(() => answer([{ dot_number: '1', legal_name: 'SWIFT TRANS' }]));
      vi.stubGlobal('fetch', fetchMock);

      await expect(fetchFmcsaCarrierCandidatesForPev('Swift Trans', { appToken: 'tok', employerState: 'Texas' })).resolves.toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][1].headers['X-App-Token']).toBe('tok');
    });

    it('finds a carrier registered in another state', async () => {
      vi.stubGlobal('fetch', vi.fn((url) => answer(
        whereOf(url).includes('phy_state') ? [] : [{ dot_number: '3706', legal_name: 'NEW PRIME INC', phy_state: 'MO' }],
      )));

      const rows = await fetchFmcsaCarrierCandidatesForPev('New Prime Inc', { appToken: 'tok', employerState: 'Ohio' });
      expect(rows.map((row) => row.dot_number)).toEqual(['3706']);
    });

    it('lists a carrier of exactly that legal or trade name first, five at most', async () => {
      const others = Array.from({ length: 8 }, (_, i) => ({ dot_number: String(i), legal_name: `PRIME ${i} LLC` }));
      vi.stubGlobal('fetch', vi.fn(() => answer([
        ...others, { dot_number: '3706', legal_name: 'NEW PRIME INC', dba_name: 'PRIME, INC' },
      ])));

      const rows = await fetchFmcsaCarrierCandidatesForPev('Prime Inc.', { appToken: 'tok' });
      expect(rows.map((row) => row.dot_number)).toEqual(['3706', '0', '1', '2', '3']);
    });

    it('finds the carrier of exactly that name among many that only start with it', async () => {
      const census = [
        ...Array.from({ length: 120 }, (_, i) => ({ dot_number: String(i), legal_name: `PRIME ${i} LLC` })),
        { dot_number: '3706', legal_name: 'PRIME INC' },
      ];
      vi.stubGlobal('fetch', vi.fn((url) => answer(census.slice(0, Number(new URL(url).searchParams.get('$limit'))))));

      const [first] = await fetchFmcsaCarrierCandidatesForPev('Prime', { appToken: 'tok' });
      expect(first.dot_number).toBe('3706');
    });

    it('passes over a query FMCSA cannot read, and still finds the carrier', async () => {
      vi.stubGlobal('fetch', vi.fn((url) => {
        const where = whereOf(url);
        if (where.includes(' like ')) return refuse(400);
        return answer(where.includes('phy_state') ? [] : [{ dot_number: '9', legal_name: 'ZEDCO LLC' }]);
      }));

      await expect(fetchFmcsaCarrierCandidatesForPev('Zedco', { appToken: 'tok', employerState: 'Ohio' })).resolves.toHaveLength(1);
    });

    it.each([
      ['no query', () => true],
      ['only some queries', (where) => where.includes(' like ')],
    ])('fails when nothing was found and FMCSA could read %s, rather than saying it has no such carrier', async (_name, unreadable) => {
      vi.stubGlobal('fetch', vi.fn((url) => (unreadable(whereOf(url)) ? refuse(400) : answer([]))));
      await expect(fetchFmcsaCarrierCandidatesForPev('Zedco', { appToken: 'tok' })).rejects.toMatchObject({ status: 400 });
    });

    it('answers with no rows when FMCSA has none', async () => {
      vi.stubGlobal('fetch', vi.fn(() => answer([])));
      await expect(fetchFmcsaCarrierCandidatesForPev('Zedco Haul', { appToken: 'tok', employerState: 'Ohio' })).resolves.toEqual([]);
    });
  });

  describe('asking FMCSA again', () => {
    const ROW = { dot_number: '3706', legal_name: 'NEW PRIME INC' };
    const answer = (rows) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(rows) });
    const refuse = (status) => () => Promise.resolve({ ok: false, status, text: () => Promise.resolve('refused') });
    const never = (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
    const lookUp = (options = {}) => fetchFmcsaCarriersByDot(['3706'], { appToken: 'tok', persistent: true, ...options });
    const allPauses = CENSUS_RETRY_PAUSES_MS.reduce((sum, pause) => sum + pause, 0);

    beforeEach(() => {
      vi.resetAllMocks();
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it.each([
      ['too many requests', refuse(429)],
      ['a fault on its side', refuse(503)],
      ['a dropped connection', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['an answer still being prepared', () => Promise.resolve({ ok: true, status: 202, json: () => Promise.resolve({}), text: () => Promise.resolve('') })],
      ['an answer that is not data', () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token <')) })],
    ])('gets the carrier on the next request after %s', async (_name, failure) => {
      const fetchMock = vi.fn(() => answer([ROW])).mockImplementationOnce(failure);
      vi.stubGlobal('fetch', fetchMock);

      const asked = lookUp();
      await vi.advanceTimersByTimeAsync(CENSUS_RETRY_PAUSES_MS[0]);
      await expect(asked).resolves.toEqual([ROW]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('gives up a request that does not answer in time, and asks again', async () => {
      const fetchMock = vi.fn(() => answer([ROW])).mockImplementationOnce(never);
      vi.stubGlobal('fetch', fetchMock);

      const asked = lookUp();
      await vi.advanceTimersByTimeAsync(CENSUS_REQUEST_MS - 1);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1 + CENSUS_RETRY_PAUSES_MS[0]);
      await expect(asked).resolves.toEqual([ROW]);
    });

    it('fails after three requests', async () => {
      const fetchMock = vi.fn(refuse(429));
      vi.stubGlobal('fetch', fetchMock);

      const asked = expect(lookUp()).rejects.toMatchObject({ status: 429 });
      await vi.advanceTimersByTimeAsync(allPauses);
      await asked;
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('does not repeat a request FMCSA refuses for what it says', async () => {
      const fetchMock = vi.fn(refuse(403));
      vi.stubGlobal('fetch', fetchMock);

      await expect(lookUp()).rejects.toMatchObject({ status: 403 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('leaves no timer behind', async () => {
      vi.stubGlobal('fetch', vi.fn(() => answer([ROW])));
      await lookUp();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('asks once for a caller that did not ask for more', async () => {
      const fetchMock = vi.fn(refuse(429));
      vi.stubGlobal('fetch', fetchMock);

      await expect(lookUp({ persistent: false })).rejects.toMatchObject({ status: 429 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
