import { useCallback, useEffect, useRef, useState } from 'react';

import { describeAiError, listAiProviders } from '../services/aiIntegrations';

/** Stable while nothing has loaded, so what is derived from the list is not rebuilt each render. */
const NONE = Object.freeze([]);

/**
 * The AI Integrations page's one read: every AI service and the routing beside
 * it (the default order, each kind of work's verdicts and each job's order),
 * from `listAiProviders`.
 *
 * Read once when the page opens and again only when asked (`reload`, after a
 * change is saved, or Try again). Nothing polls: the list shares its rate
 * budget with Environment & Integrations.
 *
 * `loaded` stays true once an answer has arrived, so a failed reload keeps what
 * is on screen and says so (`loadError`) instead of replacing it with an error
 * or with zeros. `loading` is true while any read is in flight. An answer that
 * a newer read has overtaken is dropped.
 *
 * @returns {{ providers: object[], routing: object|null, loaded: boolean, loading: boolean,
 *   loadError: string|null, reload: () => Promise<boolean> }}
 */
export function useAiIntegrations() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);
    const latest = useRef(0);

    const reload = useCallback(async () => {
        const request = latest.current + 1;
        latest.current = request;
        setLoading(true);
        setLoadError(null);
        try {
            const ai = await listAiProviders();
            if (request !== latest.current) return false;
            setData({ providers: ai.providers || [], routing: ai.routing || null });
            return true;
        } catch (error) {
            if (request !== latest.current) return false;
            setLoadError(describeAiError(error, 'The AI services could not be loaded.'));
            return false;
        } finally {
            if (request === latest.current) setLoading(false);
        }
    }, []);

    useEffect(() => { reload(); }, [reload]);

    return {
        providers: data?.providers ?? NONE,
        routing: data?.routing ?? null,
        loaded: data !== null,
        loading,
        loadError,
        reload,
    };
}

export default useAiIntegrations;
