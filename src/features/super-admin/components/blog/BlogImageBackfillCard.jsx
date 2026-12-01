import React, { useEffect, useId, useRef, useState } from 'react';
import { Icon, RefreshCw } from '@design-system/icons';

import { Button, Card, FieldMessage, Notice, ProgressBar } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { ConfirmDialog, ErrorState, LoadingState } from '@design-system/patterns';

import { ACTIVE_PHASES, useImageBackfill } from '../../hooks/useImageBackfill';
import {
    articles,
    describeCheck,
    describeOutcome,
    describeRefusals,
    illustrationReasons,
    onlyOpenverse,
    photoArticlesLeft,
    replacedCount,
} from './imageBackfillPresentation';

const KEY_WARNING = 'No Pexels or Unsplash key is set, so only Openverse will be searched and more articles may get '
    + 'the SafeHaul illustration. Add a Pexels or Unsplash key under Image sources first.';

/**
 * Blog Posts → Pictures of older articles: give every article published before
 * the photo check the picture a new article gets (`replaceArticleImages`).
 *
 * It sits under Image sources, whose keys it needs, rather than on
 * Maintenance: the blog's own maintenance stays on the blog's screen, as the
 * publication check does. The count is read when the page opens and again
 * after a key changes. **Replace pictures** asks through `ConfirmDialog`, then
 * asks the server for round after round while the page stays open
 * (`useImageBackfill`): a progress bar, the latest round in a live region, and
 * **Stop**, which takes the place of the button that started it. Every round
 * needs a recent sign-in, through the view's `runGuarded`. The summary says
 * how many articles got a new photo, their SafeHaul screen or the
 * illustration, and why the illustration.
 *
 * @param {{ runGuarded: Function, refreshKey?: unknown }} props `refreshKey`
 *   changes when an image-source key was added or deleted
 */
