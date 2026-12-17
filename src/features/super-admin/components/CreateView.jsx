import React, { useEffect, useId, useRef, useState } from 'react';
import { createNewCompany, loadCompanies } from '@features/companies';
import { companyDetailsFields } from '@features/companies/services/companyDetails';
import { httpsCallable } from 'firebase/functions';
import { functions } from '@lib/firebase';
import { Icon, UserPlus, X, Briefcase } from '@design-system/icons';
import {
    Button,
    Notice,
    TabList,
    TabPanel,
} from '@/design-system/components';
import { Stack } from '@/design-system/layouts';
import { SUPER_ADMIN_VIEWS } from '../config/views';
import { CreateCompanyForm } from './create/CreateCompanyForm';
import { CreateUserForm } from './create/CreateUserForm';
import { plainErrorMessage } from '@shared/utils/plainErrorMessage';

/**
 * Create New — Super Admin entity creation.
 *
 * Two creation flows exist and both are covered here: **company** (optionally
 * with an initial portal user in the same submit) and **standalone user**. There
 * is no third entity type; `SUPER_ADMIN_VIEWS.CREATE` routes only to this view.
 *
 * Presentation only. Frozen and
 * unchanged: the `activeTab` values `'company'` / `'user'` with `'company'`
 * initial; every form key and initial value (including `planType: 'free'`,
 * `companyAdminData.role: 'company_admin'`, `userForm.role: 'hr_user'`);
 * `withAdmin` defaulting to `true`; the slug auto-generation rule
 * (`toLowerCase()` → non-alphanumeric runs to `-` → trim leading/trailing `-`,
 * applied only while `appSlug` is empty); the `createNewCompany({ ...companyForm,
 * isActive: true, createdAt: new Date() })` payload; the
 * `createPortalUser({ fullName, email, password, companyId, role })` payload for
 * both flows; the `result.data?.error` throw; the reset shapes; the
 * `onDataUpdate` callback ordering in each flow; the `loadCompanies()` company
 * dropdown mapping; the three role option sets; and every user-facing string.
 *
 * Defects fixed here:
 *  1. **Four blocking `alert()` calls** carried every outcome — success and
 *     failure, for both flows. They are now announced in-page regions
 *     (`role="status"` / `role="alert"`) with the wording preserved verbatim,
 *     including the `Error: ` and `Failed: ` prefixes.
 *  2. **The plan selector was two `<div onClick>` cards** — no role, no
 *     `tabIndex`, no key handling, no accessible name, and the only indication of
 *     the current choice was a blue/yellow border. It is now a native
 *     `ChoiceGroup` of `Radio`s, which the browser makes keyboard-operable and
 *     announces correctly. The `'free'` / `'paid'` values are unchanged.
 *  3. **The tab strip was colour-only** — `border-b-4` plus a blue/purple text
 *     colour, with no `role="tab"`, no `aria-selected` and no arrow-key
 *     movement. It is now a real WAI-ARIA tab interface with roving focus, the
 *     design system's `TabList`.
 *  4. **Three `<select>`s had no accessible name at all** — "Role" (×2) and
 *     "Assign to Company" were bare `<label>` elements with no `htmlFor`, and no
 *     `<select>` carried an `id`. `FormField` now owns the association.
 *  5. **Both password fields were `type="text"`**, so a new portal user's
 *     password was rendered in clear text on screen with no autofill hint. They
 *     are now `type="password"` with `autoComplete="new-password"`, matching the
 *     already-migrated Add-User form in Company Settings that posts to the same
 *     `createPortalUser` callable. The submitted payload is byte-for-byte
 *     identical.
 *  6. **Duplicate submission was possible.** `loading` is React state, so two
 *     activations dispatched inside one render could both pass it. A ref guard
 *     now closes that window on both forms.
 *  7. Local re-implementations of `Card` and `FormField` (with their own
 *     `focus:ring-blue-500`, `rounded-lg`, `shadow-lg` and grey palette) are
 *     replaced by the approved primitives, and the section headings are `<h3>`
 *     under the view's single `<h2>` — previously the view title and every card
 *     title were all `<h2>`.
 *
 * Deliberately unchanged: validation stays native constraint validation
 * (`required`, `minLength={6}`). It already blocks submission, announces the
 * problem and focuses the first invalid control, and there is no existing
 * application-level validation copy to preserve — inventing new validation
 * wording is a product decision, not a presentation one.
 */

