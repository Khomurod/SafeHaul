import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, ExternalLink, RefreshCw, Trash2 } from '@design-system/icons';

import { Badge, Button, Card, DataTable, FieldMessage, IconButton } from '@/design-system/components';
import { PageHeader, Stack } from '@/design-system/layouts';
import { ConfirmDialog } from '@design-system/patterns';
import { useToast } from '@shared/components/feedback';
import { formatStoredDate } from '@shared/utils/helpers';

import {
    deleteBlogPost,
    describeBlogError,
    isReauthCancelled,
    listBlogPosts,
    listBlogRuns,
    runBlogPublicationNow,
} from '../services/blogPosts';
import { useReauthGuard } from '../hooks/useReauthGuard';
import { BlogRunLedger } from '../components/blog/BlogRunLedger';
import { BlogImageSourcesCard } from '../components/blog/BlogImageSourcesCard';
import { BlogImageBackfillCard } from '../components/blog/BlogImageBackfillCard';
import { BlogQualitySummary } from '../components/blog/BlogQualitySummary';
import { describeScoreNote, formatScore } from '../components/blog/blogQualityPresentation';

/**
 * Super Admin → Blog Posts.
 *
 * Deliberately minimal. Publishing is automatic and there is nothing to approve,
 * schedule or edit, so the screen shows article titles and a Delete action and
 * stops there. It is not a content-management system, and turning it into one
 * would mean building an editor for content nobody is supposed to hand-edit.
 *
 * The publication date is shown because two articles can share a subject and the
 * date is what distinguishes them; a status badge appears only once a post has
 * been removed, so the common case stays a plain list. Each article's editor's
 * score sits beside it, with the bar it met; above the list, the bar a new
 * article must reach, the average it comes from, and the editor's standing
 * notes (`BlogQualitySummary`).
 *
 * Deletion goes through the same guards as every other privileged action:
 * exact super-admin role, recent authentication, a shared confirmation dialog
 * naming the article, server-side authorization and a value-free audit record.
 * The post leaves the public site immediately.
 *
 * Below the articles and their publication runs, which answer one question
 * between them, sits the one setting the blog has: the image sources its
 * articles take pictures from, and their keys (`BlogImageSourcesCard`). Under
 * it, Pictures of older articles gives the articles published before the
 * photo check a new picture (`BlogImageBackfillCard`), and counts again when a
 * key changes. Both share this view's re-authentication prompt.
 *
 * Its `PageHeader` is level 2: the Super Admin masthead owns the single `<h1>`.
 */
