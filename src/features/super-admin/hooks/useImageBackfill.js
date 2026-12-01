import { useCallback, useEffect, useRef, useState } from 'react';

import {
    describeImageBackfillError,
    isReauthCancelled,
    replaceArticleImages,
} from '../services/blogPosts';
import {
    MAX_IDLE_ROUNDS,
    addRound,
    describeIdleStop,
    describeRound,
    describeWait,
    emptyProgress,
    idleRound,
} from '../components/blog/imageBackfillPresentation';

/** The run phases while rounds are still being asked for. */
export const ACTIVE_PHASES = Object.freeze(['running', 'waiting', 'stopping']);

/**
 * The state behind Blog Posts → Pictures of older articles.
 *
 * `check` is `replaceArticleImages('check')`: read when the page opens, again
 * when `refreshKey` changes (an image-source key was added or deleted) and
 * after a run. `start` asks for round after round (`'run'`) while the page is
 * open, waiting between them for as long as a round says, until nothing is
 * left, Stop, a failed round, or `MAX_IDLE_ROUNDS` rounds in a row that a
 * service failure left empty. Every round goes through `runGuarded`, so a
 * sign-in that has grown old asks for the password and goes on; backing out of
 * that prompt stops the run.
 *
 * Stop cannot recall a round the server is already working on: it ends a wait
 * at once, and otherwise the run after the round in progress.
 *
 * @param {{ runGuarded: Function, refreshKey?: unknown }} options
 */
export function useImageBackfill({ runGuarded, refreshKey }) {
    const [check, setCheck] = useState(null);
    const [checkError, setCheckError] = useState(null);
    const [checking, setChecking] = useState(true);
    /**
     * `null` until a run starts; then its progress (`emptyProgress`), its
     * `phase` (running, waiting, stopping; then finished, stopped or failed),
     * the live region's sentence (`status`) and, for a failure, `error`.
     */
    const [run, setRun] = useState(null);

    const mounted = useRef(true);
    /** The run in progress: whether Stop was pressed, and how to end its wait. */
    const control = useRef(null);
    /** The newest check request; an older one's answer is dropped. */
    const latestCheck = useRef(0);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            // Ends a wait now, so no timer outlives the page.
            if (control.current) {
                control.current.stopRequested = true;
                control.current.wake?.();
            }
        };
    }, []);

    const loadCheck = useCallback(async () => {
        const request = ++latestCheck.current;
        setChecking(true);
        setCheckError(null);
        try {
            const result = await replaceArticleImages('check');
            if (mounted.current && request === latestCheck.current) setCheck(result);
        } catch (error) {
            if (mounted.current && request === latestCheck.current) {
                setCheckError(describeImageBackfillError(error, 'The older articles could not be counted.'));
            }
        } finally {
            if (mounted.current && request === latestCheck.current) setChecking(false);
        }
    }, []);

    useEffect(() => {
        // A run reports the keys itself; its own check comes when it ends.
        if (control.current) return;
        loadCheck();
    }, [loadCheck, refreshKey]);

    const start = useCallback(async () => {
        if (control.current) return;
        const mine = { stopRequested: false, wake: null };
        control.current = mine;
        let progress = emptyProgress(check?.remaining, check?.photos);
        setRun({ ...progress, phase: 'running', status: 'Replacing pictures. The first round has started.', error: null });

        let outcome = 'stopped';
        let error = null;
        let idle = 0;
        for (;;) {
            if (mine.stopRequested) break;
            let result;
            try {
                result = await runGuarded(() => replaceArticleImages('run'));
            } catch (failure) {
                if (!isReauthCancelled(failure)) {
                    outcome = 'failed';
                    error = describeImageBackfillError(failure);
                }
                break;
            }
            if (!mounted.current) return;

            progress = addRound(progress, result);
            const said = describeRound(progress, result);
            if (result?.done) {
                outcome = 'finished';
                break;
            }
            idle = idleRound(result) ? idle + 1 : 0;
            if (idle >= MAX_IDLE_ROUNDS) {
                outcome = 'failed';
                error = describeIdleStop(result);
                break;
            }
            if (mine.stopRequested) break;

            const seconds = Number(result?.waitSeconds) || 0;
            if (seconds > 0) {
                setRun({ ...progress, phase: 'waiting', status: `${said} ${describeWait(seconds, result.stopped)}`, error: null });
                await new Promise((resolve) => {
                    const timer = setTimeout(resolve, seconds * 1000);
                    mine.wake = () => {
                        clearTimeout(timer);
                        resolve();
                    };
                });
                mine.wake = null;
                if (!mounted.current) return;
                if (mine.stopRequested) break;
            }
            setRun({ ...progress, phase: 'running', status: said, error: null });
        }

        control.current = null;
        if (!mounted.current) return;
        setRun({ ...progress, phase: outcome, status: null, error });
        // What is left now, by the articles themselves rather than the rounds' sums.
        await loadCheck();
    }, [check, loadCheck, runGuarded]);

    const stop = useCallback(() => {
        const current = control.current;
        if (!current || current.stopRequested) return;
        current.stopRequested = true;
        if (current.wake) {
            current.wake();
            return;
        }
        setRun((previous) => (previous ? {
            ...previous,
            phase: 'stopping',
            status: 'Stopping after this round. The round in progress finishes first.',
        } : previous));
    }, []);

    return { check, checkError, checking, run, loadCheck, start, stop };
}
