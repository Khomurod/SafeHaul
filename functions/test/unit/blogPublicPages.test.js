/**
 * Blog: the News pages as visitors get them — the index, an article, the 404
 * and the error page — in the home page's look.
 *
 * What is held here: each page's structure (one h1, headings in order, a skip
 * link, the home page's header and footer, the call to action); escaping;
 * that nothing internal reaches a page; the "Key points" box only with stored
 * key points; the "In SafeHaul" box only on an article about SafeHaul, in the
 * capability package's own words; each kind of picture and credit; "Read
 * next"; and the stylesheet, which travels inside every page rather than from
 * a route or from `web/`. `blogPipeline.rendering.test.js` holds the metadata,
 * feed, sitemap and JSON cards; `blogPipeline.covers.test.js` the covers.
 *
 * The mocks and fixtures live in `./blogPipeline.support`; the `jest.mock`
 * calls stay here because Jest hoists them per file. No `*Once` value is
 * queued: a spy is made with a lasting value and restored after its test.
 */

jest.mock('firebase-functions/v2/https', () => require('./blogPipeline.support').httpsMock());
jest.mock('firebase-functions/v2/scheduler', () => require('./blogPipeline.support').schedulerMock());
jest.mock('../../firebaseAdmin', () => require('./blogPipeline.support').firebaseAdminMock());
jest.mock('../../shared/rateLimiter', () => require('./blogPipeline.support').rateLimiterMock());
jest.mock('../../ai/tasks/articleGeneration', () => require('./blogPipeline.support').articleGenerationMock());
jest.mock('../../blog/media/credentials', () => require('./blogPipeline.support').mediaCredentialsMock());

const fs = require('fs');
const path = require('path');
const store = require('../../blog/store');
const publicApi = require('../../blog/publicApi');
const { NEWS_CSS, STYLESHEET, compactCss } = require('../../blog/publicApi/styles');
const { PRODUCT_COVERS } = require('../../blog/media/productCovers');
const { FALLBACK_IMAGE } = require('../../blog/media/imageProviders');
const knowledge = require('../../ai/knowledge/safehaulCapabilities');
const { mockPosts, resetBlogState } = require('./blogPipeline.support');

const WEB = path.join(__dirname, '../../../web');
const STYLES_SOURCE = fs.readFileSync(path.join(__dirname, '../../blog/publicApi/styles.js'), 'utf8');

const PHOTO = {
    provider: 'pexels',
    photoId: '1',
    imageUrl: 'https://images.pexels.com/photos/1/truck.jpg?h=650&w=940',
    sourceUrl: 'https://www.pexels.com/photo/1/',
    creator: 'Jane Photographer',
    creatorUrl: 'https://www.pexels.com/@jane',
    providerName: 'Pexels',
    providerUrl: 'https://www.pexels.com',
    licenceName: 'Pexels License',
    licenceUrl: 'https://www.pexels.com/license/',
    attributionText: 'Photo by Jane Photographer on Pexels',
    altText: 'A semi truck on a highway',
};

const NEWS = {
    title: 'FMCSA renews the school bus CDL testing exemption',
    slug: 'fmcsa-renews-the-school-bus-cdl-testing-exemption',
    excerpt: 'States may keep letting a third party give the skills test to school bus drivers, and what carriers outside school transport should check.',
    theme: 'industry-news',
    status: 'published',
    publicationDate: '2026-11-29',
    contentBlocks: [
        { type: 'paragraph', text: 'The agency renewed the exemption for two more years.' },
        { type: 'heading', level: 2, text: 'What changed' },
        { type: 'paragraph', text: 'States may keep using third-party testers.' },
        { type: 'heading', level: 3, text: 'Who it covers' },
        { type: 'list', items: ['School bus drivers', 'Certified testers'] },
    ],
    image: PHOTO,
    sources: [
        { title: 'Application for exemption renewal', publisher: 'Federal Register', url: 'https://www.federalregister.gov/documents/2026/11/27/x', publishedAt: '2026-11-27' },
        { title: 'Renewal granted', publisher: 'Transport Topics', url: 'https://www.ttnews.com/articles/y', publishedAt: '2026-11-28' },
        { title: 'Not linkable', publisher: 'Nowhere', url: 'javascript:alert(1)', publishedAt: '2026-11-28' },
    ],
    seo: { metaDescription: 'FMCSA renewed the school bus CDL skills-test exemption for two years.' },
};

