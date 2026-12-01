/**
 * The pieces the News pages are built from: an article's picture and its
 * credit, the line of theme, date and reading time, the lead article and the
 * cards of the index, and the boxes of an article page (key points, sources,
 * In SafeHaul, read next). `./pages.js` assembles them; `../publicApi.js`
 * states the security posture they serve under: every value is escaped here,
 * and no generation metadata, photo-check verdict or internal id is read.
 */

const { escapeHtml, safeUrl } = require('../pipeline/sanitize');
const { getTheme } = require('../pipeline/themes');
const { formatUsDate } = require('../../shared/usDate');
const { availableFeatures, STATUS } = require('../../ai/knowledge/safehaulCapabilities');
const {
    WALKTHROUGH_URL,
    PRODUCT_LINE,
    formatDisplayDate,
    isoDate,
    readingMinutes,
    safeImageSrc,
} = require('./rendering');

/**
 * The theme as a page labels it. The stored theme names are long
 * ("Industry news and regulation"), so the pages use these; JSON-LD, the
 * `article:section` tag and the JSON cards keep the stored name.
 */
const THEME_LABELS = Object.freeze({
    'industry-news': 'Industry news',
    'recruitment': 'Recruiting',
    'safehaul-education': 'Product guide',
});

function themeLabel(themeId) {
    return THEME_LABELS[themeId] || getTheme(themeId)?.name || 'News';
}

const articlePath = (post) => `/news/${escapeHtml(post.slug)}`;

/**
 * "INDUSTRY NEWS · NOV 29, 2026 · 4 MIN READ", the theme in the darker ink.
 *
 * @param {object} post
 * @param {{ minutes?: boolean, tag?: 'p'|'span' }} [options] whether to give
 *   the reading time, and the element (a `span` inside a link)
 */
function renderMeta(post, { minutes = true, tag = 'p' } = {}) {
    // Each part keeps its words together, so a narrow line breaks between parts.
    const keep = (text) => escapeHtml(text).replace(/ /g, '&nbsp;');
    const time = `<time datetime="${escapeHtml(isoDate(post))}">${keep(formatDisplayDate(post.publicationDate))}</time>`;
    const reading = minutes ? `<span class="news-minutes"> · ${keep(`${readingMinutes(post)} min read`)}</span>` : '';
    return `<${tag} class="news-meta"><span class="news-theme">${keep(themeLabel(post.theme))}</span> · ${time}${reading}</${tag}>`;
}

function creditLink(url, label) {
    return `<a href="${escapeHtml(url)}" rel="nofollow noopener" target="_blank">${escapeHtml(label)}</a>`;
}

/**
 * The credit line. A photo chosen from Pexels or Unsplash carries the links
 * their guidelines ask for — "Photo by {photographer} on {library}", linking
 * the photo's page, the photographer and the library (Unsplash's with its
 * referral parameters, already on the stored addresses) — then the licence.
 * Any other record, older ones and SafeHaul's own drawings included, keeps its
 * stored attribution text.
 */
function renderCredit(image) {
    const licenceUrl = safeUrl(image.licenceUrl);
    const licence = licenceUrl ? ` · ${creditLink(licenceUrl, image.licenceName || 'Licence')}` : '';
    const photoPage = safeUrl(image.sourceUrl);
    const library = safeUrl(image.providerUrl);
    if (image.providerName && photoPage && library && image.creator) {
        const creatorPage = safeUrl(image.creatorUrl);
        const creator = creatorPage ? creditLink(creatorPage, image.creator) : escapeHtml(image.creator);
        return `<figcaption class="news-credit">${creditLink(photoPage, 'Photo')} by ${creator} on ${
            creditLink(library, image.providerName)}${licence}</figcaption>`;
    }
    return image.attributionText
        ? `<figcaption class="news-credit">${escapeHtml(image.attributionText)}${licence}</figcaption>`
        : '';
}

const isDimension = (value) => Number.isInteger(value) && value > 0 && value <= 10000;

/**
 * The `width` and `height` an `<img>` declares: the record's own when it has
 * them (a product cover is 1600×1000), else 1200×630, the illustration's.
 */
function imageSize(image) {
    return isDimension(image?.width) && isDimension(image?.height) ? [image.width, image.height] : [1200, 630];
}

/**
 * The picture in its 16:10 box. A photo is cropped to fill the box; SafeHaul's
 * own drawings (a product cover, which is 16:10 already, and the 1200×630
 * illustration) are shown whole, so the illustration's frame is never cut.
 *
 * @param {object} image the stored image record
 * @param {{ alt: string, lead?: boolean }} options `alt` is the text to give
 *   the image; `lead` loads it at once, as the first thing a visitor sees,
 *   where every other picture waits until it is scrolled near
 * @returns {string} the box, or '' when the record has no usable address
 */
function renderMedia(image, { alt, lead = false }) {
    const src = safeImageSrc(image?.imageUrl);
    if (!src) return '';
    const [width, height] = imageSize(image);
    const drawn = image.provider === 'safehaul-local' ? ' is-drawn' : '';
    const loading = lead ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
    return `<div class="news-media${drawn}"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${width}" height="${height}" ${loading} decoding="async"></div>`;
}

/**
 * The article's picture with its required attribution, the page's first image.
 *
 * Attribution is rendered whenever the provider requires it *or* whenever we
 * have it, because crediting a photographer who did not demand it costs
 * nothing and omitting one who did is a licence breach.
 */
