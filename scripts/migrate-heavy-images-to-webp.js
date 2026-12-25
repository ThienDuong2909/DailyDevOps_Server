#!/usr/bin/env node
/**
 * Heavy R2 Image -> WebP Migration Tool (Dry-Run by Default)
 *
 * Scans blog images referenced by posts (`featured_image`, `content_html`, `content`),
 * `post_translations`, and `seo_settings`, measures real byte size / dimensions / format,
 * performs a LOCAL-ONLY WebP conversion test (max width 1600px, quality 85) to measure
 * actual savings, and emits a JSON manifest + Markdown report suitable for review & rollback.
 *
 * SAFETY:
 * - Defaults to `--dry-run` (100% read-only: NO R2 upload/delete, NO D1 UPDATE, NO cache bump).
 * - `--apply` is guarded and requires BOTH `--apply` and `--confirm-apply` plus an
 *   authenticated Wrangler session.
 * - NEVER overwrites an existing R2 key (immutable 1-year cache safety). Always creates a
 *   brand-new `.webp` key so rollback is simply reverting DB URLs to `oldUrl`.
 *
 * Usage:
 *   node scripts/migrate-heavy-images-to-webp.js
 *   node scripts/migrate-heavy-images-to-webp.js --dry-run --source=auto
 *   node scripts/migrate-heavy-images-to-webp.js --dry-run --source=public-api
 *   node scripts/migrate-heavy-images-to-webp.js --dry-run --source=d1
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SERVER_ROOT = path.resolve(__dirname, '..');
const DEFAULT_API_BASE = 'https://api.dailydevops.blog';
const DEFAULT_OUT_DIR = path.join(SERVER_ROOT, 'docs', 'migrations');
const DEFAULT_DB_NAME = 'devopsdaily-db';
const DEFAULT_BUCKET_NAME = 'devopsdaily-media';

const FEATURED_THRESHOLD_BYTES = 200 * 1024; // 200 KB
const INLINE_THRESHOLD_BYTES = 300 * 1024; // 300 KB
const TARGET_MAX_WIDTH = 1600;
const TARGET_QUALITY = 85;

function parseArgs(argv) {
    const args = {
        dryRun: true,
        apply: false,
        confirmApply: false,
        source: 'auto', // auto | d1 | public-api
        apiBase: DEFAULT_API_BASE,
        outDir: DEFAULT_OUT_DIR,
        featuredThresholdBytes: FEATURED_THRESHOLD_BYTES,
        inlineThresholdBytes: INLINE_THRESHOLD_BYTES,
        maxWidth: TARGET_MAX_WIDTH,
        quality: TARGET_QUALITY,
        manifestPath: '',
    };

    for (const arg of argv) {
        if (arg === '--apply') {
            args.apply = true;
            args.dryRun = false;
        } else if (arg === '--confirm-apply') {
            args.confirmApply = true;
        } else if (arg === '--dry-run') {
            args.dryRun = true;
            args.apply = false;
        } else if (arg.startsWith('--source=')) {
            args.source = arg.slice('--source='.length);
        } else if (arg.startsWith('--api-base=')) {
            args.apiBase = arg.slice('--api-base='.length).replace(/\/+$/, '');
        } else if (arg.startsWith('--out-dir=')) {
            args.outDir = path.resolve(arg.slice('--out-dir='.length));
        } else if (arg.startsWith('--manifest=')) {
            args.manifestPath = path.resolve(arg.slice('--manifest='.length));
        } else if (arg.startsWith('--max-width=')) {
            args.maxWidth = Number(arg.slice('--max-width='.length)) || TARGET_MAX_WIDTH;
        } else if (arg.startsWith('--quality=')) {
            args.quality = Number(arg.slice('--quality='.length)) || TARGET_QUALITY;
        }
    }

    return args;
}

function execWrangler(wranglerArgs, opts = {}) {
    const localJs = path.join(SERVER_ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    if (fs.existsSync(localJs)) {
        return execFileSync(process.execPath, [localJs, ...wranglerArgs], {
            cwd: SERVER_ROOT,
            encoding: 'utf8',
            stdio: opts.stdio || ['ignore', 'pipe', 'pipe'],
            shell: false,
            maxBuffer: 50 * 1024 * 1024,
        });
    }
    return execFileSync('wrangler', wranglerArgs, {
        cwd: SERVER_ROOT,
        encoding: 'utf8',
        stdio: opts.stdio || ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
        maxBuffer: 50 * 1024 * 1024,
    });
}

function checkWranglerAuth() {
    try {
        const out = execWrangler(['whoami']);
        const authenticated = !/not authenticated/i.test(out);
        const method = !authenticated
            ? 'none'
            : /OAuth Token/i.test(out)
                ? 'oauth'
                : /API Token/i.test(out)
                    ? 'api-token'
                    : 'authenticated';
        return { authenticated, method };
    } catch {
        return {
            authenticated: false,
            method: 'none',
        };
    }
}

function runD1Select(sql) {
    const raw = execWrangler([
        'd1',
        'execute',
        DEFAULT_DB_NAME,
        '--remote',
        '--json',
        '--command',
        sql,
    ]);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed[0]?.results ? parsed[0].results : [];
}

function extractMediaKeyFromUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return null;
    try {
        const full = urlStr.startsWith('http://') || urlStr.startsWith('https://')
            ? urlStr
            : `${DEFAULT_API_BASE}${urlStr.startsWith('/') ? '' : '/'}${urlStr}`;
        const parsed = new URL(full);
        if (parsed.pathname === '/api/v1/media/object') {
            const key = parsed.searchParams.get('key');
            return key ? key.trim() : null;
        }
        return null;
    } catch {
        return null;
    }
}

function extractImgUrlsFromHtml(html) {
    if (!html || typeof html !== 'string') return [];
    const counts = new Map();
    const add = (url) => {
        if (!url) return;
        counts.set(url, (counts.get(url) || 0) + 1);
    };

    const imgRegex = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = imgRegex.exec(html)) !== null) {
        add(m[1]);
    }
    const mdImgRegex = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    while ((m = mdImgRegex.exec(html)) !== null) {
        add(m[1]);
    }
    return [...counts.entries()].map(([url, count]) => ({ url, count }));
}

function extractMediaUrlsFromText(text) {
    if (!text || typeof text !== 'string') return [];
    const counts = new Map();
    const mediaUrlRegex = /(?:https?:\/\/[^\s"'<>\\)]+)?\/api\/v1\/media\/object\?key=[^\s"'<>\\)]+/gi;
    let m;
    while ((m = mediaUrlRegex.exec(text)) !== null) {
        const raw = m[0];
        counts.set(raw, (counts.get(raw) || 0) + 1);
    }
    return [...counts.entries()].map(([url, count]) => ({ url, count }));
}

function countExactOccurrences(haystack, needle) {
    if (!haystack || !needle || typeof haystack !== 'string') return 0;
    let count = 0;
    let pos = 0;
    while ((pos = haystack.indexOf(needle, pos)) !== -1) {
        count += 1;
        pos += needle.length;
    }
    return count;
}

function buildNewWebpKey(oldKey, maxWidth) {
    const parsed = path.posix.parse(oldKey);
    const cleanBase = parsed.name.replace(/-w\d+$/i, '');
    return path.posix.join(parsed.dir, `${cleanBase}-w${maxWidth}.webp`);
}

function buildMediaUrl(apiBase, key, preserveAbsolute) {
    const relative = `/api/v1/media/object?key=${encodeURIComponent(key)}`;
    return preserveAbsolute ? `${apiBase}${relative}` : relative;
}

async function fetchJson(url) {
    const res = await fetch(url, {
        headers: { 'User-Agent': 'DailyDevOps-Image-Migration-DryRun/1.0' },
    });
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.json();
}

async function collectReferencesFromD1() {
    const posts = runD1Select(
        'SELECT id, slug, status, featured_image, content, content_html, content_json FROM posts'
    );
    const translations = runD1Select(
        'SELECT id, post_id, locale, slug, status, featured_image, og_image, content, content_html, content_json FROM post_translations'
    );
    const seoSettings = runD1Select(
        'SELECT id, post_id, page_type, og_image FROM seo_settings'
    );
    const users = runD1Select(
        "SELECT id, role, avatar FROM users WHERE avatar IS NOT NULL AND avatar != ''"
    );

    const statusCounts = {
        posts: {},
        post_translations: {},
    };

    const refs = [];
    for (const p of posts) {
        statusCounts.posts[p.status || 'UNKNOWN'] =
            (statusCounts.posts[p.status || 'UNKNOWN'] || 0) + 1;

        if (p.featured_image) {
            refs.push({
                table: 'posts',
                column: 'featured_image',
                rowId: p.id,
                slug: p.slug,
                locale: 'vi',
                status: p.status,
                kind: 'featured',
                rawUrl: p.featured_image,
                occurrenceCount: 1,
            });
        }
        for (const col of ['content', 'content_html', 'content_json']) {
            const val = p[col];
            if (!val) continue;
            const found =
                col === 'content_json'
                    ? extractMediaUrlsFromText(val)
                    : extractImgUrlsFromHtml(val);
            for (const item of found) {
                refs.push({
                    table: 'posts',
                    column: col,
                    rowId: p.id,
                    slug: p.slug,
                    locale: 'vi',
                    status: p.status,
                    kind: 'inline',
                    rawUrl: item.url,
                    occurrenceCount: Math.max(1, countExactOccurrences(val, item.url)),
                });
            }
        }
    }

    for (const t of translations) {
        statusCounts.post_translations[t.status || 'UNKNOWN'] =
            (statusCounts.post_translations[t.status || 'UNKNOWN'] || 0) + 1;

        if (t.featured_image) {
            refs.push({
                table: 'post_translations',
                column: 'featured_image',
                rowId: t.id,
                postId: t.post_id,
                slug: t.slug,
                locale: t.locale,
                status: t.status,
                kind: 'featured',
                rawUrl: t.featured_image,
                occurrenceCount: 1,
            });
        }
        if (t.og_image) {
            refs.push({
                table: 'post_translations',
                column: 'og_image',
                rowId: t.id,
                postId: t.post_id,
                slug: t.slug,
                locale: t.locale,
                status: t.status,
                kind: 'og',
                rawUrl: t.og_image,
                occurrenceCount: 1,
            });
        }
        for (const col of ['content', 'content_html', 'content_json']) {
            const val = t[col];
            if (!val) continue;
            const found =
                col === 'content_json'
                    ? extractMediaUrlsFromText(val)
                    : extractImgUrlsFromHtml(val);
            for (const item of found) {
                refs.push({
                    table: 'post_translations',
                    column: col,
                    rowId: t.id,
                    postId: t.post_id,
                    slug: t.slug,
                    locale: t.locale,
                    status: t.status,
                    kind: 'inline',
                    rawUrl: item.url,
                    occurrenceCount: Math.max(1, countExactOccurrences(val, item.url)),
                });
            }
        }
    }

    for (const s of seoSettings) {
        if (s.og_image) {
            refs.push({
                table: 'seo_settings',
                column: 'og_image',
                rowId: s.id,
                postId: s.post_id || null,
                slug: s.page_type || null,
                locale: 'vi',
                status: 'ACTIVE',
                kind: 'og',
                rawUrl: s.og_image,
                occurrenceCount: 1,
            });
        }
    }

    for (const u of users) {
        if (u.avatar) {
            refs.push({
                table: 'users',
                column: 'avatar',
                rowId: u.id,
                postId: null,
                slug: `user:${u.role}`,
                locale: 'global',
                status: 'ACTIVE',
                kind: 'avatar',
                rawUrl: u.avatar,
                occurrenceCount: 1,
            });
        }
    }

    return {
        source: 'd1',
        summaryCounts: {
            postsScanned: posts.length,
            translationsScanned: translations.length,
            seoSettingsScanned: seoSettings.length,
            usersWithAvatarScanned: users.length,
            statusCounts,
        },
        refs,
    };
}

async function collectReferencesFromPublicApi(apiBase) {
    const locales = ['vi', 'en'];
    const refs = [];
    const scannedSlugs = new Set();
    let postsScanned = 0;
    let translationsScanned = 0;

    for (const locale of locales) {
        const listPayload = await fetchJson(
            `${apiBase}/api/v1/posts/published?limit=100&page=1&locale=${locale}`
        );
        const list = Array.isArray(listPayload?.data?.data)
            ? listPayload.data.data
            : Array.isArray(listPayload?.data)
                ? listPayload.data
                : [];

        for (const item of list) {
            if (!item?.slug) continue;
            const detailPayload = await fetchJson(
                `${apiBase}/api/v1/posts/slug/${encodeURIComponent(item.slug)}?locale=${locale}`
            );
            const post = detailPayload?.data;
            if (!post) continue;

            const isEn = locale === 'en';
            const table = isEn ? 'post_translations' : 'posts';
            if (isEn) translationsScanned += 1;
            else postsScanned += 1;
            scannedSlugs.add(`${locale}:${post.slug}`);

            if (post.featuredImage) {
                refs.push({
                    table,
                    column: 'featured_image',
                    rowId: post.id,
                    postId: post.id,
                    slug: post.slug,
                    locale,
                    status: post.status || 'PUBLISHED',
                    kind: 'featured',
                    rawUrl: post.featuredImage,
                });
            }

            if (post.seoSetting?.ogImage) {
                refs.push({
                    table: isEn ? 'post_translations' : 'seo_settings',
                    column: 'og_image',
                    rowId: post.seoSetting.id || post.id,
                    postId: post.id,
                    slug: post.slug,
                    locale,
                    status: post.status || 'PUBLISHED',
                    kind: 'og',
                    rawUrl: post.seoSetting.ogImage,
                });
            }

            const htmlImgs = extractImgUrlsFromHtml(post.contentHtml || post.content || '');
            for (const item of htmlImgs) {
                refs.push({
                    table,
                    column: post.contentHtml ? 'content_html' : 'content',
                    rowId: post.id,
                    postId: post.id,
                    slug: post.slug,
                    locale,
                    status: post.status || 'PUBLISHED',
                    kind: 'inline',
                    rawUrl: item.url,
                    occurrenceCount: item.count,
                });
            }
        }
    }

    return {
        source: 'public-api',
        summaryCounts: {
            postsScanned,
            translationsScanned,
            seoSettingsScanned: 0,
            uniqueLocaleSlugs: scannedSlugs.size,
        },
        refs,
    };
}

function inspectAndTestConvertWithPython(inputPath, outputWebpPath, maxWidth, quality) {
    const pyCode = [
        'import json, os, sys',
        'from PIL import Image, ImageOps',
        'in_p, out_p, max_w, q = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])',
        'im = Image.open(in_p)',
        'orig_fmt = im.format or "UNKNOWN"',
        'im = ImageOps.exif_transpose(im)',
        'orig_w, orig_h = im.size',
        'longest = max(orig_w, orig_h)',
        'scale = (max_w / longest) if longest > max_w else 1.0',
        'new_w = max(1, round(orig_w * scale))',
        'new_h = max(1, round(orig_h * scale))',
        'if scale < 1.0:',
        '    out_im = im.resize((new_w, new_h), Image.Resampling.LANCZOS)',
        'else:',
        '    out_im = im',
        'if out_im.mode not in ("RGB", "RGBA"):',
        '    out_im = out_im.convert("RGBA" if "A" in out_im.getbands() else "RGB")',
        'out_im.save(out_p, format="WEBP", quality=q, method=6)',
        'print(json.dumps({"origFormat": orig_fmt, "origWidth": orig_w, "origHeight": orig_h, "webpWidth": new_w, "webpHeight": new_h, "webpBytes": os.path.getsize(out_p)}))',
    ].join('\n');

    const stdout = execFileSync(
        'python',
        ['-c', pyCode, inputPath, outputWebpPath, String(maxWidth), String(quality)],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return JSON.parse(stdout.trim());
}

function formatKB(bytes) {
    return `${(bytes / 1024).toFixed(1)} KB`;
}

function renderMarkdownReport(manifest) {
    const lines = [
        '# Dry-Run Report: Heavy R2 Image -> WebP Migration',
        '',
        `- **Generated at:** \`${manifest.generatedAt}\``,
        `- **Mode:** \`${manifest.mode}\` (read-only — NO R2 upload/delete, NO D1 UPDATE, NO cache bump)`,
        `- **Data source used:** \`${manifest.dataSource}\``,
        `- **Wrangler auth status:** \`${manifest.wranglerAuth.authenticated ? 'AUTHENTICATED' : 'NOT_AUTHENTICATED'}\``,
        `- **Target parameters:** \`maxWidth=${manifest.config.maxWidth}px\`, \`format=webp\`, \`quality=${manifest.config.quality}\``,
        `- **Thresholds:** featured/OG \`> ${formatKB(manifest.config.featuredThresholdBytes)}\`, inline \`> ${formatKB(manifest.config.inlineThresholdBytes)}\``,
        '',
    ];

    if (!manifest.wranglerAuth.authenticated) {
        lines.push(
            '> **Lưu ý quyền Wrangler/D1/R2:** Máy hiện tại chưa đăng nhập Wrangler (`wrangler whoami` báo chưa xác thực). ' +
                'Bản dry-run này quét qua Public API read-only (`vi` + `en` bài viết đã xuất bản). ' +
                'Trước khi chạy `--apply` (hoặc để quét luôn bài `DRAFT`/`SCHEDULED` và `seo_settings` trong D1), cần đăng nhập Wrangler (`npx wrangler login` hoặc cấp `CLOUDFLARE_API_TOKEN` có quyền D1 Read/Write & R2 Object Read/Write) rồi chạy lại `node scripts/migrate-heavy-images-to-webp.js --dry-run --source=d1`.',
            ''
        );
    }

    lines.push(
        '## 1. Tổng quan quét dữ liệu',
        '',
        `- Bài viết/bản dịch đã quét: \`${manifest.summary.postsScanned}\` (\`posts\`) + \`${manifest.summary.translationsScanned}\` (\`post_translations\`) + \`${manifest.summary.seoSettingsScanned || 0}\` (\`seo_settings\`)${typeof manifest.summary.usersWithAvatarScanned === 'number' ? ` + \`${manifest.summary.usersWithAvatarScanned}\` (\`users.avatar\`)` : ''}`,
        `- Tổng số ảnh R2 duy nhất được tham chiếu: \`${manifest.summary.uniqueImagesInspected}\``,
        `- Tổng số ảnh vượt ngưỡng cần migrate: **\`${manifest.summary.candidatesCount}\`**`,
        `- Tổng dung lượng gốc (candidates): **${formatKB(manifest.summary.totalOriginalBytes)}**`,
        `- Tổng dung lượng WebP sau convert thử local: **${formatKB(manifest.summary.totalWebpBytes)}**`,
        `- Dự kiến tiết kiệm: **${formatKB(manifest.summary.totalSavedBytes)} (${manifest.summary.totalSavedPercent}%)**`,
        `- Tổng số tham chiếu DB (table/column/row) dự kiến cập nhật: **\`${manifest.summary.totalDbReferencesAffected}\`** (trên **\`${manifest.summary.distinctDbRowsAffected}\`** dòng DB duy nhất, tổng **\`${manifest.summary.totalUrlOccurrences}\`** lần xuất hiện URL)`,
        '',
        '## 2. Danh sách ảnh cần migrate (Candidates)',
        '',
        '| # | Kind | Slug / Nơi tham chiếu | Old Size | Real Format & Dims | Local WebP Test (<=1600px, q85) | Tiết kiệm | Proposed `newKey` | `newKey` R2 status |',
        '| --- | --- | --- | ---: | --- | ---: | ---: | --- | --- |'
    );

    manifest.candidates.forEach((c, idx) => {
        const refSummary = c.references
            .map((r) => `${r.table}.${r.column} (${r.locale}:${r.slug || r.rowId}, ×${r.occurrenceCount || 1})`)
            .join('<br>');
        lines.push(
            `| ${idx + 1} | \`${c.kinds.join(', ')}\` | ${refSummary} | **${formatKB(c.originalBytes)}** | \`${c.realFormat}\` (${c.headerContentType}) · \`${c.originalWidth}×${c.originalHeight}\` | **${formatKB(c.webpBytes)}** (\`${c.webpWidth}×${c.webpHeight}\`) | **−${c.savedPercent}%** | \`${c.newKey}\` | \`${c.newKeyExistsOnR2 ? 'CONFLICT_EXISTS' : 'AVAILABLE'}\` |`
        );
    });

    lines.push(
        '',
        '## 3. Chi tiết ánh xạ Rollback (`newUrl` → `oldUrl`)',
        ''
    );

    for (const c of manifest.candidates) {
        lines.push(
            `### \`${c.oldKey}\``,
            `- **oldUrl:** \`${c.oldUrl}\``,
            `- **newKey:** \`${c.newKey}\` (\`${c.newKeyExistsOnR2 ? 'CONFLICT_EXISTS' : 'AVAILABLE'}\`)`,
            `- **newUrl:** \`${c.newUrl}\``,
            `- **Tổng số lần xuất hiện \`oldUrl\`:** \`${c.totalOccurrences}\``,
            `- **Các cột/dòng DB bị ảnh hưởng (${c.references.length}):**`
        );
        for (const r of c.references) {
            lines.push(
                `  - \`${r.table}.${r.column}\` · rowId=\`${r.rowId}\` · status=\`${r.status}\` · locale=\`${r.locale}\` · slug=\`${r.slug || ''}\` · kind=\`${r.kind}\` · occurrences=\`${r.occurrenceCount || 1}\``
            );
        }
        lines.push('');
    }

    lines.push(
        '## 4. Ảnh inline & featured dưới ngưỡng (không cần migrate)',
        '',
        `| Kind | Count | Largest | Note |`,
        `| --- | ---: | ---: | --- |`,
        `| Featured / OG \`<= ${formatKB(manifest.config.featuredThresholdBytes)}\` | ${manifest.skippedSummary.featuredBelowThreshold} | ${formatKB(manifest.skippedSummary.maxSkippedFeaturedBytes)} | Đã nhẹ, giữ nguyên |`,
        `| Inline \`<= ${formatKB(manifest.config.inlineThresholdBytes)}\` | ${manifest.skippedSummary.inlineBelowThreshold} | ${formatKB(manifest.skippedSummary.maxSkippedInlineBytes)} | Đã nhẹ, giữ nguyên |`,
        `| Non-R2 / External / GIF | ${manifest.skippedSummary.nonR2OrGif} | — | Ngoài phạm vi R2 WebP |`,
        '',
        '## 5. Kế hoạch Rollback khi `--apply` sau này',
        '',
        '1. **Không bao giờ ghi đè hoặc xóa `oldKey`** khi `--apply`; giữ nguyên object cũ trên R2 tối thiểu 7–14 ngày.',
        '2. Nếu phát hiện lỗi hiển thị/URL sau `--apply`, chạy ngược câu `UPDATE` theo trường `oldUrl` trong manifest JSON này cho từng `(table, column, rowId)` rồi bump `edge_cache_version` trong `system_settings`.',
        ''
    );

    return lines.join('\n');
}

async function runDryRun(args) {
    const wranglerAuth = checkWranglerAuth();
    let sourceMode = args.source;
    if (sourceMode === 'auto') {
        sourceMode = wranglerAuth.authenticated ? 'd1' : 'public-api';
    }

    if (sourceMode === 'd1' && !wranglerAuth.authenticated) {
        console.error(
            '[ERROR] --source=d1 requires an authenticated Wrangler session. Run `npx wrangler login` or set CLOUDFLARE_API_TOKEN.'
        );
        process.exit(2);
    }

    console.log(`[dry-run] Wrangler authenticated: ${wranglerAuth.authenticated}`);
    console.log(`[dry-run] Collecting image references from source: ${sourceMode}`);

    const collected =
        sourceMode === 'd1'
            ? await collectReferencesFromD1()
            : await collectReferencesFromPublicApi(args.apiBase);

    // Group references by R2 media key
    const byKey = new Map();
    let nonR2OrGif = 0;

    for (const ref of collected.refs) {
        const key = extractMediaKeyFromUrl(ref.rawUrl);
        if (!key) {
            nonR2OrGif += 1;
            continue;
        }
        if (/\.gif$/i.test(key)) {
            nonR2OrGif += 1;
            continue;
        }
        if (!byKey.has(key)) {
            byKey.set(key, {
                oldKey: key,
                sampleRawUrl: ref.rawUrl,
                references: [],
            });
        }
        const entry = byKey.get(key);
        const dup = entry.references.some(
            (r) =>
                r.table === ref.table &&
                r.column === ref.column &&
                r.rowId === ref.rowId &&
                r.locale === ref.locale &&
                r.kind === ref.kind &&
                r.rawUrl === ref.rawUrl
        );
        if (!dup) {
            entry.references.push(ref);
        }
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dailydevops-img-dryrun-'));
    const candidates = [];
    const skipped = [];
    let featuredBelowThreshold = 0;
    let maxSkippedFeaturedBytes = 0;
    let inlineBelowThreshold = 0;
    let maxSkippedInlineBytes = 0;

    try {
        let index = 0;
        for (const [oldKey, entry] of byKey.entries()) {
            index += 1;
            const fetchUrl = `${args.apiBase}/api/v1/media/object?key=${encodeURIComponent(oldKey)}`;
            const res = await fetch(fetchUrl, {
                headers: { 'User-Agent': 'DailyDevOps-Image-Migration-DryRun/1.0' },
            });
            if (!res.ok) {
                skipped.push({ oldKey, fetchUrl, error: `HTTP ${res.status}` });
                continue;
            }
            const buf = Buffer.from(await res.arrayBuffer());
            const headerContentType = res.headers.get('content-type') || 'unknown';
            const kinds = [...new Set(entry.references.map((r) => r.kind))];
            const isFeaturedOrOg =
                kinds.includes('featured') ||
                kinds.includes('og') ||
                kinds.includes('avatar');
            const threshold = isFeaturedOrOg
                ? args.featuredThresholdBytes
                : args.inlineThresholdBytes;

            if (buf.length <= threshold) {
                if (isFeaturedOrOg) {
                    featuredBelowThreshold += 1;
                    maxSkippedFeaturedBytes = Math.max(maxSkippedFeaturedBytes, buf.length);
                } else {
                    inlineBelowThreshold += 1;
                    maxSkippedInlineBytes = Math.max(maxSkippedInlineBytes, buf.length);
                }
                skipped.push({
                    oldKey,
                    kinds,
                    originalBytes: buf.length,
                    headerContentType,
                    reason: 'below-threshold',
                });
                continue;
            }

            const inFile = path.join(tempDir, `in-${index}.bin`);
            const outFile = path.join(tempDir, `out-${index}.webp`);
            fs.writeFileSync(inFile, buf);

            const conversion = inspectAndTestConvertWithPython(
                inFile,
                outFile,
                args.maxWidth,
                args.quality
            );

            const newKey = buildNewWebpKey(oldKey, args.maxWidth);
            const preserveAbsolute =
                entry.sampleRawUrl.startsWith('http://') ||
                entry.sampleRawUrl.startsWith('https://');
            const oldUrl = buildMediaUrl(args.apiBase, oldKey, preserveAbsolute);
            const newUrl = buildMediaUrl(args.apiBase, newKey, preserveAbsolute);
            const savedBytes = Math.max(0, buf.length - conversion.webpBytes);
            const savedPercent =
                buf.length > 0 ? Number(((savedBytes / buf.length) * 100).toFixed(1)) : 0;

            // Read-only check: verify newKey does not already exist on R2 (via media endpoint HEAD)
            const newKeyCheckRes = await fetch(
                `${args.apiBase}/api/v1/media/object?key=${encodeURIComponent(newKey)}`,
                {
                    method: 'HEAD',
                    headers: { 'User-Agent': 'DailyDevOps-Image-Migration-DryRun/1.0' },
                }
            );
            const newKeyExistsOnR2 = newKeyCheckRes.status !== 404;

            const normalizedRefs = entry.references.map((r) => ({
                table: r.table,
                column: r.column,
                rowId: r.rowId,
                postId: r.postId || r.rowId,
                slug: r.slug || null,
                locale: r.locale,
                status: r.status,
                kind: r.kind,
                rawUrl: r.rawUrl,
                occurrenceCount: r.occurrenceCount || 1,
            }));
            const totalOccurrences = normalizedRefs.reduce(
                (acc, r) => acc + (r.occurrenceCount || 1),
                0
            );

            candidates.push({
                oldKey,
                newKey,
                newKeyExistsOnR2,
                oldUrl,
                newUrl,
                oldRelativeUrl: `/api/v1/media/object?key=${encodeURIComponent(oldKey)}`,
                newRelativeUrl: `/api/v1/media/object?key=${encodeURIComponent(newKey)}`,
                kinds,
                headerContentType,
                realFormat: conversion.origFormat,
                originalBytes: buf.length,
                originalWidth: conversion.origWidth,
                originalHeight: conversion.origHeight,
                webpBytes: conversion.webpBytes,
                webpWidth: conversion.webpWidth,
                webpHeight: conversion.webpHeight,
                savedBytes,
                savedPercent,
                totalOccurrences,
                references: normalizedRefs,
            });
        }
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }

    candidates.sort((a, b) => b.originalBytes - a.originalBytes);

    const totalOriginalBytes = candidates.reduce((acc, c) => acc + c.originalBytes, 0);
    const totalWebpBytes = candidates.reduce((acc, c) => acc + c.webpBytes, 0);
    const totalSavedBytes = Math.max(0, totalOriginalBytes - totalWebpBytes);
    const totalSavedPercent =
        totalOriginalBytes > 0
            ? Number(((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1))
            : 0;
    const totalDbReferencesAffected = candidates.reduce(
        (acc, c) => acc + c.references.length,
        0
    );
    const totalUrlOccurrences = candidates.reduce(
        (acc, c) => acc + (c.totalOccurrences || 0),
        0
    );
    const distinctRows = new Set();
    for (const c of candidates) {
        for (const r of c.references) {
            distinctRows.add(`${r.table}:${r.rowId}`);
        }
    }
    const rollbackMap = {};
    for (const c of candidates) {
        rollbackMap[c.newUrl] = c.oldUrl;
        rollbackMap[c.newRelativeUrl] = c.oldRelativeUrl;
    }

    const manifest = {
        schemaVersion: 2,
        generatedAt: new Date().toISOString(),
        mode: 'dry-run',
        dataSource: collected.source,
        wranglerAuth,
        config: {
            dbName: DEFAULT_DB_NAME,
            bucketName: DEFAULT_BUCKET_NAME,
            apiBase: args.apiBase,
            maxWidth: args.maxWidth,
            quality: args.quality,
            featuredThresholdBytes: args.featuredThresholdBytes,
            inlineThresholdBytes: args.inlineThresholdBytes,
        },
        summary: {
            ...collected.summaryCounts,
            uniqueImagesInspected: byKey.size,
            candidatesCount: candidates.length,
            totalOriginalBytes,
            totalWebpBytes,
            totalSavedBytes,
            totalSavedPercent,
            totalDbReferencesAffected,
            distinctDbRowsAffected: distinctRows.size,
            totalUrlOccurrences,
        },
        skippedSummary: {
            featuredBelowThreshold,
            maxSkippedFeaturedBytes,
            inlineBelowThreshold,
            maxSkippedInlineBytes,
            nonR2OrGif,
        },
        rollbackMap,
        candidates,
        skipped,
    };

    fs.mkdirSync(args.outDir, { recursive: true });
    const jsonPath = path.join(args.outDir, 'heavy-image-migration-dry-run.json');
    const mdPath = path.join(args.outDir, 'heavy-image-migration-dry-run.md');
    fs.writeFileSync(jsonPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    fs.writeFileSync(mdPath, renderMarkdownReport(manifest), 'utf8');

    console.log(`[dry-run] Wrote JSON manifest: ${jsonPath}`);
    console.log(`[dry-run] Wrote Markdown report: ${mdPath}`);
    console.log(
        `[dry-run] Candidates: ${candidates.length} | Original: ${formatKB(totalOriginalBytes)} -> Local WebP: ${formatKB(totalWebpBytes)} (-${totalSavedPercent}%) | DB refs: ${totalDbReferencesAffected}`
    );
}

async function runApply(args) {
    if (!args.confirmApply) {
        console.error(
            '[BLOCKED] Refusing to run --apply without explicit --confirm-apply flag. Review the dry-run manifest first.'
        );
        process.exit(2);
    }

    const wranglerAuth = checkWranglerAuth();
    if (!wranglerAuth.authenticated) {
        console.error(
            '[BLOCKED] Wrangler is not authenticated. Run `npx wrangler login` or set CLOUDFLARE_API_TOKEN before --apply.'
        );
        process.exit(2);
    }

    const manifestFile =
        args.manifestPath ||
        path.join(args.outDir, 'heavy-image-migration-dry-run.json');
    if (!fs.existsSync(manifestFile)) {
        console.error(`[BLOCKED] Manifest not found: ${manifestFile}. Run --dry-run first.`);
        process.exit(2);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    if (manifest.dataSource !== 'd1') {
        console.error(
            '[BLOCKED] Manifest was generated from public-api, not authoritative D1. Re-run with `--dry-run --source=d1` after authenticating Wrangler before applying.'
        );
        process.exit(2);
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dailydevops-img-apply-'));
    const uploadedNewKeys = [];
    const verifiedUploads = [];
    const completedDbUpdates = [];

    try {
        const candidates = manifest.candidates || [];
        if (candidates.length === 0) {
            console.log('[apply] Manifest has 0 candidates. Nothing to apply.');
            return;
        }

        // ============================================================
        // STAGE 1 (R2 ONLY): Convert, upload ALL newKeys, verify 100%
        // ZERO D1 writes happen in this stage.
        // ============================================================
        console.log(`[apply] Stage 1/2: Converting, uploading, and verifying ${candidates.length} R2 WebP objects (no D1 writes yet)...`);
        let idx = 0;
        for (const item of candidates) {
            idx += 1;
            if (item.newKey === item.oldKey) {
                throw new Error(`Safety violation: newKey equals oldKey (${item.oldKey})`);
            }
            const preCheckRes = await fetch(
                `${args.apiBase}/api/v1/media/object?key=${encodeURIComponent(item.newKey)}`,
                { method: 'HEAD' }
            );
            if (preCheckRes.status !== 404) {
                throw new Error(
                    `Collision detected: newKey already exists on R2 (${item.newKey}, HTTP ${preCheckRes.status}). Uploaded so far: ${JSON.stringify(uploadedNewKeys)}`
                );
            }

            const fetchUrl = `${args.apiBase}/api/v1/media/object?key=${encodeURIComponent(item.oldKey)}`;
            const res = await fetch(fetchUrl);
            if (!res.ok) {
                throw new Error(
                    `Failed to download ${item.oldKey}: HTTP ${res.status}. Uploaded so far: ${JSON.stringify(uploadedNewKeys)}`
                );
            }
            const inFile = path.join(tempDir, `src-${idx}.bin`);
            const outFile = path.join(tempDir, `out-${idx}.webp`);
            fs.writeFileSync(inFile, Buffer.from(await res.arrayBuffer()));
            const localConv = inspectAndTestConvertWithPython(
                inFile,
                outFile,
                args.maxWidth,
                args.quality
            );

            // Upload NEW key to R2 (never overwrite or delete oldKey)
            execWrangler(
                [
                    'r2',
                    'object',
                    'put',
                    `${DEFAULT_BUCKET_NAME}/${item.newKey}`,
                    '--file',
                    outFile,
                    '--content-type',
                    'image/webp',
                    '--cache-control',
                    'public, max-age=31536000, immutable',
                    '--remote',
                ],
                { stdio: 'inherit' }
            );
            uploadedNewKeys.push(item.newKey);

            // Verify newly uploaded object via live media endpoint: 200, image/webp, exact bytes & pixels
            const verifyUrl = `${args.apiBase}/api/v1/media/object?key=${encodeURIComponent(item.newKey)}`;
            const verifyRes = await fetch(verifyUrl, {
                headers: { 'User-Agent': 'DailyDevOps-Image-Migration-Verify/1.0' },
            });
            const verifyCt = (verifyRes.headers.get('content-type') || '').toLowerCase();
            const verifyCc = verifyRes.headers.get('cache-control') || '';
            if (!verifyRes.ok || !verifyCt.includes('image/webp')) {
                throw new Error(
                    `Uploaded R2 object verification failed (HTTP ${verifyRes.status}, content-type=${verifyCt}) for ${verifyUrl}. Uploaded so far: ${JSON.stringify(uploadedNewKeys)}`
                );
            }
            const verifyBuf = Buffer.from(await verifyRes.arrayBuffer());
            const verifyFile = path.join(tempDir, `verify-${idx}.webp`);
            fs.writeFileSync(verifyFile, verifyBuf);
            const verifyInspect = inspectAndTestConvertWithPython(
                verifyFile,
                path.join(tempDir, `verify-noop-${idx}.webp`),
                args.maxWidth,
                args.quality
            );

            if (verifyBuf.length !== localConv.webpBytes) {
                throw new Error(
                    `Byte length mismatch after R2 upload for ${item.newKey}: got ${verifyBuf.length}, expected ${localConv.webpBytes}. Uploaded so far: ${JSON.stringify(uploadedNewKeys)}`
                );
            }
            if (
                verifyInspect.origFormat !== 'WEBP' ||
                verifyInspect.origWidth !== item.webpWidth ||
                verifyInspect.origHeight !== item.webpHeight
            ) {
                throw new Error(
                    `Image decode/pixel mismatch for ${item.newKey}: got ${verifyInspect.origFormat} ${verifyInspect.origWidth}x${verifyInspect.origHeight}, expected WEBP ${item.webpWidth}x${item.webpHeight}. Uploaded so far: ${JSON.stringify(uploadedNewKeys)}`
                );
            }

            verifiedUploads.push({
                newKey: item.newKey,
                verifyUrl,
                status: verifyRes.status,
                contentType: verifyCt,
                cacheControl: verifyCc,
                bytes: verifyBuf.length,
                width: verifyInspect.origWidth,
                height: verifyInspect.origHeight,
            });
            console.log(
                `[apply] Verified (${idx}/${candidates.length}): ${item.newKey} -> HTTP ${verifyRes.status}, ${verifyCt}, ${formatKB(verifyBuf.length)}, ${verifyInspect.origWidth}x${verifyInspect.origHeight}`
            );
        }

        console.log(`[apply] All ${verifiedUploads.length}/${candidates.length} R2 objects uploaded and verified OK.`);

        // ============================================================
        // STAGE 2 (D1 ONLY): Update 11 columns across 4 rows, then bump cache
        // ============================================================
        console.log('[apply] Stage 2/2: Updating D1 rows from manifest...');
        const beforeCacheRows = runD1Select(
            "SELECT key, value, updated_at FROM system_settings WHERE key = 'edge_cache_version'"
        );
        const beforeCacheVersion = beforeCacheRows[0]?.value ?? null;
        console.log(`[apply] edge_cache_version BEFORE: ${beforeCacheVersion === null ? '(not set)' : beforeCacheVersion}`);

        const allowedTables = new Set(['posts', 'post_translations', 'seo_settings', 'users']);
        for (const item of candidates) {
            for (const ref of item.references || []) {
                if (!allowedTables.has(ref.table)) {
                    throw new Error(`Refusing to update disallowed table: ${ref.table}`);
                }
                const escapedOld = ref.rawUrl.replace(/'/g, "''");
                const replacementUrl = ref.rawUrl.startsWith('http')
                    ? item.newUrl
                    : item.newRelativeUrl;
                const escapedNew = replacementUrl.replace(/'/g, "''");
                const escapedId = String(ref.rowId).replace(/'/g, "''");

                const sql =
                    ref.kind === 'inline'
                        ? `UPDATE ${ref.table} SET ${ref.column} = REPLACE(${ref.column}, '${escapedOld}', '${escapedNew}') WHERE id = '${escapedId}';`
                        : `UPDATE ${ref.table} SET ${ref.column} = '${escapedNew}' WHERE id = '${escapedId}' AND ${ref.column} = '${escapedOld}';`;

                try {
                    execWrangler(
                        ['d1', 'execute', DEFAULT_DB_NAME, '--remote', '--command', sql],
                        { stdio: 'inherit' }
                    );
                } catch (dbErr) {
                    console.error(
                        `[apply][DB_ERROR] Failed on ${ref.table}.${ref.column} (rowId=${ref.rowId}). Completed DB updates before failure: ${JSON.stringify(completedDbUpdates)}`
                    );
                    throw dbErr;
                }
                completedDbUpdates.push({
                    table: ref.table,
                    column: ref.column,
                    rowId: ref.rowId,
                    slug: ref.slug,
                    oldUrl: ref.rawUrl,
                    newUrl: replacementUrl,
                });
            }
        }

        // Bump edge_cache_version once after all D1 updates succeed
        const nextVersion = `v${Date.now()}`;
        execWrangler(
            [
                'd1',
                'execute',
                DEFAULT_DB_NAME,
                '--remote',
                '--command',
                `INSERT INTO system_settings (id, key, value, "group", updated_at) VALUES ('edge_cache_version', 'edge_cache_version', '${nextVersion}', 'system', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '${nextVersion}', updated_at = datetime('now');`,
            ],
            { stdio: 'inherit' }
        );
        console.log(
            `[apply] Completed ${completedDbUpdates.length} D1 column updates. edge_cache_version: ${beforeCacheVersion === null ? '(not set)' : beforeCacheVersion} -> ${nextVersion}`
        );
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.apply) {
        await runApply(args);
    } else {
        await runDryRun(args);
    }
}

main().catch((err) => {
    console.error('[FATAL]', err);
    process.exit(1);
});
