/**
 * The page every HTML response of the blog wears: the head (metadata, the
 * site's two fonts, the stylesheet in a <style> element), the home page's
 * header and footer, and its dark call-to-action band.
 *
 * The header and footer are web/index.html's, with each in-page link made a
 * link to the home page, plus News. EVERY LINK HERE MUST RESOLVE ON BOTH
 * PUBLIC SITES: the home page's sections (#product, #records, #faq, #contact),
 * the About and Privacy pages and the fonts are already on safehaul.io, and
 * this markup reaches it at the merge, before any promotion.
 *
 * No script: on a phone the header shows the logo, Log in and the button, as
 * the home page's does, and the article page leads back to /news.
 */

const { escapeHtml } = require('../pipeline/sanitize');
const { ORIGIN, SITE_NAME, SECTION_NAME, APP_URL, WALKTHROUGH_URL } = require('./rendering');
const { NEWS_CSS } = require('./styles');

/**
 * The header. `current` marks News: the page itself on the index (`page`), the
 * section an article belongs to on an article (`true`), nothing elsewhere.
 */
function renderHeader(current) {
    const mark = current === 'index' ? ' aria-current="page"' : current === 'article' ? ' aria-current="true"' : '';
    return `<header class="nav"><div class="wrap">
  <a class="brand" href="/" aria-label="SafeHaul home"><img src="/assets/images/logo.svg" alt="" width="30" height="26">SafeHaul</a>
  <nav class="nav-links" aria-label="Main"><a href="/#product">Product</a><a href="/#records">Security</a><a href="/#faq">FAQ</a><a href="/news"${mark}>News</a></nav>
  <div class="sp"></div>
  <a class="login" href="${APP_URL}">Log in</a>
  <a class="btn btn-primary" href="${WALKTHROUGH_URL}">Book a walkthrough</a>
</div></header>`;
}

/**
 * The dark band before the footer: on the index with the line under it, on an
 * article in its compact form.
 */
function renderCallToAction(kind) {
    if (!kind) return '';
    const line = kind === 'full'
        ? '<p>Applications, the DQ file, signed documents and previous-employment verification in one place.</p>'
        : '';
    return `<section class="news-cta${kind === 'full' ? '' : ' compact'}" aria-labelledby="cta-title"><div class="wrap">
  <div><h2 id="cta-title">See your own hiring process in SafeHaul.</h2>${line}</div>
  <a class="btn btn-light" href="${WALKTHROUGH_URL}">Book a walkthrough</a>
</div></section>`;
}

/** The footer. The year is the year the page is served. */
function renderFooter(current, now) {
    const mark = current === 'index' ? ' aria-current="page"' : '';
    return `<footer><div class="wrap">
  <a class="brand" href="/" aria-label="SafeHaul home"><img src="/assets/images/logo.svg" alt="" width="24" height="21">SafeHaul</a>
  <span>&copy; ${new Date(now).getUTCFullYear()} Safehaul Technologies LLC</span>
  <a class="ml" href="mailto:info@safehaul.io">info@safehaul.io</a>
  <nav class="lk" aria-label="Site"><a href="/about.html">About</a><a href="/privacy.html">Privacy</a><a href="/news"${mark}>News</a><a href="${APP_URL}">Log in</a></nav>
</div></footer>`;
}

/**
 * The whole page around `bodyHtml`, which goes inside <main>.
 *
 * @param {object} page
 * @param {string} page.title
 * @param {string} page.description
 * @param {string} page.canonical
 * @param {string} page.bodyHtml
 * @param {string} [page.extraHead] trusted markup for the head (built here)
 * @param {string|null} [page.ogImage] the social card's whole address
 * @param {string} [page.ogType]
 * @param {'index'|'article'|null} [page.current] which page News is
 * @param {'full'|'compact'|null} [page.cta] the call-to-action band, if any
 * @param {number} [page.now] when the page is served
 */
function renderPage({
    title, description, canonical, bodyHtml, extraHead = '', ogImage = null, ogType = 'website',
    current = null, cta = null, now = Date.now(),
}) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:type" content="${escapeHtml(ogType)}">
<meta property="og:url" content="${escapeHtml(canonical)}">
${ogImage ? `<meta property="og:image" content="${escapeHtml(ogImage)}">` : ''}
<meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
${ogImage ? `<meta name="twitter:image" content="${escapeHtml(ogImage)}">` : ''}
<link rel="alternate" type="application/atom+xml" title="${escapeHtml(SECTION_NAME)}" href="${ORIGIN}/news/feed.xml">
<meta name="theme-color" content="#FFFFFF">
<link rel="icon" type="image/svg+xml" href="/assets/images/logo.svg">
<link rel="preload" href="/assets/fonts/inter-variable-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/geist-mono-variable.woff2" as="font" type="font/woff2" crossorigin>
<style>
${NEWS_CSS}
</style>
${extraHead}
</head>
<body>
<a class="skip-link" href="#main">Skip to main content</a>
${renderHeader(current)}
<main id="main" tabindex="-1">
${bodyHtml}
</main>
${renderCallToAction(cta)}
${renderFooter(current, now)}
</body>
</html>`;
}

module.exports = {
    renderPage,
};
