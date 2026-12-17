import React, { useId, useMemo, useRef, useState } from 'react';
import { Document, Page } from 'react-pdf';
import { PDF_DOCUMENT_OPTIONS } from '@lib/pdf/pdfWorker';
import { Icon, ChevronLeft, ChevronRight, Eye, X } from '@design-system/icons';
import { Modal } from '@design-system/patterns';
import { Badge, Button, IconButton, Notice } from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { SignerField } from '@features/signing/components/signing-room/SignerField';
import {
    SAMPLE_RECIPIENT,
    buildSignerPreview,
    previewFieldValues,
    previewFieldsForPage,
} from '@features/signing/utils/signerPreview';
import { isCompanySignatureField } from '@features/signing/utils/companySignature';
import { useCompanySignatureUrl } from '@features/signing/hooks/useCompanySignatureUrl';

const PREVIEW_PAGE_WIDTH = 560;
const LETTER_ASPECT = 792 / 612;

/**
 * One field as the signer gets it. The signing room is handed a link to a
 * company signature's image; here the editor makes one from its path, so the
 * preview shows the image as the signer will — fixed, nothing to fill.
 */
function PreviewField({ field, ...props }) {
    const url = useCompanySignatureUrl(isCompanySignatureField(field) ? field.companySignaturePath : '');
    return <SignerField field={url ? { ...field, companySignatureUrl: url } : field} {...props} />;
}

/**
 * "Preview as signer" — a read-only view of the document as the recipient will
 * receive it.
 *
 * It renders the REAL signer field components (`SignerField`, and through it
 * `SignerFieldOverlay` and the shared field styles) over the same PDF, fed by
 * `buildSignerPreview`, which runs the same serializer and prefill engine the
 * send path runs. There is no second implementation of signer behaviour here to
 * drift out of step.
 *
 * SAFETY: this dialog performs no I/O of any kind. No Firestore read or write,
 * no Storage access, no callable, no signing request, no access token, no
 * notification. The field handlers are inert by construction, and the field
 * layer is marked `inert` so nothing in it can be focused or typed into.
 * Because `inert` also removes the layer from the accessibility tree, an
 * equivalent field summary is rendered beside it, so the preview is fully
 * perceivable without sight.
 */
