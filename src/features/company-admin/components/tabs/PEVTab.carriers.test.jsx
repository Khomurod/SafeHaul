// The tab looks its employers up in FMCSA's census as it opens, so the request
// dialog, the real one here, opens with the carrier already found.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';

vi.mock('@shared/components/feedback/ToastProvider', async () => (await import('./PEVTab.contract.support')).toastProviderMock());
vi.mock('@/context/DataContext', async () => (await import('./PEVTab.contract.support')).dataContextMock());
vi.mock('@shared/utils/activityLogger', async () => (await import('./PEVTab.contract.support')).activityLoggerMock());
vi.mock('@lib/firebase', async () => (await import('./PEVTab.contract.support')).libFirebaseMock());
vi.mock('@lib/firebase/storage', () => ({ storage: {} }));
vi.mock('firebase/firestore', async () => (await import('./PEVTab.contract.support')).firebaseFirestoreMock());
vi.mock('firebase/storage', async () => (await import('./PEVTab.contract.support')).firebaseStorageMock());
vi.mock('firebase/functions', async () => (await import('./PEVTab.contract.support')).firebaseFunctionsMock());
vi.mock('../modals/VOEPreviewModal', async () => (await import('./PEVTab.contract.support')).voePreviewModalMock());

import { PEVTab } from './PEVTab';
import { dataMock, fnMocks, makeRenderTab, resetHarness } from './PEVTab.contract.support';

const renderTab = makeRenderTab(PEVTab);

const CENSUS = [
    { dot_number: '3706', legal_name: 'NEW PRIME INC', phy_city: 'SPRINGFIELD', phy_state: 'MO', email_address: 'hr@prime.test' },
    { dot_number: '9990077', legal_name: 'KX77 INC', phy_city: 'OAK LAWN', phy_state: 'IL' },
    { dot_number: '54283', legal_name: 'SWIFT TRANSPORTATION', phy_city: 'PHOENIX', phy_state: 'AZ' },
];
const EMPLOYERS = [
    { companyName: 'New Prime Inc', state: 'Missouri', dotNumber: '3706' },
    { companyName: 'KX77 Inc', state: 'Illinois', dotNumber: '9990077' },
    { companyName: 'Swift Transportation', state: 'Arizona' },
    { companyName: 'Already Sent LLC', state: 'Texas', dotNumber: '777', verification: { status: 'Sent', history: [] } },
];

const whereOf = (url) => new URL(String(url)).searchParams.get('$where');
const asked = () => globalThis.fetch.mock.calls.map(([url]) => whereOf(url));
const answerCensus = async (url) => ({
    ok: true,
    status: 200,
    json: async () => CENSUS.filter((row) => (whereOf(url).startsWith('dot_number')
        ? whereOf(url).includes(row.dot_number)
        : row.legal_name.startsWith('SWIFT'))),
});
const initiate = (position) => fireEvent.click(screen.getAllByRole('button', { name: /Initiate PEV/i })[position]);

