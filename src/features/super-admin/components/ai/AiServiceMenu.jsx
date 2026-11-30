import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, MoreHorizontal } from '@design-system/icons';
import { Button, IconButton } from '@/design-system/components';

/** The gap between the trigger and the menu, and the menu and the screen's edge. */
const GAP = 4;

/** Where the menu goes: under its trigger, its end at the trigger's end; above it when there is no room below. */
function placeUnder(trigger, menu) {
    const box = trigger.getBoundingClientRect();
    const height = menu?.offsetHeight || 0;
    const viewport = document.documentElement.clientHeight || window.innerHeight;
    const below = box.bottom + GAP;
    const top = below + height > viewport - GAP && box.top - GAP - height >= GAP ? box.top - GAP - height : below;
    const right = Math.max(GAP, (document.documentElement.clientWidth || window.innerWidth) - box.right);
    return { top, right };
}

/** Sets a node on the caller's ref (a function or an object) and on this one. */
function sharedRef(own, added) {
    return (node) => {
        added.current = node;
        if (typeof own === 'function') own(node);
        else if (own) own.current = node;
    };
}

/**
 * A service row's "More" menu on AI Integrations → Services: Settings, for a
 * service with settings, and Delete key.
 *
 * TEMPORARY EXCEPTION (roadmap §5, "Menu / overflow menu"): the design system
 * has no menu, and the row has no room for two more buttons beside Test and
 * Replace key. This is the WAI-ARIA menu button, made of approved parts: the
 * trigger is an `IconButton` (on a phone a `Button` with its word, which shares
 * a card's width), each item a ghost `Button` carrying `role="menuitem"` (the
 * role passes through), on a surface drawn from `--ds-*` roles. Retire it when
 * the design system owns a menu.
 *
 * Keyboard: Enter, Space or ArrowDown opens it on its first item, ArrowUp on its
 * last; ArrowDown, ArrowUp, Home and End move between items; Escape closes it
 * and returns to the trigger; Tab closes it and moves on from the trigger. A
 * press outside closes it. Choosing an item returns focus to the trigger before
 * the item acts, so a dialog the item opens gives focus back to the trigger.
 *
 * The menu is drawn on `document.body`, fixed beside its trigger on the
 * dropdown layer, so the table's scrolling region cannot clip it, and it
 * follows its trigger when the page scrolls.
 *
 * @param {object} props
 * @param {string} props.label the trigger's and the menu's name ("More actions for Groq")
 * @param {Array<{ id: string, label: string, icon?: object, danger?: boolean, onSelect: () => void }>} props.items
 *   `danger` draws the item's glyph in the danger colour
 * @param {'sm'|'md'} props.size the control step: `md` (44px) on a phone
 * @param {boolean} [props.withWord] the trigger shows "More" beside its glyph
 */
export const AiServiceMenu = /* @__PURE__ */ React.forwardRef(function AiServiceMenu({
    label, items, size, withWord = false,
}, ref) {
    const menuId = useId();
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState(null);
    const trigger = useRef(null);
    const menu = useRef(null);
    const itemNodes = useRef([]);
    const startAt = useRef(0);

    const focusItem = useCallback((index) => {
        const nodes = itemNodes.current.filter(Boolean);
        if (nodes.length === 0) return;
        nodes[(index + nodes.length) % nodes.length].focus({ preventScroll: true });
    }, []);

    const openAt = (index) => {
        startAt.current = index;
        setPosition(trigger.current ? placeUnder(trigger.current, null) : null);
        setOpen(true);
    };

    const close = useCallback((returnFocus) => {
        setOpen(false);
        if (returnFocus) trigger.current?.focus();
    }, []);

    // Placed again once its height is known, then focus goes to the item asked for.
    useLayoutEffect(() => {
        if (!open) return;
        if (trigger.current) setPosition(placeUnder(trigger.current, menu.current));
        focusItem(startAt.current);
    }, [open, focusItem]);

    // While open: a press outside closes it; scrolling or resizing moves it with its trigger.
    useEffect(() => {
        if (!open) return undefined;
        const onPointerDown = (event) => {
            if (menu.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
            close(false);
        };
        const follow = () => {
            if (trigger.current) setPosition(placeUnder(trigger.current, menu.current));
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('touchstart', onPointerDown);
        window.addEventListener('scroll', follow, true);
        window.addEventListener('resize', follow);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('touchstart', onPointerDown);
            window.removeEventListener('scroll', follow, true);
            window.removeEventListener('resize', follow);
        };
    }, [open, close]);

    const onTriggerKeyDown = (event) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            openAt(0);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            openAt(items.length - 1);
        }
    };

    const onMenuKeyDown = (event) => {
        const nodes = itemNodes.current.filter(Boolean);
        const index = nodes.indexOf(document.activeElement);
        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                focusItem(index + 1);
                break;
            case 'ArrowUp':
                event.preventDefault();
                focusItem(index - 1);
                break;
            case 'Home':
                event.preventDefault();
                focusItem(0);
                break;
            case 'End':
                event.preventDefault();
                focusItem(nodes.length - 1);
                break;
            case 'Escape':
                event.preventDefault();
                event.stopPropagation();
                close(true);
                break;
            case 'Tab':
                // Back on the trigger before the browser moves on, so Tab and
                // Shift+Tab continue from where the menu was opened.
                close(true);
                break;
            default:
                break;
        }
    };

    const choose = (item) => {
        close(true);
        item.onSelect();
    };

    const triggerProps = {
        ref: sharedRef(ref, trigger),
        size,
        variant: withWord ? 'secondary' : 'ghost',
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? menuId : undefined,
        onClick: () => (open ? close(true) : openAt(0)),
        onKeyDown: onTriggerKeyDown,
    };

    return (
        <>
            {withWord ? (
                <Button {...triggerProps} aria-label={label}>
                    <Icon icon={MoreHorizontal} /> More
                </Button>
            ) : (
                <IconButton {...triggerProps} label={label}>
                    <Icon icon={MoreHorizontal} />
                </IconButton>
            )}
            {open && createPortal(
                <div
                    ref={menu}
                    id={menuId}
                    role="menu"
                    aria-label={label}
                    className="fixed z-ds-dropdown flex min-w-48 flex-col rounded-ds-lg border border-ds-border-subtle bg-ds-surface p-ds-1 shadow-ds-lg"
                    style={position ? { top: `${position.top}px`, right: `${position.right}px` } : { visibility: 'hidden' }}
                    onKeyDown={onMenuKeyDown}
                >
                    {items.map((item, index) => (
                        <Button
                            key={item.id}
                            ref={(node) => { itemNodes.current[index] = node; }}
                            role="menuitem"
                            tabIndex={-1}
                            variant="ghost"
                            size={size}
                            fullWidth
                            justify="start"
                            onClick={() => choose(item)}
                        >
                            {/* A destructive item is marked by its glyph, the one
                                look of a row delete, and by its words. */}
                            {item.icon && (
                                <Icon icon={item.icon} className={item.danger ? 'text-ds-status-danger-fg' : undefined} />
                            )}
                            {item.label}
                        </Button>
                    ))}
                </div>,
                document.body,
            )}
        </>
    );
});

export default AiServiceMenu;
