/**
 * The public blog's rendering vocabulary: the site constants, the URL, date
 * and reading-time helpers, the BlogPosting JSON-LD, and the card shape the
 * landing page consumes. Extracted verbatim from `publicApi.js`, whose header
 * states the security posture everything here serves under.
 */

const { safeUrl, wordCount } = require('../pipeline/sanitize');
const { getTheme } = require('../pipeline/themes');
const { PUBLIC_ORIGIN: ORIGIN } = require('../pipeline/seo');

const SITE_NAME = 'SafeHaul';
const SECTION_NAME = 'SafeHaul News & Insights';
const AUTHOR = 'SafeHaul Editorial Team';

/** Where the pages' "Log in" goes. */
const APP_URL = 'https://app.safehaul.io';
/** Where "Book a walkthrough" goes: the home page's contact form, as on the home page. */
const WALKTHROUGH_URL = '/#contact';
/** The product in one line, as the home page's opening says it. */
const PRODUCT_LINE = 'Applications, the DQ file, signed documents and previous-employment verification in one place.';

/** Cards on the landing page and in the index. */
const LATEST_LIMIT = 3;
const INDEX_LIMIT = 30;

/**
 * Public caching. Short enough that a deletion disappears quickly, long enough
 * to absorb crawler traffic. `s-maxage` targets the CDN; `stale-while-revalidate`
 * keeps the page fast while it refreshes behind the request.
 */
const CACHE_CONTROL = 'public, max-age=300, s-maxage=600, stale-while-revalidate=60';
const NO_STORE = 'no-store';

/**
 * A product cover (`../media/productCovers.js`) changes only when it is
 * redrawn, so it is kept far longer than a page: a day in browsers, a week at
 * the CDN.
 */
const COVER_CACHE_CONTROL = 'public, max-age=86400, s-maxage=604800';

function articleUrl(slug) {
    return `${ORIGIN}/news/${slug}`;
}

/** "Nov 29, 2026": the date as the pages show it. */
function formatDisplayDate(publicationDate) {
    // Parsed as UTC noon so the displayed date matches `publicationDate`
    // regardless of the renderer's own timezone.
    const parsed = new Date(`${publicationDate}T12:00:00Z`);
    return Number.isNaN(parsed.getTime())
        ? String(publicationDate ?? '')
        : parsed.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** ISO 8601 timestamp for metadata. */
function isoDate(post) {
    return post.publishedAt || `${post.publicationDate}T12:00:00.000Z`;
}

/**
 * Reading time, in whole minutes, from the article's own blocks.
 *
 * Derived at render time rather than stored, so it can never disagree with the
 * body a reader is looking at. 220 words per minute is the usual estimate for
 * prose read on a screen; a floor of one minute keeps a short explainer from
 * claiming "0 min read".
 */
function readingMinutes(post) {
    return Math.max(1, Math.round(wordCount(post.contentBlocks) / 220));
}

/**
 * A usable image `src`, or null.
 *
 * `safeUrl` builds a `URL` with no base, so it rejects every root-relative path —
 * including `/assets/images/news-fallback.svg`, which is what
 * `functions/blog/media/imageProviders.js` stores as FALLBACK_IMAGE. `renderCard`
 * therefore dropped the illustration from every post that fell back, leaving the
 * index a ragged mix of entries with and without a figure. `renderFigure` papered
 * over the same problem by falling back to the raw stored value, which would
 * happily emit a `javascript:` src.
 *
 * One helper for both: an absolute http(s) URL, or one of our own root-relative
 * asset paths. The `(?!\/)` matters — without it `//evil.example/x` is a
 * protocol-relative URL that passes as a path.
 */
function safeImageSrc(value) {
    const absolute = safeUrl(value);
    if (absolute) return absolute;
    const raw = typeof value === 'string' ? value.trim() : '';
    return /^\/(?!\/)[A-Za-z0-9._~\-/]*$/.test(raw) ? raw : null;
}

/**
 * An image address a crawler can fetch from anywhere: `safeImageSrc`'s, with a
 * root-relative path (the illustration, a product cover) made absolute on the
 * public origin. Open Graph, the Twitter card and JSON-LD need the whole
 * address; the page's own `<img>` and the JSON cards keep the path.
 */
function absoluteImageUrl(value) {
    const src = safeImageSrc(value);
    return src && src.startsWith('/') ? `${ORIGIN}${src}` : src;
}

/** BlogPosting JSON-LD. Built from a plain object and serialized, so no injection. */
function renderJsonLd(post) {
    const image = absoluteImageUrl(post.image?.imageUrl);
    const data = {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: post.title,
        description: post.seo?.metaDescription || post.excerpt,
        image: image ? [image] : undefined,
        datePublished: isoDate(post),
        dateModified: post.modifiedAt || isoDate(post),
        author: { '@type': 'Organization', name: AUTHOR, url: ORIGIN },
        publisher: {
            '@type': 'Organization',
            name: SITE_NAME,
            url: ORIGIN,
            logo: { '@type': 'ImageObject', url: `${ORIGIN}/assets/images/logo.svg` },
        },
        mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl(post.slug) },
        articleSection: getTheme(post.theme)?.name || SECTION_NAME,
        isAccessibleForFree: true,
    };

    // `<` cannot appear in a JSON string here, but escaping it is the standard
    // defence against a `</script>` sequence closing the block early.
    return `<script type="application/ld+json">${
        JSON.stringify(data).replace(/</g, '\\u003c')
    }</script>`;
}

/** The shape the landing page's card strip consumes. Never internal metadata. */
function toCard(post) {
    return {
        title: post.title,
        slug: post.slug,
        url: `/news/${post.slug}`,
        excerpt: post.excerpt,
        publicationDate: post.publicationDate,
        publishedAt: post.publishedAt,
        theme: post.theme,
        themeName: getTheme(post.theme)?.name || null,
        image: post.image
            ? {
                url: post.image.imageUrl,
                altText: post.image.altText,
                attributionText: post.image.attributionText,
                licenceName: post.image.licenceName,
                licenceUrl: post.image.licenceUrl,
                sourceUrl: post.image.sourceUrl,
                // The credit's links, where the record has them (newer photos).
                creator: post.image.creator || null,
                creatorUrl: post.image.creatorUrl || null,
                providerName: post.image.providerName || null,
                providerUrl: post.image.providerUrl || null,
            }
            : null,
    };
}

module.exports = {
    ORIGIN,
    SITE_NAME,
    SECTION_NAME,
    AUTHOR,
    APP_URL,
    WALKTHROUGH_URL,
    PRODUCT_LINE,
    LATEST_LIMIT,
    INDEX_LIMIT,
    CACHE_CONTROL,
    NO_STORE,
    COVER_CACHE_CONTROL,
    articleUrl,
    formatDisplayDate,
    isoDate,
    readingMinutes,
    safeImageSrc,
    absoluteImageUrl,
    renderJsonLd,
    toCard,
};
