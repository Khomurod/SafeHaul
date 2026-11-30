import React from 'react';
import { Icon, Briefcase, FileText, CheckCircle2, AlertTriangle, Clock, ShieldCheck, Send, ExternalLink, Plus, RefreshCcw, X } from '@design-system/icons';
import { formatDate, formatStoredDate, getFieldValue } from '@shared/utils/helpers';
import { Modal } from '@design-system/patterns';
import { Badge, Button, Card, IconButton } from '@/design-system/components';
import { BLOCKED_TAB_MESSAGE, openApplicationFile } from '@features/applications/services/openApplicationFile';
import { attemptWhen } from '../../utils/pevAttempts';
import { PEVAttemptList } from './PEVAttemptList';
import { PEVRecordAttempt } from './PEVRecordAttempt';

/**
 * The PEV tab's presentational pieces, extracted verbatim from `PEVTab.jsx`:
 * one employer's verification card with its status-driven action set, and the
 * verification-history dialog. All state, handlers and frozen contracts stay
 * in the tab — see its header — and arrive here as props, so every action
 * closes over exactly the values it closed over inline.
 */

/** Status → approved Badge tone. Text always accompanies the tone. */
const STATUS_TONES = {
    'Completed': 'success',
    'Sent': 'info',
    'Requested': 'info',
    'Discrepancy': 'danger',
    'No Response (Good Faith Documented)': 'warning',
};

/** Status → the icon Badge renders beside the status text. */
const STATUS_ICONS = {
    'Completed': CheckCircle2,
    'Sent': Clock,
    'Requested': Clock,
    'Discrepancy': AlertTriangle,
    'No Response (Good Faith Documented)': AlertTriangle,
};

function statusTone(status) {
    return STATUS_TONES[status] || 'neutral';
}

function statusIcon(status) {
    return STATUS_ICONS[status] || Plus;
}

