import React from 'react';
import { useHref, useLinkClickHandler, useLocation } from 'react-router-dom';
import { Link } from '@/design-system/components';
import { superAdminPathFor } from '../config/views';

/**
 * A link to another panel screen: a real `href` (open in a new tab, copy the
 * address), and an ordinary click opens the screen in place, as the rail does.
 * The query string goes with it, which is how the browser tests sign in.
 */
export function ScreenLink({ view, children }) {
    const { search } = useLocation();
    const to = { pathname: superAdminPathFor(view), search };
    const href = useHref(to);
    const handleClick = useLinkClickHandler(to);
    return <Link href={href} onClick={handleClick}>{children}</Link>;
}

export default ScreenLink;
