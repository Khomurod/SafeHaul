import React from 'react';

import { Card, Disclosure, FieldMessage, MetricCard } from '@/design-system/components';
import { ResponsiveGrid } from '@/design-system/layouts';

import { describeLessons, describeQuality } from './blogQualityPresentation';

/**
 * Blog Posts → the editor, above the article list.
 *
 * Two tiles in plain words: the quality bar a new article must reach, with
 * how far days without an article brought it down, and the average of the
 * latest scored articles it comes from, with how the latest article moved it.
 * Under them, the editor's standing notes, read-only, behind a disclosure so
 * the articles stay near the top of the page; its title says how many there
 * are.
 *
 * @param {{ quality: object|null|undefined, loading: boolean }} props
 *   `quality` is `listBlogPosts`' own. `null` means the server could not read
 *   the figures; a server from before the editor sends none, and then nothing
 *   shows.
 */
export function BlogQualitySummary({ quality, loading }) {
    if (loading) {
        return (
            <ResponsiveGrid minItemWidth="150px">
                <MetricCard label="Quality bar now" loading />
                <MetricCard label="Average score" loading />
            </ResponsiveGrid>
        );
    }
    if (quality === null) {
        return (
            <Card padding="md">
                <FieldMessage tone="error">
                    The quality bar and the editor’s standing notes could not be read. Refresh to try again.
                </FieldMessage>
            </Card>
        );
    }
    const tiles = describeQuality(quality);
    if (!tiles) return null;
    const lessons = Array.isArray(quality.lessons) ? quality.lessons : [];

    return (
        <>
            <ResponsiveGrid minItemWidth="150px">
                <MetricCard tone="info" {...tiles.bar} />
                <MetricCard {...tiles.average} />
            </ResponsiveGrid>
            <Card padding="md">
                <Disclosure variant="card" title="Editor’s standing notes" description={describeLessons(quality)}>
                    {lessons.length > 0 ? (
                        <ol aria-label="Editor’s standing notes" className="list-decimal space-y-ds-1 pl-ds-5 text-ds-sm text-ds-content">
                            {lessons.map((lesson) => <li key={lesson}>{lesson}</li>)}
                        </ol>
                    ) : (
                        <p className="text-ds-sm text-ds-content-secondary">
                            The editor has not set any yet. After each review it adds up to three short rules for the
                            author, such as “Cite the rule number.”, and keeps the 20 it gave most recently.
                        </p>
                    )}
                </Disclosure>
            </Card>
        </>
    );
}

export default BlogQualitySummary;
