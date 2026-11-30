/**
 * Test and what it found: the Testing… state, each kind of work's result in
 * plain words, a stored failure after a reload, and a kind of work failing
 * while the other works.
 *
 * Part of the AiIntegrationsView contract suite, split from the original
 * single file by subject. The fixtures, callable stubs, spies and the
 * security-proof context live in `AiIntegrationsView.contract.support.jsx`;
 * the properties pinned across the suite are listed there and in the view.
 * Each `vi.mock` below has to stay in this file, because vitest hoists it
 * per file and cannot register one from a helper.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/functions', async () => (await import('./AiIntegrationsView.contract.support')).firebaseFunctionsMock());
vi.mock('@lib/firebase', async () => (await import('./AiIntegrationsView.contract.support')).libFirebaseMock());
vi.mock('firebase/auth', async () => (await import('./AiIntegrationsView.contract.support')).firebaseAuthMock());
vi.mock('@shared/components/feedback', async () => (await import('./AiIntegrationsView.contract.support')).feedbackMock());

import {
    callables,
    PROVIDERS,
    REAL_SECRET,
    routingFor,
    showError,
    showInfo,
    showSuccess,
    showWarning,
    stubCallables,
    renderView,
    resetHarness,
    serviceRow,
} from './AiIntegrationsView.contract.support';

beforeEach(() => {
    resetHarness();
});

afterEach(() => {
    vi.useRealTimers();
});

/** The list with one service changed. */
function listWith(id, change) {
    return vi.fn().mockResolvedValue({
        data: {
            providers: PROVIDERS.map((row) => (row.id === id ? { ...row, ...change } : row)),
            routing: routingFor(PROVIDERS),
            telemetry: [],
            generatedAt: '2026-08-02T12:00:00Z',
        },
    });
}

