import React, { useRef, useState } from 'react';
import { Icon, Check, PenTool, Fingerprint } from '@design-system/icons';
import { isFieldLocked } from '@features/signing/utils/prefillEngine';
import { SignerFieldOverlay } from '@features/signing/components/SignerFieldOverlay';
import {
    FIELD_TEXT,
    fieldBoxPx,
    fieldTextSize,
    fittedFontPx,
    fittedLinePx,
    formatSignerDate,
    signerFieldPlaceholder,
} from '@features/signing/utils/signerFieldStyle';

/**
 * Renders one signer-facing field overlay (text/date/checkbox/signature/initial,
 * and the company signature: the company's image, fixed, from the short-lived
 * `companySignatureUrl` the envelope carries). Without that link, or when the
 * image fails to load, the field's box still says "Company signs here", so the
 * signer always sees where it goes on the sealed PDF; the seal draws it from
 * the company's stored file either way, and the signer never fills it.
 *
 * Presentation only: the locked-field rule (`isFieldLocked`), every change/focus/
 * Enter-advance handler, the signature-tap flow, the rendered ink `img`, the
 * stored values (a date stays `YYYY-MM-DD`) and the `data-signer-input` hooks
 * the E2E specs drive are unchanged.
 *
 * The look: a field still to fill is one soft amber tint (the warning status
 * tokens) showing its own label; a filled or fixed one reads as part of the
 * document, a quiet dashed outline around dark text; the field the signer is
 * on takes the focus ring. Text is sized to its box (`fittedFontPx`), from the
 * page size the document view passes down, so it reads like print at any zoom;
 * a label is also no wider than its box (`fittedLinePx`), and ends in an
 * ellipsis where even the smallest size is too wide. A text or date input that
 * has the focus types at the 16px phone size, standing taller than a short box
 * while it does (`fieldTextSize`).
 */

// Every input below is also `block`: an inline input sits on its line's
// baseline, which a small font drops below a small box.
const fillClass = 'w-full h-full min-w-0 min-h-0 box-border';
/** Still to fill. */
const TO_FILL = 'border border-ds-status-warning-border bg-ds-status-warning-bg';
/** Filled, or fixed by the sender: part of the document. */
const FILLED = 'border border-dashed border-ds-border bg-transparent';
/** Filled, while the signer types in it: opaque, as it may stand taller than its box, over the document's own text. */
const FILLED_TYPING = 'border border-dashed border-ds-border bg-ds-surface';
/** The text or date input the signer is typing in. */
const TYPING_RING = 'focus:outline-none focus:ring-2 focus:ring-ds-focus';
/** A button or checkbox the keyboard is on; a tap or click leaves no ring. */
const KEYBOARD_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-focus';

/**
 * Accessible name for a signer control.
 *
 * These inputs are absolutely positioned over the PDF, so there is nowhere to put
 * a visible label — the field's own label is the only thing that identifies it.
 *
 * A bare label is not enough. The palette defaults give every checkbox the label
 * "Checkbox", so an envelope with several of them produced indistinguishable
 * controls: axe's `label` rule passed merely because the string was non-empty
 * while a signer still could not tell which box they were ticking. Raised as P1 in
 * review on PR #112 and fixed here by appending stable contextual information —
 * the field's position in the signing order and its page — so every control is
 * uniquely identifiable even when the author supplied no meaningful label.
 */
function fieldLabel(field, position, total) {
    const label = typeof field.label === 'string' ? field.label.trim() : '';
    const base = label || `${field.type} field`;
    const page = Number(field.pageNumber) || 1;
    if (!position || !total) return `${base}, page ${page}`;
    return `${base}, field ${position} of ${total} on page ${page}`;
}

/**
 * `ready` is false while the field's page has not painted: the field still
 * takes focus and is announced, so the keyboard flow and a screen reader reach
 * it, but it takes no input until the signer can see the document under it.
 *
 * `pageSize` is the page as drawn, in CSS px (text is sized from it);
 * `touchMargin` is how far past its box the field answers a tap
 * (`fieldTouchMargins`). Without them the text takes a fixed small size and
 * the field answers only on its box.
 */
