/**
 * FMCSA carrier lookup via Transportation.gov Socrata SODA API.
 * @see https://data.transportation.gov/resource/az4n-8mr2
 *
 * Three callers with their own queries: the driver's employer lookup
 * (`fetchFmcsaEmployerSuggestions`), the company's verification request
 * (`fetchFmcsaCarrierCandidatesForPev`, which asks for a Canadian or Mexican
 * region with its country) and the carriers a PSP report named, by their
 * exact USDOT numbers (`fetchFmcsaCarriersByDot`). Both map a row through this file, so a value FMCSA
 * holds but no form should, such as "NONE" in the email column, is dropped in
 * one place.
 *
 * FMCSA refuses, stalls or drops a request now and then ("too many requests"),
 * and the same request answers a moment later. The verification request's
 * lookups therefore give each request a limit and ask again
 * (`fetchJsonPersistently`).
 */

import { isWellFormedEmail } from '@shared/utils/validation';
import { fmcsaRegionOutsideUs, regionNameFromFmcsa } from '@shared/utils/northAmericanRegions';
import { toUsStateCode } from '@shared/utils/usStates';

export const FMCSA_EMPLOYER_SOCRATA_URL =
  'https://data.transportation.gov/resource/az4n-8mr2.json';

const MIN_PREFIX_LENGTH = 2;
const MAX_PREFIX_LENGTH = 80;

/**
 * Normalize driver employment `state` (full name or 2-letter) to FMCSA `phy_state` code.
 * @param {unknown} raw — e.g. "Illinois", "IL", or ""
 * @returns {string} two-letter uppercase or ""
 */
export function normalizeEmployerStateToFmcsaPhyState(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^[a-zA-Z]{2}$/.test(s)) return s.toUpperCase();
  return toUsStateCode(s) || fmcsaRegionOutsideUs(s)?.code || '';
}

