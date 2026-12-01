/**
 * The public blog's HTML pages: the article, the index, the not-found page and
 * the error page, in the home page's look (`./chrome.js`, `./news.css`).
 * `../publicApi.js` states the security posture: all text escaped at render
 * time, bodies rebuilt from sanitized structured blocks, no generation metadata.
 */

const { escapeHtml, renderBlocksToHtml } = require('../pipeline/sanitize');
const { getTheme } = require('../pipeline/themes');
const {
    ORIGIN,
    SECTION_NAME,
    AUTHOR,
    articleUrl,
    isoDate,
    absoluteImageUrl,
    renderJsonLd,
} = require('./rendering');
const { renderPage } = require('./chrome');
const {
    renderMeta,
    renderFigure,
    renderCard,
    renderLead,
    linkedSources,
    renderSources,
    renderKeyPoints,
    renderInSafeHaul,
    renderReadNext,
} = require('./parts');

/** How many other articles "Read next" offers. */
const READ_NEXT_LIMIT = 3;

/**
 * One article.
 *
 * @param {object} post a published post (`store.toPublicPost`)
 * @param {{ others?: object[], now?: number }} [context] `others`, the newest
 *   published posts, of which the first three that are not this one become
 *   "Read next"; `now`, when the page is served
 */
function renderArticlePage(post, { others = [], now } = {}) {
    const description = post.seo?.metaDescription || post.excerpt;
    const theme = getTheme(post.theme);
    const sourceCount = linkedSources(post.sources).length;
    const byline = `By ${escapeHtml(AUTHOR)}${sourceCount ? ` · ${sourceCount} ${sourceCount === 1 ? 'source' : 'sources'}` : ''}`;
    const readNext = others.filter((other) => other?.slug && other.slug !== post.slug).slice(0, READ_NEXT_LIMIT);

    const body = `<article class="news-article wrap">
  <p class="news-back"><a href="/news">&larr; All articles</a></p>
  <header class="news-head">
    <h1>${escapeHtml(post.title)}</h1>
    ${renderMeta(post)}
    <p class="news-dek">${escapeHtml(post.excerpt)}</p>
    <p class="news-by">${byline}</p>
  </header>
  ${renderFigure(post.image)}
  <div class="news-layout">
    <div class="news-col">
      ${renderKeyPoints(post.keyPoints)}
      <div class="news-body">
${renderBlocksToHtml(post.contentBlocks)}
      </div>
      ${renderSources(post.sources)}
    </div>
    ${renderInSafeHaul(post)}
  </div>
</article>
${renderReadNext(readNext)}`;

    return renderPage({
        title: `${post.title} | ${SECTION_NAME}`,
        description,
        canonical: articleUrl(post.slug),
        // A crawler fetches it from elsewhere, so the whole address.
        ogImage: absoluteImageUrl(post.image?.imageUrl),
        ogType: 'article',
        extraHead: [
            `<meta property="article:published_time" content="${escapeHtml(isoDate(post))}">`,
            `<meta property="article:modified_time" content="${escapeHtml(post.modifiedAt || isoDate(post))}">`,
            `<meta property="article:section" content="${escapeHtml(theme?.name || SECTION_NAME)}">`,
            renderJsonLd(post),
        ].join('\n'),
        bodyHtml: body,
        current: 'article',
        cta: 'compact',
        now,
    });
}

/** The index's heading: the section's label over the page's one h1. */
const INDEX_HEAD = `<header class="news-index-head">
    <p class="eyebrow"><i></i>News &amp; Insights</p>
    <h1>Rules, hiring and the product, <span class="soft">for carriers who hire drivers.</span></h1>
  </header>`;

/**
 * The index: the newest article large, then the rest of the latest as cards,
 * newest first. There is no paging and no filter by theme, because no route
 * serves either; the page shows what `listPublished` returns.
 */
function renderIndexPage(posts, { now } = {}) {
    const [lead, ...rest] = posts;
    const latest = rest.length
        ? `<section class="news-latest" aria-labelledby="latest-title">
    <div class="news-latest-head"><h2 id="latest-title">Latest</h2><p class="news-meta">Newest first</p></div>
    <div class="news-grid">
${rest.map(renderCard).join('\n')}
    </div>
  </section>`
        : '';

    const body = `<div class="news-index wrap">
  ${INDEX_HEAD}
  ${lead
        ? `${renderLead(lead)}\n  ${latest}`
        : '<p class="news-empty">The first articles are on their way. Please check back shortly.</p>'}
</div>`;

    return renderPage({
        title: `${SECTION_NAME} | Trucking news, recruiting and compliance`,
        description: 'Daily trucking industry news, driver recruiting and retention guidance, and compliance explainers from the SafeHaul editorial team.',
        canonical: `${ORIGIN}/news`,
        bodyHtml: body,
        current: 'index',
        cta: 'full',
        now,
    });
}

/** A short page in the same chrome: the heading, one line and a way back. */
function renderMessage(heading, line) {
    return `<div class="news-missing wrap">
  <p class="eyebrow"><i></i>News &amp; Insights</p>
  <h1>${heading}</h1>
  <p class="news-note">${line}</p>
</div>`;
}

function renderNotFoundPage({ now } = {}) {
    return renderPage({
        title: `Article not found | ${SECTION_NAME}`,
        description: 'That article is not available.',
        canonical: `${ORIGIN}/news`,
        // A missing or deleted article must not be indexed under its old URL.
        extraHead: '<meta name="robots" content="noindex, follow">',
        bodyHtml: renderMessage('That article is not available', 'It may have been removed. <a href="/news">Browse the latest articles</a>.'),
        now,
    });
}

/** What a visitor sees when the blog cannot be read. Never the error itself. */
function renderUnavailablePage({ now } = {}) {
    return renderPage({
        title: `${SECTION_NAME} is temporarily unavailable`,
        description: 'Please try again shortly.',
        canonical: `${ORIGIN}/news`,
        extraHead: '<meta name="robots" content="noindex, follow">',
        bodyHtml: renderMessage('Temporarily unavailable', 'Please try again shortly. <a href="/news">Reload the latest articles</a>.'),
        now,
    });
}

module.exports = {
    READ_NEXT_LIMIT,
    renderArticlePage,
    renderIndexPage,
    renderNotFoundPage,
    renderUnavailablePage,
};
