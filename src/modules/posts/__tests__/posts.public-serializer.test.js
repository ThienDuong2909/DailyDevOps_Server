const {
    serializePost,
    serializePublicPostDetail,
    buildWordCount,
} = require('../posts.helpers');

describe('posts.helpers — serializePublicPostDetail (Phase 2B2)', () => {
    const samplePost = {
        id: 'post-1',
        title: 'Tìm hiểu về Ansible',
        slug: 'tim-hieu-ve-ansible',
        subtitle: 'Tự động hóa hạ tầng với Ansible',
        excerpt: 'Tự động hóa hạ tầng với Ansible',
        content: '<h2>Giới thiệu</h2><p>Ansible giúp tự động hóa cấu hình máy chủ dễ dàng.</p>',
        contentHtml: '<h2>Giới thiệu</h2><p>Ansible giúp tự động hóa cấu hình máy chủ dễ dàng.</p>',
        contentJson: JSON.stringify({
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A'.repeat(2000) }] }],
        }),
        featuredImage: '/api/v1/media/object?key=ansible-w1600.webp',
        status: 'PUBLISHED',
        viewCount: 42,
        readingTime: 10,
        author: { id: 'u1', firstName: 'DevOps', lastName: 'Team' },
        category: { id: 'c1', name: 'Automation', slug: 'automation' },
        tags: [{ id: 't1', name: 'Ansible', slug: 'ansible' }],
        comments: [],
        seoSetting: {
            metaTitle: 'Ansible Guide',
            focusKeywords: JSON.stringify(['ansible', 'devops']),
        },
        translations: [
            {
                id: 'tr-en-1',
                locale: 'en',
                title: 'Understanding Ansible',
                slug: 'understanding-ansible',
                subtitle: 'Automate infrastructure with Ansible',
                excerpt: 'Automate infrastructure with Ansible',
                content: '<h2>Intro</h2><p>Ansible automates server configuration reliably.</p>',
                contentHtml: '<h2>Intro</h2><p>Ansible automates server configuration reliably.</p>',
                contentJson: JSON.stringify({ type: 'doc', content: [] }),
                status: 'PUBLISHED',
                metaTitle: 'Understanding Ansible EN',
                focusKeywords: JSON.stringify(['ansible-en']),
                noIndex: false,
                noFollow: false,
            },
        ],
    };

    it('omits translations, contentJson, and duplicate content for default vi public detail while keeping contentHtml and wordCount', () => {
        const slim = serializePublicPostDetail(samplePost, 'vi');
        const full = serializePost(samplePost);

        expect(slim.contentHtml).toBe(samplePost.contentHtml);
        expect(slim.content).toBe('');
        expect(slim.contentJson).toBeNull();
        expect('translations' in slim).toBe(false);
        expect(slim.wordCount).toBe(buildWordCount(samplePost.contentHtml));
        expect(slim.wordCount).toBeGreaterThan(5);
        expect(slim.availableLocales).toEqual(['vi', 'en']);
        expect(slim.localeAlternates).toEqual({
            vi: 'tim-hieu-ve-ansible',
            en: 'tim-hieu-ve-ansible',
        });
        expect(slim.seoSetting.focusKeywords).toEqual(['ansible', 'devops']);
        expect(Buffer.byteLength(JSON.stringify(slim))).toBeLessThan(
            Buffer.byteLength(JSON.stringify(full))
        );
    });

    it('resolves English translation contentHtml and metadata cleanly without leaking translations array', () => {
        const slimEn = serializePublicPostDetail(samplePost, 'en');

        expect(slimEn.locale).toBe('en');
        expect(slimEn.title).toBe('Understanding Ansible');
        expect(slimEn.contentHtml).toBe(samplePost.translations[0].contentHtml);
        expect(slimEn.content).toBe('');
        expect(slimEn.contentJson).toBeNull();
        expect('translations' in slimEn).toBe(false);
        expect(slimEn.wordCount).toBe(buildWordCount(samplePost.translations[0].contentHtml));
        expect(slimEn.seoSetting.metaTitle).toBe('Understanding Ansible EN');
        expect(slimEn.seoSetting.focusKeywords).toEqual(['ansible-en']);
    });

    it('falls back to content when legacy post has empty contentHtml', () => {
        const legacy = {
            ...samplePost,
            contentHtml: null,
            content: '<p>Legacy markdown or HTML body</p>',
        };
        const slim = serializePublicPostDetail(legacy, 'vi');
        expect(slim.contentHtml).toBe('<p>Legacy markdown or HTML body</p>');
        expect(slim.content).toBe('');
        expect(slim.wordCount).toBe(5);
    });

    it('supports backward-compatible includeFull opt-in without breaking admin serializePost', () => {
        const fullOptIn = serializePublicPostDetail(samplePost, 'vi', { includeFull: true });
        expect(fullOptIn.content).toBe(samplePost.contentHtml);
        expect(fullOptIn.contentHtml).toBe(samplePost.contentHtml);
        expect(fullOptIn.contentJson).toEqual(JSON.parse(samplePost.contentJson));
        expect(Array.isArray(fullOptIn.translations)).toBe(true);

        // Admin serializer remains untouched
        const adminPost = serializePost(samplePost);
        expect(adminPost.content).toBe(samplePost.contentHtml);
        expect(adminPost.contentJson).toEqual(JSON.parse(samplePost.contentJson));
        expect(Array.isArray(adminPost.translations)).toBe(true);
    });
});
