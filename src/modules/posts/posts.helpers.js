const slugify = require('slugify');

const DEFAULT_LOCALE = 'vi';
const SUPPORTED_PUBLIC_LOCALES = ['vi', 'en'];

const normalizeLocale = (locale) => {
    const resolved = String(locale || DEFAULT_LOCALE).trim().toLowerCase();
    return SUPPORTED_PUBLIC_LOCALES.includes(resolved) ? resolved : DEFAULT_LOCALE;
};

const isDefaultLocale = (locale) => normalizeLocale(locale) === DEFAULT_LOCALE;

const parseJsonField = (val, fallback) => {
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'string') {
        try {
            return JSON.parse(val);
        } catch {
            return fallback;
        }
    }
    return val;
};

const stringifyJsonField = (val, fallback = null) => {
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'string') return val;
    return JSON.stringify(val);
};

const buildListQuery = (query) => {
    const {
        page = 1,
        limit = 10,
        search,
        status,
        categoryId,
        categorySlug,
        authorId,
        tagSlug,
        sortBy = 'createdAt',
        sortOrder = 'desc',
    } = query;
    const locale = normalizeLocale(query.locale);

    return {
        page,
        limit,
        locale,
        skip: (page - 1) * limit,
        where: {
            ...(search && {
                OR: isDefaultLocale(locale)
                    ? [
                        { title: { contains: search } },
                        { excerpt: { contains: search } },
                        { content: { contains: search } },
                    ]
                    : [
                        {
                            translations: {
                                some: {
                                    locale,
                                    title: { contains: search },
                                },
                            },
                        },
                        {
                            translations: {
                                some: {
                                    locale,
                                    excerpt: { contains: search },
                                },
                            },
                        },
                        {
                            translations: {
                                some: {
                                    locale,
                                    content: { contains: search },
                                },
                            },
                        },
                    ],
            }),
            ...(status && { status }),
            ...(categoryId && { categoryId }),
            ...(categorySlug && {
                category: {
                    slug: categorySlug,
                },
            }),
            ...(authorId && { authorId }),
            ...(tagSlug && {
                tags: {
                    some: { slug: tagSlug },
                },
            }),
            ...(!isDefaultLocale(locale) && {
                translations: {
                    some: {
                        locale,
                        status: 'PUBLISHED',
                    },
                },
            }),
        },
        orderBy: { [sortBy]: sortOrder },
    };
};

const buildPaginatedResponse = ({ data, total, page, limit }) => ({
    data,
    meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
    },
});

const buildWordCount = (content) => {
    // Linear character scan to strip HTML tags without backtracking regex risk.
    const raw = String(content || '');
    let plainText = '';
    let inTag = false;
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '<') {
            inTag = true;
            plainText += ' ';
        } else if (raw[i] === '>') {
            inTag = false;
        } else if (!inTag) {
            plainText += raw[i];
        }
    }
    return plainText.trim().split(/\s+/).filter(Boolean).length;
};

const buildReadingTime = (content) => {
    const wordCount = buildWordCount(content);
    return Math.ceil(wordCount / 200);
};

const buildPublishedAt = (status, existingPublishedAt = null) => {
    if (!status) {
        return existingPublishedAt;
    }

    if (status === 'PUBLISHED' && !existingPublishedAt) {
        return new Date();
    }

    if (status !== 'PUBLISHED') {
        return null;
    }

    return existingPublishedAt;
};

const generateSlug = (title) =>
    slugify(title, {
        lower: true,
        strict: true,
        locale: 'en',
    });

const buildTagConnect = (tagIds = []) => {
    if (!tagIds.length) {
        return undefined;
    }

    return { connect: tagIds.map((id) => ({ id })) };
};

const buildTagReplace = (tagIds) => {
    if (!tagIds) {
        return undefined;
    }

    return {
        set: [],
        connect: tagIds.map((tagId) => ({ id: tagId })),
    };
};

const normalizeEditorPayload = (dto = {}) => {
    const resolvedContent = dto.contentHtml || dto.content || '';

    return {
        ...dto,
        subtitle: dto.subtitle ?? dto.excerpt ?? null,
        excerpt: dto.subtitle ?? dto.excerpt ?? null,
        rejectionReason: dto.rejectionReason ?? null,
        contentHtml: resolvedContent,
        content: resolvedContent,
        contentJson: stringifyJsonField(dto.contentJson, null),
    };
};

