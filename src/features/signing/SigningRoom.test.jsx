import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@shared/components/feedback';
import { PdfDecoderDataFactory } from '@lib/pdf/pdfDecoderFetch';

const getEnvelopeFn = vi.fn();

// Toggled per-test to simulate a page whose canvas never finishes painting
// (slow 3G). vi.hoisted because the mock factory runs before module body.
const pdfMockState = vi.hoisted(() => ({ pageRenderEnabled: true }));

vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn(() => getEnvelopeFn),
}));

vi.mock('@lib/firebase', () => ({
  functions: {},
}));

vi.mock('react-pdf', () => ({
  Document: ({ children, onLoadSuccess }) => {
    React.useEffect(() => {
      onLoadSuccess?.({ numPages: 1 });
    }, [onLoadSuccess]);
    return <div data-testid="pdf-document">{children}</div>;
  },
  // The unified view gates field interactivity on the page canvas actually
  // painting, so the mock must fire both load + render callbacks.
  Page: ({ onLoadSuccess, onRenderSuccess, pageNumber }) => {
    React.useEffect(() => {
      onLoadSuccess?.({ getViewport: () => ({ width: 850, height: 1100 }) });
      if (pdfMockState.pageRenderEnabled) onRenderSuccess?.();
    }, [onLoadSuccess, onRenderSuccess, pageNumber]);
    return <div data-testid="pdf-page" />;
  },
  pdfjs: { GlobalWorkerOptions: { workerSrc: '' } },
}));

// The drawing pad needs a real 2D canvas context, which happy-dom lacks: a
// pad that always holds ink. Trimming finds no context and the sheet adopts
// the pad's own PNG.
vi.mock('signature_pad', () => ({
  default: class MockSignaturePad {
    clear() {}
    isEmpty() { return false; }
    toDataURL() { return 'data:image/png;base64,mock-ink'; }
    off() {}
  },
}));

vi.mock('@lib/runtime/e2eMode', () => ({
  isE2ETestMode: false,
  getE2EQueryParam: vi.fn(() => ''),
}));

// Desktop chrome by default; the document area itself is viewport-agnostic.
vi.mock('@shared/hooks', () => ({
  useIsMobile: () => false,
}));

beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* jsdom-only — best effort */
  }
});

import SigningRoom from './SigningRoom';
import { SigningDocumentView } from './components/signing-room/SigningDocumentView';

function renderRoom(token = 'valid-token') {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[`/sign/co1/req1?token=${token}`]}>
        <Routes>
          <Route path="/sign/:companyId/:requestId" element={<SigningRoom />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

async function renderRoomPastConsent() {
  const utils = renderRoom();
  await waitFor(() => expect(screen.getByText('Employment Agreement')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: /I Agree - Proceed to Sign/i }));
  await waitFor(() => {
    expect(utils.container.querySelectorAll('[data-testid="field-overlay"]').length).toBeGreaterThan(0);
  });
  return utils;
}