function renderFigure(image) {
    const media = renderMedia(image, { alt: image?.altText || '', lead: true });
    return media ? `<figure class="news-figure">${media}${renderCredit(image)}</figure>` : '';
}

/**
 * One article on the index. The title's link covers the card, so the card is
 * one tab stop and one large target; the picture is the title's illustration
 * there, so it is given no alt text of its own. The title comes first for a
 * screen reader, and the stylesheet puts the picture and the meta line above
 * it on screen.
 */
function renderCard(post) {
    const media = renderMedia(post.image, { alt: '' });
    return `<article class="news-card${media ? '' : ' no-media'}">
  ${media}
  <h3><a href="${articlePath(post)}">${escapeHtml(post.title)}</a></h3>
  ${renderMeta(post)}
  <p class="news-excerpt">${escapeHtml(post.excerpt)}</p>
</article>`;
}

/** The newest article, large, with its picture loaded first. */
function renderLead(post) {
    const media = renderMedia(post.image, { alt: '', lead: true });
    return `<article class="news-lead${media ? '' : ' no-media'}" aria-labelledby="lead-title">
  ${media}
  <div class="news-text">
    <h2 id="lead-title"><a href="${articlePath(post)}">${escapeHtml(post.title)}</a></h2>
    ${renderMeta(post)}
    <p class="news-excerpt">${escapeHtml(post.excerpt)}</p>
    <span class="news-more" aria-hidden="true">Read the article &rarr;</span>
  </div>
</article>`;
}

/** The sources a page can link: those with a usable address. */
function linkedSources(sources) {
    return (Array.isArray(sources) ? sources : []).filter((source) => safeUrl(source?.url));
}

/**
 * The article's end: its sources as a numbered list, then the statement that it
 * is general information, not legal advice. An article about SafeHaul has no
 * sources (it is written from the capability package), and keeps the statement.
 */
function renderSources(sources) {
    const items = linkedSources(sources).map((source) => {
        // The UTC day the source carries, month first (`MM/DD/YYYY`).
        const day = source.publishedAt ? `, ${escapeHtml(formatUsDate(String(source.publishedAt).slice(0, 10)))}` : '';
        return `<li>${creditLink(safeUrl(source.url), source.title)} · ${escapeHtml(source.publisher)}${day}</li>`;
    }).join('');
    const list = items ? `<h2 class="label" id="sources-title">Sources</h2><ol>${items}</ol>` : '';
    return `<footer class="news-end">${list}
    <p class="news-legal">General information, not legal advice.</p>
  </footer>`;
}

/**
 * The "Key points" box, only for an article that stores them: a non-empty list
 * of strings in `keyPoints`. Anything else in the list is left out, and a list
 * with nothing left draws no box.
 */
function renderKeyPoints(keyPoints) {
    const points = (Array.isArray(keyPoints) ? keyPoints : [])
        .filter((point) => typeof point === 'string')
        .map((point) => point.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
    if (points.length === 0) return '';
    return `<section class="news-points" aria-labelledby="points-title">
      <h2 class="label" id="points-title">Key points</h2>
      <ul>${points.map((point) => `<li>${escapeHtml(point)}</li>`).join('')}</ul>
    </section>`;
}

/**
 * What the "In SafeHaul" box says about an article's capability: its first
 * approved claim, with its first limitation when it is only partly built, as
 * the public site describes such a feature. An article about SafeHaul with no
 * single capability that is built today (`overview`, an older one with none
 * recorded, one whose capability was withdrawn) gets the product in one line,
 * never another capability's words.
 */
function inSafeHaulCopy(featureId) {
    const feature = availableFeatures().find((each) => each.id === featureId);
    if (!feature) return PRODUCT_LINE;
    const limitation = feature.status === STATUS.PARTIAL ? feature.limitations[0] : null;
    return [feature.approvedClaims[0], limitation].filter(Boolean).join(' ');
}

/** The "In SafeHaul" box: only on an article about SafeHaul. */
function renderInSafeHaul(post) {
    if (post.theme !== 'safehaul-education') return '';
    return `<aside class="news-aside" aria-labelledby="insafehaul-title">
      <div class="news-box">
        <h2 class="label" id="insafehaul-title">In SafeHaul</h2>
        <p>${escapeHtml(inSafeHaulCopy(post.featureId))}</p>
        <a class="btn btn-primary" href="${WALKTHROUGH_URL}">Book a walkthrough</a>
      </div>
    </aside>`;
}

/** "Read next": the newest other articles, title first for a screen reader. */
function renderReadNext(posts) {
    if (!posts.length) return '';
    return `<div class="wrap"><section class="news-next" aria-labelledby="next-title">
  <h2 id="next-title">Read next</h2>
  <ul>${posts.map((post) => `<li><a href="${articlePath(post)}"><span class="news-next-title">${
        escapeHtml(post.title)}</span>${renderMeta(post, { minutes: false, tag: 'span' })}</a></li>`).join('')}</ul>
</section></div>`;
}

module.exports = {
    THEME_LABELS,
    themeLabel,
    renderMeta,
    renderCredit,
    imageSize,
    renderMedia,
    renderFigure,
    renderCard,
    renderLead,
    linkedSources,
    renderSources,
    renderKeyPoints,
    inSafeHaulCopy,
    renderInSafeHaul,
    renderReadNext,
};
