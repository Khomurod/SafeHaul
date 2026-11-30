/**
 * How AI keys are protected, on the More tab beside the key access check. The
 * keys themselves are on Services.
 */

import React, { useId } from 'react';
import { Card } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';

export function AiKeyHandlingCard() {
    const headingId = useId();
    return (
        <Card padding="md" aria-labelledby={headingId}>
            <Stack gap="sm">
                <h3 id={headingId} className="text-ds-heading-sm font-semibold text-ds-content">How keys are protected</h3>
                <ul className="list-disc pl-ds-4 text-ds-body text-ds-content-secondary">
                    <li>Keys are kept in Google Secret Manager, never in the database, and work without a deployment.</li>
                    <li>They are shown masked. Show reveals one key at a time, after a recent sign-in.</li>
                    <li>A shown key hides again after 30 seconds, when you switch browser tabs, or when you leave the page.</li>
                    <li>Showing or changing a key is recorded, without the key.</li>
                </ul>
            </Stack>
        </Card>
    );
}