export function BlogPostsView() {
    const { showSuccess, showError, showInfo } = useToast();

    const [posts, setPosts] = useState([]);
    /** The editor's figures; `undefined` until read, and from a server older than the editor. */
    const [quality, setQuality] = useState(undefined);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState(null);
    const { runGuarded, reauthPrompt } = useReauthGuard();
    const [publishing, setPublishing] = useState(false);
    /**
     * The publication run ledger.
     *
     * Loaded alongside the article list rather than behind a tab, because the two
     * answer halves of the same question and the missing half is the one that was
     * causing the confusion: this list shows what published, that one shows what
     * did not and why.
     */
    const [runs, setRuns] = useState(null);
    const [runsLoading, setRunsLoading] = useState(false);
    const [runsError, setRunsError] = useState(null);
    /** Counts the image-source key changes, so the older articles' card checks again. */
    const [keyChanges, setKeyChanges] = useState(0);
    const countKeyChange = useCallback(() => setKeyChanges((changes) => changes + 1), []);

    /**
     * The control that opened the dialog. `ConfirmDialog` restores focus to
     * whatever was focused when it mounted, but the row's Delete button is
     * unmounted and replaced when the list reloads after a successful delete,
     * so focus is moved deliberately to the heading instead of being lost to
     * the document body.
     */
    const headingRef = useRef(null);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const result = await listBlogPosts();
            setPosts(result.posts || []);
            setQuality(result.quality);
        } catch (error) {
            setLoadError(describeBlogError(error, 'The article list could not be loaded.'));
        } finally {
            setLoading(false);
        }
    }, []);

    const loadRuns = useCallback(async () => {
        setRunsLoading(true);
        setRunsError(null);
        try {
            setRuns(await listBlogRuns());
        } catch (error) {
            setRunsError(describeBlogError(error, 'The publication run history could not be loaded.'));
        } finally {
            setRunsLoading(false);
        }
    }, []);

    useEffect(() => { load(); loadRuns(); }, [load, loadRuns]);

    const handleDelete = useCallback(async () => {
        setDeleting(true);
        setDeleteError(null);
        try {
            await runGuarded(() => deleteBlogPost(deleteTarget.id));
            const title = deleteTarget.title;
            setDeleteTarget(null);
            showSuccess(`"${title}" has been removed from the public site.`);
            await load();
            // The row that opened the dialog no longer exists; put focus
            // somewhere meaningful rather than letting it fall to the body.
            headingRef.current?.focus();
        } catch (error) {
            if (isReauthCancelled(error)) return;
            setDeleteError(describeBlogError(error, 'That article could not be deleted.'));
        } finally {
            setDeleting(false);
        }
    }, [deleteTarget, load, runGuarded, showSuccess]);

    const handlePublishNow = useCallback(async () => {
        setPublishing(true);
        showInfo('Checking today’s publication slots…');
        try {
            const result = await runGuarded(() => runBlogPublicationNow());
            if (result.published > 0) {
                showSuccess(`Published ${result.published} article(s).`);
            } else {
                // A run that publishes nothing is usually correct — the day's
                // article is out, or not due yet — so it is reported as information.
                // `detail` is the part worth reading. For a generation failure
                // the router builds a per-provider trail —
                // "groq=rate_limited, gemini=schema_validation_failed" —
                // precisely because the bare `failed_generation` is unactionable
                // and cost a full day of diagnosis once. Dropping it here threw
                // that work away at the last step.
                const reasons = result.results
                    .map((entry) => (entry.detail ? `${entry.outcome}: ${entry.detail}` : entry.outcome))
                    .join('; ');
                let idle = 'Today’s article is already published.';
                if (result.dueCount === 0) {
                    idle = 'Nothing is due yet: the day’s article publishes from 07:00 Chicago time.';
                } else if (result.daySkipped) {
                    idle = 'Today has no article: the editor scored it below the quality bar after one revision. '
                        + 'The next one is due tomorrow from 07:00 Chicago time.';
                }
                showInfo(result.attempted === 0 ? idle : `Nothing new was published (${reasons}).`);
            }
            await load();
            // The run that just happened is the one an operator most wants to
            // read, so the ledger is refreshed with the list.
            await loadRuns();
        } catch (error) {
            if (isReauthCancelled(error)) return;
            showError(describeBlogError(error, 'The publication run could not be started.'));
        } finally {
            setPublishing(false);
        }
    }, [load, loadRuns, runGuarded, showError, showInfo, showSuccess]);

    const columns = useMemo(() => [
        {
            key: 'title',
            header: 'Article title',
            rowHeader: true,
            width: 'xl',
            render: (post) => (
                <div className="flex flex-col gap-ds-1">
                    <span className="font-medium text-ds-content">{post.title}</span>
                    {post.status === 'deleted' && <Badge tone="neutral">Removed</Badge>}
                </div>
            ),
        },
        {
            key: 'publicationDate',
            header: 'Published',
            width: 'sm',
            render: (post) => (
                <span className="text-ds-sm text-ds-content-secondary">{formatStoredDate(post.publicationDate)}</span>
            ),
        },
        {
            key: 'score',
            header: 'Score',
            mobileLabel: 'Editor’s score',
            // `md`: the score, and under it the bar it met and "revised".
            width: 'md',
            align: 'end',
            render: (post) => {
                const note = describeScoreNote(post);
                // One element: on a phone card a value sits beside its label in
                // a grid, and a second child would wrap under the label.
                return (
                    <div>
                        <span className="block font-medium tabular-nums text-ds-content">{formatScore(post.score)}</span>
                        {note && <span className="block text-ds-xs text-ds-content-secondary">{note}</span>}
                    </div>
                );
            },
        },
        {
            key: 'actions',
            header: 'Actions',
            // `lg`: View, with its word, and Delete side by side.
            width: 'lg',
            align: 'end',
            // On a phone card the buttons take the card's width, unlabelled.
            mobileLabel: '',
            render: (post) => (
                <div className="flex justify-end gap-ds-1">
                    {post.status !== 'deleted' && (
                        <>
                            {/* Only with a slug. `listBlogPosts` did not return one,
                                so every View opened `/news/undefined` — and the
                                contract fixture included a slug, which is exactly
                                why no test caught it. The server now sends it; this
                                guard means a missing one costs a control rather
                                than producing a broken link. */}
                            {post.slug && (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => window.open(`/news/${post.slug}`, '_blank', 'noopener')}
                                >
                                    <Icon icon={ExternalLink} size="sm" /> View
                                </Button>
                            )}
                            {/* The one look of a row delete, named for the article. */}
                            <IconButton
                                size="sm"
                                variant="ghost"
                                label={`Delete ${post.title || 'Untitled article'}`}
                                onClick={() => {
                                    setDeleteError(null);
                                    setDeleteTarget(post);
                                }}
                            >
                                <Icon icon={Trash2} className="text-ds-status-danger-fg" />
                            </IconButton>
                        </>
                    )}
                </div>
            ),
        },
    ], []);

    return (
        <Stack gap="lg">
            <PageHeader
                level={2}
                headingRef={headingRef}
                title="Blog Posts"
                description="Articles published automatically to SafeHaul News & Insights. One article publishes each day, the themes taking turns, once an AI editor has scored it at or above the quality bar; one still below the bar after a revision is not published, and that day has none. Deleting one removes it from the site, the index, the feed and the sitemap immediately."
                count={loading || loadError ? undefined : posts.length}
                countLabel={posts.length === 1 ? 'article' : 'articles'}
                actions={(
                    <div className="flex flex-wrap gap-ds-2">
                        <Button
                            variant="secondary"
                            onClick={() => { load(); loadRuns(); }}
                            disabled={loading}
                        >
                            <Icon icon={RefreshCw} size="sm" /> Refresh
                        </Button>
                        <Button variant="secondary" loading={publishing} onClick={handlePublishNow}>
                            Run today&rsquo;s publication check
                        </Button>
                    </div>
                )}
            />

            {loadError && (
                <Card padding="md" tone="danger">
                    <FieldMessage tone="error">{loadError}</FieldMessage>
                    <div className="mt-ds-2">
                        <Button variant="secondary" onClick={load}>
                            <Icon icon={RefreshCw} size="sm" /> Try again
                        </Button>
                    </div>
                </Card>
            )}

            <BlogQualitySummary quality={quality} loading={loading && quality === undefined} />

            <DataTable
                ariaLabel="Published blog posts"
                density="compact"
                minWidth="none"
                mobilePresentation="cards"
                data={posts}
                columns={columns}
                isLoading={loading}
                loadingLabel="Loading articles"
                empty={{
                    title: 'No articles have been published yet.',
                    description: 'The scheduler publishes one article a day once an AI provider is configured.',
                }}
            />

            <BlogRunLedger
                runs={runs?.runs || []}
                loading={runsLoading}
                error={runsError}
                truncated={runs?.truncated}
                unavailable={runs?.unavailable}
                retentionDays={runs?.retentionDays}
                onRefresh={loadRuns}
            />

            <BlogImageSourcesCard runGuarded={runGuarded} onKeysChanged={countKeyChange} />

            <BlogImageBackfillCard runGuarded={runGuarded} refreshKey={keyChanges} />

            {deleteTarget && (
                <ConfirmDialog
                    title="Delete this article?"
                    description={`"${deleteTarget.title}" will be removed from /news, its own page, the sitemap and the feed immediately.`}
                    tone="danger"
                    confirmLabel="Delete article"
                    cancelLabel="Keep article"
                    loading={deleting}
                    error={deleteError}
                    onConfirm={handleDelete}
                    onCancel={() => { setDeleteTarget(null); setDeleteError(null); }}
                />
            )}

            {reauthPrompt}
        </Stack>
    );
}

export default BlogPostsView;
