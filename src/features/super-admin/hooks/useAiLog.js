import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { describeAiError, listAiTelemetry } from '../services/aiIntegrations';
import { EMPTY_FILTERS, FILTER_FIELDS, buildLogQuery } from '../components/ai/aiLogQuery';

/** How long the log waits after the last keystroke or choice before it reads. */
const SETTLE_MS = 250;

const NO_ENTRIES = Object.freeze([]);

/**
 * AI Integrations → Log: the filters, and the AI requests that match them.
 *
 * Reads `listAiTelemetry` when the tab opens, and again a quarter of a second
 * after what the server is asked for last changed: the search narrows as it is
 * typed, and each read is a rate-limited call. A change the server is not asked
 * about (Done or Done by backup, a job of several kinds of request) narrows the
 * answer already here, without a read (`buildLogQuery`). Refresh reads again;
 * nothing reads on a timer. An answer that a newer read has overtaken is
 * dropped, so a slow answer for old filters cannot replace a newer one.
 *
 * A read that fails leaves no rows: rows from before would not match the
 * filters the read failed for, and an empty list would say "nothing matched".
 * The table says it failed, with Retry.
 *
 * @param {object[]} jobs `routing.jobs`, which says the task types of each job
 */
export function useAiLog(jobs) {
    const [filters, setFilters] = useState(EMPTY_FILTERS);
    const [answer, setAnswer] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const latest = useRef(0);

    const query = useMemo(() => buildLogQuery(filters, jobs), [filters, jobs]);
    // The request as text, so the read waits on what is asked, not on each render.
    const request = JSON.stringify(query.payload);

    const read = useCallback(async (payload) => {
        const ticket = latest.current + 1;
        latest.current = ticket;
        setLoading(true);
        setError(null);
        try {
            const result = await listAiTelemetry(payload);
            if (ticket !== latest.current) return;
            setAnswer({
                entries: Array.isArray(result?.entries) ? result.entries : NO_ENTRIES,
                truncated: Boolean(result?.truncated),
            });
        } catch (readError) {
            if (ticket !== latest.current) return;
            setAnswer(null);
            setError(describeAiError(readError, 'Check the connection, then try again.'));
        } finally {
            if (ticket === latest.current) setLoading(false);
        }
    }, []);

    // A new request makes any answer still on its way out of date, and the rows
    // on screen belong to the old one (the search and the dates are not checked
    // here): the log shows the wait as loading, and drops that answer.
    useEffect(() => {
        latest.current += 1;
        setLoading(true);
        const timer = setTimeout(() => read(JSON.parse(request)), SETTLE_MS);
        return () => clearTimeout(timer);
    }, [request, read]);

    const rows = useMemo(
        () => (answer ? answer.entries.filter(query.matches) : NO_ENTRIES),
        [answer, query],
    );

    const update = useCallback((patch) => setFilters((current) => ({ ...current, ...patch })), []);
    const clearFilters = useCallback(() => update(FILTER_FIELDS), [update]);
    const refresh = useCallback(() => read(JSON.parse(request)), [read, request]);

    return {
        filters,
        update,
        clearFilters,
        rows,
        truncated: Boolean(answer?.truncated),
        loading,
        error,
        refresh,
    };
}

export default useAiLog;