describe('SigningRoom', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getEnvelopeFn.mockResolvedValue({
      data: {
        title: 'Employment Agreement',
        recipientName: 'Test Signer',
        status: 'sent',
        pdfUrl: 'https://example.com/doc.pdf',
        fields: [
          { id: 'text1', type: 'text', pageNumber: 1, required: true, xPosition: 10, yPosition: 10, width: 20, height: 5 },
          { id: 'date1', type: 'date', pageNumber: 1, required: true, xPosition: 10, yPosition: 20, width: 20, height: 5 },
          {
            id: 'check1',
            type: 'checkbox',
            pageNumber: 1,
            required: true,
            xPosition: 10,
            yPosition: 30,
            width: 4,
            height: 3,
          },
          {
            id: 'sig1',
            type: 'signature',
            pageNumber: 1,
            required: true,
            xPosition: 10,
            yPosition: 40,
            width: 20,
            height: 8,
          },
        ],
      },
    });
  });

  it('loads envelope and blocks submit until e-sign consent', async () => {
    renderRoom();
    await waitFor(() => {
      expect(screen.getByText('Employment Agreement')).toBeInTheDocument();
    });
    expect(screen.getByText(/Electronic Records and Signatures/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Finish & Submit/i })).not.toBeInTheDocument();
  });

  it('renders field types after consent and requires completion', async () => {
    renderRoom();
    await waitFor(() => expect(screen.getByText('Employment Agreement')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /I Agree - Proceed to Sign/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Finish & Submit/i })).toBeInTheDocument();
    });
    expect(getEnvelopeFn).toHaveBeenCalledWith({
      companyId: 'co1',
      requestId: 'req1',
      accessToken: 'valid-token',
      // The server stamps Date Signed in this browser's zone.
      // The envelope in this test names no zone, so it was stamped, and seals, in UTC.
      timeZone: 'UTC',
    });
  });

  it('field overlays use stored percent dimensions without 44px layout minimum', async () => {
    const { container } = await renderRoomPastConsent();

    const checkboxOverlay = container.querySelector('[data-field-id="check1"]');
    expect(checkboxOverlay).toBeTruthy();
    expect(checkboxOverlay.style.width).toBe('4%');
    expect(checkboxOverlay.style.height).toBe('3%');
    expect(checkboxOverlay.style.minWidth).toBe('');
    expect(checkboxOverlay.style.minHeight).toBe('');
  });

  it('normalizes legacy x/y coordinates from API into positioned overlays', async () => {
    getEnvelopeFn.mockResolvedValueOnce({
      data: {
        title: 'Legacy Coords',
        recipientName: 'Test Signer',
        status: 'sent',
        pdfUrl: 'https://example.com/doc.pdf',
        fields: [
          { id: 'legacy1', type: 'text', pageNumber: 1, required: false, x: 15, y: 25, width: 20, height: 5 },
        ],
      },
    });
    const { container } = renderRoom();
    await waitFor(() => expect(screen.getByText('Legacy Coords')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /I Agree - Proceed to Sign/i }));

    await waitFor(() => {
      const overlay = container.querySelector('[data-field-id="legacy1"]');
      expect(overlay).toBeTruthy();
      expect(overlay.style.left).toBe('15%');
      expect(overlay.style.top).toBe('25%');
    });
  });

  it('says a link with no access token is not valid, without asking the server', async () => {
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/sign/co1/req1']}>
          <Routes>
            <Route path="/sign/:companyId/:requestId" element={<SigningRoom />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'This link is not valid' })).toBeInTheDocument();
    expect(getEnvelopeFn).not.toHaveBeenCalled();
  });

  it('renders the document page at a larger width after zooming in', async () => {
    const { container } = await renderRoomPastConsent();

    const pageEl = container.querySelector('[data-signing-page="1"]');
    expect(pageEl).toBeTruthy();
    const initialWidth = parseInt(pageEl.style.width, 10);
    expect(initialWidth).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole('button', { name: 'Zoom in' })[0]);

    await waitFor(() => {
      const zoomedWidth = parseInt(container.querySelector('[data-signing-page="1"]').style.width, 10);
      expect(zoomedWidth).toBe(Math.round(initialWidth * 1.5));
    });

    // Overlay geometry stays percent-based, so it re-anchors with the page.
    const overlay = container.querySelector('[data-field-id="check1"]');
    expect(overlay.style.width).toBe('4%');
  });

  it('Enter advances focus to the next field in reading order', async () => {
    const { container } = await renderRoomPastConsent();

    const textInput = container.querySelector('[data-signer-input="text1"]');
    const dateInput = container.querySelector('[data-signer-input="date1"]');
    expect(textInput).toBeTruthy();
    expect(dateInput).toBeTruthy();

    textInput.focus();
    fireEvent.keyDown(textInput, { key: 'Enter' });

    await waitFor(() => {
      expect(document.activeElement).toBe(dateInput);
    });
  });

  it('opens the signature sheet on tap and stamps adopted ink onto the field', async () => {
    const { container } = await renderRoomPastConsent();

    fireEvent.click(screen.getByRole('button', { name: /Tap to sign/i }));
    const sheet = await screen.findByRole('dialog', { name: /Draw your signature/i });
    expect(sheet).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Adopt & continue/i }));

    await waitFor(() => {
      const overlay = container.querySelector('[data-field-id="sig1"]');
      const img = overlay.querySelector('img');
      expect(img).toBeTruthy();
      expect(img.getAttribute('src')).toBe('data:image/png;base64,mock-ink');
    });
  });

  it('keeps overlays inert until the page canvas has rendered', async () => {
    pdfMockState.pageRenderEnabled = false; // canvas never finishes painting (slow 3G)
    try {
      const { container } = await renderRoomPastConsent();

      // The overlay exists (layout is stable) but its wrapper must block
      // interaction and show the rendering hint until the canvas paints.
      const overlay = container.querySelector('[data-field-id="check1"]');
      expect(overlay).toBeTruthy();
      expect(overlay.closest('.pointer-events-none')).toBeTruthy();
      expect(screen.getByText(/Rendering page 1/i)).toBeInTheDocument();
    } finally {
      pdfMockState.pageRenderEnabled = true;
    }
  });

  // Each field's box sits above every field's touch margin: the page's fields
  // share one isolated layer, and no field is a stacking context of its own,
  // so a later field's margin cannot swallow a tap on an earlier field's box.
  it('lays every field box over every touch margin, in one layer per page', async () => {
    const { container } = await renderRoomPastConsent();
    const overlays = [...container.querySelectorAll('[data-field-id]')];
    const layer = overlays[0].parentElement;
    expect(layer).toHaveClass('isolate');
    for (const overlay of overlays) {
      expect(overlay.parentElement).toBe(layer);
      expect(overlay.style.zIndex).toBe('');
    }
    // The 4% x 3% checkbox is smaller than a finger: it reaches out, beneath the boxes.
    const margin = container.querySelector('[data-field-id="check1"] [data-touch-margin]');
    expect(margin).toHaveClass('z-ds-layer-1');
    expect(container.querySelector('[data-field-id="check1"] input').closest('.z-ds-layer-2')).not.toBeNull();
    fireEvent.click(margin);
    expect(container.querySelector('[data-field-id="check1"] input')).toBeChecked();
  });

  it('does not zoom when a small field takes the focus on a desktop', async () => {
    const { container } = await renderRoomPastConsent();
    const input = container.querySelector('[data-signer-input="text1"]');
    input.getBoundingClientRect = () => ({ left: 100, top: 200, right: 258.9, bottom: 210.4, width: 158.9, height: 10.4 });
    act(() => { input.focus(); });
    expect(screen.getAllByText('100%').length).toBeGreaterThan(0);
  });

  it('overlays become interactive once the page canvas paints', async () => {
    const { container } = await renderRoomPastConsent();
    const overlay = container.querySelector('[data-field-id="check1"]');
    expect(overlay.closest('.pointer-events-none')).toBeNull();
    expect(screen.queryByText(/Rendering page 1/i)).not.toBeInTheDocument();
  });

  // pdf.js fetches a scan's decoder through the page while it draws the page;
  // without one it paints the page with the scan left out and calls it drawn.
  it('shows the load error, not a page missing its scan, when no image decoder can be had', async () => {
    const { container } = await renderRoomPastConsent();
    // The site answers both the decoder and its JavaScript copy with the app's
    // own page, as Hosting does after a rollback to a release without them.
    const appPage = {
      ok: true, status: 200, statusText: 'OK',
      headers: { get: () => 'text/html; charset=utf-8' },
      arrayBuffer: async () => new TextEncoder().encode('<!doctype html>').buffer,
    };
    vi.stubGlobal('fetch', vi.fn(async () => appPage));
    try {
      await act(async () => {
        await expect(new PdfDecoderDataFactory({ wasmUrl: '/pdf/pdfjs-test/' })
          .fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })).rejects.toThrow('Unable to load wasm data');
      });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(screen.getByText("Couldn't load the document")).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-document')).not.toBeInTheDocument();
    expect(container.querySelector('[data-field-id]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-field-id="check1"]')?.closest('.pointer-events-none')).toBeNull();
    });
    expect(screen.queryByText("Couldn't load the document")).not.toBeInTheDocument();
  });

  // Browsers coarsen `performance.now()`, and a reading may equal the one before
  // it, so a clock could not tell the document's start from its decoder request.
  it('shows the load error even when the clock reads the same at load and at the decoder request', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const appPage = {
      ok: true, status: 200, statusText: 'OK',
      headers: { get: () => 'text/html; charset=utf-8' },
      arrayBuffer: async () => new TextEncoder().encode('<!doctype html>').buffer,
    };
    try {
      const { container } = await renderRoomPastConsent();
      vi.stubGlobal('fetch', vi.fn(async () => appPage));
      await act(async () => {
        await expect(new PdfDecoderDataFactory({ wasmUrl: '/pdf/pdfjs-test/' })
          .fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })).rejects.toThrow('Unable to load wasm data');
      });

      expect(screen.getByText("Couldn't load the document")).toBeInTheDocument();
      expect(container.querySelector('[data-field-id]')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      clock.mockRestore();
    }
  });

  // A document asks for both decoders as its pages paint; one may fail while the
  // other is still on its way, and its answer can come after Try again.
  it('lets no late failure from the attempt Try again discarded close the document again', async () => {
    const { container } = await renderRoomPastConsent();
    const appPage = {
      ok: true, status: 200, statusText: 'OK',
      headers: { get: () => 'text/html; charset=utf-8' },
      arrayBuffer: async () => new TextEncoder().encode('<!doctype html>').buffer,
    };
    let answerLate = () => {};
    vi.stubGlobal('fetch', vi.fn((url) => (url.endsWith('/openjpeg.wasm')
      ? new Promise((resolve) => { answerLate = () => resolve(appPage); })
      : Promise.resolve(appPage))));
    const factory = new PdfDecoderDataFactory({ wasmUrl: '/pdf/pdfjs-test/' });
    try {
      const late = factory.fetch({ kind: 'wasmUrl', filename: 'openjpeg.wasm' });
      const settled = late.catch((error) => error);
      await act(async () => {
        await expect(factory.fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })).rejects.toThrow('Unable to load wasm data');
      });
      expect(screen.getByText("Couldn't load the document")).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
      await waitFor(() => expect(container.querySelector('[data-field-id="check1"]')).not.toBeNull());

      await act(async () => {
        answerLate();
        expect(String(await settled)).toContain('Unable to load wasm data');
      });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(screen.queryByText("Couldn't load the document")).not.toBeInTheDocument();
    expect(container.querySelector('[data-field-id="check1"]')).not.toBeNull();
  });

  // The view can stay on screen while its request brings another document: it
  // resets itself when `pdfUrl` changes.
  it('lets no late failure for the document it replaced close the one on screen', async () => {
    const appPage = {
      ok: true, status: 200, statusText: 'OK',
      headers: { get: () => 'text/html; charset=utf-8' },
      arrayBuffer: async () => new TextEncoder().encode('<!doctype html>').buffer,
    };
    let answerLate = () => {};
    vi.stubGlobal('fetch', vi.fn((url) => (url.endsWith('/openjpeg.wasm')
      ? new Promise((resolve) => { answerLate = () => resolve(appPage); })
      : Promise.resolve(appPage))));
    const view = (pdfUrl) => (
      <SigningDocumentView
        request={{ pdfUrl }} orderedFields={[]} fieldValues={{}} zoom={1} isMobile={false}
        scrollerEl={null} contentRef={{ current: null }} pageRefs={{ current: {} }}
        handleFieldChange={() => {}} handleFieldFocus={() => {}}
        handleEnterAdvance={() => {}} handleSignatureTap={() => {}}
      />
    );
    try {
      const { rerender } = render(view('https://files.test/first.pdf'));
      const settled = new PdfDecoderDataFactory({ wasmUrl: '/pdf/pdfjs-test/' })
        .fetch({ kind: 'wasmUrl', filename: 'openjpeg.wasm' }).catch((error) => error);

      rerender(view('https://files.test/second.pdf'));
      await act(async () => {
        answerLate();
        expect(String(await settled)).toContain('Unable to load wasm data');
      });

      expect(screen.queryByText("Couldn't load the document")).not.toBeInTheDocument();
      expect(screen.getByTestId('pdf-document')).toBeInTheDocument();

      // The document now on screen still reports its own.
      await act(async () => {
        await expect(new PdfDecoderDataFactory({ wasmUrl: '/pdf/pdfjs-test/' })
          .fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })).rejects.toThrow('Unable to load wasm data');
      });
      expect(screen.getByText("Couldn't load the document")).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // The local draft keeps what the signer typed through a refresh. It is written
  // once typing pauses, not on every keystroke, and never holds a drawn
  // signature: an image is tens of kilobytes, written synchronously each time.
  describe('the local draft', () => {
    const DRAFT_KEY = 'signing_draft_v1:co1:req1';
    const storedDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    const draftWrites = (spy) => spy.mock.calls.filter(([key]) => key === DRAFT_KEY);

    it('is written once typing pauses, with the last value', async () => {
      const setItem = vi.spyOn(window.localStorage, 'setItem');
      const { container } = await renderRoomPastConsent();
      const textInput = container.querySelector('[data-signer-input="text1"]');

      fireEvent.change(textInput, { target: { value: 'A' } });
      fireEvent.change(textInput, { target: { value: 'An' } });
      fireEvent.change(textInput, { target: { value: 'Ann' } });
      expect(draftWrites(setItem)).toEqual([]);

      await waitFor(() => expect(storedDraft()).toMatchObject({ text1: 'Ann' }));
      expect(draftWrites(setItem)).toHaveLength(1);
      setItem.mockRestore();
    });

    it('never holds a drawn signature', async () => {
      const { container } = await renderRoomPastConsent();

      fireEvent.click(screen.getByRole('button', { name: /Tap to sign/i }));
      await screen.findByRole('dialog', { name: /Draw your signature/i });
      fireEvent.click(screen.getByRole('button', { name: /Adopt & continue/i }));
      fireEvent.change(container.querySelector('[data-signer-input="text1"]'), { target: { value: 'Ann' } });

      await waitFor(() => expect(storedDraft()).toMatchObject({ text1: 'Ann' }));
      expect(storedDraft()).not.toHaveProperty('sig1');
    });

    it('gives back no signature an older version stored, and drops it from the device', async () => {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ text1: 'Ann', sig1: 'data:image/png;base64,old-ink' }));

      const { container } = await renderRoomPastConsent();

      expect(container.querySelector('[data-signer-input="text1"]').value).toBe('Ann');
      expect(screen.getByRole('button', { name: 'Tap to sign' })).toBeInTheDocument();
      expect(storedDraft()).toEqual({ text1: 'Ann' });
    });

    it('is written at once when the page is hidden', async () => {
      const { container } = await renderRoomPastConsent();
      fireEvent.change(container.querySelector('[data-signer-input="text1"]'), { target: { value: 'Ann' } });
      expect(storedDraft()).toBeNull();

      window.dispatchEvent(new Event('pagehide'));

      expect(storedDraft()).toMatchObject({ text1: 'Ann' });
    });

    it('is gone after the document is submitted, even with a write pending', async () => {
      const { container } = await renderRoomPastConsent();
      fireEvent.click(screen.getByRole('button', { name: /Tap to sign/i }));
      await screen.findByRole('dialog', { name: /Draw your signature/i });
      fireEvent.click(screen.getByRole('button', { name: /Adopt & continue/i }));
      fireEvent.click(container.querySelector('[data-field-id="check1"] input'));
      fireEvent.change(container.querySelector('[data-signer-input="date1"]'), { target: { value: '2026-10-15' } });
      fireEvent.change(container.querySelector('[data-signer-input="text1"]'), { target: { value: 'Ann' } });

      fireEvent.click(screen.getAllByRole('button', { name: /Finish & Submit/i })[0]);
      await waitFor(() => expect(getEnvelopeFn).toHaveBeenCalledWith(expect.objectContaining({
        fieldValues: expect.objectContaining({ text1: 'Ann' }),
      })));

      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(storedDraft()).toBeNull();
    });

    it('is replaced, once the server took the document, by a note that this device signed it', async () => {
      const { container } = await renderRoomPastConsent();
      fireEvent.click(screen.getByRole('button', { name: /Tap to sign/i }));
      await screen.findByRole('dialog', { name: /Draw your signature/i });
      fireEvent.click(screen.getByRole('button', { name: /Adopt & continue/i }));
      fireEvent.click(container.querySelector('[data-field-id="check1"] input'));
      fireEvent.change(container.querySelector('[data-signer-input="date1"]'), { target: { value: '2026-10-15' } });
      fireEvent.change(container.querySelector('[data-signer-input="text1"]'), { target: { value: 'Ann' } });
      expect(localStorage.getItem('signing_signed_v1:co1:req1')).toBeNull();

      fireEvent.click(screen.getAllByRole('button', { name: /Finish & Submit/i })[0]);

      expect(await screen.findByRole('heading', { level: 1, name: 'Document Signed!' })).toBeInTheDocument();
      // Ids and a time only: never a value the signer typed.
      expect(Date.parse(localStorage.getItem('signing_signed_v1:co1:req1'))).not.toBeNaN();
    });
  });

  describe('a submission the server refuses', () => {
    const refusal = (code, message) => Object.assign(new Error(message), { code: `functions/${code}` });

    /** The load answers as set up; the submission (the call that sends values) is refused. */
    function refuseSubmission(error) {
      const load = getEnvelopeFn.getMockImplementation();
      getEnvelopeFn.mockImplementation((args) => (args?.fieldValues ? Promise.reject(error) : load(args)));
    }

    async function fillAndSubmit() {
      const { container } = await renderRoomPastConsent();
      fireEvent.click(screen.getByRole('button', { name: /Tap to sign/i }));
      await screen.findByRole('dialog', { name: /Draw your signature/i });
      fireEvent.click(screen.getByRole('button', { name: /Adopt & continue/i }));
      fireEvent.click(container.querySelector('[data-field-id="check1"] input'));
      fireEvent.change(container.querySelector('[data-signer-input="date1"]'), { target: { value: '2026-10-15' } });
      fireEvent.change(container.querySelector('[data-signer-input="text1"]'), { target: { value: 'Ann' } });
      fireEvent.click(screen.getAllByRole('button', { name: /Finish & Submit/i })[0]);
    }

    it.each([
      ['the link expired', refusal('deadline-exceeded', 'This signing link has expired. Please request a new one.'), 'This link has expired'],
      ['the token was replaced or used', refusal('permission-denied', 'Unauthorized'), 'This link could not be opened'],
      ['the document was already submitted', refusal('failed-precondition', 'This document has already been submitted or is no longer available.'), 'This link has already been used'],
      ['the document is gone', refusal('not-found', 'Document not found'), 'This link is not valid'],
    ])('leaves the form for the link screen when %s', async (_label, error, title) => {
      refuseSubmission(error);
      await fillAndSubmit();

      expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Finish & Submit/i })).not.toBeInTheDocument();
      expect(localStorage.getItem('signing_signed_v1:co1:req1')).toBeNull();
    });

    it.each([
      ['a required field the server found empty', refusal('failed-precondition', 'Required fields missing: Initials')],
      ['a connection that failed', new TypeError('Failed to fetch')],
      ['a browser that stopped waiting', refusal('deadline-exceeded', '')],
    ])('keeps the form and the answers for another try after %s', async (_label, error) => {
      refuseSubmission(error);
      await fillAndSubmit();

      await waitFor(() => expect(getEnvelopeFn).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.getAllByRole('button', { name: /Finish & Submit/i })[0]).not.toBeDisabled());
      expect(screen.queryByRole('heading', { level: 1, name: /link/i })).not.toBeInTheDocument();
    });
  });
});