export function SignerPreviewDialog({
    file,
    numPages,
    fields,
    recipientName = '',
    recipientEmail = '',
    recipientPhone = '',
    companyName = '',
    initialPage = 1,
    onClose,
}) {
    const rawId = useId().replace(/:/g, '');
    const titleId = `signer-preview-title-${rawId}`;
    const descriptionId = `signer-preview-description-${rawId}`;
    const summaryHeadingId = `signer-preview-summary-${rawId}`;
    const closeRef = useRef(null);

    const total = Math.max(1, Number(numPages) || 1);
    const [page, setPage] = useState(() => Math.min(Math.max(1, Number(initialPage) || 1), total));
    // The shown page's height over its width, so the fields size their text
    // as the signing room does (US Letter until the page reports its own).
    const [pageAspect, setPageAspect] = useState(LETTER_ASPECT);
    const pageSize = { width: PREVIEW_PAGE_WIDTH, height: Math.round(PREVIEW_PAGE_WIDTH * pageAspect) };

    const preview = useMemo(
        () => buildSignerPreview({ fields, recipientName, recipientEmail, recipientPhone, companyName }),
        [fields, recipientName, recipientEmail, recipientPhone, companyName],
    );

    const values = useMemo(() => previewFieldValues(preview.fields), [preview.fields]);
    const pageFields = useMemo(
        () => previewFieldsForPage(preview.orderedFields, page),
        [preview.orderedFields, page],
    );

    const noop = () => {};
    const noopHandler = () => noop;

    return (
        <Modal
            onClose={onClose}
            labelledBy={titleId}
            describedBy={descriptionId}
            initialFocusRef={closeRef}
            size="4xl"
            scroll="body"
        >
            <div className="flex flex-wrap items-start justify-between gap-ds-3 border-b border-ds-border-subtle bg-ds-surface-subtle p-ds-4">
                <div className="min-w-0">
                    <h2 id={titleId} className="flex items-center gap-ds-2 text-ds-heading-sm font-bold text-ds-content">
                        <Icon icon={Eye} size="lg" className="text-ds-action-primary" />
                        Preview as signer
                    </h2>
                    <p id={descriptionId} className="mt-ds-1 text-ds-xs text-ds-content-secondary">
                        Read-only. This is how the document will look to the recipient. Nothing is saved or
                        sent, and no signing link is created.
                    </p>
                </div>
                <IconButton label="Close preview" variant="ghost" onClick={onClose}>
                    <Icon icon={X} size="xl" />
                </IconButton>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
                {/* Document */}
                <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex flex-wrap items-center justify-center gap-ds-2 border-b border-ds-border-subtle p-ds-2">
                        <IconButton
                            label="Previous page"
                            variant="ghost"
                            size="sm"
                            disabled={page <= 1}
                            onClick={() => setPage((value) => Math.max(1, value - 1))}
                        >
                            <Icon icon={ChevronLeft} />
                        </IconButton>
                        <span className="text-ds-sm font-medium text-ds-content">
                            Page {page} of {total}
                        </span>
                        <IconButton
                            label="Next page"
                            variant="ghost"
                            size="sm"
                            disabled={page >= total}
                            onClick={() => setPage((value) => Math.min(total, value + 1))}
                        >
                            <Icon icon={ChevronRight} />
                        </IconButton>
                    </div>

                    <div className="min-h-0 flex-1 overflow-auto bg-ds-canvas p-ds-4">
                        {file ? (
                            <Document file={file} options={PDF_DOCUMENT_OPTIONS} suspense={false} className="flex justify-center">
                                <div className="relative inline-block border border-ds-border bg-ds-surface shadow-ds-md">
                                    <Page
                                        pageNumber={page}
                                        width={PREVIEW_PAGE_WIDTH}
                                        renderAnnotationLayer={false}
                                        renderTextLayer={false}
                                        onLoadSuccess={(loaded) => {
                                            const viewport = loaded?.getViewport?.({ scale: 1 });
                                            if (viewport?.width > 0) setPageAspect(viewport.height / viewport.width);
                                        }}
                                    />
                                    {/*
                                      The real signer field layer. `inert` makes the
                                      whole layer non-interactive and removes it from
                                      the accessibility tree — a preview must not be
                                      typeable — so the summary beside it carries the
                                      same information for assistive technology.
                                    */}
                                    <div
                                        inert
                                        data-testid="signer-preview-layer"
                                        // `inset-0` alone: the layer must match the
                                        // page THIS dialog rendered. Sizing it from
                                        // the editor's `pageDimensions` — measured at
                                        // the editor's own zoom — displaced every
                                        // field vertically whenever that zoom was not
                                        // exactly the preview's 560px. `isolate`: the
                                        // fields' layers order among themselves, as
                                        // in the signing room.
                                        className="absolute inset-0 isolate"
                                    >
                                        {pageFields.map((field, index) => (
                                            <PreviewField
                                                key={field.id}
                                                field={field}
                                                signed={false}
                                                fieldValues={values}
                                                handleFieldChange={noop}
                                                handleFieldFocus={noop}
                                                handleEnterAdvance={noopHandler}
                                                handleSignatureTap={noop}
                                                fieldPosition={index + 1}
                                                fieldTotal={pageFields.length}
                                                pageSize={pageSize}
                                            />
                                        ))}
                                    </div>
                                </div>
                            </Document>
                        ) : (
                            <p className="py-ds-12 text-center text-ds-sm text-ds-content-secondary">
                                Upload a PDF to preview it.
                            </p>
                        )}
                    </div>
                </div>

                {/* Field summary — the accessible equivalent of the inert layer. */}
                <aside
                    aria-labelledby={summaryHeadingId}
                    className="min-h-0 shrink-0 overflow-y-auto border-t border-ds-border-subtle p-ds-4 lg:w-80 lg:border-l lg:border-t-0"
                >
                    <Stack gap="sm">
                        <h3 id={summaryHeadingId} className="text-ds-body font-bold text-ds-content">
                            What the recipient sees
                        </h3>

                        {preview.usedSampleRecipient && (
                            /* `sm`, because this rail is 20rem wide: the size
                               exists for a notice inside a panel that is already
                               tight, and this is the tightest one in the area. */
                            <Notice tone="info" size="sm">
                                No recipient entered yet, so prefilled fields show sample values
                                (“{SAMPLE_RECIPIENT.name}”). The real recipient's details replace them when you send.
                            </Notice>
                        )}

                        {preview.missingLockedRequired.length > 0 && (
                            /* `AlertTriangle` normalises to the danger tone's own
                               `AlertCircle`: 13 of the 19 danger blocks in the
                               tree already used it, and a triangle beside a
                               danger tint says warning twice in two shapes. */
                            <Notice announce="assertive" tone="danger" size="sm">
                                These locked required fields have no value, so the document cannot be sent
                                yet: {preview.missingLockedRequired.join(', ')}.
                            </Notice>
                        )}

                        <p className="text-ds-xs text-ds-content-secondary">
                            {preview.signerCompletes.length === 0
                                ? 'The recipient has nothing left to complete.'
                                : `The recipient must complete ${preview.signerCompletes.length} field${
                                      preview.signerCompletes.length === 1 ? '' : 's'
                                  }.`}
                        </p>

                        {preview.orderedFields.length === 0 ? (
                            <p className="text-ds-sm text-ds-content-secondary">No fields placed yet.</p>
                        ) : (
                            <ol className="flex flex-col gap-ds-2">
                                {preview.orderedFields.map((field) => {
                                    const mustComplete = preview.signerCompletes.some((f) => f.id === field.id);
                                    const value = String(field.defaultValue || '').trim();
                                    return (
                                        <li
                                            key={field.id}
                                            className="rounded-ds-lg border border-ds-border bg-ds-surface-subtle p-ds-2"
                                        >
                                            <span className="block text-ds-sm font-medium text-ds-content [overflow-wrap:anywhere]">
                                                {field.label}
                                            </span>
                                            <span className="mt-ds-1 flex flex-wrap items-center gap-ds-1">
                                                <Badge tone="neutral">{field.type.replace(/_/g, ' ')}</Badge>
                                                <Badge tone="neutral">Page {field.pageNumber}</Badge>
                                                {field.readOnly && <Badge tone="info">Locked</Badge>}
                                                {mustComplete && <Badge tone="warning">Recipient completes</Badge>}
                                            </span>
                                            {value && (
                                                <span className="mt-ds-1 block text-ds-xs text-ds-content-secondary [overflow-wrap:anywhere]">
                                                    Shows: {value}
                                                </span>
                                            )}
                                            {isCompanySignatureField(field) && (
                                                <span className="mt-ds-1 block text-ds-xs text-ds-content-secondary">
                                                    {field.companySignaturePath
                                                        ? 'Shows: your company signature, fixed.'
                                                        : 'No image yet. Upload it before sending.'}
                                                </span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ol>
                        )}
                    </Stack>
                </aside>
            </div>

            <div className="flex justify-end border-t border-ds-border-subtle bg-ds-surface-subtle p-ds-3">
                <Button ref={closeRef} variant="primary" onClick={onClose}>
                    Back to editing
                </Button>
            </div>
        </Modal>
    );
}

export default SignerPreviewDialog;
