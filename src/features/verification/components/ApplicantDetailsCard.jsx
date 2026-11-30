import React from 'react';
import { Card, FieldDisplay, Notice } from '@/design-system/components';
import { formatDate, formatStoredDate } from '@shared/utils/helpers';

/**
 * FMCSA info banner + applicant details. Presentation migrated; the displayed
 * fields and regulatory copy are unchanged.
 */
export function ApplicantDetailsCard({ verificationData }) {
    const reportedDates = `${formatStoredDate(verificationData?.employmentStartDate) || 'N/A'} to ${formatStoredDate(verificationData?.employmentEndDate) || 'N/A'}`;
    const deadline = verificationData?.expiresAt
        ? formatDate(new Date(verificationData.expiresAt))
        : 'N/A';

    return (
        <Card padding="lg" aria-label="Applicant details">
            {/* The 4px left rail becomes the contract's 1px border on all four
                sides, and the block gains the info tone's glyph. `mb-ds-6` is
                margin, which is what `Notice`'s `className` is for. */}
            <Notice tone="info" className="mb-ds-6">
                Under <strong>FMCSA 49 CFR Part 391.23</strong>, prospective employers of commercial motor vehicle
                drivers are required to investigate the driver&apos;s employment record for the preceding 3 years.
                Your cooperation in providing this information is <strong>required by federal regulation</strong>.
                Previous employers must respond within <strong>30 days</strong> of receiving this request.
            </Notice>

            <h2 className="mb-3 border-b border-ds-border-subtle pb-2 text-ds-heading-sm font-bold text-ds-content">
                Applicant Details
            </h2>
            <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
                <FieldDisplay label="Applicant Name">{verificationData?.applicantName}</FieldDisplay>
                <FieldDisplay label="Reported Dates">{reportedDates}</FieldDisplay>
                <FieldDisplay label="Requesting Company">{verificationData?.companyName}</FieldDisplay>
                <FieldDisplay label="Response Deadline">{deadline}</FieldDisplay>
            </div>
        </Card>
    );
}

export default ApplicantDetailsCard;
