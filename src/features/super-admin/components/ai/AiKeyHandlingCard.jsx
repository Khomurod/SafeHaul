/**
 * How AI keys are protected, stated where the keys are: at the foot of the
 * Services tab, under the models. The More tab takes it in a later change.
 */

import React, { useId } from 'react';
import { Card } from '@/design-system/components';

export function AiKeyHandlingCard() {
    const headingId = useId();
    return (
        <Card padding="sm" aria-labelledby={headingId}>
            <h3 id={headingId} className="text-ds-sm font-semibold text-ds-content">How keys are protected</h3>
            <ul className="mt-1 list-disc pl-ds-4 text-ds-sm text-ds-content-secondary">
                <li>Keys are kept in Google Secret Manager, never in the database, and work without a deployment.</li>
                <li>They are shown masked. Show reveals one key at a time, after a recent sign-in.</li>
                <li>A shown key hides again after 30 seconds, when you switch browser tabs, or when you leave the page.</li>
                <li>Showing or changing a key is recorded, without the key.</li>
            </ul>
        </Card>
    );
}