export function SignerField({
    field,
    ready = true,
    signed,
    fieldValues,
    handleFieldChange,
    handleFieldFocus,
    handleEnterAdvance,
    handleSignatureTap,
    fieldPosition,
    fieldTotal,
    pageSize = null,
    touchMargin = null,
}) {
    // The company signature link whose image failed to load: that link only, so
    // a fresh link is tried again.
    const [failedImageUrl, setFailedImageUrl] = useState(null);
    // Whether this field's input has the focus: it then types at the phone size.
    const [focused, setFocused] = useState(false);
    const controlRef = useRef(null);
    if (signed) return null;

    const box = fieldBoxPx(field, pageSize);
    const atRest = fieldTextSize(fittedFontPx(box, FIELD_TEXT.value));
    const value = fieldValues[field.id];
    const focusEvents = {
        onFocus: (e) => {
            setFocused(true);
            handleFieldFocus(e);
        },
        onBlur: () => setFocused(false),
    };
    const focusControl = () => controlRef.current?.focus();

    switch (field.type) {
        case 'text':
        case 'date': {
            if (isFieldLocked(field)) {
                // A fixed date reads as an editable one does; the stored value
                // (and what the seal prints) is unchanged.
                const shown = field.type === 'date' ? formatSignerDate(field.defaultValue) : field.defaultValue;
                return (
                    <SignerFieldOverlay field={field}>
                        <div
                            className={`${fillClass} flex items-center overflow-hidden rounded-ds-sm px-1 leading-tight text-ds-content ${FILLED} ${atRest.className}`}
                            style={atRest.style}
                        >
                            <span className="truncate">{shown || ''}</span>
                        </div>
                    </SignerFieldOverlay>
                );
            }
            const placeholder = signerFieldPlaceholder(field);
            // At rest a value takes its line's size; an empty field's label is
            // also no wider than its box. Typing goes by `fieldTextSize`.
            const shownSize = value ? atRest : fieldTextSize(fittedLinePx(box, placeholder));
            const typing = focused ? fieldTextSize(null, { focused }) : shownSize;
            const look = `${value ? (focused ? FILLED_TYPING : FILLED) : TO_FILL} text-ds-content`;
            const inputProps = {
                ref: controlRef,
                'aria-label': fieldLabel(field, fieldPosition, fieldTotal),
                value: value || '',
                readOnly: !ready,
                'data-signer-input': field.id,
                style: typing.style,
                onKeyDown: handleEnterAdvance(field),
                onChange: (e) => handleFieldChange(field.id, e.target.value),
                ...focusEvents,
            };
            if (field.type === 'text') {
                return (
                    <SignerFieldOverlay field={field} touchMargin={touchMargin} onActivate={focusControl}>
                        <input
                            {...inputProps}
                            className={`${fillClass} block rounded-ds-sm px-1 py-0 leading-tight placeholder:text-ds-status-warning-fg ${look} ${TYPING_RING} ${focused ? typing.className : `text-ellipsis ${typing.className}`}`}
                            placeholder={placeholder}
                            enterKeyHint="next"
                        />
                    </SignerFieldOverlay>
                );
            }
            // A date shows as text (US order) or its label; the phone's own date
            // picker opens on a tap, and the input shows while it has the focus.
            // The text then goes by its class too: `flex` would outrank the
            // `hidden` attribute and cover what the signer types.
            const openDatePicker = () => {
                const input = controlRef.current;
                if (!input) return;
                input.focus();
                try {
                    input.showPicker?.();
                } catch {
                    // Not offered here (or the field is not ready): the focus is enough.
                }
            };
            return (
                <SignerFieldOverlay field={field} touchMargin={touchMargin} onActivate={openDatePicker}>
                    <span
                        aria-hidden="true"
                        hidden={focused}
                        className={`${fillClass} pointer-events-none absolute inset-0 ${focused ? 'hidden' : 'flex'} items-center overflow-hidden whitespace-nowrap rounded-ds-sm px-1 leading-tight ${value ? `${FILLED} text-ds-content` : `${TO_FILL} text-ds-status-warning-fg`} ${shownSize.className}`}
                        style={shownSize.style}
                    >
                        <span className="truncate">{value ? formatSignerDate(value) : placeholder}</span>
                    </span>
                    <input
                        {...inputProps}
                        type="date"
                        className={`${fillClass} block rounded-ds-sm px-1 py-0 leading-tight ${focused ? look : 'opacity-0'} ${TYPING_RING} ${typing.className}`}
                    />
                </SignerFieldOverlay>
            );
        }
        case 'checkbox': {
            const checked = !!value;
            return (
                <SignerFieldOverlay
                    field={field}
                    touchMargin={touchMargin}
                    onActivate={() => controlRef.current?.click()}
                >
                    {/* A real checkbox, drawn as a square that fills the field box:
                        the native control does not scale to a 7px box. */}
                    <input
                        ref={controlRef}
                        type="checkbox"
                        className={`${fillClass} m-0 block cursor-pointer appearance-none rounded-none border border-ds-content-muted bg-ds-surface checked:border-ds-action-primary checked:bg-ds-action-primary ${KEYBOARD_RING}`}
                        aria-label={fieldLabel(field, fieldPosition, fieldTotal)}
                        aria-disabled={!ready || undefined}
                        checked={checked}
                        onChange={(e) => { if (ready) handleFieldChange(field.id, e.target.checked); }}
                    />
                    {checked && (
                        <Icon
                            icon={Check}
                            strokeWidth={3}
                            className="pointer-events-none absolute inset-0 m-auto h-[85%] w-[85%] text-ds-content-inverse"
                        />
                    )}
                </SignerFieldOverlay>
            );
        }
        case 'signature':
        case 'initial': {
            const isInitial = field.type === 'initial';
            const label = fieldTextSize(fittedFontPx(box, isInitial ? FIELD_TEXT.initial : FIELD_TEXT.sign));
            const tap = () => { if (ready) handleSignatureTap(field); };
            return (
                <SignerFieldOverlay field={field} touchMargin={touchMargin} onActivate={tap}>
                    {/*
                     * Documented exception (PDF-geometry controls, roadmap §5).
                     * This control must fill the author-placed field box exactly —
                     * which can be as small as 8 px — while carrying the to-fill
                     * treatment and, once signed, the stamped ink `img` at the
                     * box's own aspect. The approved `Button` imposes a min-height,
                     * inline padding and its own background, all of which would
                     * break the overlay's alignment with the PDF coordinates. It
                     * still carries an explicit accessible name, a focus-visible
                     * ring and `--ds-*` tones. The glyph is sized in ems from the
                     * label, which is sized from the box.
                     */}
                    <button
                        ref={controlRef}
                        type="button"
                        onClick={tap}
                        aria-disabled={!ready || undefined}
                        aria-label={
                            value
                                ? (isInitial ? 'Initials added — tap to redraw' : 'Signature added — tap to redraw')
                                : (isInitial ? 'Tap to add initials' : 'Tap to sign')
                        }
                        className={`${fillClass} flex cursor-pointer items-center justify-center gap-[0.25em] overflow-hidden whitespace-nowrap rounded-ds-sm leading-none ${value ? `${FILLED} p-0.5` : `${TO_FILL} px-0.5 font-semibold text-ds-status-warning-fg`} ${KEYBOARD_RING} ${value ? '' : label.className}`}
                        style={value ? undefined : label.style}
                    >
                        {value ? (
                            // Show the actual ink on the document — the signer
                            // sees exactly what the sealed PDF will contain.
                            <img
                                src={value}
                                alt={isInitial ? 'Your initials' : 'Your signature'}
                                className="w-full h-full object-contain pointer-events-none"
                                draggable={false}
                            />
                        ) : (
                            <>
                                <Icon icon={isInitial ? Fingerprint : PenTool} className="h-[1.4em] w-[1.4em]" />
                                {isInitial ? 'Initial' : 'Sign'}
                            </>
                        )}
                    </button>
                </SignerFieldOverlay>
            );
        }
        case 'company_signature': {
            const url = field.companySignatureUrl;
            const placeholder = fieldTextSize(fittedFontPx(box, FIELD_TEXT.companyPlaceholder));
            return (
                <SignerFieldOverlay field={field}>
                    {url && url !== failedImageUrl ? (
                        <img
                            src={url}
                            alt="Company signature"
                            className="pointer-events-none h-full w-full object-contain"
                            draggable={false}
                            onError={() => setFailedImageUrl(url)}
                        />
                    ) : (
                        <div
                            className={`${fillClass} flex items-center justify-center overflow-hidden whitespace-nowrap rounded-ds-sm border border-dotted border-ds-border-strong px-0.5 text-center leading-tight text-ds-content-muted ${placeholder.className}`}
                            style={placeholder.style}
                        >
                            Company signs here
                        </div>
                    )}
                </SignerFieldOverlay>
            );
        }
        default:
            return null;
    }
}

export default SignerField;
