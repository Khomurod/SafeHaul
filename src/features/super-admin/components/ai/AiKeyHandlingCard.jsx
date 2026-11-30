/**
 * How AI keys are handled, stated where the keys are: on the Services tab,
 * above the service table. Its words are unchanged from the overview it came
 * from, whose four counters the Jobs tab replaced.
 */

import React from 'react';
import { Card } from '@/design-system/components';

export function AiKeyHandlingCard() {
    return (
        <Card padding="sm">
            <h3 className="text-ds-sm font-semibold text-ds-content">How credentials are handled</h3>
            <ul className="mt-1 list-disc pl-ds-4 text-ds-sm text-ds-content-secondary">
                <li>Values are masked by default and revealed one at a time.</li>
                <li>Revealing or changing one needs a recent sign-in and is audited without the value.</li>
                <li>A revealed value clears after 30 seconds, when the tab is hidden, or on leaving.</li>
                <li>Credentials live in Google Secret Manager and take effect without a deployment.</li>
            </ul>
        </Card>
    );
}
