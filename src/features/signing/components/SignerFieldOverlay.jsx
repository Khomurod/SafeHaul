import React from 'react';
import { getSignerFieldBoxStyle } from '@features/signing/utils/signerFieldStyle';

/**
 * Positions a field at its stored % geometry, and gives a field smaller than a
 * finger a touch margin around it without changing its size on the document.
 *
 * The overlay is no stacking context of its own (no z-index), so its two layers
 * join the page's field layer (an `isolate` container): every field's visible
 * box (`z-ds-layer-2`) sits above every field's margin (`z-ds-layer-1`). A tap
 * on a box therefore always reaches that field, however close its neighbours
 * are; a tap in a field's margin activates that same field (`onActivate`). How
 * far each margin reaches, split with its neighbours, is `fieldTouchMargins`.
 * The field that has the focus rises over every other (`z-ds-layer-3`), so an
 * input standing taller than its box while the signer types shows whole.
 *
 * `touchMargin` and `onActivate` are given only for a field the signer fills;
 * the margin is `aria-hidden` and takes no focus, so the keyboard and a screen
 * reader meet the control itself.
 */
export function SignerFieldOverlay({ field, children, className = '', touchMargin = null, onActivate = null }) {
    const boxStyle = getSignerFieldBoxStyle(field);
    const margin = touchMargin && onActivate
        && (touchMargin.top > 0 || touchMargin.right > 0 || touchMargin.bottom > 0 || touchMargin.left > 0)
        ? touchMargin
        : null;

    return (
        <div
            data-testid="field-overlay"
            data-field-id={field.id}
            data-field-type={field.type}
            className={className || undefined}
            style={boxStyle}
        >
            {margin && (
                // A pointer target only, the way a label is for its control.
                <span
                    aria-hidden="true"
                    data-touch-margin
                    className="absolute z-ds-layer-1"
                    style={{ top: -margin.top, right: -margin.right, bottom: -margin.bottom, left: -margin.left }}
                    onClick={onActivate}
                />
            )}
            <div className="relative z-ds-layer-2 focus-within:z-ds-layer-3 h-full w-full min-h-0 min-w-0">{children}</div>
        </div>
    );
}
