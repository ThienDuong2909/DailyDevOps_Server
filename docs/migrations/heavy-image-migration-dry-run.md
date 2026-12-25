# Dry-Run Report: Heavy R2 Image -> WebP Migration

- **Generated at:** `2026-12-25T16:18:39.014Z`
- **Mode:** `dry-run` (read-only — NO R2 upload/delete, NO D1 UPDATE, NO cache bump)
- **Data source used:** `d1`
- **Wrangler auth status:** `AUTHENTICATED`
- **Target parameters:** `maxWidth=1600px`, `format=webp`, `quality=85`
- **Thresholds:** featured/OG `> 200.0 KB`, inline `> 300.0 KB`

## 1. Tổng quan quét dữ liệu

- Bài viết/bản dịch đã quét: `14` (`posts`) + `14` (`post_translations`) + `1` (`seo_settings`) + `1` (`users.avatar`)
- Tổng số ảnh R2 duy nhất được tham chiếu: `59`
- Tổng số ảnh vượt ngưỡng cần migrate: **`4`**
- Tổng dung lượng gốc (candidates): **6407.4 KB**
- Tổng dung lượng WebP sau convert thử local: **375.9 KB**
- Dự kiến tiết kiệm: **6031.6 KB (94.1%)**
- Tổng số tham chiếu DB (table/column/row) dự kiến cập nhật: **`11`** (trên **`4`** dòng DB duy nhất, tổng **`11`** lần xuất hiện URL)

## 2. Danh sách ảnh cần migrate (Candidates)

| # | Kind | Slug / Nơi tham chiếu | Old Size | Real Format & Dims | Local WebP Test (<=1600px, q85) | Tiết kiệm | Proposed `newKey` | `newKey` R2 status |
| --- | --- | --- | ---: | --- | ---: | ---: | --- | --- |
| 1 | `featured` | posts.featured_image (vi:tim-hieu-ve-ansible, ×1) | **4298.3 KB** | `PNG` (image/png) · `2816×1536` | **60.8 KB** (`1600×873`) | **−98.6%** | `media/posts/2026-04-12/gemini-generated-image-yc47sdyc47sdyc47-50841bef-b9c1-48c3-9edc-9840789953ef-w1600.webp` | `AVAILABLE` |
| 2 | `featured` | posts.featured_image (vi:tim-hieu-ve-docker, ×1) | **1377.3 KB** | `JPEG` (image/png) · `2816×1536` | **161.6 KB** (`1600×873`) | **−88.3%** | `media/featured-images/2026-04-12/img-0599-90b9bfc1-9e90-41bd-b46b-0ee54a5a6eb6-w1600.webp` | `AVAILABLE` |
| 3 | `inline` | posts.content (vi:tim-hieu-ve-ansible, ×1)<br>posts.content_html (vi:tim-hieu-ve-ansible, ×1)<br>posts.content_json (vi:tim-hieu-ve-ansible, ×1)<br>post_translations.content (en:understanding-ansible, ×1)<br>post_translations.content_html (en:understanding-ansible, ×1) | **392.6 KB** | `PNG` (image/png) · `970×854` | **97.7 KB** (`970×854`) | **−75.1%** | `media/posts/2026-04-03/bff70608-e2bb-4e4f-a36f-c39f8df742c0-799b39f7-ba8b-4f87-b255-0a71bdee37b7-w1600.webp` | `AVAILABLE` |
| 4 | `inline` | posts.content (vi:tim-hieu-ve-docker, ×1)<br>posts.content_html (vi:tim-hieu-ve-docker, ×1)<br>post_translations.content (en:learn-about-docker, ×1)<br>post_translations.content_html (en:learn-about-docker, ×1) | **339.2 KB** | `PNG` (image/png) · `1878×989` | **55.8 KB** (`1600×843`) | **−83.6%** | `media/posts/2026-04-11/image-15-3497fca4-ab6f-4bcd-aa84-777ef320c3b1-w1600.webp` | `AVAILABLE` |

## 3. Chi tiết ánh xạ Rollback (`newUrl` → `oldUrl`)

### `media/posts/2026-04-12/gemini-generated-image-yc47sdyc47sdyc47-50841bef-b9c1-48c3-9edc-9840789953ef.png`
- **oldUrl:** `/api/v1/media/object?key=media%2Fposts%2F2026-04-12%2Fgemini-generated-image-yc47sdyc47sdyc47-50841bef-b9c1-48c3-9edc-9840789953ef.png`
- **newKey:** `media/posts/2026-04-12/gemini-generated-image-yc47sdyc47sdyc47-50841bef-b9c1-48c3-9edc-9840789953ef-w1600.webp` (`AVAILABLE`)
- **newUrl:** `/api/v1/media/object?key=media%2Fposts%2F2026-04-12%2Fgemini-generated-image-yc47sdyc47sdyc47-50841bef-b9c1-48c3-9edc-9840789953ef-w1600.webp`
- **Tổng số lần xuất hiện `oldUrl`:** `1`
- **Các cột/dòng DB bị ảnh hưởng (1):**
  - `posts.featured_image` · rowId=`cmnirj3a80002elu5xi5iwwvx` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-ansible` · kind=`featured` · occurrences=`1`

### `media/featured-images/2026-04-12/img-0599-90b9bfc1-9e90-41bd-b46b-0ee54a5a6eb6.png`
- **oldUrl:** `/api/v1/media/object?key=media%2Ffeatured-images%2F2026-04-12%2Fimg-0599-90b9bfc1-9e90-41bd-b46b-0ee54a5a6eb6.png`
- **newKey:** `media/featured-images/2026-04-12/img-0599-90b9bfc1-9e90-41bd-b46b-0ee54a5a6eb6-w1600.webp` (`AVAILABLE`)
- **newUrl:** `/api/v1/media/object?key=media%2Ffeatured-images%2F2026-04-12%2Fimg-0599-90b9bfc1-9e90-41bd-b46b-0ee54a5a6eb6-w1600.webp`
- **Tổng số lần xuất hiện `oldUrl`:** `1`
- **Các cột/dòng DB bị ảnh hưởng (1):**
  - `posts.featured_image` · rowId=`cmntulqhq000dc7826krfbgde` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-docker` · kind=`featured` · occurrences=`1`