const GUIDE = {
    title: 'Which DQ documents expire in the next 30 days',
    slug: 'which-dq-documents-expire-in-the-next-30-days',
    excerpt: 'What the DQ file shows, and what stays with your safety team.',
    theme: 'safehaul-education',
    featureId: 'document-management',
    status: 'published',
    publicationDate: '2026-11-28',
    contentBlocks: [{ type: 'heading', level: 2, text: 'What the DQ file shows' }, { type: 'paragraph', text: 'Each DQ file lists what it holds.' }],
    image: PRODUCT_COVERS['document-management'],
    sources: [],
};

const RECRUITING = {
    title: 'Driver referral programs that keep paying off',
    slug: 'driver-referral-programs-that-keep-paying-off',
    excerpt: 'What makes a referral bonus worth a driver\'s time.',
    theme: 'recruitment',
    status: 'published',
    publicationDate: '2026-11-20',
    contentBlocks: [{ type: 'paragraph', text: 'Referrals work when they are simple.' }],
    image: FALLBACK_IMAGE,
    sources: [{ title: 'Survey', publisher: 'CCJ', url: 'https://www.ccjdigital.com/x', publishedAt: '2026-11-10' }],
};

function fakeRes() {
    return {
        headers: {},
        statusCode: null,
        body: null,
        set(key, value) { this.headers[key] = value; return this; },
        status(code) { this.statusCode = code; return this; },
        send(body) { this.body = body; return this; },
        json(body) { this.body = body; return this; },
    };
}

/**
 * One request. `html` is the page without the text of its <style> element,
 * which names every class the page might use: what the markup holds is
 * asserted on `html`, the stylesheet on `body`.
 */
const request = async (urlPath, method = 'GET') => {
    const res = fakeRes();
    await publicApi.__test.handlePublicBlogRequest({ method, path: urlPath, query: {} }, res);
    res.html = typeof res.body === 'string' ? res.body.replace(/<style>[\s\S]*?<\/style>/, '<style></style>') : res.body;
    return res;
};

const put = (...posts) => posts.forEach((post) => mockPosts.set(`${post.publicationDate}_${post.theme}`, post));

/** What a visitor reads: markup, the stylesheet and JSON-LD stripped. */
const visibleText = (html) => html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;/g, '\'')
    .replace(/\s+/g, ' ');

const headingLevels = (html) => [...html.matchAll(/<h([1-6])[\s>]/g)].map(([, level]) => Number(level));
const section = (html, start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));

let spies = [];
beforeEach(() => {
    resetBlogState();
    spies = [];
});
afterEach(() => spies.forEach((spy) => spy.mockRestore()));