const normalizeTranslationPayload = (dto = {}) => {
    const resolvedLocale = normalizeLocale(dto.locale);
    const resolvedContent = dto.contentHtml || dto.content || '';
    const keywords = Array.isArray(dto.focusKeywords)
        ? dto.focusKeywords
        : parseJsonField(dto.focusKeywords, []);

    return {
        ...dto,
        locale: resolvedLocale,
        subtitle: dto.subtitle ?? dto.excerpt ?? null,
        excerpt: dto.subtitle ?? dto.excerpt ?? null,
        contentHtml: resolvedContent,
        content: resolvedContent,
        contentJson: stringifyJsonField(dto.contentJson, null),
        metaTitle: dto.metaTitle ?? null,
        metaDescription: dto.metaDescription ?? null,
        canonicalUrl: dto.canonicalUrl ?? null,
        ogImage: dto.ogImage ?? null,
        focusKeywords: JSON.stringify(keywords),
        noIndex: Boolean(dto.noIndex),
        noFollow: Boolean(dto.noFollow),
    };
};

const buildLocaleAlternates = (post, translationMap = {}) => {
    const alternates = {
        [DEFAULT_LOCALE]: post.slug,
    };

    Object.entries(translationMap).forEach(([locale, translation]) => {
        if (translation?.status === 'PUBLISHED') {
            alternates[locale] = post.slug;
        }
    });

    return alternates;
};

const applyTranslationToPost = (post, locale = DEFAULT_LOCALE, summaryOnly = false) => {
    if (!post) {
        return post;
    }

    const resolvedLocale = normalizeLocale(locale);
    const translations = Array.isArray(post.translations) ? post.translations : [];
    const translationMap = translations.reduce((acc, item) => {
        acc[item.locale] = item;
        return acc;
    }, {});
    const translation = translationMap[resolvedLocale];

    const basePost = {
        ...post,
        subtitle: post.subtitle ?? post.excerpt ?? null,
        excerpt: post.subtitle ?? post.excerpt ?? null,
        content: summaryOnly ? '' : (post.contentHtml ?? post.content ?? ''),
        contentHtml: summaryOnly ? '' : (post.contentHtml ?? post.content ?? ''),
        contentJson: summaryOnly ? null : parseJsonField(post.contentJson, null),
        ...(post.seoSetting && {
            seoSetting: {
                ...post.seoSetting,
                focusKeywords: parseJsonField(post.seoSetting.focusKeywords, []),
            },
        }),
        locale: DEFAULT_LOCALE,
        sourcePostId: post.id,
        availableLocales: Object.keys(buildLocaleAlternates(post, translationMap)),
        localeAlternates: buildLocaleAlternates(post, translationMap),
    };

    if (isDefaultLocale(resolvedLocale) || !translation) {
        return basePost;
    }

    const parsedTranslationKeywords = parseJsonField(translation.focusKeywords, null);

    return {
        ...basePost,
        locale: resolvedLocale,
        title: translation.title,
        slug: basePost.slug,
        subtitle: translation.subtitle ?? translation.excerpt ?? null,
        excerpt: translation.subtitle ?? translation.excerpt ?? null,
        content: summaryOnly ? '' : (translation.contentHtml ?? translation.content ?? ''),
        contentHtml: summaryOnly ? '' : (translation.contentHtml ?? translation.content ?? ''),
        contentJson: summaryOnly ? null : parseJsonField(translation.contentJson, null),
        featuredImage: translation.featuredImage ?? basePost.featuredImage ?? null,
        publishedAt: translation.publishedAt ?? basePost.publishedAt,
        scheduledAt: translation.scheduledAt ?? basePost.scheduledAt,
        translationId: translation.id,
        translationStatus: translation.status,
        seoSetting: {
            ...(basePost.seoSetting ?? undefined),
            ...(translation.metaTitle && { metaTitle: translation.metaTitle }),
            ...(translation.metaDescription && { metaDescription: translation.metaDescription }),
            ...(translation.canonicalUrl && { canonicalUrl: translation.canonicalUrl }),
            ...(translation.ogImage && { ogImage: translation.ogImage }),
            noIndex: translation.noIndex,
            noFollow: translation.noFollow,
            focusKeywords: Array.isArray(parsedTranslationKeywords)
                ? parsedTranslationKeywords
                : basePost.seoSetting?.focusKeywords || [],
        },
    };
};

const serializePost = (post, summaryOnly = false) => {
    if (!post) {
        return post;
    }

    return applyTranslationToPost(post, post.locale || DEFAULT_LOCALE, summaryOnly);
};

const serializePosts = (posts = [], locale = DEFAULT_LOCALE, summaryOnly = false) =>
    posts.map((post) => applyTranslationToPost(post, locale, summaryOnly));