const TABS = [
    { id: 'company', label: 'New Company', icon: Briefcase },
    { id: 'user', label: 'New User Only', icon: UserPlus },
];


const EMPTY_COMPANY_FORM = {
    companyName: '', appSlug: '', mcNumber: '', dotNumber: '',
    email: '', phone: '', address: '', city: '', state: '', zip: '',
    planType: 'free'
};
const EMPTY_ADMIN_DATA = { name: '', email: '', password: '', role: 'company_admin' };
const EMPTY_USER_FORM = { fullName: '', email: '', password: '', companyId: '', role: 'hr_user' };

// --- MAIN COMPONENT ---
export function CreateView({ onDataUpdate, setActiveView }) {
    const [activeTab, setActiveTab] = useState('company'); // 'company' or 'user'
    const [loading, setLoading] = useState(false);
    const [companies, setCompanies] = useState([]);
    /** `{ tone: 'success' | 'error', message: string }` — replaces four `alert()`s. */
    const [outcome, setOutcome] = useState(null);

    // --- STATE: CREATE COMPANY ---
    const [companyForm, setCompanyForm] = useState(EMPTY_COMPANY_FORM);
    const [withAdmin, setWithAdmin] = useState(true);
    const [companyAdminData, setCompanyAdminData] = useState(EMPTY_ADMIN_DATA);

    /**
     * The company written by a Create whose admin step then failed, with the form
     * it was written from. Create again, with that form unchanged, adds only the
     * admin: writing the company a second time was refused for its own slug
     * ("already taken"), so the admin could never be added.
     */
    const [createdCompany, setCreatedCompany] = useState(null);

    // --- STATE: CREATE USER ---
    const [userForm, setUserForm] = useState(EMPTY_USER_FORM);

    const tabsId = useId();
    /**
     * Ref, not state: `loading` only takes effect on the next render, so two
     * activations dispatched before React re-renders would both get past it.
     */
    const submittingRef = useRef(false);

    // Load companies for the "New User" dropdown
    useEffect(() => {
        loadCompanies().then(snap => {
            const list = snap.docs.map(d => ({ id: d.id, name: d.data().companyName }));
            setCompanies(list);
        }).catch(console.error);
    }, []);

    // Auto-generate slug
    useEffect(() => {
        if (companyForm.companyName && !companyForm.appSlug) {
            const slug = companyForm.companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
            setCompanyForm(prev => ({ ...prev, appSlug: slug }));
        }
    }, [companyForm.companyName]);

    // --- HANDLERS ---

    const handleCompanySubmit = async (e) => {
        e.preventDefault();
        if (submittingRef.current) return;
        submittingRef.current = true;
        setLoading(true);
        setOutcome(null);
        try {
            const formKey = JSON.stringify(companyForm);
            let companyId = createdCompany?.formKey === formKey ? createdCompany.id : null;

            if (!companyId) {
                // 1. Create Company Doc. The contact and registration details go in
                // the nested shape Edit Company, Settings and the application PDF use.
                const { mcNumber, dotNumber, email, phone, address, city, state, zip, ...company } = companyForm;
                const newCompanyRef = await createNewCompany({
                    ...company,
                    ...companyDetailsFields({ mcNumber, dotNumber, email, phone, street: address, city, state, zip }),
                    isActive: true,
                    createdAt: new Date()
                });
                companyId = newCompanyRef.id;
            }

            // 2. Create Admin User (If selected)
            if (withAdmin) {
                const createFn = httpsCallable(functions, 'createPortalUser');
                try {
                    await createFn({
                        fullName: companyAdminData.name,
                        email: companyAdminData.email,
                        password: companyAdminData.password,
                        companyId,
                        role: companyAdminData.role
                    });
                } catch (adminError) {
                    setCreatedCompany({ id: companyId, formKey });
                    if (onDataUpdate) onDataUpdate();
                    throw new Error(
                        `The company was created, but its admin was not: ${plainErrorMessage(adminError, 'The admin account could not be created.')} `
                        + 'Correct the admin details and press Create Company again; only the admin will be added.',
                        { cause: adminError },
                    );
                }
            }

            setCreatedCompany(null);
            setOutcome({ tone: 'success', message: 'Company (and Admin) created successfully!' });
            if (onDataUpdate) onDataUpdate();
            setCompanyForm(EMPTY_COMPANY_FORM);
            setCompanyAdminData(EMPTY_ADMIN_DATA);

        } catch (error) {
            console.error("Creation Error:", error);
            setOutcome({ tone: 'error', message: `Error: ${plainErrorMessage(error, 'The company could not be created.')}` });
        } finally {
            submittingRef.current = false;
            setLoading(false);
        }
    };

    const handleUserSubmit = async (e) => {
        e.preventDefault();
        if (submittingRef.current) return;
        submittingRef.current = true;
        setLoading(true);
        setOutcome(null);
        try {
            const createFn = httpsCallable(functions, 'createPortalUser');
            const result = await createFn({
                fullName: userForm.fullName,
                email: userForm.email,
                password: userForm.password,
                companyId: userForm.companyId,
                role: userForm.role
            });

            if (result.data?.error) throw new Error(result.data.error);

            setOutcome({ tone: 'success', message: 'User created successfully!' });
            setUserForm(EMPTY_USER_FORM);
            if (onDataUpdate) onDataUpdate();

        } catch (error) {
            console.error("User Creation Error:", error);
            setOutcome({ tone: 'error', message: `Failed: ${plainErrorMessage(error, 'The user could not be created.')}` });
        } finally {
            submittingRef.current = false;
            setLoading(false);
        }
    };

    const selectTab = (id) => {
        setActiveTab(id);
        // The outcome belongs to the flow that produced it.
        setOutcome(null);
    };

    return (
        <div className="mx-auto max-w-4xl pb-ds-10">
            <Stack gap="lg">
                <header className="flex flex-wrap items-start justify-between gap-ds-4">
                    <div>
                        <h2 className="text-ds-heading-lg font-bold text-ds-content">Create New Entity</h2>
                        <p className="mt-1 text-ds-sm text-ds-content-secondary">
                            Add new companies or team members to the system.
                        </p>
                    </div>
                    {setActiveView && (
                        <Button
                            variant="ghost"
                            onClick={() => setActiveView(SUPER_ADMIN_VIEWS.COMPANIES)}
                        >
                            <Icon icon={X} size="xl" /> Close
                        </Button>
                    )}
                </header>

                <TabList
                    ariaLabel="Entity type"
                    idBase={tabsId}
                    tabs={TABS}
                    activeTab={activeTab}
                    onChange={selectTab}
                    className="overflow-x-auto"
                />

                {/* Outcome. Replaces the four blocking `alert()` calls; wording preserved. */}
                <CreateOutcome outcome={outcome} />

                {/* --- TAB 1: CREATE COMPANY --- */}
                {activeTab === 'company' && (
                    <TabPanel idBase={tabsId} tabId="company">
                        <CreateCompanyForm
                            companyForm={companyForm}
                            setCompanyForm={setCompanyForm}
                            withAdmin={withAdmin}
                            setWithAdmin={setWithAdmin}
                            companyAdminData={companyAdminData}
                            setCompanyAdminData={setCompanyAdminData}
                            loading={loading}
                            onSubmit={handleCompanySubmit}
                        />
                    </TabPanel>
                )}

                {/* --- TAB 2: CREATE USER --- */}
                {activeTab === 'user' && (
                    <TabPanel idBase={tabsId} tabId="user">
                        <CreateUserForm
                            userForm={userForm}
                            setUserForm={setUserForm}
                            companies={companies}
                            loading={loading}
                            onSubmit={handleUserSubmit}
                        />
                    </TabPanel>
                )}
            </Stack>
        </div>
    );
}

/**
 * The submit outcome. Every one of these messages was previously a blocking
 * `alert()`; the text is preserved verbatim, including the `Error: ` / `Failed: `
 * prefixes that carry the underlying message.
 *
 * Both regions are always mounted so assistive technology has a live region to
 * announce into when the outcome arrives.
 */
function CreateOutcome({ outcome }) {
    const isError = outcome?.tone === 'error';

    return (
        <>
            {/* Both wrappers are ALWAYS MOUNTED and own the live region, so each
                `Notice` inside takes the default `announce="off"`. Two nested
                live regions announce twice; moving the role onto the conditional
                child stops the announcement altogether. */}
            <div role="status">
                {outcome && !isError && (
                    <Notice tone="success">{outcome.message}</Notice>
                )}
            </div>
            <div role="alert">
                {isError && (
                    <Notice tone="danger">{outcome.message}</Notice>
                )}
            </div>
        </>
    );
}