describe('SigningRoom — migrated shell presentation', () => {
  it('names the document and the signer in the header', async () => {
    await renderRoomPastConsent();
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/Signing as:/)).toBeInTheDocument();
  });

  it('announces the fields left to fill in words, on a neutral chip', async () => {
    await renderRoomPastConsent();
    const statuses = await screen.findAllByRole('status');
    const progress = statuses.find((n) => /to fill|All done/i.test(n.textContent));
    expect(progress).toBeTruthy();
    // Four required fields, none filled: "4 to fill" on screen, the whole phrase for a screen reader.
    expect(progress).toHaveTextContent('4 required fields to fill');
    expect(progress.querySelector('.ds-badge')).toHaveAttribute('data-tone', 'neutral');
    expect(progress.querySelector('.ds-visually-hidden')).toHaveTextContent('required fields');
  });

  it('exposes the zoom controls as a labelled group of named buttons', async () => {
    await renderRoomPastConsent();
    const groups = await screen.findAllByRole('group', { name: 'Document zoom' });
    expect(groups.length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Zoom out' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Zoom in' }).length).toBeGreaterThan(0);
  });

  it('uses approved Buttons for the submit action', async () => {
    await renderRoomPastConsent();
    const submits = await screen.findAllByRole('button', { name: /Finish & Submit/ });
    expect(submits.length).toBeGreaterThan(0);
    for (const submit of submits) {
      expect(submit).toHaveClass('ds-button');
    }
  });

  it('keeps the zoom controls reachable from the keyboard', async () => {
    await renderRoomPastConsent();
    const zoomOut = (await screen.findAllByRole('button', { name: 'Zoom out' }))[0];
    zoomOut.focus();
    expect(zoomOut).toHaveFocus();
  });

  it('uses no legacy palette classes, raw hex or unsupported small text in the shell', async () => {
    const { container } = await renderRoomPastConsent();
    await screen.findAllByRole('button', { name: /Finish & Submit/ });

    // Scoped to the shell this slice owns — header, scroller chrome and both
    // action bars. The field overlays and the signature sheet are still legacy
    // and are migrated in slice 3, so asserting the whole tree here would fail
    // for work that is deliberately out of this diff.
    const shell = container.firstElementChild;
    const header = shell.querySelector('header');
    const actionBars = Array.from(shell.querySelectorAll(':scope > div')).filter(
      (node) => !node.hasAttribute('data-signing-scroller'),
    );
    const shellMarkup = [header, ...actionBars]
      .filter(Boolean)
      .map((node) => node.outerHTML)
      .join('');

    expect(shellMarkup).not.toMatch(/(bg|text|border)-(gray|blue|green|red|amber)-\d{2,3}/);
    expect(shellMarkup).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(shellMarkup).not.toMatch(/text-\[(9|10|11)px\]/);
  });

  it('gates the bouncing jump pill behind reduced-motion', async () => {
    const { container } = await renderRoomPastConsent();
    await screen.findAllByRole('button', { name: /Finish & Submit/ });
    if (container.innerHTML.includes('animate-bounce')) {
      expect(container.innerHTML).toContain('motion-safe:animate-bounce');
    }
  });
});
