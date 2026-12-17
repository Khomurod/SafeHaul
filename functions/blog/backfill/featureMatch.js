/**
 * Which capability an older SafeHaul article explains, which chooses its drawn
 * cover and becomes its `featureId`.
 *
 * Older articles do not record it, their generated titles need not name it,
 * and the date rotation that chose it cannot be replayed: the capability list
 * has changed since they were written. So, in order:
 *
 *  1. A capability named word for word in the title, when exactly one is.
 *  2. Else, when the title names none, one named in the summary, when exactly
 *     one is.
 *  3. Else an AI reads the title, summary, opening and section headings and
 *     answers with one of the capability ids, or `overview` for an article about
 *     SafeHaul in general (`ai/tasks/articleCoverChoice.js`). Its schema allows
 *     no other answer.
 *
 * A name is matched as words, ignoring case and punctuation ("CDL Photo
 * Auto-Fill" names "CDL photo auto-fill"). A title naming two capabilities is
 * left to the AI rather than decided by which comes first.
 */

const knowledgePackage = require('../../ai/knowledge/safehaulCapabilities');
const { chooseCoverFeature } = require('../../ai/tasks/articleCoverChoice');
const { keyFactsFor } = require('../media/pickImage');

/** Text as lower-case words between single spaces, padded so a match is whole words. */
function words(text) {
    const plain = String(text || '')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    return ` ${plain} `;
}

/** The capabilities a text names; a name inside another named one is not counted again. */
function namedIn(text, features) {
    const haystack = words(text);
    const named = features.filter((feature) => words(feature.name).trim() && haystack.includes(words(feature.name)));
    return named.filter((feature) => !named.some((other) => other !== feature
        && words(other.name).includes(words(feature.name))));
}

/**
 * The article's capability.
 *
 * @param {object} post the stored article: `title`, `excerpt`, `contentBlocks`
 * @param {object} [aiDeps] the AI router's injection seam
 * @returns {Promise<{ featureId: string, match: 'title'|'summary'|'ai', transactionId: string|null }>}
 *   an AI request that fails throws, as the router's error
 */
async function inferFeature(post, aiDeps = {}) {
    const features = knowledgePackage.availableFeatures();

    const inTitle = namedIn(post?.title, features);
    if (inTitle.length === 1) return { featureId: inTitle[0].id, match: 'title', transactionId: null };
    if (inTitle.length === 0) {
        const inSummary = namedIn(post?.excerpt, features);
        if (inSummary.length === 1) return { featureId: inSummary[0].id, match: 'summary', transactionId: null };
    }

    const blocks = Array.isArray(post?.contentBlocks) ? post.contentBlocks : [];
    const answer = await chooseCoverFeature({
        article: {
            title: post?.title,
            excerpt: post?.excerpt,
            opening: keyFactsFor({ blocks })[0] || '',
            headings: blocks.filter((block) => block?.type === 'heading' && block.text).map((block) => block.text),
        },
        features: features.map(({ id, name, description }) => ({ id, name, description })),
    }, aiDeps);
    return { featureId: answer.featureId, match: 'ai', transactionId: answer.transactionId || null };
}

module.exports = {
    inferFeature,
    namedIn,
};