### `media/posts/2026-04-03/bff70608-e2bb-4e4f-a36f-c39f8df742c0-799b39f7-ba8b-4f87-b255-0a71bdee37b7.png`
- **oldUrl:** `/api/v1/media/object?key=media%2Fposts%2F2026-04-03%2Fbff70608-e2bb-4e4f-a36f-c39f8df742c0-799b39f7-ba8b-4f87-b255-0a71bdee37b7.png`
- **newKey:** `media/posts/2026-04-03/bff70608-e2bb-4e4f-a36f-c39f8df742c0-799b39f7-ba8b-4f87-b255-0a71bdee37b7-w1600.webp` (`AVAILABLE`)
- **newUrl:** `/api/v1/media/object?key=media%2Fposts%2F2026-04-03%2Fbff70608-e2bb-4e4f-a36f-c39f8df742c0-799b39f7-ba8b-4f87-b255-0a71bdee37b7-w1600.webp`
- **Tổng số lần xuất hiện `oldUrl`:** `5`
- **Các cột/dòng DB bị ảnh hưởng (5):**
  - `posts.content` · rowId=`cmnirj3a80002elu5xi5iwwvx` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-ansible` · kind=`inline` · occurrences=`1`
  - `posts.content_html` · rowId=`cmnirj3a80002elu5xi5iwwvx` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-ansible` · kind=`inline` · occurrences=`1`
  - `posts.content_json` · rowId=`cmnirj3a80002elu5xi5iwwvx` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-ansible` · kind=`inline` · occurrences=`1`
  - `post_translations.content` · rowId=`cmoiu8g880003lnmrbo17mm7p` · status=`PUBLISHED` · locale=`en` · slug=`understanding-ansible` · kind=`inline` · occurrences=`1`
  - `post_translations.content_html` · rowId=`cmoiu8g880003lnmrbo17mm7p` · status=`PUBLISHED` · locale=`en` · slug=`understanding-ansible` · kind=`inline` · occurrences=`1`

### `media/posts/2026-04-11/image-15-3497fca4-ab6f-4bcd-aa84-777ef320c3b1.png`
- **oldUrl:** `/api/v1/media/object?key=media%2Fposts%2F2026-04-11%2Fimage-15-3497fca4-ab6f-4bcd-aa84-777ef320c3b1.png`
- **newKey:** `media/posts/2026-04-11/image-15-3497fca4-ab6f-4bcd-aa84-777ef320c3b1-w1600.webp` (`AVAILABLE`)
- **newUrl:** `/api/v1/media/object?key=media%2Fposts%2F2026-04-11%2Fimage-15-3497fca4-ab6f-4bcd-aa84-777ef320c3b1-w1600.webp`
- **Tổng số lần xuất hiện `oldUrl`:** `4`
- **Các cột/dòng DB bị ảnh hưởng (4):**
  - `posts.content` · rowId=`cmntulqhq000dc7826krfbgde` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-docker` · kind=`inline` · occurrences=`1`
  - `posts.content_html` · rowId=`cmntulqhq000dc7826krfbgde` · status=`PUBLISHED` · locale=`vi` · slug=`tim-hieu-ve-docker` · kind=`inline` · occurrences=`1`
  - `post_translations.content` · rowId=`cmqrqfmwt000la6dbhpprtpfd` · status=`PUBLISHED` · locale=`en` · slug=`learn-about-docker` · kind=`inline` · occurrences=`1`
  - `post_translations.content_html` · rowId=`cmqrqfmwt000la6dbhpprtpfd` · status=`PUBLISHED` · locale=`en` · slug=`learn-about-docker` · kind=`inline` · occurrences=`1`

## 4. Ảnh inline & featured dưới ngưỡng (không cần migrate)

| Kind | Count | Largest | Note |
| --- | ---: | ---: | --- |
| Featured / OG `<= 200.0 KB` | 13 | 63.5 KB | Đã nhẹ, giữ nguyên |
| Inline `<= 300.0 KB` | 41 | 160.4 KB | Đã nhẹ, giữ nguyên |
| Non-R2 / External / GIF | 4 | — | Ngoài phạm vi R2 WebP |

## 5. Kế hoạch Rollback khi `--apply` sau này

1. **Không bao giờ ghi đè hoặc xóa `oldKey`** khi `--apply`; giữ nguyên object cũ trên R2 tối thiểu 7–14 ngày.
2. Nếu phát hiện lỗi hiển thị/URL sau `--apply`, chạy ngược câu `UPDATE` theo trường `oldUrl` trong manifest JSON này cho từng `(table, column, rowId)` rồi bump `edge_cache_version` trong `system_settings`.
