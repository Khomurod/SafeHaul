/**
 * The News pages' stylesheet, as the text of the <style> element every page
 * the blog function serves carries (`./chrome.js`).
 *
 * In the page rather than in a file the page links, because the HTML is
 * rendered here and deploys with the functions at the merge, on both public
 * sites at once, while `web/` reaches safehaul.io only when a release is
 * promoted. A stylesheet in `web/` (as `news-*.css` were) would meet new markup
 * with old rules on safehaul.io until then; one served from a second route of
 * this function would still, for the minutes a cached page outlives a deploy,
 * name a stylesheet that is no longer there. In the page, markup and rules are
 * one response and cannot disagree on either site. The cost is the sheet's
 * bytes on every page instead of once per visitor: a few kilobytes compressed.
 *
 * The file name is written out whole: the incremental functions deploy
 * redeploys the code that names a changed file in a string
 * (`scripts/deploy-functions-resolve.mjs`), so an edit to the stylesheet ships
 * with `serveBlogPublic`.
 */

const fs = require('fs');
const path = require('path');

const STYLESHEET = 'news.css';

/**
 * The stylesheet without its comments, which are for whoever edits it, and
 * without blank lines. Nothing else is rewritten, so what the browser reads is
 * what the file says.
 *
 * @param {string} css
 * @returns {string}
 */
function compactCss(css) {
    return css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((line) => line.trimEnd())
        .filter((line) => line.trim() !== '')
        .join('\n');
}

/**
 * Read once per instance, when the module loads: every page needs it. It must
 * hold no `<`, which could end the element early; the sheet is ours, so a test
 * holds that (`blogPublicPages.test.js`), not a visitor's request.
 */
const NEWS_CSS = compactCss(fs.readFileSync(path.join(__dirname, STYLESHEET), 'utf8'));

module.exports = {
    STYLESHEET,
    NEWS_CSS,
    compactCss,
};