describe('every page wears the home page\'s chrome', () => {
    const PAGES = [
        ['the index', '/news', 200],
        ['an article', `/news/${NEWS.slug}`, 200],
        ['the 404 page', '/news/no-such-article', 404],
    ];

    it.each(PAGES)('%s: one h1, headings in order, a skip link to main, the header and the footer', async (_name, urlPath, status) => {
        put(NEWS, GUIDE, RECRUITING);
        const res = await request(urlPath);

        expect(res.statusCode).toBe(status);
        expect(res.headers['Content-Type']).toBe('text/html; charset=utf-8');
        expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
        const levels = headingLevels(res.html);
        expect(levels.filter((level) => level === 1)).toHaveLength(1);
        expect(levels[0]).toBe(1);
        levels.forEach((level, i) => {
            if (i > 0) expect(level).toBeLessThanOrEqual(levels[i - 1] + 1);
        });
        expect(res.html).toContain('<a class="skip-link" href="#main">Skip to main content</a>');
        expect(res.html).toContain('<main id="main" tabindex="-1">');
        // The home page's header: its sections, News, Log in and the button.
        expect(res.html).toMatch(/<nav class="nav-links" aria-label="Main"><a href="\/#product">Product<\/a><a href="\/#records">Security<\/a><a href="\/#faq">FAQ<\/a><a href="\/news"[^>]*>News<\/a><\/nav>/);
        expect(res.html).toContain('<a class="login" href="https://app.safehaul.io">Log in</a>');
        expect(res.html).toContain('<a class="btn btn-primary" href="/#contact">Book a walkthrough</a>');
        // And its footer.
        expect(res.html).toMatch(/&copy; 20\d\d Safehaul Technologies LLC/);
        expect(res.html).toContain('<a class="ml" href="mailto:info@safehaul.io">info@safehaul.io</a>');
        expect(res.html).toMatch(/<a href="\/about\.html">About<\/a><a href="\/privacy\.html">Privacy<\/a><a href="\/news"[^>]*>News<\/a><a href="https:\/\/app\.safehaul\.io">Log in<\/a>/);
    });

    it('dates its copyright the year it is served', () => {
        const page = publicApi.__test.renderIndexPage([], { now: Date.parse('2027-01-01T00:00:00Z') });
        expect(page).toContain('<span>&copy; 2027 Safehaul Technologies LLC</span>');
    });

    it('marks News as the page on the index, as the section on an article, and not at all on the 404 page', async () => {
        put(NEWS);
        const index = await request('/news');
        const article = await request(`/news/${NEWS.slug}`);
        const missing = await request('/news/no-such-article');

        expect(index.html).toContain('<a href="/news" aria-current="page">News</a><a href="https://app.safehaul.io">Log in</a>');
        expect(article.html).toContain('<a href="/#faq">FAQ</a><a href="/news" aria-current="true">News</a>');
        expect(missing.html).not.toContain('aria-current');
    });

    it('offers the walkthrough in the dark band on the index and an article, not on the 404 page', async () => {
        put(NEWS);
        const index = await request('/news');
        const article = await request(`/news/${NEWS.slug}`);
        const missing = await request('/news/no-such-article');

        expect(index.html).toContain('<section class="news-cta" aria-labelledby="cta-title">');
        expect(index.html).toContain('<p>Applications, the DQ file, signed documents and previous-employment verification in one place.</p>');
        expect(article.html).toContain('<section class="news-cta compact" aria-labelledby="cta-title">');
        expect(article.html).toContain('<a class="btn btn-light" href="/#contact">Book a walkthrough</a>');
        expect(missing.html).not.toContain('news-cta');
        expect(missing.html).toContain('<meta name="robots" content="noindex, follow">');
    });

    it('says nothing the capability package does not allow, on any page it draws', async () => {
        put(NEWS, GUIDE, RECRUITING);
        for (const urlPath of ['/news', `/news/${NEWS.slug}`, `/news/${GUIDE.slug}`, '/news/no-such-article']) {
            const res = await request(urlPath);
            expect(knowledge.checkClaims(visibleText(res.html))).toEqual({ ok: true, violations: [] });
        }
    });

    it('serves the error page in the same chrome, without the error', async () => {
        spies.push(jest.spyOn(store, 'listPublished').mockRejectedValue(new Error('FAILED_PRECONDITION: secret detail')));
        spies.push(jest.spyOn(console, 'error').mockImplementation(() => {}));

        const res = await request('/news');

        expect(res.statusCode).toBe(500);
        expect(res.headers['Cache-Control']).toBe('no-store');
        expect(res.html).toContain('<h1>Temporarily unavailable</h1>');
        expect(res.html).toContain('<header class="nav">');
        expect(res.html).toContain('<meta name="robots" content="noindex, follow">');
        expect(res.html).not.toContain('FAILED_PRECONDITION');
        expect(res.html).not.toContain('secret detail');
    });
});