beforeEach(() => {
    resetHarness();
    vi.stubEnv('VITE_SOCRATA_APP_TOKEN', 'test-token');
    vi.stubGlobal('fetch', vi.fn(answerCensus));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('PEVTab and FMCSA\'s census', () => {
    it('asks as the tab opens: the USDOT numbers in one request, then the names, and no row already sent', async () => {
        renderTab({ employers: EMPLOYERS });
        await waitFor(() => expect(asked()).toHaveLength(2));
        expect(asked()[0]).toBe('dot_number in (3706, 9990077)');
        expect(asked()[1]).toContain("upper('Swift Transportation')");
    });

    it.each([[0, 'NEW PRIME INC'], [1, 'KX77 INC'], [2, 'SWIFT TRANSPORTATION']])(
        'opens the dialog of employer %i with %s already there, asking nothing more',
        async (position, carrier) => {
            renderTab({ employers: EMPLOYERS });
            await waitFor(() => expect(asked()).toHaveLength(2));
            await act(async () => {});

            initiate(position);
            // No wait: the carrier is in the dialog's first frame.
            expect(screen.getByTestId('fmcsa-row-0')).toHaveTextContent(carrier);
            await act(async () => {});
            expect(asked()).toHaveLength(2);
        },
    );

    it('still finds the carrier when FMCSA refused every request made ahead', async () => {
        vi.useFakeTimers();
        try {
            globalThis.fetch.mockImplementation(async () => ({ ok: false, status: 429, text: async () => 'Too many requests' }));
            renderTab({ employers: EMPLOYERS });
            await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
            // Three tries, then nothing until someone opens a dialog.
            expect(asked()).toHaveLength(3);

            globalThis.fetch.mockImplementation(answerCensus);
            initiate(0);
            await act(async () => { await vi.advanceTimersByTimeAsync(0); });
            expect(screen.getByTestId('fmcsa-row-0')).toHaveTextContent('NEW PRIME INC');
        } finally {
            vi.useRealTimers();
        }
    });

    describe('with our own copy of the census', () => {
        const LOADED = '2026-12-24T16:50:00.000Z';
        beforeEach(() => {
            fnMocks.callable.mockImplementation(async ({ employers }) => ({
                data: {
                    loadedAt: LOADED,
                    carriers: employers.map(({ name }) => CENSUS.filter((row) => row.legal_name === name.toUpperCase())),
                },
            }));
        });

        it('shows the copy\'s carrier and its day while FMCSA refuses', async () => {
            vi.useFakeTimers();
            try {
                globalThis.fetch.mockImplementation(async () => ({ ok: false, status: 429, text: async () => 'Too many requests' }));
                renderTab({ employers: EMPLOYERS });
                await act(async () => { await vi.advanceTimersByTimeAsync(0); });
                expect(fnMocks.httpsCallable.mock.calls.map(([, name]) => name)).toEqual(['findFmcsaCarriers']);
                expect(fnMocks.callable.mock.calls[0][0].employers.map(({ name }) => name)).toEqual(['New Prime Inc', 'KX77 Inc', 'Swift Transportation']);

                initiate(0);
                const row = screen.getByTestId('fmcsa-row-0');
                expect(row).toHaveTextContent('Includes an email from FMCSA (as of Dec 24, 2026). Tap to fill it in');
                await act(async () => {});
                fireEvent.click(row);
                expect(row).toHaveTextContent('Email from FMCSA (as of Dec 24, 2026) filled into the form');
                expect(screen.getByLabelText('Recipient Email Address')).toHaveValue('hr@prime.test');

                // The one request for today's rows, tried three times: nothing on screen changes with its failure.
                await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
                expect(asked()).toEqual(Array(3).fill('dot_number in (3706, 9990077, 54283)'));
                expect(row).toHaveTextContent('Email from FMCSA (as of Dec 24, 2026) filled into the form');
            } finally {
                vi.useRealTimers();
            }
        });

        it('shows FMCSA\'s row of today, without a day, once FMCSA has answered', async () => {
            renderTab({ employers: EMPLOYERS });
            await waitFor(() => expect(asked()).toEqual(['dot_number in (3706, 9990077, 54283)']));
            await act(async () => {});
            initiate(0);
            expect(screen.getByTestId('fmcsa-row-0')).toHaveTextContent('Includes an email from FMCSA. Tap to fill it in');
            await act(async () => {});
            expect(asked()).toEqual(['dot_number in (3706, 9990077, 54283)']);
        });
    });

    it('asks nothing when the company has the feature off, or without a census token', async () => {
        dataMock.value = { currentCompanyProfile: { features: { pev: false } } };
        renderTab({ employers: EMPLOYERS });
        cleanup();

        dataMock.value = { currentCompanyProfile: {} };
        vi.stubEnv('VITE_SOCRATA_APP_TOKEN', '');
        renderTab({ employers: EMPLOYERS });
        await act(async () => {});
        expect(globalThis.fetch).not.toHaveBeenCalled();
        expect(fnMocks.callable).not.toHaveBeenCalled();
    });
});
