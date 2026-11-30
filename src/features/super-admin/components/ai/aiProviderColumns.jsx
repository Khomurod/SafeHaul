/**
 * The AI services list's columns (AI Integrations → Services), and the line a
 * test leaves under its service.
 *
 * Builders rather than components: `AiServicesTab` memoises what they return.
 * Each column says where its value goes on a phone card (`mobileRole`): the
 * service's name and what it can do as the title, its Use switch in the corner,
 * its status and its key as lines, its actions across the card. The columns
 * run Service, Status, Use, Key, Actions. A cell with
 * nothing to show on a card returns nothing, so the card leaves it out.
 *
 * `services` is the page's `useAiServices`: what each control does, which
 * services are being tested or switched, and the shown key.
 */

import React from 'react';
import { Settings, Trash2 } from '@design-system/icons';
import { Button, Switch } from '@/design-system/components';

import { AiCredentialCell } from './AiCredentialCell';
import { AiProviderStatus, AiServiceName, AiTestResult } from './AiProviderStatus';
import { AiServiceMenu } from './AiServiceMenu';
import {
    describeCannotDoWork,
    describeTestRun,
    formatMoment,
    formatTestedAt,
    hasSavedKey,
    keyWord,
    savedKeyFields,
} from './aiProviderPresentation';
import { describeCategory } from './aiTelemetryPresentation';

/**
 * Test, Add or Replace key, and "More" (Settings, Delete key), or `null` for a
 * service with nothing to do: one that can do none of SafeHaul's jobs and has
 * no key. On a phone they are the card's own row, each sharing its width.
 */
function serviceActions(provider, { jobs, services, isPhone }) {
    const saved = hasSavedKey(provider);
    if (!saved && describeCannotDoWork(provider, jobs)) return null;
    const size = isPhone ? 'md' : 'sm';
    const name = provider.displayName;
    const testing = services.testing.has(provider.id);
    const savedFields = savedKeyFields(provider).map((field) => field.name);
    const buttons = [];

    if (saved) {
        buttons.push(
            // Refuses a second press while it runs instead of becoming
            // `disabled`, which would drop the focus of the person who pressed it.
            <Button
                key="test"
                size={size}
                variant="secondary"
                aria-disabled={testing || undefined}
                onClick={() => { if (!testing) services.handleTest(provider); }}
            >
                {testing ? 'Testing…' : 'Test'}
                <span className="sr-only"> {name}</span>
            </Button>,
        );
    }

    for (const field of provider.credentialFields || []) {
        const word = keyWord(provider, field);
        buttons.push(
            <Button
                key={`key-${field.name}`}
                ref={services.registerControl(`${provider.id}:key`)}
                size={size}
                variant="secondary"
                onClick={() => services.openKey(provider, field)}
            >
                {savedFields.includes(field.name) ? `Replace ${word}` : `Add ${word}`}
                <span className="sr-only"> for {name}</span>
            </Button>,
        );
    }

    if (saved) {
        const items = [];
        if ((provider.configFields || []).length > 0) {
            items.push({ id: 'settings', label: 'Settings', icon: Settings, onSelect: () => services.openSettings(provider) });
        }
        const deleted = savedKeyFields(provider)[0] || provider.credentialFields?.[0];
        items.push({
            id: 'delete',
            label: `Delete ${deleted ? keyWord(provider, deleted) : 'key'}`,
            icon: Trash2,
            danger: true,
            onSelect: () => services.openDelete(provider),
        });
        buttons.push(
            <AiServiceMenu
                key="more"
                label={`More actions for ${name}`}
                items={items}
                size={size}
                withWord={isPhone}
            />,
        );
    }

    if (isPhone) return buttons;
    return <div className="flex flex-wrap items-center justify-end gap-ds-2">{buttons}</div>;
}

/**
 * The columns. `isPhone` sizes every control to a 44px target and lets the
 * card leave out what it has no use for; `jobs` (`routing.jobs`) says what each
 * service can do.
 */
export function buildProviderColumns({ jobs, isPhone, services }) {
    return [
        {
            key: 'service',
            header: 'Service',
            rowHeader: true,
            render: (provider) => <AiServiceName provider={provider} jobs={jobs} />,
        },
        {
            key: 'status',
            header: 'Status',
            // "Resting until Dec 12, 10:52 AM" is the widest badge (about 205px
            // with its padding); the line under it wraps.
            width: '2xl',
            mobileRole: 'line',
            render: (provider) => (
                <AiProviderStatus provider={provider} jobs={jobs} testing={services.testing.has(provider.id)} />
            ),
        },
        {
            key: 'use',
            header: 'Use',
            width: 'xs',
            // A phone card's corner: the switch beside the service's name. Before
            // the key, so the focus goes from the switch down the card in the
            // order the eye does.
            mobileRole: 'status',
            render: (provider) => {
                if (!hasSavedKey(provider)) {
                    return isPhone ? null : (
                        <span className="text-ds-sm text-ds-content-secondary">
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">Add a key first</span>
                        </span>
                    );
                }
                const wanted = services.switching[provider.id];
                return (
                    <Switch
                        label={`Use ${provider.displayName}`}
                        checked={wanted ?? provider.enabled !== false}
                        onChange={(on) => services.handleToggleEnabled(provider, on)}
                    />
                );
            },
        },
        {
            key: 'key',
            header: 'Key',
            // The mask and Show; a shown key breaks anywhere for its 30 seconds.
            width: 'md',
            mobileRole: 'line',
            mobileLabel: 'Key',
            render: (provider) => (isPhone && !hasSavedKey(provider) ? null : (
                <AiCredentialCell
                    provider={provider}
                    revealed={services.revealed}
                    size={isPhone ? 'md' : 'sm'}
                    isPhone={isPhone}
                />
            )),
        },
        {
            key: 'actions',
            header: 'Actions',
            // Test, Replace key and More side by side (about 200px).
            width: '2xl',
            align: 'end',
            mobileRole: 'actions',
            render: (provider) => serviceActions(provider, { jobs, services, isPhone }),
        },
    ];
}

/**
 * The line under a service that a test leaves (`DataTable`'s `getRowDetail`):
 * this visit's test, whatever it found, with the time it ran (the page does not
 * poll, so "just now" would soon be untrue); else the stored last test, only
 * when it did not pass, so a reload still says which kind of work failed. A
 * passing stored test leaves no line.
 */
export function buildTestDetail(testResults) {
    return (provider) => {
        const session = testResults[provider.id];
        if (session) {
            const run = describeTestRun(session.probes);
            const tone = run ? run.tone : (session.success ? 'neutral' : 'danger');
            const lead = `Tested at ${formatMoment(session.at) || 'a moment ago'}:`;
            return { tone, content: <AiTestResult lead={lead} run={run} message={session.message} /> };
        }
        const stored = provider.lastTest;
        if (!stored || stored.success) return null;
        const when = formatTestedAt(stored.at);
        const lead = when ? `Last test, ${when}:` : 'Last test:';
        const run = describeTestRun(stored.capabilities);
        if (run) return { tone: run.tone, content: <AiTestResult lead={lead} run={run} /> };
        const why = describeCategory(stored.category);
        return { tone: 'danger', content: <AiTestResult lead={lead} message={why ? `failed (${why}).` : 'failed.'} /> };
    };
}