describe('the index', () => {
    it('leads with the newest article, then the rest as cards, newest first', async () => {
        put(RECRUITING, NEWS, GUIDE);
        const { html: body } = await request('/news');

        expect(body).toContain('<h1>Rules, hiring and the product, <span class="soft">for carriers who hire drivers.</span></h1>');
        const lead = section(body, '<article class="news-lead"', '</article>');
        expect(lead).toContain(`<h2 id="lead-title"><a href="/news/${NEWS.slug}">${NEWS.title}</a></h2>`);
        expect(lead).toContain('<span class="news-theme">Industry&nbsp;news</span> · <time datetime="2026-11-29T12:00:00.000Z">Nov&nbsp;29,&nbsp;2026</time>');
        expect(lead).toContain(`<p class="news-excerpt">${NEWS.excerpt}</p>`);
        const cards = [...body.matchAll(/<article class="news-card">[\s\S]*?<\/article>/g)].map(([card]) => card);
        expect(cards.map((card) => /<h3><a href="\/news\/([^"]+)">/.exec(card)[1])).toEqual([GUIDE.slug, RECRUITING.slug]);
        expect(cards[0]).toContain('<span class="news-theme">Product&nbsp;guide</span>');
        expect(cards[0]).toMatch(/<span class="news-minutes"> · 1&nbsp;min&nbsp;read<\/span>/);
        expect(cards[1]).toContain('<span class="news-theme">Recruiting</span>');
        expect(cards[1]).toContain(`<p class="news-excerpt">${RECRUITING.excerpt.replace(/'/g, '&#39;')}</p>`);
        expect(body).toContain('<p class="news-meta">Newest first</p>');
    });

    it('shows a long excerpt whole, never cut', async () => {
        const excerpt = `${'A carrier should keep its own records current. '.repeat(6)}The end.`;
        put({ ...NEWS, excerpt }, { ...GUIDE, excerpt });
        const { html: body } = await request('/news');

        expect(body.split(`<p class="news-excerpt">${excerpt}</p>`)).toHaveLength(3);
    });

    it('loads the lead picture at once and the cards\' pictures as they come near, each at its own size', async () => {
        put(NEWS, GUIDE, RECRUITING);
        const { html: body } = await request('/news');

        expect(body).toContain('<div class="news-media"><img src="https://images.pexels.com/photos/1/truck.jpg?h=650&amp;w=940" alt="" width="1200" height="630" loading="eager" fetchpriority="high" decoding="async"></div>');
        expect(body).toContain('<div class="news-media is-drawn"><img src="/news/covers/document-management.png" alt="" width="1600" height="1000" loading="lazy" decoding="async"></div>');
        expect(body).toContain('<div class="news-media is-drawn"><img src="/assets/images/news-fallback.svg" alt="" width="1200" height="630" loading="lazy" decoding="async"></div>');
        expect(body.match(/fetchpriority/g)).toHaveLength(1);
    });

    it('gives an article without a usable picture the whole width, with no empty picture box', async () => {
        put({ ...NEWS, image: null }, { ...RECRUITING, image: { ...FALLBACK_IMAGE, imageUrl: 'javascript:alert(1)' } });
        const { html: body } = await request('/news');

        expect(body).toContain('<article class="news-lead no-media" aria-labelledby="lead-title">');
        expect(body).toContain('<article class="news-card no-media">');
        expect(body).not.toContain('news-media');
        expect(body).not.toContain('javascript:');
    });

    it('offers no control that goes nowhere: no theme filters and no older-articles link, which no route serves', async () => {
        put(NEWS, GUIDE, RECRUITING);
        const { html: body } = await request('/news');

        expect(body).not.toMatch(/aria-pressed|role="group"/);
        expect(body).not.toMatch(/Older articles/i);
        expect(body).not.toMatch(/href="\/news\?/);
    });

    it('no longer carries the line the owner asked to remove, nor the old introduction', async () => {
        put(NEWS);
        for (const urlPath of ['/news', `/news/${NEWS.slug}`, '/news/no-such-article']) {
            const text = visibleText((await request(urlPath)).html);
            expect(text).not.toMatch(/One article a day/i);
            expect(text).not.toMatch(/none of it is legal advice/i);
            expect(text).not.toMatch(/Published daily, every factual claim/i);
        }
    });

    it('has a heading and a way to wait when nothing is published, and no lead or cards', async () => {
        const { html: body, statusCode } = await request('/news');

        expect(statusCode).toBe(200);
        expect(body).toContain('<p class="news-empty">The first articles are on their way. Please check back shortly.</p>');
        expect(body).not.toContain('news-lead');
        expect(body).not.toContain('news-card');
    });
});

describe('an article', () => {
    it('reads top to bottom as the mock-up: back, title, theme and date, excerpt, byline, picture, body, sources, legal line', async () => {
        put(NEWS);
        const { html: body } = await request(`/news/${NEWS.slug}`);
        const order = [
            '<p class="news-back"><a href="/news">&larr; All articles</a></p>',
            `<h1>${NEWS.title}</h1>`,
            '<span class="news-theme">Industry&nbsp;news</span>',
            `<p class="news-dek">${NEWS.excerpt}</p>`,
            '<p class="news-by">By SafeHaul Editorial Team · 2 sources</p>',
            '<figure class="news-figure">',
            '<h2>What changed</h2>',
            '<h2 class="label" id="sources-title">Sources</h2>',
            '<p class="news-legal">General information, not legal advice.</p>',
        ].map((piece) => body.indexOf(piece));

        expect(order.every((at) => at > -1)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it('lists only the sources it can link, numbered, each with its publisher and its day', async () => {
        put(NEWS);
        const { html: body } = await request(`/news/${NEWS.slug}`);
        const sources = section(body, '<footer class="news-end"', '</footer>');

        expect(sources).toContain('<ol><li><a href="https://www.federalregister.gov/documents/2026/11/27/x" rel="nofollow noopener" target="_blank">Application for exemption renewal</a> · Federal Register, 11/27/2026</li>');
        expect(sources.match(/<li>/g)).toHaveLength(2);
        expect(sources).not.toContain('Nowhere');
        expect(body).not.toContain('javascript:');
    });

    it('keeps the legal line on an article with no sources, without an empty Sources heading', async () => {
        put(GUIDE);
        const { html: body } = await request(`/news/${GUIDE.slug}`);
        const end = section(body, '<footer class="news-end"', '</footer>');

        expect(end).toContain('<p class="news-legal">General information, not legal advice.</p>');
        expect(end).not.toContain('Sources');
        expect(body).toContain('<p class="news-by">By SafeHaul Editorial Team</p>');
    });

    it('loads its picture at once, the first thing under the title', async () => {
        put(NEWS);
        const { html: body } = await request(`/news/${NEWS.slug}`);

        expect(body).toContain(`<figure class="news-figure"><div class="news-media"><img src="https://images.pexels.com/photos/1/truck.jpg?h=650&amp;w=940" alt="${PHOTO.altText}" width="1200" height="630" loading="eager" fetchpriority="high" decoding="async"></div>`);
    });

    describe('"Key points"', () => {
        it('draws the box from stored key points, escaped, leaving out what is not text', async () => {
            put({ ...NEWS, keyPoints: ['A CDL can carry a valid-until date.', '  <b>Bold</b>   claim  ', 42, null, '   ', { text: 'object' }] });
            const { html: body } = await request(`/news/${NEWS.slug}`);

            expect(body).toContain('<section class="news-points" aria-labelledby="points-title">');
            expect(body).toContain('<h2 class="label" id="points-title">Key points</h2>');
            expect(body).toContain('<ul><li>A CDL can carry a valid-until date.</li><li>&lt;b&gt;Bold&lt;/b&gt; claim</li></ul>');
            expect(body).not.toContain('object');
            // Before the article's text.
            expect(body.indexOf('news-points')).toBeLessThan(body.indexOf('<h2>What changed</h2>'));
        });

        it.each([
            ['no key points', undefined],
            ['an empty list', []],
            ['nothing but non-text', [42, null, ' ', { a: 1 }]],
            ['a string rather than a list', 'A single point'],
        ])('draws no box for %s', async (_label, keyPoints) => {
            put({ ...NEWS, keyPoints });
            const { html: body } = await request(`/news/${NEWS.slug}`);

            expect(body).not.toContain('news-points');
            expect(body).not.toContain('Key points');
        });
    });

    describe('"In SafeHaul"', () => {
        const claim = (id) => knowledge.FEATURES.find((feature) => feature.id === id);

        it('appears on an article about SafeHaul, in its capability\'s first approved words', async () => {
            put(GUIDE);
            const { html: body } = await request(`/news/${GUIDE.slug}`);
            const box = section(body, '<aside class="news-aside"', '</aside>');

            expect(box).toContain('<h2 class="label" id="insafehaul-title">In SafeHaul</h2>');
            expect(box).toContain(`<p>${claim('document-management').approvedClaims[0].replace(/'/g, '&#39;')}</p>`);
            expect(box).toContain('<a class="btn btn-primary" href="/#contact">Book a walkthrough</a>');
            expect(body).toContain('<span class="news-theme">Product&nbsp;guide</span>');
        });

        it('states the limitation of a capability that is only partly built', async () => {
            put({ ...GUIDE, featureId: 'dq-expiry-monitoring', image: PRODUCT_COVERS['dq-expiry-monitoring'] });
            const { html: body } = await request(`/news/${GUIDE.slug}`);
            const feature = claim('dq-expiry-monitoring');

            expect(feature.status).toBe(knowledge.STATUS.PARTIAL);
            expect(body).toContain(`<p>${`${feature.approvedClaims[0]} ${feature.limitations[0]}`.replace(/'/g, '&#39;')}</p>`);
        });

        it.each([
            ['overview', 'overview'],
            ['no capability recorded', undefined],
            ['a capability that is not built', 'background-checks'],
        ])('speaks of the product as a whole, never of another capability, for %s', async (_label, featureId) => {
            put({ ...GUIDE, featureId, image: PRODUCT_COVERS.overview });
            const { html: body } = await request(`/news/${GUIDE.slug}`);
            const box = section(body, '<aside class="news-aside"', '</aside>');

            expect(box).toContain('<p>Applications, the DQ file, signed documents and previous-employment verification in one place.</p>');
            for (const feature of knowledge.availableFeatures()) {
                expect(box).not.toContain(feature.approvedClaims[0].replace(/'/g, '&#39;'));
            }
        });

        it.each([['industry news', NEWS], ['recruiting', RECRUITING]])('is absent from %s, even with a capability recorded', async (_label, post) => {
            put({ ...post, featureId: 'document-management' });
            const { html: body } = await request(`/news/${post.slug}`);

            expect(body).not.toContain('news-aside');
            expect(body).not.toContain('In SafeHaul');
        });
    });

    describe('its picture and credit', () => {
        const figure = async (image) => {
            put({ ...NEWS, image });
            const { html: body } = await request(`/news/${NEWS.slug}`);
            const at = body.indexOf('<figure');
            return at === -1 ? '' : body.slice(at, body.indexOf('</figure>', at) + '</figure>'.length);
        };

        it('credits a chosen photo with its photo, photographer and library links, then its licence', async () => {
            expect(await figure(PHOTO)).toContain('<figcaption class="news-credit"><a href="https://www.pexels.com/photo/1/" rel="nofollow noopener" target="_blank">Photo</a> by '
                + '<a href="https://www.pexels.com/@jane" rel="nofollow noopener" target="_blank">Jane Photographer</a> on '
                + '<a href="https://www.pexels.com/" rel="nofollow noopener" target="_blank">Pexels</a> · '
                + '<a href="https://www.pexels.com/license/" rel="nofollow noopener" target="_blank">Pexels License</a></figcaption>');
        });

        it('names a photographer without a page as text', async () => {
            expect(await figure({ ...PHOTO, creatorUrl: undefined })).toContain('</a> by Jane Photographer on <a href="https://www.pexels.com/"');
        });

        it('keeps an older record\'s stored attribution, and its licence link', async () => {
            const openverse = {
                provider: 'openverse', imageUrl: 'https://live.staticflickr.com/1/2.jpg', sourceUrl: 'https://www.flickr.com/photos/x/2',
                creator: 'A Photographer', licenceName: 'CC BY 2.0', licenceUrl: 'https://creativecommons.org/licenses/by/2.0/',
                attributionText: '"Highway" by A Photographer is licensed under CC BY 2.0', altText: 'A highway at dusk.',
            };
            expect(await figure(openverse)).toContain('<figcaption class="news-credit">&quot;Highway&quot; by A Photographer is licensed under CC BY 2.0 · '
                + '<a href="https://creativecommons.org/licenses/by/2.0/" rel="nofollow noopener" target="_blank">CC BY 2.0</a></figcaption>');
        });

        it('credits a drawn cover and the illustration to SafeHaul, and shows them whole', async () => {
            for (const drawing of [PRODUCT_COVERS['document-management'], FALLBACK_IMAGE]) {
                const shown = await figure(drawing);
                expect(shown).toContain('<div class="news-media is-drawn">');
                expect(shown).toContain('<figcaption class="news-credit">Illustration by SafeHaul · <a href="https://safehaul.io/news" rel="nofollow noopener" target="_blank">SafeHaul owned asset</a></figcaption>');
            }
            expect(await figure(PHOTO)).not.toContain('is-drawn');
        });

        it('draws no caption for a record with no credit at all, and no figure without an image', async () => {
            const bare = await figure({ provider: 'pexels', imageUrl: 'https://images.pexels.com/photos/2/a.jpg', altText: 'A truck.' });
            expect(bare).toContain('<img src="https://images.pexels.com/photos/2/a.jpg" alt="A truck."');
            expect(bare).not.toContain('figcaption');
            expect(await figure(null)).toBe('');
        });
    });

    describe('"Read next"', () => {
        it('offers the three newest other articles, title first, and never the article itself', async () => {
            put(NEWS, GUIDE, RECRUITING, { ...RECRUITING, slug: 'older-one', title: 'An older one', publicationDate: '2026-11-01', theme: 'industry-news' });
            const { html: body } = await request(`/news/${GUIDE.slug}`);
            const next = section(body, '<section class="news-next"', '</section>');

            expect(next).toContain('<h2 id="next-title">Read next</h2>');
            expect([...next.matchAll(/<a href="\/news\/([^"]+)">/g)].map(([, slug]) => slug)).toEqual([NEWS.slug, RECRUITING.slug, 'older-one']);
            expect(next).toContain(`<span class="news-next-title">${NEWS.title}</span><span class="news-meta"><span class="news-theme">Industry&nbsp;news</span>`);
            expect(next).not.toContain(GUIDE.slug);
        });

        it('is read only for an article that exists, so a probe for unknown slugs costs one query', async () => {
            put(NEWS, GUIDE);
            const list = jest.spyOn(store, 'listPublished');
            spies.push(list);

            expect((await request('/news/no-such-article')).statusCode).toBe(404);
            expect(list).not.toHaveBeenCalled();
            expect((await request(`/news/${NEWS.slug}`)).statusCode).toBe(200);
            expect(list).toHaveBeenCalledWith({ limit: 4 });
        });

        it('is left out when there is nothing else to read', async () => {
            put(NEWS);
            const { html: body } = await request(`/news/${NEWS.slug}`);

            expect(body).not.toContain('news-next');
        });

        it('is left out, and the article still served, when the list cannot be read', async () => {
            put(NEWS, GUIDE);
            spies.push(jest.spyOn(store, 'listPublished').mockRejectedValue(new Error('index missing')));
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            spies.push(warn);

            const res = await request(`/news/${NEWS.slug}`);

            expect(res.statusCode).toBe(200);
            expect(res.html).toContain(`<h1>${NEWS.title}</h1>`);
            expect(res.html).not.toContain('news-next');
            expect(warn).toHaveBeenCalledWith('[blog/publicApi] read next unavailable: index missing');
        });
    });
});

describe('what a page never shows', () => {
    const INTERNAL = {
        ...NEWS,
        featureId: 'feature-sentinel-id',
        knowledgeVersion: 'KNOWLEDGE-SENTINEL',
        normalizedTitle: 'NORMALIZED-SENTINEL',
        topicTokens: ['TOKEN-SENTINEL'],
        sourceFingerprint: 'FINGERPRINT-SENTINEL',
        generation: { providerId: 'PROVIDER-SENTINEL', model: 'MODEL-SENTINEL', transactionId: 'TXN-SENTINEL', wordCount: 900 },
        previousImages: [{ imageUrl: 'https://images.pexels.com/photos/9/PREVIOUS-SENTINEL.jpg', reason: 'REASON-SENTINEL' }],
        imageBackfill: { reason: 'BACKFILL-SENTINEL', transactionIds: ['TXN-BACKFILL-SENTINEL'] },
        imageBackfillAttempts: [{ at: 'ATTEMPT-SENTINEL' }],
        image: { ...PHOTO, selection: { chosen: true, score: 8, reason: 'SELECTION-SENTINEL', transactionId: 'TXN-PHOTO-SENTINEL' } },
    };

    it('carries no generation record, photo verdict, picture history, duplicate key or capability id', async () => {
        put(INTERNAL, { ...INTERNAL, slug: 'second-article', publicationDate: '2026-11-01', theme: 'recruitment' });
        for (const urlPath of ['/news', `/news/${INTERNAL.slug}`]) {
            const { html: body } = await request(urlPath);
            expect(body).not.toMatch(/SENTINEL|sentinel/);
            expect(body).not.toContain('2026-11-29_industry-news');
            expect(body).not.toContain('wordCount');
        }
    });

    it('escapes every stored value it shows', async () => {
        const hostile = '<img src=x onerror="alert(1)">';
        put({
            ...NEWS,
            title: `Title ${hostile}`,
            excerpt: `Excerpt ${hostile}`,
            keyPoints: [`Point ${hostile}`],
            sources: [{ title: `Source ${hostile}`, publisher: `Publisher ${hostile}`, url: 'https://example.com/a?b=1&c="2"', publishedAt: '2026-11-27' }],
            image: { ...PHOTO, creator: `Creator ${hostile}`, altText: `Alt ${hostile}`, licenceName: `Licence ${hostile}` },
        }, { ...RECRUITING, title: `Other ${hostile}` });

        for (const urlPath of ['/news', `/news/${NEWS.slug}`]) {
            const { html: body } = await request(urlPath);
            expect(body).not.toMatch(/<img src=x/);
            expect(body).not.toMatch(/onerror="alert/);
            expect(body).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
        }
        const { html: body } = await request(`/news/${NEWS.slug}`);
        expect(body).toContain('href="https://example.com/a?b=1&amp;c=%222%22"');
    });

    it('keeps the JSON cards to the fields they always had', async () => {
        put({ ...GUIDE, keyPoints: ['A point.'] });
        const { html: body } = await request('/api/news/latest');

        expect(Object.keys(body.posts[0]).sort()).toEqual(
            ['excerpt', 'image', 'publicationDate', 'publishedAt', 'slug', 'theme', 'themeName', 'title', 'url'],
        );
        expect(body.posts[0].themeName).toBe('SafeHaul and product education');
        expect(JSON.stringify(body)).not.toMatch(/featureId|keyPoints/);
    });

    it('keeps the stored theme name for crawlers, where the page shows the short one', async () => {
        put(NEWS);
        const { html: body } = await request(`/news/${NEWS.slug}`);

        expect(body).toContain('<meta property="article:section" content="Industry news and regulation">');
        expect(body).toContain('"articleSection":"Industry news and regulation"');
    });
});

describe('the stylesheet travels inside every page', () => {
    const fontsNamed = () => [...NEWS_CSS.matchAll(/url\("([^"]+)"\)/g)].map(([, url]) => url);

    it.each([
        ['the index', '/news', () => put(NEWS, GUIDE)],
        ['the empty index', '/news', () => {}],
        ['an article', `/news/${NEWS.slug}`, () => put(NEWS)],
        ['the 404 page', '/news/no-such-article', () => {}],
    ])('%s: one <style> holding the sheet, no stylesheet link, nothing from web/assets/css', async (_name, urlPath, setUp) => {
        setUp();
        const { body } = await request(urlPath);

        expect(body.match(/<style>/g)).toHaveLength(1);
        expect(body).toContain(`<style>\n${NEWS_CSS}\n</style>`);
        expect(body).not.toMatch(/rel="stylesheet"/);
        expect(body).not.toMatch(/\/assets\/css\//);
        expect(body).not.toMatch(/archivo/i);
    });

    it('is the file with its comments taken out and nothing else changed', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../blog/publicApi', STYLESHEET), 'utf8');

        expect(NEWS_CSS).toBe(compactCss(source));
        expect(NEWS_CSS).not.toContain('/*');
        expect(NEWS_CSS.replace(/\s+/g, '')).toBe(source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ''));
        expect(compactCss('a{color:red}\n/* note\n spanning */\n\n  b{x:y}  \n')).toBe('a{color:red}\n  b{x:y}');
    });

    it('cannot end its element early, and loads nothing from another site', () => {
        expect(NEWS_CSS).not.toContain('<');
        expect(NEWS_CSS).not.toMatch(/@import/i);
        expect(NEWS_CSS).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//i);
        expect(NEWS_CSS.split('{').length).toBe(NEWS_CSS.split('}').length);
    });

    it('names only fonts both public sites serve, and every page preloads them', async () => {
        const fonts = fontsNamed();
        expect(fonts).toEqual(['/assets/fonts/inter-variable-latin.woff2', '/assets/fonts/geist-mono-variable.woff2']);
        put(NEWS);
        const { body } = await request('/news');
        for (const font of fonts) {
            expect(fs.existsSync(path.join(WEB, font))).toBe(true);
            expect(body).toContain(`<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin>`);
        }
    });

    it('names its file in a string, so the incremental deploy ships an edit with serveBlogPublic', () => {
        // scripts/deploy-functions-resolve.mjs maps a changed non-JS file to the
        // code that names it in a string literal, not in a comment.
        expect(STYLESHEET).toBe('news.css');
        expect(STYLES_SOURCE).toContain('const STYLESHEET = \'news.css\';');
    });

    it.each([
        '/news/assets/news.css',
        '/news/assets/news.0123456789ab.css',
        '/news/news.css',
        '/news/styles.css',
        '/news/assets/../news.css',
        '/news/covers/news.css',
    ])('serves no stylesheet at %s: the same 404 as any unknown page', async (urlPath) => {
        const unknown = await request('/news/no-such/page');
        const res = await request(urlPath);

        expect(res.statusCode).toBe(404);
        expect(res.headers).toEqual(unknown.headers);
        expect(res.body).toBe(unknown.body);
    });
});
