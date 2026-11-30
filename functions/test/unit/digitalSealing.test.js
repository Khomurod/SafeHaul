const fs = require('fs');
const os = require('os');
const path = require('path');
const { PDFDocument, PDFPage, StandardFonts } = require('pdf-lib');

let sealHandler;

jest.mock('firebase-functions/v1', () => ({
  runWith: () => ({
    firestore: {
      document: () => ({
        onUpdate: (handler) => {
          sealHandler = handler;
          return handler;
        },
      }),
    },
  }),
}));

const mockUpdate = jest.fn().mockResolvedValue(undefined);
const mockUpload = jest.fn().mockResolvedValue(undefined);
const mockDownload = jest.fn();
const mockFileDelete = jest.fn().mockResolvedValue(undefined);
const mockLiveGet = jest.fn(async () => ({ exists: true, data: () => ({ status: 'pending_seal' }) }));

jest.mock('../../firebaseAdmin', () => ({
  admin: {
    firestore: {
      FieldValue: {
        serverTimestamp: jest.fn(() => ({ __ts: true })),
      },
    },
  },
  db: {
    collection: jest.fn(() => ({
      add: jest.fn().mockResolvedValue(undefined),
    })),
  },
  storage: {
    bucket: jest.fn(() => ({
      name: 'test-bucket',
      file: jest.fn(() => ({
        download: mockDownload,
        delete: mockFileDelete,
      })),
      upload: mockUpload,
    })),
  },
}));

// The bell's notification has its own suite (digitalSealing.notifications.test.js).
jest.mock('../../sealNotifications', () => ({ notifySealOutcome: jest.fn() }));

require('../../digitalSealing');

async function createMinimalPdf(destPath) {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([612, 792]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  page.drawText('Seal test', { x: 50, y: 700, size: 12, font });
  const bytes = await pdfDoc.save();
  fs.writeFileSync(destPath, bytes);
}

/** Seals a one-page document holding `data`'s fields and values. */
async function seal(data, requestId) {
  const tempPdf = path.join(os.tmpdir(), `seal-test-${requestId}.pdf`);
  await createMinimalPdf(tempPdf);
  mockDownload.mockImplementation(async ({ destination }) => {
    fs.copyFileSync(tempPdf, destination);
  });
  try {
    await sealHandler({
      before: { data: () => ({ status: 'sent' }) },
      after: {
        data: () => ({
          status: 'pending_seal',
          storagePath: 'secure_documents/co1/templates/offer.pdf',
          ...data,
        }),
        ref: { update: mockUpdate, get: mockLiveGet },
      },
    }, { params: { companyId: 'co1', requestId } });
  } finally {
    fs.unlinkSync(tempPdf);
  }
}

const field = (id, type) => ({ id, type, pageNumber: 1, x: 10, y: 60, width: 40, height: 5, required: true });

describe('sealDocument trigger', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockResolvedValue(undefined);
    mockLiveGet.mockImplementation(async () => ({ exists: true, data: () => ({ status: 'pending_seal' }) }));
  });

  it('seals a document with text field values and marks request signed', async () => {
    const tempPdf = path.join(os.tmpdir(), `seal-test-${Date.now()}.pdf`);
    await createMinimalPdf(tempPdf);

    mockDownload.mockImplementation(async ({ destination }) => {
      fs.copyFileSync(tempPdf, destination);
    });

    const change = {
      before: { data: () => ({ status: 'sent' }) },
      after: {
        data: () => ({
          status: 'pending_seal',
          title: 'Offer Letter',
          recipientName: 'Jane Doe',
          storagePath: 'secure_documents/co1/templates/offer.pdf',
          fields: [
            {
              id: 'name',
              type: 'text',
              pageNumber: 1,
              x: 10,
              y: 80,
              width: 30,
              height: 5,
              required: true,
            },
          ],
          fieldValues: { name: 'Jane Doe' },
        }),
        ref: { update: mockUpdate, get: mockLiveGet },
      },
    };

    const context = { params: { companyId: 'co1', requestId: 'req-seal-1' } };

    await sealHandler(change, context);

    expect(mockDownload).toHaveBeenCalled();
    expect(mockUpload).toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'signed',
        signedPdfUrl: 'secure_documents/co1/completed/req-seal-1_signed.pdf',
        sha256Checksum: expect.any(String),
      }),
    );

    fs.unlinkSync(tempPdf);
  });

  it('skips when status is not transitioning to pending_seal', async () => {
    const change = {
      before: { data: () => ({ status: 'sent' }) },
      after: {
        data: () => ({ status: 'sent' }),
        ref: { update: mockUpdate, get: mockLiveGet },
      },
    };
    await sealHandler(change, { params: { companyId: 'co1', requestId: 'req2' } });
    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

// The seal draws in a standard font, which encodes WinAnsi only: pdf-lib throws
// on any other character. A signer named outside Latin script, or an answer
// typed in one, left the envelope at 'error_sealing' for good.
/** Every text the seal draws, in order, while a describe calls `recordDrawnText()`. */
const drawn = [];
function recordDrawnText() {
  const originalDrawText = PDFPage.prototype.drawText;
  let drawTextSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockResolvedValue(undefined);
    drawn.length = 0;
    drawTextSpy = jest.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function record(text, options) {
      drawn.push(text);
      return originalDrawText.call(this, text, options);
    });
  });

  afterEach(() => drawTextSpy.mockRestore());
}