export function BlogImageBackfillCard({ runGuarded, refreshKey }) {
    const headingId = useId();
    const { check, checkError, checking, run, loadCheck, start, stop } = useImageBackfill({ runGuarded, refreshKey });
    const [confirming, setConfirming] = useState(false);
    const stopButton = useRef(null);
    const outcomeRef = useRef(null);

    const active = Boolean(run) && ACTIVE_PHASES.includes(run.phase);
    const ended = Boolean(run) && !active;

    // Stop takes the place of the button that started the run, so the focus
    // that button had moves to it; when the run ends Stop goes, and the focus
    // moves to the summary. Focus the operator put elsewhere is left there.
    useEffect(() => {
        const free = !document.activeElement || document.activeElement === document.body;
        if (active && free) stopButton.current?.focus();
    }, [active]);
    useEffect(() => {
        const free = !document.activeElement || document.activeElement === document.body;
        if (ended && free) outcomeRef.current?.focus();
    }, [ended]);

    const libraries = (active && run.libraries) || check?.libraries;
    // Photo articles only: the SafeHaul ones get their drawn screen and search
    // no library, so a run of covers alone needs no key.
    const photosToDo = active ? photoArticlesLeft(run) > 0 : (check?.photos ?? 0) > 0;
    const keyWarning = onlyOpenverse(libraries) && photosToDo
        ? <Notice tone="warning" size="sm">{KEY_WARNING}</Notice>
        : null;

    const retry = (
        <Button variant="secondary" onClick={loadCheck} loading={checking}>
            <Icon icon={RefreshCw} size="sm" /> Check again
        </Button>
    );

    let main;
    let actions = null;
    if (active) {
        const done = replacedCount(run.replaced);
        const refusals = describeRefusals(run.limited, run.failed);
        main = (
            <Stack gap="sm">
                <p className="text-ds-sm text-ds-content">
                    {`${done} of ${articles(run.startRemaining)} ${done === 1 ? 'has' : 'have'} a new picture.`}
                </p>
                <ProgressBar
                    value={done}
                    max={Math.max(1, run.startRemaining)}
                    label="Pictures replaced"
                    valueText={`${done} of ${run.startRemaining}`}
                />
                {refusals && <Notice tone="warning" size="sm">{refusals}</Notice>}
                {keyWarning}
            </Stack>
        );
        actions = (
            <Button ref={stopButton} variant="secondary" onClick={stop} loading={run.phase === 'stopping'}>
                Stop
            </Button>
        );
    } else if (!check && checking) {
        main = <LoadingState surface="bare" headingLevel={4} title="Counting older articles" />;
    } else if (!check) {
        main = <ErrorState surface="bare" headingLevel={4} title={checkError || 'The older articles could not be counted.'} actions={retry} />;
    } else {
        main = (
            <Stack gap="sm">
                <p className="text-ds-sm text-ds-content">{describeCheck(check)}</p>
                {check.remaining > 0 && (
                    <dl className="space-y-ds-1">
                        {[
                            ['About SafeHaul: the drawing of their screen', check.covers],
                            ['Other articles: a new photo, or the illustration', check.photos],
                        ].map(([label, value]) => (
                            <div key={label} className="flex justify-between gap-ds-4 text-ds-sm">
                                <dt className="text-ds-content-secondary">{label}</dt>
                                <dd className="font-semibold tabular-nums text-ds-content">{value ?? 0}</dd>
                            </div>
                        ))}
                    </dl>
                )}
                {keyWarning}
                {checkError && <FieldMessage tone="error">{checkError}</FieldMessage>}
            </Stack>
        );
        actions = (
            <>
                {check.remaining > 0 && (
                    <Button variant="primary" onClick={() => setConfirming(true)}>Replace pictures</Button>
                )}
                {retry}
            </>
        );
    }

    const outcome = ended ? describeOutcome(run, run.phase) : null;
    const reasons = ended ? illustrationReasons(run.reasons) : [];
    const summary = outcome && (
        <Notice ref={outcomeRef} tabIndex={-1} tone={outcome.tone} title={outcome.title} titleAs="h4" size="sm">
            {run.error && <p>{run.error}</p>}
            <p>{outcome.body}</p>
            {reasons.length > 0 && (
                <>
                    <p className="mt-ds-2">Why the illustration:</p>
                    <ul className="list-disc pl-ds-5">
                        {reasons.map((reason) => <li key={reason.key}>{`${reason.label}: ${reason.value}`}</li>)}
                    </ul>
                </>
            )}
        </Notice>
    );

    return (
        <Card padding="md" aria-labelledby={headingId}>
            <Stack gap="md">
                <div>
                    <h3 id={headingId} className="text-ds-sm font-semibold text-ds-content">Pictures of older articles</h3>
                    <p className="mt-1 text-ds-sm text-ds-content-secondary">
                        Articles published before the photo check took the first picture a search found, unseen.
                        Replace pictures gives each of them the picture a new article gets: an article about
                        SafeHaul, the drawing of the screen it explains; any other, a photo the AI check approves,
                        or the SafeHaul illustration when none fits. No photo is used twice, and each article keeps
                        a record of its old picture.
                    </p>
                </div>

                <div>
                    {main}
                    {/* In the page, empty, before they speak, so each round and the
                        summary are announced. The alert waits for a run: a failed
                        count has its own. */}
                    <div role="status">
                        {active && run.status && (
                            <p className="mt-ds-3 text-ds-sm text-ds-content-secondary">{run.status}</p>
                        )}
                        {summary && run.phase !== 'failed' && <div className="mt-ds-3">{summary}</div>}
                    </div>
                    {run && (
                        <div role="alert">
                            {summary && run.phase === 'failed' && <div className="mt-ds-3">{summary}</div>}
                        </div>
                    )}
                    {actions && <div className="mt-ds-3 flex flex-wrap gap-ds-2">{actions}</div>}
                </div>
            </Stack>

            {confirming && check && (
                <ConfirmDialog
                    tone="warning"
                    title={`Replace the pictures of ${articles(check.remaining)}?`}
                    description="Each article gets its new picture at once, on the news pages of both sites, with no review. Its old picture stays on its record."
                    confirmLabel="Replace pictures"
                    cancelLabel="Not now"
                    onCancel={() => setConfirming(false)}
                    onConfirm={() => {
                        setConfirming(false);
                        start();
                    }}
                >
                    <ul className="list-disc space-y-ds-1 pl-ds-5 text-left text-ds-sm text-ds-content-secondary">
                        <li>
                            It works in rounds of up to ten articles while this page stays open, and may take an
                            hour or more: the photo libraries allow only so many searches an hour, and the page
                            waits for them.
                        </li>
                        <li>Stop ends it after the round in progress; Replace pictures goes on from there.</li>
                        <li>The page may ask for your password again on the way.</li>
                        {onlyOpenverse(check.libraries) && check.photos > 0 && (
                            <li>No Pexels or Unsplash key is set: only Openverse will be searched.</li>
                        )}
                    </ul>
                </ConfirmDialog>
            )}
        </Card>
    );
}

export default BlogImageBackfillCard;