describe('Test', () => {
    it('runs the connection test, says Testing… meanwhile, then reports the result', async () => {
        let finish;
        callables.testAiProvider = vi.fn(() => new Promise((resolve) => {
            finish = () => resolve({
                data: {
                    success: true,
                    message: 'Connected. 2 capabilities verified in 120ms.',
                    capabilities: [
                        { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
                        { id: 'structured_json', label: 'Structured JSON', status: 'passed', message: 'Passed.' },
                    ],
                },
            });
        }));
        await renderView({ tab: 'Services' });
        const test = screen.getByRole('button', { name: 'Test Groq' });
        test.focus();

        fireEvent.click(test);

        await waitFor(() => expect(within(serviceRow('Groq')).getByText('Testing…', { selector: '.ds-badge' })).toBeTruthy());
        expect(callables.testAiProvider).toHaveBeenCalledWith({ providerId: 'groq' });
        expect(showInfo).toHaveBeenCalledWith('Testing Groq…');
        // It keeps the focus of the person who pressed it, and refuses a second press.
        expect(screen.getByRole('button', { name: 'Testing… Groq' }).getAttribute('aria-disabled')).toBe('true');
        expect(document.activeElement).toBe(test);
        fireEvent.click(test);
        expect(callables.testAiProvider).toHaveBeenCalledTimes(1);

        await act(async () => { finish(); });

        await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Groq passed its test.'));
        await waitFor(() => expect(screen.getByText(/^Tested at /)).toBeTruthy());
        expect(serviceRow('Groq').nextElementSibling.textContent)
            .toMatch(/^Tested at \d{1,2}:\d{2} (AM|PM): short text passed; SafeHaul's answer format passed\.$/);
        expect(screen.getByRole('button', { name: 'Test Groq' })).toBe(test);
        // A test changes health and rests, so the list is read again.
        await waitFor(() => expect(callables.listAiProviders).toHaveBeenCalledTimes(2));
    });

    it('says which kinds of work passed, not just an overall verdict', async () => {
        // The state that used to read as healthy: text fine, every structured
        // request rejected. One verdict cannot express that, and it is the
        // difference between "the key works" and "the product works".
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Test Groq' }));

        await waitFor(() => expect(screen.getByText(/^Tested at /)).toBeTruthy());
        const detail = serviceRow('Groq').nextElementSibling;
        expect(detail.textContent).toContain('short text passed');
        expect(detail.textContent).toContain("SafeHaul's answer format failed");
        // A kind of work the service does not offer is not a failure and is not listed.
        expect(detail.textContent).not.toMatch(/photo/i);
        expect(detail.querySelector('[data-detail-tone]')?.getAttribute('data-detail-tone')
            ?? detail.firstElementChild.getAttribute('data-detail-tone')).toBe('danger');
    });

    it('reports a failed test without exposing the key', async () => {
        callables.testAiProvider = vi.fn().mockResolvedValue({
            data: { success: false, message: 'The AI service rejected SafeHaul credentials.' },
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Test Groq' }));

        await waitFor(() => expect(showError).toHaveBeenCalledWith('Groq did not pass its test. The line under it says why.'));
        expect(showError.mock.calls.flat().join(' ')).not.toContain(REAL_SECRET);
        // With no kind of work to report on, the line carries the test's own sentence.
        await waitFor(() => expect(serviceRow('Groq').nextElementSibling.textContent)
            .toMatch(/^Tested at \d{1,2}:\d{2} (AM|PM): The AI service rejected SafeHaul credentials\.$/));
    });

    it('says in plain words when part of a test could not be checked, and why under the service', async () => {
        callables.testAiProvider = vi.fn().mockResolvedValue({
            data: {
                success: false,
                message: 'Not verified: Multi-image vision. The vendor throttled the check rather than refusing the capability.',
                capabilities: [
                    { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
                    { id: 'vision_multi', label: 'Multi-image vision', status: 'rate_limited', message: 'Throttled.' },
                ],
            },
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Test Groq' }));

        await waitFor(() => expect(serviceRow('Groq').nextElementSibling.textContent)
            .toMatch(/^Tested at \d{1,2}:\d{2} (AM|PM): short text passed; several photos not checked, the service was busy\.$/));
        expect(showWarning).toHaveBeenCalledWith('Groq: part of the test could not be checked. The line under it says why.');
        expect(showError).not.toHaveBeenCalled();
        expect(showSuccess).not.toHaveBeenCalled();
    });

    it('says when the test itself could not be run', async () => {
        callables.testAiProvider = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/internal' }));
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Test Groq' }));

        await waitFor(() => expect(showError).toHaveBeenCalledWith('The connection test could not be run.'));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Test Groq' })).toBeTruthy());
    });

    it('is offered only to a service with a key', async () => {
        await renderView({ tab: 'Services' });
        expect(screen.queryByRole('button', { name: 'Test Cerebras' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Test Groq' })).toBeTruthy();
    });
});

describe('what a failed kind of work says', () => {
    it('names the vendor status and code rather than only "failed"', async () => {
        stubCallables({
            testAiProvider: vi.fn().mockResolvedValue({
                data: {
                    success: false,
                    message: '1 of 2 capabilities failed: Single-image vision.',
                    model: 'model-a',
                    latencyMs: 300,
                    capabilities: [
                        { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
                        {
                            id: 'vision_single',
                            label: 'Single-image vision',
                            status: 'failed',
                            category: 'model_unavailable',
                            httpStatus: 404,
                            vendorCode: 'model_not_found',
                            message: 'The configured AI model is not available.',
                        },
                    ],
                },
            }),
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Test Groq' }));

        // "HTTP 404 · model_not_found" is the difference between repinning a
        // model and suspecting the vendor. Both facts were captured server-side
        // and then dropped before they reached this screen.
        await waitFor(() => expect(screen.getByText(/one photo failed \(HTTP 404 · model_not_found\)/)).toBeTruthy());
    });

    it('reports a throttled check as not checked, not as a broken kind of work', async () => {
        stubCallables({
            testAiProvider: vi.fn().mockResolvedValue({
                data: {
                    success: false,
                    message: 'Not verified: Single-image vision. The vendor throttled the check rather than refusing the capability.',
                    model: 'model-a',
                    latencyMs: 300,
                    capabilities: [
                        { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
                        {
                            id: 'vision_single',
                            label: 'Single-image vision',
                            status: 'rate_limited',
                            category: 'rate_limited',
                            httpStatus: 429,
                            message: 'The vendor throttled this check, so the capability was not tested.',
                        },
                    ],
                },
            }),
        });
        await renderView({ tab: 'Services' });

        fireEvent.click(screen.getByRole('button', { name: 'Test Groq' }));

        await waitFor(() => expect(screen.getByText(/one photo not checked, the service was busy/)).toBeTruthy());
        // It must not read as a failure: a free tier's per-minute budget is small
        // enough that the connection test can spend it on itself, and calling
        // that "this service cannot read photos" is how working photo readers
        // were reported as broken.
        expect(serviceRow('Groq').nextElementSibling.textContent).not.toMatch(/failed/);
    });

    it('keeps the breakdown after a reload, from the stored result', async () => {
        stubCallables({
            listAiProviders: listWith('groq', {
                lastTest: {
                    at: '2026-08-18T10:00:00Z',
                    success: false,
                    category: 'provider_request_rejected',
                    capabilities: [
                        { id: 'text', label: 'Basic text', status: 'passed', message: 'Passed.' },
                        {
                            id: 'vision_single',
                            label: 'Single-image vision',
                            status: 'failed',
                            category: 'provider_request_rejected',
                            httpStatus: 400,
                            vendorCode: 'invalid_request_error',
                            message: 'The AI service rejected the request SafeHaul sent.',
                        },
                    ],
                },
            }),
        });

        await renderView({ tab: 'Services' });

        // Without the stored breakdown the row said a bare "Failed" after any
        // reload — which is when an operator comes back to look.
        const detail = serviceRow('Groq').nextElementSibling.textContent;
        expect(detail).toMatch(/^Last test, Aug 18, 2026, \d{2}:\d{2} (AM|PM): /);
        expect(detail).toContain('one photo failed (HTTP 400 · invalid_request_error)');
    });

    it('names the reason of a stored failure that kept no breakdown, and leaves a passing one unsaid', async () => {
        stubCallables({
            listAiProviders: listWith('groq', {
                lastTest: { at: '2026-08-18T10:00:00Z', success: false, category: 'provider_request_rejected', capabilities: [] },
            }),
        });
        await renderView({ tab: 'Services' });
        expect(serviceRow('Groq').nextElementSibling.textContent).toMatch(/: failed \(Request rejected by vendor\)\.$/);
        // Gemini's row is followed by the next service, not by a line.
        expect(within(serviceRow('Google Gemini').nextElementSibling).queryByRole('rowheader')).toBeTruthy();
    });
});

describe('a kind of work failing while the other works', () => {
    it('says photos are failing on a working service, which one badge cannot', async () => {
        stubCallables({
            listAiProviders: listWith('gemini', {
                laneHealth: { text: 'healthy', vision: 'degraded' },
                laneFailures: { text: 0, vision: 3 },
            }),
        });

        await renderView({ tab: 'Services' });

        // The state a single badge could not express: articles fine, document
        // photos broken. A successful article used to turn the whole row green.
        const gemini = within(serviceRow('Google Gemini'));
        expect(gemini.getByText('Working')).toBeTruthy();
        expect(gemini.getByText('Photos failed the last 3 tries. Text works.')).toBeTruthy();
    });
});