/**
 * Lean serializer for public GET /api/v1/posts/slug/:slug.
 *
 * Avoids shipping duplicate `content` (identical to `contentHtml`), editor-only
 * `contentJson` (Tiptap AST), and nested `translations` bodies (~75-80% payload
 * reduction on long articles), while keeping `contentHtml`, `wordCount`, SEO,
 * comments, author/category/tags, `availableLocales`, and `localeAlternates`.
 *
 * Pass `{ includeFull: true }` (`?include=full`) for backward-compatible full payload.
 */
const serializePublicPostDetail = (post, locale = DEFAULT_LOCALE, options = {}) => {
    if (!post) {
        return post;
    }

    if (options.includeFull === true) {
        return applyTranslationToPost(post, locale, false);
    }

    const resolvedLocale = normalizeLocale(locale);
    const translations = Array.isArray(post.translations) ? post.translations : [];
    const translationMap = translations.reduce((acc, item) => {
        acc[item.locale] = item;
        return acc;
    }, {});
    const translation = translationMap[resolvedLocale];
    const useTranslation = !isDefaultLocale(resolvedLocale) && Boolean(translation);

    const resolvedHtml = useTranslation
        ? (translation.contentHtml ?? translation.content ?? '')
        : (post.contentHtml ?? post.content ?? '');

    const baseWithoutHeavyFields = { ...post };
    delete baseWithoutHeavyFields.translations;
    delete baseWithoutHeavyFields.contentJson;

    const baseSeoSetting = post.seoSetting
        ? {
            ...post.seoSetting,
            focusKeywords: parseJsonField(post.seoSetting.focusKeywords, []),
        }
        : post.seoSetting;

    const alternates = buildLocaleAlternates(post, translationMap);
    const basePublicPost = {
        ...baseWithoutHeavyFields,
        subtitle: post.subtitle ?? post.excerpt ?? null,
        excerpt: post.subtitle ?? post.excerpt ?? null,
        content: '',
        contentHtml: resolvedHtml,
        contentJson: null,
        wordCount: buildWordCount(resolvedHtml),
        ...(post.seoSetting && { seoSetting: baseSeoSetting }),
        locale: DEFAULT_LOCALE,
        sourcePostId: post.id,
        availableLocales: Object.keys(alternates),
        localeAlternates: alternates,
    };

    if (!useTranslation) {
        return basePublicPost;
    }

    const parsedTranslationKeywords = parseJsonField(translation.focusKeywords, null);

    return {
        ...basePublicPost,
        locale: resolvedLocale,
        title: translation.title,
        slug: basePublicPost.slug,
        subtitle: translation.subtitle ?? translation.excerpt ?? null,
        excerpt: translation.subtitle ?? translation.excerpt ?? null,
        featuredImage: translation.featuredImage ?? basePublicPost.featuredImage ?? null,
        publishedAt: translation.publishedAt ?? basePublicPost.publishedAt,
        scheduledAt: translation.scheduledAt ?? basePublicPost.scheduledAt,
        translationId: translation.id,
        translationStatus: translation.status,
        seoSetting: {
            ...(basePublicPost.seoSetting ?? undefined),
            ...(translation.metaTitle && { metaTitle: translation.metaTitle }),
            ...(translation.metaDescription && { metaDescription: translation.metaDescription }),
            ...(translation.canonicalUrl && { canonicalUrl: translation.canonicalUrl }),
            ...(translation.ogImage && { ogImage: translation.ogImage }),
            noIndex: translation.noIndex,
            noFollow: translation.noFollow,
            focusKeywords: Array.isArray(parsedTranslationKeywords)
                ? parsedTranslationKeywords
                : basePublicPost.seoSetting?.focusKeywords || [],
        },
    };
};

const serializeVersion = (version) => {
    if (!version) {
        return version;
    }

    const parsedTagIds = parseJsonField(version.tagIds, []);
    return {
        ...version,
        contentJson: parseJsonField(version.contentJson, null),
        tagIds: Array.isArray(parsedTagIds) ? parsedTagIds : [],
    };
};

const serializeVersions = (versions = []) => versions.map(serializeVersion);

module.exports = {
    buildListQuery,
    buildPaginatedResponse,
    buildWordCount,
    buildReadingTime,
    buildPublishedAt,
    buildTagConnect,
    buildTagReplace,
    generateSlug,
    DEFAULT_LOCALE,
    SUPPORTED_PUBLIC_LOCALES,
    normalizeLocale,
    isDefaultLocale,
    parseJsonField,
    stringifyJsonField,
    normalizeEditorPayload,
    normalizeTranslationPayload,
    applyTranslationToPost,
    serializePost,
    serializePosts,
    serializePublicPostDetail,
    serializeVersion,
    serializeVersions,
};