describe('sealDocument with text a standard font cannot encode', () => {
  recordDrawnText();

  it('seals a document signed by a name outside Latin script, the letters drawn as "?"', async () => {
    await seal({
      title: 'Договор 🚚',
      recipientName: 'Иван Петров',
      recipientEmail: 'ivan@example.test',
      auditTrail: { ip: '203.0.113.7', userAgent: 'Mozilla/5.0' },
      fields: [field('name', 'text'), field('signedOn', 'date')],
      fieldValues: { name: '王小明', signedOn: '10/12/2026' },
    }, 'req-seal-unicode');

    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'signed' }));
    expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'error_sealing' }));
    expect(drawn).toContain('???');
    expect(drawn).toContain('10/12/2026');
    const audit = drawn.find((text) => text.includes('SIGNER NAME'));
    expect(audit).toMatch(/DOCUMENT TITLE: \?{7} \?+\n/);
    expect(audit).toContain('SIGNER NAME: ???? ??????');
    expect(audit).toContain('SIGNER EMAIL: ivan@example.test');
  });

  it('keeps the lines of an answer typed on several lines, and drops what cannot be drawn', async () => {
    await seal({
      title: 'Offer Letter',
      recipientName: 'Jane Doe',
      fields: [field('notes', 'text')],
      fieldValues: { notes: 'Line one\r\nLine two\u0007' },
    }, 'req-seal-lines');

    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'signed' }));
    expect(drawn).toContain('Line one\nLine two');
  });
});

// A date field stores the day the signer picked as `YYYY-MM-DD`, and the signing
// room shows it month first. The sealed copy printed the stored order, so a
// document signed as 11/28/2026 read 2026-11-28.
describe('sealDocument prints dates month first', () => {
  recordDrawnText();

  it('prints a date field the signer filled as MM/DD/YYYY', async () => {
    await seal({
      title: 'Offer Letter',
      recipientName: 'Jane Doe',
      fields: [field('start', 'date')],
      fieldValues: { start: '2026-11-28' },
    }, 'req-seal-date');

    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'signed' }));
    expect(drawn).toContain('11/28/2026');
    expect(drawn).not.toContain('2026-11-28');
  });

  it('prints a date field prefilled with a stored day month first', async () => {
    await seal({
      fields: [{ ...field('dob', 'date'), defaultValue: '1990-05-12' }],
      fieldValues: {},
    }, 'req-seal-prefilled-date');

    expect(drawn).toContain('05/12/1990');
  });

  // The signing room reorders only an exact stored day (`formatSignerDate`), and
  // the sealed copy must print what the signer saw.
  it('prints a Date Signed in words, and any other date text, as the signer saw it', async () => {
    await seal({
      fields: [field('signed', 'date'), field('typed', 'date'), field('month', 'date'), field('spaced', 'date')],
      fieldValues: { signed: 'November 28, 2026', typed: 'next Monday', month: '2024-03', spaced: ' 2026-11-28' },
    }, 'req-seal-date-words');

    expect(drawn).toEqual(expect.arrayContaining(['November 28, 2026', 'next Monday', '2024-03', ' 2026-11-28']));
    expect(drawn).not.toContain('03/2024');
    expect(drawn).not.toContain('11/28/2026');
  });

  it('prints a text field that holds a stored day exactly as typed', async () => {
    await seal({
      fields: [field('notes', 'text')],
      fieldValues: { notes: '2026-11-28' },
    }, 'req-seal-text-iso');

    expect(drawn).toContain('2026-11-28');
    expect(drawn).not.toContain('11/28/2026');
  });

  it('states on the certificate when the seal completed, in UTC, 12-hour', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-28T21:04:05.678Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] });
    try {
      await seal({
        title: 'Offer Letter',
        recipientName: 'Jane Doe',
        fields: [field('name', 'text')],
        fieldValues: { name: 'Jane Doe' },
      }, 'req-seal-completed-at');
    } finally {
      jest.useRealTimers();
    }

    const audit = drawn.find((text) => text.includes('COMPLETED AT'));
    expect(audit).toContain('COMPLETED AT: 11/28/2026, 9:04:05 PM UTC\n');
  });
});

// A trigger may be delivered again after the document was sealed (Firestore
// delivers at least once). The signer's images are gone by then, so a second
// run used to mark the signed document as failed.
describe('sealDocument delivered again after the document moved on', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockResolvedValue(undefined);
  });

  it.each(['signed', 'error_sealing', 'voided'])('changes nothing once the document is %s', async (liveStatus) => {
    mockLiveGet.mockImplementation(async () => ({ exists: true, data: () => ({ status: liveStatus }) }));
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await sealHandler({
        before: { data: () => ({ status: 'sent' }) },
        after: {
          data: () => ({ status: 'pending_seal', storagePath: 'secure_documents/co1/templates/offer.pdf', fields: [] }),
          ref: { update: mockUpdate, get: mockLiveGet },
        },
      }, { params: { companyId: 'co1', requestId: 'req-again' } });
    } finally {
      log.mockRestore();
    }
    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockFileDelete).not.toHaveBeenCalled();
  });
});