export function PEVEmployerCard({
    emp,
    index,
    vStatus,
    handleInitiate,
    handleViewResult,
    loadingResultUrl,
    uploadingResult,
    uploadTargetIndex,
    setUploadTargetIndex,
    setHistoryTargetIndex,
    fileRef,
    showSuccess,
    record,
    onVerification,
}) {
        const employerName = getFieldValue(emp.companyName || emp.name);
    return (
                <Card padding="md" className="h-full">
                    <div className="flex flex-col justify-between gap-ds-4 md:flex-row md:items-center">
                        <div className="flex min-w-0 items-start gap-ds-4">
                            <span
                                aria-hidden="true"
                                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-ds-md ${vStatus.status === 'Completed'
                                    ? 'bg-ds-status-success-bg text-ds-status-success-fg'
                                    : 'bg-ds-surface-subtle text-ds-content-secondary'
                                    }`}
                            >
                                <Icon icon={Briefcase} size="2xl" />
                            </span>
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-ds-2">
                                    {/* `<h4>` under the dossier header's `<h3>` section title. */}
                                    <h4 className="font-bold leading-tight text-ds-content [overflow-wrap:anywhere]">{employerName}</h4>
                                    <Badge tone={statusTone(vStatus.status)} icon={statusIcon(vStatus.status)}>
                                        {vStatus.status}
                                    </Badge>
                                </div>
                                <div className="mt-ds-1 flex flex-wrap items-center gap-x-ds-4 gap-y-ds-1">
                                    <span className="flex items-center gap-ds-1 text-ds-xs font-medium text-ds-content-secondary">
                                        <Icon icon={Clock} size="xs" /> {getFieldValue(formatStoredDate(emp.startDate))} to {getFieldValue(formatStoredDate(emp.endDate))}
                                    </span>
                                    <span className="text-ds-xs font-medium text-ds-content-secondary">
                                        {getFieldValue(emp.city)}, {getFieldValue(emp.state)}
                                    </span>
                                    {vStatus.method && (
                                        <span className="flex items-center gap-ds-1 text-ds-xs font-semibold text-ds-content-link">
                                            <Icon icon={Send} size="xs" /> Sent via {vStatus.method}
                                        </span>
                                    )}
                                    {vStatus.openedAt && (
                                        <span className="flex items-center gap-ds-1 text-ds-xs font-medium text-ds-content-secondary">
                                            <Icon icon={ExternalLink} size="xs" /> Employer opened the link ({formatDate(new Date(vStatus.openedAt))})
                                        </span>
                                    )}
                                    {vStatus.respondentName && (
                                        <span className="flex items-center gap-ds-1 text-ds-xs font-semibold text-ds-status-success-fg">
                                            <Icon icon={CheckCircle2} size="xs" /> Responded by: {vStatus.respondentName}
                                        </span>
                                    )}
                                </div>
                                <PEVAttemptList history={vStatus.history} />
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-ds-2 md:justify-end">
                            {vStatus.status === 'Not Started' ? (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => handleInitiate(emp, index)}
                                >
                                    <Icon icon={ShieldCheck} size="sm" /> Initiate PEV
                                </Button>
                            ) : (
                                <>
                                    {vStatus.resultUrl && (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => handleViewResult(vStatus.resultUrl, index)}
                                            disabled={loadingResultUrl === index}
                                            loading={loadingResultUrl === index}
                                        >
                                            {loadingResultUrl === index ? null : <Icon icon={FileText} size="sm" />}
                                            View Result
                                        </Button>
                                    )}
                                    {vStatus.verificationUrl && vStatus.status !== 'Completed' && (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => {
                                                navigator.clipboard.writeText(vStatus.verificationUrl);
                                                showSuccess('Verification link copied to clipboard!');
                                            }}
                                        >
                                            <Icon icon={ExternalLink} size="sm" /> Copy Link
                                        </Button>
                                    )}
                                    {/* Any status short of Completed, "no response" too: a late answer still counts. */}
                                    {vStatus.status !== 'Completed' && (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => {
                                                setUploadTargetIndex(index);
                                                if (fileRef.current) fileRef.current.click();
                                            }}
                                            disabled={uploadingResult}
                                            loading={uploadingResult && uploadTargetIndex === index}
                                        >
                                            {uploadingResult && uploadTargetIndex === index ? null : <Icon icon={Plus} size="sm" />}
                                            Upload Result
                                        </Button>
                                    )}
                                    {/* A request exists and is not answered: a call, fax or note joins its record. */}
                                    {vStatus.status !== 'Completed' && (
                                        <PEVRecordAttempt
                                            record={record}
                                            emp={emp}
                                            index={index}
                                            onVerification={onVerification}
                                            showSuccess={showSuccess}
                                        />
                                    )}
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => setHistoryTargetIndex(index)}
                                    >
                                        <Icon icon={FileText} size="sm" /> View History
                                    </Button>
                                    {/* Named, not `title`-only: this was an unlabelled
                                        icon-only button. */}
                                    <IconButton
                                        variant="ghost"
                                        size="sm"
                                        label={`Resend verification request to ${employerName}`}
                                        onClick={() => handleInitiate(emp, index)}
                                    >
                                        <Icon icon={RefreshCcw} />
                                    </IconButton>
                                </>
                            )}
                        </div>
                    </div>
                </Card>
    );
}

export function PEVHistoryModal({
    historyTitleId,
    closeHistoryRef,
    setHistoryTargetIndex,
    historyEmployer,
    historyEntries,
    handleViewResult,
    loadingResultUrl,
    showError,
}) {
    // The request PDF opens in a tab taken during the press, then signed, so a
    // popup blocker never swallows it.
    const openRequestPdf = (path) => {
        const opening = openApplicationFile(path);
        if (!opening) showError(BLOCKED_TAB_MESSAGE);
        else opening.catch((error) => showError(error.message));
    };
    return (
    <Modal
        labelledBy={historyTitleId}
        onClose={() => setHistoryTargetIndex(null)}
        initialFocusRef={closeHistoryRef}
        /*
         * The `z-[100]` that used to sit here was outbidding the dossier and the
         * request dialog. It is a descendant of both, so it already paints above
         * them; the number was compensating for nothing.
         */
        size="md"
        scroll="body"
    >
        <div className="flex shrink-0 items-center justify-between gap-ds-3 border-b border-ds-border-subtle bg-ds-surface-subtle px-ds-4 py-ds-3">
            <h4 id={historyTitleId} className="font-bold text-ds-content">Verification History</h4>
            <IconButton
                ref={closeHistoryRef}
                variant="ghost"
                size="sm"
                label="Close verification history"
                onClick={() => setHistoryTargetIndex(null)}
            >
                <Icon icon={X} size="xl" />
            </IconButton>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-ds-6">
            {/* Falls back to the legacy `name` exactly like the list does. */}
            <h5 className="mb-ds-4 text-ds-body-lg font-bold text-ds-content [overflow-wrap:anywhere]">
                {getFieldValue(historyEmployer?.companyName || historyEmployer?.name)}
            </h5>

            {historyEntries.length > 0 ? (
                <ol className="space-y-ds-4">
                    {historyEntries.map((log, i) => (
                        <li key={i} className="flex gap-ds-3 text-ds-sm">
                            <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-ds-full bg-ds-action-primary" />
                            <div className="min-w-0">
                                <p className="font-bold text-ds-content">{log.action}</p>
                                <p className="text-ds-xs text-ds-content-secondary">
                                    {attemptWhen(log)}
                                    {log.recordedBy ? ` · recorded by ${log.recordedBy}` : ''}
                                </p>
                                {log.note && (
                                    <p className="mt-ds-1 text-ds-xs text-ds-content [overflow-wrap:anywhere]">{log.note}</p>
                                )}
                                {log.recipient && (
                                    <p className="mt-ds-1 text-ds-xs text-ds-content-secondary [overflow-wrap:anywhere]">
                                        Sent to: {log.recipient} ({log.method})
                                    </p>
                                )}
                                {Array.isArray(log.copies) && log.copies.length > 0 && (
                                    <p className="mt-ds-1 text-ds-xs text-ds-content-secondary [overflow-wrap:anywhere]">
                                        Copied: {log.copies.join(', ')}
                                    </p>
                                )}
                                {log.requestPdfPath && (
                                    <Button variant="ghost" size="sm" onClick={() => openRequestPdf(log.requestPdfPath)}>
                                        View Request PDF
                                    </Button>
                                )}
                                {/* Day 30's record of attempts, beside the request PDF (`pev_requests/`). */}
                                {log.attemptRecordPath && (
                                    <Button variant="ghost" size="sm" onClick={() => openRequestPdf(log.attemptRecordPath)}>
                                        View Attempt Record
                                    </Button>
                                )}
                                {log.url && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => handleViewResult(log.url, `history-${i}`)}
                                        disabled={loadingResultUrl === `history-${i}`}
                                        loading={loadingResultUrl === `history-${i}`}
                                    >
                                        View Uploaded Document
                                    </Button>
                                )}
                            </div>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="italic text-ds-content-secondary">No history available yet.</p>
            )}
        </div>
    </Modal>
    );
}
