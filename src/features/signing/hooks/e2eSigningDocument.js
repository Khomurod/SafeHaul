/**
 * The signing request `?e2eSign=document` serves under `VITE_E2E_TEST_MODE=1`:
 * a one-page agreement drawn as a real PDF, with fields as closely spaced as on
 * a real form (a line of text, two checkboxes a line apart, initials beside a
 * label). `?e2eSign=mock` serves a blank page with fields 10% apart, which is
 * why clipped text and lost taps on a phone went unseen there.
 *
 * Loaded only through a dynamic import behind `!import.meta.env.PROD`
 * (`useSigningEnvelope`), so a production build carries none of it
 * (`isE2ETestMode` says why). Every name, word and number is made up.
 *
 * The PDF is written here by hand, uncompressed, so what it draws can be read
 * in this file: Helvetica, a few lines of text, the rules the fields sit on.
 */

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;

const PARAGRAPH = [
    'This agreement is made between Cedar Line Carriers ("the Company") and the driver named below.',
    'The driver agrees to operate company equipment safely, to follow the Company\'s policies, and to',
    'report any accident, citation or change in license status within 24 hours. The Company agrees to',
    'pay the driver as stated in the offer letter and to provide the equipment needed for each load.',
    'Either party may end this agreement with written notice. This document does not change any',
    'right the driver has under federal or state law.',
];

/** What the page says, in points from its top-left corner: `[text, x, top, size, bold]`. */
const TEXT = [
    ['Cedar Line Carriers', 72, 60, 16, true],
    ['Driver Employment Agreement', 72, 84, 13, true],
    ...PARAGRAPH.map((line, i) => [line, 72, 120 + i * 15, 10.5, false]),
    ['Company:', 72, 236, 10.5, false],
    ['Driver full legal name:', 72, 270, 10.5, false],
    ['CDL number:', 72, 304, 10.5, false],
    ['Start date:', 350, 304, 10.5, false],
    ['I have read and understood the Company\'s drug and alcohol policy.', 92, 352, 10.5, false],
    ['I agree to receive work-related text messages.', 92, 374, 10.5, false],
    ['Initials:', 72, 420, 10.5, false],
    ['Driver signature:', 72, 500, 10.5, false],
    ['Date:', 420, 500, 10.5, false],
    ['For the Company:', 72, 570, 10.5, false],
    ['Address:', 72, 620, 10.5, false],
    ['Emergency contact:', 72, 654, 10.5, false],
    ['Page 1 of 1', 270, 740, 8, false],
];

/** The rules fields sit on, `[x1, x2, top]`, and the printed checkbox squares, `[x, top, size]`. */
const RULES = [[160, 420, 250], [200, 460, 284], [160, 330, 318], [410, 540, 318], [120, 180, 434], [170, 400, 520], [452, 540, 520], [170, 400, 590], [120, 540, 634], [180, 264, 668]];
const SQUARES = [[72, 351, 11], [72, 373, 11]];

/** The fields, in points from the page's top-left corner: `[field, x, top, width, height]`. */
const FIELDS = [
    [{ id: 'company', type: 'text', label: 'Company', required: true, prefillPolicy: 'locked', defaultValue: 'Cedar Line Carriers' }, 160, 233, 260, 17],
    [{ id: 'name', type: 'text', label: 'Driver full legal name', required: true }, 200, 267, 260, 17],
    [{ id: 'cdl', type: 'text', label: 'CDL number', required: true }, 160, 301, 170, 17],
    [{ id: 'start', type: 'date', label: 'Start date', required: true }, 410, 301, 130, 17],
    [{ id: 'ack1', type: 'checkbox', label: 'Drug and alcohol policy', required: true }, 72, 351, 11, 11],
    [{ id: 'ack2', type: 'checkbox', label: 'Text messages', required: false }, 72, 373, 11, 11],
    [{ id: 'ini', type: 'initial', label: 'Initials', required: true }, 120, 410, 60, 24],
    [{ id: 'sig', type: 'signature', label: 'Driver signature', required: true }, 170, 486, 230, 34],
    [{ id: 'signed', type: 'date', label: 'Date signed', required: true }, 452, 503, 88, 17],
    [{ id: 'csig', type: 'company_signature', label: 'Company signature', required: false }, 170, 556, 230, 34],
    // Wide and short: the focus zoom may not make it wider than the screen, so it stays short.
    [{ id: 'address', type: 'text', label: 'Home address', required: false }, 120, 617, 420, 17],
    // Narrow, with a label longer than the box holds.
    [{ id: 'phone', type: 'text', label: 'Emergency contact phone number', required: false }, 180, 651, 84, 17],
];

const percent = (value, of) => Number((value / of * 100).toFixed(2));
const escapePdfText = (text) => text.replace(/[\\()]/g, (char) => `\\${char}`);

/** One page of Helvetica text and rules, as a complete PDF file (ASCII only). */
function agreementPdf() {
    const text = TEXT.map(([line, x, top, size, bold]) => (
        `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${PAGE_HEIGHT - top - size} Td (${escapePdfText(line)}) Tj ET`
    ));
    const rules = RULES.map(([x1, x2, top]) => `${x1} ${PAGE_HEIGHT - top} m ${x2} ${PAGE_HEIGHT - top} l S`);
    const squares = SQUARES.map(([x, top, size]) => `${x} ${PAGE_HEIGHT - top - size} ${size} ${size} re S`);
    const content = ['0.1 0.1 0.1 rg', ...text, '0.3 0.3 0.3 RG 0.7 w', ...rules, ...squares].join('\n');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] `
            + '/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((body, i) => {
        const at = pdf.length;
        pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return at;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return pdf;
}

/** The request `getPublicEnvelope` would return for this document. */
export function buildE2EDocumentEnvelope() {
    return {
        title: 'Driver Employment Agreement',
        recipientName: 'Pat Example',
        status: 'sent',
        pdfUrl: `data:application/pdf;base64,${btoa(agreementPdf())}`,
        fields: FIELDS.map(([field, x, top, width, height]) => ({
            ...field,
            pageNumber: 1,
            xPosition: percent(x, PAGE_WIDTH),
            yPosition: percent(top, PAGE_HEIGHT),
            width: percent(width, PAGE_WIDTH),
            height: percent(height, PAGE_HEIGHT),
        })),
    };
}
