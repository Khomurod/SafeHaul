import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApplicantDetailsCard } from './ApplicantDetailsCard';

describe('ApplicantDetailsCard', () => {
    it('shows the response deadline in the app\'s one date style (K3)', () => {
        render(<ApplicantDetailsCard verificationData={{ applicantName: 'Pat Example', expiresAt: '2026-03-07T12:00:00.000Z' }} />);
        expect(screen.getByText('Mar 7, 2026')).toBeInTheDocument();
        expect(screen.queryByText('3/7/2026')).not.toBeInTheDocument();
    });

    it('shows the reported employment months in the same style', () => {
        render(<ApplicantDetailsCard verificationData={{ applicantName: 'Pat Example', employmentStartDate: '2020-02', employmentEndDate: '2024-11' }} />);
        expect(screen.getByText('Feb 2020 to Nov 2024')).toBeInTheDocument();
    });

    it('says N/A for a reported date the request does not carry', () => {
        render(<ApplicantDetailsCard verificationData={{ applicantName: 'Pat Example', employmentStartDate: '2020-02' }} />);
        expect(screen.getByText('Feb 2020 to N/A')).toBeInTheDocument();
    });

    it('says N/A when the request carries no deadline', () => {
        render(<ApplicantDetailsCard verificationData={{ applicantName: 'Pat Example' }} />);
        expect(screen.getByText('N/A')).toBeInTheDocument();
    });
});