function normalizeFmcsaPhyStateFilter(phyStateCode) {
  const code = String(phyStateCode ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

/**
 * A region code is unique only within its country ("NL" is in Canada and in
 * Mexico), so one outside the US is asked for with its country. A US state is
 * asked for alone, as it always was.
 */
function appendPhyStateToWhere(baseWhere, phyStateCode, phyCountryCode = '') {
  const code = normalizeFmcsaPhyStateFilter(phyStateCode);
  if (!code) return baseWhere;
  const esc = escapeSoqlStringLiteral(code);
  const where = `${baseWhere} and upper(trim(phy_state)) = upper('${esc}')`;
  const country = normalizeFmcsaPhyStateFilter(phyCountryCode);
  return country ? `${where} and upper(trim(phy_country)) = upper('${country}')` : where;
}

/**
 * Escape a value for use inside a SoQL single-quoted string literal.
 */
export function escapeSoqlStringLiteral(raw) {
  if (raw == null) return '';
  return String(raw).replace(/'/g, "''");
}

/**
 * Strip characters that are risky or useless inside SoQL string literals.
 */
export function sanitizeEmployerSearchPrefix(input) {
  const trimmed = String(input ?? '').trim().slice(0, MAX_PREFIX_LENGTH);
  return trimmed.replace(/[^\p{L}\p{N}\s\-'&.(),]/gu, '').trim();
}

/**
 * First significant word (min 2 chars) for starts_with — helps match "Intercontinental carriers"
 * to legal names beginning with "INTERCONTINENTAL…".
 */
export function fmcsaPrefixTokenFromCompanyName(name) {
  const safe = sanitizeEmployerSearchPrefix(name);
  if (safe.length < MIN_PREFIX_LENGTH) return '';
  const parts = safe.split(/\s+/).filter(Boolean);
  const first = parts[0] || safe;
  return first.length >= MIN_PREFIX_LENGTH ? first : safe.slice(0, MIN_PREFIX_LENGTH);
}

/** A census value as trimmed text; `''` for none. */
const pickText = (value) => (value === undefined || value === null ? '' : String(value).trim());

/**
 * Map a Socrata row to employer step field values.
 *
 * Every field is always returned, `''` when FMCSA has nothing usable, so a pick
 * can tell "this carrier has no email" from "not asked" (`EmployerNameAutocomplete`).
 * - `state` is the region's listed name, read with its country (`phy_country`):
 *   "NL" is a Canadian province and a Mexican state. A region the picker does not
 *   list is left out, since it would show as a value no option holds.
 * - `companyEmail` is kept only when it is one an email can be sent to.
 *
 * @param {Record<string, unknown>} row
 * @param {string[]} [statesAllowlist] - the region names the picker lists; none means any
 */
export function mapFmcsaRowToEmployerFields(row, statesAllowlist = []) {
  const allow = Array.isArray(statesAllowlist) ? statesAllowlist : [];
  const region = regionNameFromFmcsa(row?.phy_country, row?.phy_state);
  const email = pickText(row?.email_address ?? row?.email);
  return {
    companyName: pickText(row?.legal_name),
    dotNumber: pickText(row?.dot_number),
    address: pickText(row?.phy_street),
    city: pickText(row?.phy_city),
    state: region && (allow.length === 0 || allow.includes(region)) ? region : '',
    phone: pickText(row?.phone) || pickText(row?.telephone) || pickText(row?.cell_phone),
    companyEmail: isWellFormedEmail(email) ? email : '',
  };
}

/**
 * Map census row to PEV / verification contact fields (best-effort — many carriers lack public email in FMCSA).
 */
export function mapFmcsaRowToPevContact(row) {
  const pick = (v) =>
    v === undefined || v === null ? '' : String(v).trim();
  const phoneRaw =
    row?.phone ?? row?.telephone ?? row?.cell_phone ?? '';
  const email = pick(row.email_address || row.email);
  return {
    email: isWellFormedEmail(email) ? email : '',
    fax: pick(row.fax),
    phone: pick(phoneRaw),
    legalName: pick(row.legal_name),
    dotNumber: pick(row.dot_number),
    phyStreet: pick(row.phy_street),
    phyCity: pick(row.phy_city),
    phyState: pick(row.phy_state),
    phyZip: pick(row.phy_zip),
  };
}

/** `acceptUnfinished`: read a 202, "still processing", as an answer of no rows. */
async function fetchJson(url, headers, signal, acceptUnfinished = true) {
  const res = await fetch(url, { method: 'GET', headers, signal });
  if (!res.ok || (res.status === 202 && !acceptUnfinished)) {
    const text = await res.text().catch(() => '');
    const err = /** @type {Error & { status?: number, body?: string }} */ (
      new Error(`FMCSA lookup failed (${res.status}): ${text.slice(0, 200)}`)
    );
    err.status = res.status;
    err.body = text;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

/** How long one request may take. FMCSA normally answers within a second. */
export const CENSUS_REQUEST_MS = 8000;

/** The pauses before asking again: three requests in all. */
export const CENSUS_RETRY_PAUSES_MS = Object.freeze([500, 1500]);

/** A failure that may pass: no answer at all, "still processing", "too many requests", or a fault on FMCSA's side. */
const mayPass = (error) => !error?.status || [202, 408, 429].includes(error.status) || error.status >= 500;

/** `fetchJson` with a limit on each request, asked again while the failure may pass. */
async function fetchJsonPersistently(url, headers) {
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CENSUS_REQUEST_MS);
    try {
      return await fetchJson(url, headers, controller.signal, false);
    } catch (error) {
      if (attempt >= CENSUS_RETRY_PAUSES_MS.length || !mayPass(error)) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => { setTimeout(resolve, CENSUS_RETRY_PAUSES_MS[attempt]); });
  }
}

/** What the driver's lookup reads: the employer row's fields, the trade name, the country and the status. */
export const FMCSA_SELECT_DRIVER =
  'dot_number,legal_name,dba_name,phy_street,phy_city,phy_state,phy_country,phone,cell_phone,email_address,status_code';

export const DRIVER_SUGGESTION_LIMIT = 10;

/** Carriers whose legal or trade name starts with this text, already escaped. */
const startsWithName = (safe) => `(starts_with(upper(legal_name), upper('${safe}')) OR starts_with(upper(dba_name), upper('${safe}')))`;

function censusUrl(select, where, limit) {
  const params = new URLSearchParams();
  params.set('$select', select);
  params.set('$where', where);
  params.set('$limit', String(limit));
  return `${FMCSA_EMPLOYER_SOCRATA_URL}?${params.toString()}`;
}

/** "54283", "USDOT 54283", "DOT #54283": a USDOT number. */
const USDOT_INPUT = /^(?:US\s*)?(?:DOT\s*)?#?\s*(\d{1,9})$/i;

/**
 * The driver's lookup, as the queries to send, in the order their rows are listed:
 * the carrier with that USDOT number when only a number was typed, then carriers
 * whose legal or trade (`dba_name`) name starts with the text, active ones
 * (`status_code` A) before the rest. A closed carrier stays listed: a driver's
 * former employer may have closed.
 *
 * Separate queries rather than `$order` on the status, which would have Socrata
 * sort every match.
 *
 * @param {string} input what the driver typed
 * @returns {string[]} none when it is too short to search
 */
export function buildFmcsaDriverSearchUrls(input) {
  const safe = escapeSoqlStringLiteral(sanitizeEmployerSearchPrefix(input));
  if (safe.length < MIN_PREFIX_LENGTH) return [];
  const named = startsWithName(safe);
  const usdot = USDOT_INPUT.exec(safe);
  const wheres = [
    ...(usdot ? [`dot_number = ${Number(usdot[1])}`] : []),
    `status_code = 'A' AND ${named}`,
    `(status_code IS NULL OR status_code != 'A') AND ${named}`,
  ];
  return wheres.map((where) => censusUrl(FMCSA_SELECT_DRIVER, where, DRIVER_SUGGESTION_LIMIT));
}

/** The most USDOT numbers one census request asks for, the PSP reader's carrier cap. */
export const MAX_DOTS_PER_LOOKUP = 25;

/**
 * The census rows for these exact USDOT numbers, in one request. Numbers that
 * are not digits are left out; none left, or no token, asks nothing.
 * @param {Array<string|number>} dots
 * @param {{ signal?: AbortSignal, appToken?: string, select?: string, persistent?: boolean }} [options]
 *   `select` defaults to the driver's lookup columns; `persistent` limits each
 *   request and asks again itself, in place of `signal`
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
export async function fetchFmcsaCarriersByDot(dots, options = {}) {
  const { signal, appToken, select = FMCSA_SELECT_DRIVER, persistent = false } = options;
  const numbers = [...new Set((Array.isArray(dots) ? dots : [])
    .map((dot) => String(dot ?? '').trim())
    .filter((dot) => /^\d{1,9}$/.test(dot))
    .map(Number))].slice(0, MAX_DOTS_PER_LOOKUP);
  if (numbers.length === 0 || !appToken) return [];
  const url = censusUrl(select, `dot_number in (${numbers.join(', ')})`, numbers.length);
  const headers = { Accept: 'application/json', 'X-App-Token': appToken };
  return persistent ? fetchJsonPersistently(url, headers) : fetchJson(url, headers, signal);
}

/**
 * Up to ten carriers for what the driver typed, in `buildFmcsaDriverSearchUrls`'
 * order, each once.
 * @param {string} input
 * @param {{ signal?: AbortSignal, appToken?: string }} [options]
 */
export async function fetchFmcsaEmployerSuggestions(input, options = {}) {
  const { signal, appToken } = options;
  const urls = buildFmcsaDriverSearchUrls(input);
  if (urls.length === 0 || !appToken) return [];

  const headers = { Accept: 'application/json', 'X-App-Token': appToken };
  const answers = await Promise.all(urls.map((url) => fetchJson(url, headers, signal)));
  const listed = new Set();
  const rows = [];
  for (const row of answers.flat()) {
    const dot = pickText(row?.dot_number);
    if (dot && listed.has(dot)) continue;
    listed.add(dot);
    rows.push(row);
    if (rows.length === DRIVER_SUGGESTION_LIMIT) break;
  }
  return rows;
}

/** What the verification request reads for one carrier: the driver's columns, plus zip and fax. */
export const FMCSA_SELECT_PEV = `${FMCSA_SELECT_DRIVER},phy_zip,fax`;

/**
 * How many carriers a search by name asks for, and how many of them it offers.
 * FMCSA returns them in no order, so many are asked for: the one of exactly that
 * name has to be among them to be offered first.
 */
const PEV_NAME_ROWS_ASKED = 200;
const PEV_NAME_ROWS_OFFERED = 5;

/** Below this, "contains" would match thousands of unrelated names. */
const MIN_CONTAINS_LENGTH = 4;

const LEGAL_FORM_AT_END = /(?:[\s,.]+(?:incorporated|inc|llc|l\.l\.c|llp|lp|corporation|corp|company|co|limited|ltd))+[\s,.]*$/i;

/** The name without its legal form: drivers write "New Prime, Inc.", the census "NEW PRIME INC". */
function nameWithoutLegalForm(name) {
  const safe = sanitizeEmployerSearchPrefix(name);
  const core = safe.replace(LEGAL_FORM_AT_END, '').replace(/[\s,.&]+$/, '');
  return core.length >= MIN_PREFIX_LENGTH ? core : safe;
}

const comparableName = (name) => nameWithoutLegalForm(name).toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether the carrier's legal or trade name is this one, whatever its legal form and punctuation. */
export function isCarrierNamed(row, companyName) {
  const wanted = comparableName(companyName);
  return [row?.legal_name, row?.dba_name].some((name) => comparableName(name) === wanted);
}

/**
 * The verification request's search by name, as the queries to send one after
 * another until one finds a carrier: the whole name in the employer's state, then
 * anywhere, and only then the first word alone, which is a guess ("NEW" for "New
 * Prime"). Legal and trade names both count.
 *
 * @param {string} companyName
 * @param {string} [employerState] the employment row's state (full name or 2-letter)
 * @returns {string[]} none when the name is too short to search
 */
export function buildFmcsaPevSearchUrls(companyName, employerState = '') {
  const core = nameWithoutLegalForm(companyName);
  if (core.length < MIN_PREFIX_LENGTH) return [];
  const name = escapeSoqlStringLiteral(core);
  const upperName = name.toUpperCase();
  const wholeName = [
    startsWithName(name),
    ...(core.length >= MIN_CONTAINS_LENGTH
      ? [`(upper(legal_name) like '%${upperName}%' OR upper(dba_name) like '%${upperName}%')`]
      : []),
  ];
  const firstWord = startsWithName(escapeSoqlStringLiteral(fmcsaPrefixTokenFromCompanyName(companyName)));

  const stateCode = normalizeEmployerStateToFmcsaPhyState(employerState);
  // '' for a US state, which is asked for alone.
  const countryCode = fmcsaRegionOutsideUs(employerState)?.country || '';
  const inState = (where) => appendPhyStateToWhere(where, stateCode, countryCode);

  // Without a state the two halves are the same queries; the set keeps each once.
  const wheres = [...wholeName.map(inState), ...wholeName, inState(firstWord), firstWord];
  return [...new Set(wheres)].map((where) => censusUrl(FMCSA_SELECT_PEV, where, PEV_NAME_ROWS_ASKED));
}

/**
 * Carriers for an employer known by name only, at most five, one of exactly that
 * name first. A query FMCSA cannot read (400) is passed over: the next one may
 * still find the carrier. Throws when none was found and any query went
 * unanswered, so an empty list means FMCSA has none.
 *
 * @param {string} companyName
 * @param {{ appToken?: string, employerState?: string }} [options]
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
export async function fetchFmcsaCarrierCandidatesForPev(companyName, options = {}) {
  const { appToken, employerState } = options;
  if (!appToken) return [];
  const headers = { Accept: 'application/json', 'X-App-Token': appToken };
  const sameName = (row) => isCarrierNamed(row, companyName);

  let refusal = null;
  for (const url of buildFmcsaPevSearchUrls(companyName, employerState)) {
    try {
      const rows = await fetchJsonPersistently(url, headers);
      if (rows.length > 0) {
        return [...rows.filter(sameName), ...rows.filter((row) => !sameName(row))].slice(0, PEV_NAME_ROWS_OFFERED);
      }
    } catch (error) {
      if (error?.status !== 400) throw error;
      refusal = error;
      console.warn('[fmcsaEmployerSocrata] FMCSA could not read a search by name', error.message);
    }
  }
  if (refusal) throw refusal;
  return [];
}
