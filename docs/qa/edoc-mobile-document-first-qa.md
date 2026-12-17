# QA Script — Document-First Mobile Signing (E-Doc)

Scope: the public signing room at `/sign/:companyId/:requestId?token=…`
(`src/features/signing/SigningRoom.jsx`). Mobile and desktop now share one
document-first view: the real PDF renders with interactive field overlays
anchored to their authored coordinates; there is no extracted mobile form.

## What is already covered by automation

| Vector | Where |
|---|---|
| Overlay anchoring math (percent geometry, zoom commit, midpoint compensation, a centred page that moves to the gutter as it zooms) | `src/features/signing/utils/envelopePdfZoom.test.js`, `src/features/signing/hooks/usePdfZoomGestures.test.jsx` |
| Reading-order navigation / Enter-advance / completeness | `src/features/signing/utils/signerFieldFlow.test.js` |
| Keyboard scroll-adjustment math (visualViewport band, sideways into view), the focus zoom target | `src/features/signing/utils/fieldViewport.test.js` |
| Field look and size: text sized to the box, a label also fitted to its width (an ellipsis at the smallest size), 16px while typing in a box at least 28px tall, label as placeholder, US date display (fixed dates too), drawn checkbox, a focus ring on buttons and checkboxes for the keyboard only, touch margins split between neighbours | `src/features/signing/utils/signerFieldStyle.test.js`, `src/features/signing/components/signing-room/SignerField.test.jsx` |
| Component behavior: zoom re-render, Enter focus chain, signature stamping, render gate on slow pages, the focus zoom on a phone | `src/features/signing/SigningRoom.test.jsx`, `src/features/signing/SigningRoom.pages.test.jsx` |
| E2E: anchors at 320px (iPhone SE) and 884px (Z Fold) widths, corner fields, tap-after-zoom accuracy, orientation persistence, synthesized pinch (chromium), the zoom's anchor kept on a screen wider than the page (buttons at 1440px, pinch at 1024px), submit | `e2e/edoc-recruiter-send-and-sign.spec.cjs` |
| E2E over a real one-page agreement with closely spaced fields (`?e2eSign=document`), a line most of the page wide and a narrow box with a long label: a real touch on every field at 375/390/412px reaches that field and leaves no focus ring (Tab brings one), no text cut off at fit-width, a tapped field (the wide line too) types at 16px unclipped and wholly on screen while no field moves, fill and submit | `e2e/edoc-signer-fields-phone.spec.cjs` |

Run them: `npx vitest run src/features/signing/` and
`npx playwright test --project=chromium --project=mobile-chrome e2e/edoc-recruiter-send-and-sign.spec.cjs e2e/edoc-signer-fields-phone.spec.cjs`.

## Manual device matrix

Test on at minimum: a small iPhone (SE/13 mini), a current iPhone (Safari), a
mid-range Android (Chrome), and one tablet or foldable. Use a **real envelope**
(recruiter-sent, multi-page, with fields near page edges), not the e2e mock.

### 1. Coordinate scaling at the edges
1. Author a template with fields at top-left, bottom-right, and straddling a
   page break (last line of page 1, first line of page 2).
2. Open the link on each device, portrait.
3. PASS: every field sits exactly on its intended text/line at fit-width, after
   two zoom-in steps, and after pinching to ~300%. No field drifts, clips
   outside its page, or detaches while panning.

### 2. The fields at fit-width
1. Open the link on a phone, portrait, at fit-width (100%), on a form with
   fields close together (a line of text, two checkboxes a line apart).
2. PASS: a field still to fill is a soft amber box showing its own label
   ("Driver full legal name"), never "Type here..."; a date shows its label or
   its value as MM/DD/YYYY; a checkbox is a crisp square filling its box; Sign
   and Initial fit inside their boxes; a fixed company value and a filled field
   read as dark text in a quiet dashed outline (a fixed date as MM/DD/YYYY too);
   the company's own signature place, before the company signs, is a dotted
   outline saying "Company signs here". No text is cut off mid-word: a label
   longer than its box shrinks to fit, and where even the smallest size is too
   wide it ends in "…". Nothing pulses. The header chip reads "N to fill", then
   "All done".
