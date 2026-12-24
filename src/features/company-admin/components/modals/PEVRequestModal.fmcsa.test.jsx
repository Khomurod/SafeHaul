// PEVRequestModal contract, part 1 of 2: the FMCSA registry lookup — the
// token gate, candidate fetch-and-fill, and the no-contact census banner.
// The env/fetch stubs and the base employer fixture live in
// `PEVRequestModal.support.js`; the modal itself runs unmocked.
import React from 'react';

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { PEVRequestModal } from './PEVRequestModal';
import { stubHarness, restoreHarness, baseEmployer } from './PEVRequestModal.support';

describe('PEVRequestModal', () => {

  beforeEach(stubHarness);

  afterEach(restoreHarness);

  it('hides FMCSA registry section when no Socrata token', () => {

    vi.unstubAllEnvs();

    vi.stubEnv('VITE_SOCRATA_APP_TOKEN', '');

    render(

      <PEVRequestModal

        employer={baseEmployer}

        applicant={{}}

        onClose={() => {}}

        onProceed={() => {}}

      />,

    );

    expect(screen.queryByText(/FMCSA company match/i)).not.toBeInTheDocument();

  });


  it('offers the carrier found by USDOT number, padded or not, when the row has no usable name', async () => {

    const fetchMock = vi.fn(() => Promise.resolve({
      ok: true,
      json: () => Promise.resolve([{ dot_number: '42', legal_name: 'Swift LLC', phy_city: 'Phoenix', phy_state: 'AZ' }]),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <PEVRequestModal
        employer={{ ...baseEmployer, companyName: '', dotNumber: '00000000042' }}
        applicant={{}}
        onClose={() => {}}
        onProceed={() => {}}
      />,
    );

    expect(await screen.findByTestId('fmcsa-row-0')).toHaveTextContent(/Swift LLC/);
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('$where')).toBe('dot_number in (42)');
  });


  it('fetches FMCSA candidates and fills contact fields when a row is chosen', async () => {

    const fetchMock = vi.fn(() =>

      Promise.resolve({

        ok: true,

        json: () =>

          Promise.resolve([

            {

              dot_number: '42',

              legal_name: 'Swift LLC',

              phy_city: 'Phoenix',

              phy_state: 'AZ',

              email_address: 'hr@swift.test',

              fax: '4805551212',

              telephone: '4805550100',

            },

          ]),

      }),

    );

    vi.stubGlobal('fetch', fetchMock);



    render(

      <PEVRequestModal

        employer={baseEmployer}

        applicant={{}}

        onClose={() => {}}

        onProceed={() => {}}

      />,

    );



    await waitFor(() => {

      expect(screen.getByText(/Swift LLC/)).toBeInTheDocument();

    });



    expect(fetchMock).toHaveBeenCalled();

    const firstUrl = String(fetchMock.mock.calls[0][0]);

    expect(firstUrl).toContain('az4n-8mr2');



    fireEvent.click(screen.getByTestId('fmcsa-row-0'));



    await waitFor(() => {

      const emailInput = screen.getByPlaceholderText('hr@company.com');

      expect(emailInput.value).toBe('hr@swift.test');

    });



    const rowBtn = screen.getByTestId('fmcsa-row-0');

    expect(rowBtn.getAttribute('aria-pressed')).toBe('true');

    expect(screen.getByText(/^Selected$/)).toBeInTheDocument();

    expect(screen.queryByText(/No email from this registry row/i)).not.toBeInTheDocument();

  });



  // Nothing in the dialog uses a fax or a phone, so a row with only those has
  // nothing to fill in: the recruiter still has to type the email.
  it('says a census row with a fax and a phone but no email has no email', async () => {

    vi.stubGlobal('fetch', vi.fn(() =>

      Promise.resolve({

        ok: true,

        json: () =>

          Promise.resolve([

            {

              dot_number: '77',

              legal_name: 'FAX ONLY FREIGHT LLC',

              phy_city: 'Wylie',

              phy_state: 'TX',

              fax: '4805551212',

              telephone: '4805550100',

            },

          ]),

      }),

    ));

    render(

      <PEVRequestModal

        employer={{ ...baseEmployer, companyName: 'Fax only freight', state: 'Texas' }}

        applicant={{}}

        onClose={() => {}}

        onProceed={() => {}}

      />,

    );

    await waitFor(() => {

      expect(screen.getByText(/FAX ONLY FREIGHT LLC/)).toBeInTheDocument();

    });

    expect(screen.getByText(/FMCSA did not list an email on this record/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('fmcsa-row-0'));

    await waitFor(() => {

      expect(screen.getByText(/No email from this registry row/i)).toBeInTheDocument();

    });

  });



  it('shows selection and no-contact banner when census row has no email/fax/phone', async () => {

    const fetchMock = vi.fn(() =>

      Promise.resolve({

        ok: true,

        json: () =>

          Promise.resolve([

            {

              dot_number: '999',

              legal_name: 'ZED EXPRESS LLC',

              phy_city: 'Wylie',

              phy_state: 'TX',

            },

          ]),

      }),

    );

    vi.stubGlobal('fetch', fetchMock);



    render(

      <PEVRequestModal

        employer={{ ...baseEmployer, companyName: 'Zed express', state: 'Texas' }}

        applicant={{}}

        onClose={() => {}}

        onProceed={() => {}}

      />,

    );



    await waitFor(() => {

      expect(screen.getByText(/ZED EXPRESS LLC/)).toBeInTheDocument();

    });



    fireEvent.click(screen.getByTestId('fmcsa-row-0'));



    await waitFor(() => {

      expect(screen.getByText(/No email from this registry row/i)).toBeInTheDocument();

    });

    expect(screen.getByTestId('fmcsa-row-0').getAttribute('aria-pressed')).toBe('true');

  });


  describe('when FMCSA does not answer', () => {
    const PRIME = {
      dot_number: '3706', legal_name: 'NEW PRIME INC', phy_city: 'SPRINGFIELD', phy_state: 'MO', email_address: 'hr@prime.test',
    };
    const answer = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([PRIME]) });
    const refuse = () => Promise.resolve({ ok: false, status: 429, text: () => Promise.resolve('Too many requests') });

    const openFor = (fetchMock) => {
      vi.stubGlobal('fetch', fetchMock);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      return render(
        <PEVRequestModal
          employer={{ ...baseEmployer, companyName: 'NEW PRIME INC', state: 'Missouri', dotNumber: '3706' }}
          applicant={{}}
          onClose={() => {}}
          onProceed={() => {}}
        />,
      );
    };
    const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('shows the carrier after one refused request, with nothing to press', async () => {
      let refused = false;
      openFor((url) => {
        if (refused) return answer(url);
        refused = true;
        return refuse();
      });
      await pass(600);
      expect(screen.getByTestId('fmcsa-row-0')).toHaveTextContent('NEW PRIME INC');
      expect(screen.queryByText(/Could not load FMCSA/)).not.toBeInTheDocument();
    });

    it('stops waiting for a request that never answers', async () => {
      const never = (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
      openFor(vi.fn(never));
      await pass(60000);
      expect(screen.getByText(/Could not load FMCSA/)).toBeInTheDocument();
      expect(screen.queryByText(/Searching Transportation.gov/)).not.toBeInTheDocument();
    });

    it('offers Try again after three refusals, and keeps focus in the block', async () => {
      const fetchMock = vi.fn(refuse);
      openFor(fetchMock);
      await pass(5000);
      const block = screen.getByRole('region', { name: 'FMCSA company match' });
      const tryAgain = within(block).getByRole('button', { name: 'Try again' });

      fetchMock.mockImplementation(answer);
      tryAgain.focus();
      fireEvent.click(tryAgain);
      expect(within(block).getByRole('status')).toHaveTextContent(/Searching Transportation.gov/);
      expect(document.activeElement).toBe(block);

      await pass(0);
      expect(screen.getByTestId('fmcsa-row-0')).toHaveTextContent('NEW PRIME INC');
      expect(within(block).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('says the email is filled in only once the row is chosen', async () => {
      openFor(vi.fn(answer));
      await pass(0);
      const row = screen.getByTestId('fmcsa-row-0');
      const email = screen.getByPlaceholderText('hr@company.com');
      expect(row).toHaveTextContent('Includes an email from FMCSA. Tap to fill it in');
      expect(row).not.toHaveTextContent(/filled into the form/);
      expect(email).toHaveValue('');

      fireEvent.click(row);
      expect(email).toHaveValue('hr@prime.test');
      expect(row).toHaveTextContent('Email from FMCSA filled into the form');
    });
  });
});