3. Tap the middle of each field, and just beside a small one (a checkbox).
4. PASS: each tap reaches the field under the finger — the text field takes
   the cursor, the checkbox toggles, Sign / Initial open the drawing sheet, a
   date opens the phone's date picker — never its neighbour, and never
   nothing. A tap leaves no focus ring on a checkbox, Sign or Initial (nor on
   the ink once a signature is adopted); a keyboard's Tab shows one.

### 3. Pinch & pan stress
1. Pinch to ~300% (zoom label shows the committed percent; capped at 400%).
2. Pan with one finger diagonally; pan while two fingers are still down.
3. Tap a small checkbox while zoomed; tap Sign on a signature field.
4. PASS: pinch is smooth (transient scale during gesture, crisp re-render on
   release); the point under your fingers stays put on release; taps land on
   the exact field with no offset; one-finger pan never zooms; the page never
   zooms the whole UI (header/footer stay fixed).

### 4. Virtual keyboard
1. At fit-width, tap a small text field (a 10px line). Then zoom to ~150% and
   tap a **text field in the bottom quarter** of the screen.
2. PASS: the keyboard opens, the document scrolls so the field sits in the
   upper visible band (never hidden under the keyboard), the page does NOT
   viewport-zoom (iOS `maximum-scale=1` and 16px input text both prevent it),
   and a small field first zooms to about 28 CSS px tall — but never wider
   than the screen less a small margin each side — with the **whole field on
   screen**, its left edge and its text not cut off. Typed text is 16px. A
   line wider than about half the page stays shorter than that: while you type
   in it, its box stands about 28px tall over the document, the typed text
   whole, and fits its line again when you leave it. No other field moves.
3. Press the keyboard's **Next/Enter** key repeatedly.
4. PASS: focus walks fields in reading order (top-to-bottom, left-to-right,
   page by page); signature/checkbox fields scroll into view with a blue flash
   instead of receiving a text cursor; the last field dismisses the keyboard.

### 5. Orientation shift
1. Fill 2–3 fields, zoom to ~200%, then rotate to landscape; rotate back.
2. PASS: the page re-fits the new width instantly, overlays stay anchored,
   every entered value (text, date, checks, drawn signature) survives, and the
   sticky header/bottom bar reflow without overlap. Repeat with the signature
   sheet open: rotating clears the in-progress stroke (expected — aspect would
   distort it) but never crashes or loses already-adopted ink.

### 6. Network degradation (slow 3G)
1. Chrome DevTools remote-debug the device (or use browser throttling) at
   "Slow 3G". Open a real multi-page envelope.
2. PASS: a "Loading document…" spinner shows; each page shows "Rendering
   page N…" and its fields are **non-interactive (dimmed)** until that page's
   canvas paints; no field can be tapped over a blank page; if the PDF fetch
   fails, the "Couldn't load the document" panel appears and **Try again**
   recovers without losing typed values (they persist in localStorage).
3. Kill the network entirely mid-fill, reload the page when back online.
4. PASS: previously entered values are restored from the device draft.

### 7. Signature specifics
1. Tap Sign → fullscreen sheet → draw → Adopt.
2. PASS: the actual ink appears inside the field box on the document; tapping
   a second signature field stamps the same ink in one tap; tapping an
   already-signed box reopens the sheet to redraw; initials are tracked
   separately from signatures.

### 8. Legal-context sanity (the reason for this redesign)
PASS: at no point does the signer fill a field without the surrounding
document text visible around it. Submit is only reachable from the document
view, and the success screen appears only after `submitPublicEnvelope`
succeeds.

## Known limitations (by design)
- Mid-pinch rendering is a scaled bitmap (slightly soft); it re-renders crisp
  on release.
- Rotating while drawing a signature clears the in-progress stroke.
- WebKit/Firefox e2e runs skip the synthesized-pinch test (chromium-only CDP);
  pinch on those engines is covered by this manual script.
