CrossPoint.registerPlugin((container, api) => {
  try {
    const PLUGIN_NAME = "aveso3-studio";
    const ICON_FILE = "icon.png";
    const SEARCHES_PATH = "/.crosspoint/ao3_saved_searches.json";
    const TAGS_TSV_PATH = "/.crosspoint/ao3_tag_text.tsv";
    const INDEX_BIN_PATH = "/.crosspoint/ao3_library_index.bin";
    const FANDOM_COVERS_PATH = "/.crosspoint/ao3_fandom_covers.json";
    const FANDOM_COVERS_DIR = "/.fandom_covers";
    const MAX_ENTRIES = 128;
    const MAX_QUERY_BYTES = 31;

    // Badge colors: Tags (soft red), Author (green), Series (amber-gold), Title (soft light blue), All (grey)
    const SCOPES = [
      { value: 4, label: "Tags",   rank: 0, key: "tags" },
      { value: 2, label: "Author", rank: 1, key: "author" },
      { value: 3, label: "Series", rank: 2, key: "series" },
      { value: 1, label: "Title",  rank: 3, key: "title" },
      { value: 0, label: "All",    rank: 4, key: "all" }
    ];

    const scopeByValue = new Map(SCOPES.map((s) => [s.value, s]));
    const encoder = new TextEncoder();

    // Saved Searches state
    let searches = [];
    let tagCatalog = [];
    let tagsLoaded = false;
    let tagLoadNote = "";
    let editingIndex = -1;
    let dirty = false;

    // Fandom Icons state
    let fandomCovers = {}; // { "Exact Fandom Name": "filename.bmp" }
    let fandomFolderFiles = []; // ["hazbin.bmp", ...]
    let fandomCatalog = []; // [{ fandom, key, count }]
    let fandomCatalogNote = "";
    let sourceImage = null;
    let lastBmpBytes = null;
    let filenameManuallyEdited = false;

    function pluginAssetUrl(filename) {
      try {
        if (api && typeof api.pluginFile === "function") {
          return api.pluginFile(filename);
        }
      } catch (_) {}
      return `/plugin?name=${encodeURIComponent(PLUGIN_NAME)}&file=${encodeURIComponent(filename)}`;
    }

    function utf8ByteLength(str) {
      return encoder.encode(str).length;
    }

    function truncateUtf8Bytes(str, maxBytes) {
      if (utf8ByteLength(str) <= maxBytes) return str;
      let out = "";
      for (const ch of str) {
        if (utf8ByteLength(out + ch) > maxBytes) break;
        out += ch;
      }
      return out;
    }

    function bytesToBase64(bytes) {
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    }

    function toBase64Utf8(str) {
      return bytesToBase64(encoder.encode(str));
    }

    function normalizeFandomKey(str) {
      return String(str || "").trim().replace(/\s+/g, " ").toLowerCase();
    }

    function findCoverEntry(fandomName) {
      const trimmed = String(fandomName || "").trim();
      if (!trimmed) return null;
      if (Object.prototype.hasOwnProperty.call(fandomCovers, trimmed)) {
        return { key: trimmed, filename: fandomCovers[trimmed] };
      }
      const targetNorm = normalizeFandomKey(trimmed);
      for (const [k, v] of Object.entries(fandomCovers)) {
        if (normalizeFandomKey(k) === targetNorm) {
          return { key: k, filename: v };
        }
      }
      return null;
    }

    const utf8Decoder = new TextDecoder("utf-8");

    function readCStr(bytes, offset, maxLen) {
      let end = offset;
      const limit = Math.min(bytes.length, offset + maxLen);
      while (end < limit && bytes[end] !== 0) end++;
      return utf8Decoder.decode(bytes.subarray(offset, end)).trim();
    }

    function slugifyBmpFilename(fandom) {
      const base = String(fandom || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 48);
      return `${base || "fandom_icon"}.bmp`;
    }

    function sanitizeBmpFilename(name) {
      let clean = String(name || "").trim().replace(/[\\/]+/g, "_").replace(/[^a-zA-Z0-9._-]/g, "_");
      if (!clean) clean = "fandom_icon.bmp";
      if (!clean.toLowerCase().endsWith(".bmp")) clean += ".bmp";
      return clean;
    }

    function sortSearches(list) {
      return list.slice().sort((a, b) => {
        const rankA = (scopeByValue.get(a.scope) || { rank: 5 }).rank;
        const rankB = (scopeByValue.get(b.scope) || { rank: 5 }).rank;
        if (rankA !== rankB) return rankA - rankB;
        return a.query.localeCompare(b.query, undefined, { sensitivity: "base" });
      });
    }

    function normalizeList(raw) {
      if (!raw || !Array.isArray(raw.searches)) return [];
      const seen = new Set();
      const out = [];
      for (const item of raw.searches) {
        if (!item || typeof item.query !== "string") continue;
        const trimmed = truncateUtf8Bytes(item.query.trim(), MAX_QUERY_BYTES);
        if (!trimmed) continue;
        const scope = Number.isFinite(Number(item.scope)) ? ((Number(item.scope) % 5) + 5) % 5 : 0;
        const key = `${scope}:${trimmed.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ query: trimmed, scope });
        if (out.length >= MAX_ENTRIES) break;
      }
      return sortSearches(out);
    }

    // Encode a 1-bit bitmask (1 = black ink, 0 = white background) into an uncompressed 1-bit Windows BMP
    function encode1BitBmp(width, height, inkMask) {
      const rowStride = Math.floor((width + 31) / 32) * 4;
      const pixelArraySize = rowStride * height;
      const pixelOffset = 62; // 14 (BITMAPFILEHEADER) + 40 (BITMAPINFOHEADER) + 8 (2-color palette)
      const fileSize = pixelOffset + pixelArraySize;
      const buf = new Uint8Array(fileSize);
      const view = new DataView(buf.buffer);

      // BITMAPFILEHEADER
      buf[0] = 0x42; // 'B'
      buf[1] = 0x4d; // 'M'
      view.setUint32(2, fileSize, true);
      view.setUint32(10, pixelOffset, true);

      // BITMAPINFOHEADER
      view.setUint32(14, 40, true);
      view.setInt32(18, width, true);
      view.setInt32(22, height, true); // positive = bottom-up rows
      view.setUint16(26, 1, true);
      view.setUint16(28, 1, true); // 1 bpp
      view.setUint32(30, 0, true); // BI_RGB (uncompressed)
      view.setUint32(34, pixelArraySize, true);
      view.setInt32(38, 2835, true);
      view.setInt32(42, 2835, true);
      view.setUint32(46, 2, true);
      view.setUint32(50, 2, true);

      // Palette: index 0 = black (0x00000000), index 1 = white (0x00FFFFFF)
      buf[54] = 0x00; buf[55] = 0x00; buf[56] = 0x00; buf[57] = 0x00;
      buf[58] = 0xff; buf[59] = 0xff; buf[60] = 0xff; buf[61] = 0x00;

      for (let y = 0; y < height; y++) {
        const bmpRow = height - 1 - y;
        const rowStart = pixelOffset + bmpRow * rowStride;
        for (let x = 0; x < width; x++) {
          const isInk = inkMask[y * width + x] === 1;
          if (!isInk) {
            buf[rowStart + (x >> 3)] |= 1 << (7 - (x & 7));
          }
        }
      }
      return buf;
    }

    const style = document.createElement("style");
    style.textContent = `
      .ao3s-wrap,
      .ao3s-wrap * {
        box-sizing: border-box;
      }

      .ao3s-wrap {
        --ao3s-brand: #0e457c;
        --ao3s-brand-hover: #14589c;
        --ao3s-ink: #1e232a;
        --ao3s-accent-text: #0e457c;
        --ao3s-header-border: rgba(14, 69, 124, 0.22);
        --ao3s-chip-border: rgba(14, 69, 124, 0.35);
        --ao3s-chip-bg: rgba(14, 69, 124, 0.09);
        --ao3s-chip-hover: rgba(14, 69, 124, 0.18);
        --ao3s-title-font: Georgia, "Palatino Linotype", "Book Antiqua", serif;
        --ao3s-ui-font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        display: flex;
        flex-direction: column;
        gap: 20px;
        width: 100%;
        max-width: 100%;
        min-width: 0;
        overflow-x: hidden;
        font-family: var(--ao3s-ui-font);
      }

      @media (prefers-color-scheme: dark) {
        .ao3s-wrap {
          --ao3s-ink: #f1f5f9;
          --ao3s-accent-text: #6bb5ff;
          --ao3s-header-border: rgba(107, 181, 255, 0.28);
          --ao3s-chip-border: rgba(107, 181, 255, 0.38);
          --ao3s-chip-bg: rgba(107, 181, 255, 0.14);
          --ao3s-chip-hover: rgba(107, 181, 255, 0.24);
        }
        .ao3s-icon {
          filter: drop-shadow(0 0 1px rgba(255, 255, 255, 0.25));
        }
      }

      :is(.dark, [data-theme="dark"]) .ao3s-wrap {
        --ao3s-ink: #f1f5f9;
        --ao3s-accent-text: #6bb5ff;
        --ao3s-header-border: rgba(107, 181, 255, 0.28);
        --ao3s-chip-border: rgba(107, 181, 255, 0.38);
        --ao3s-chip-bg: rgba(107, 181, 255, 0.14);
        --ao3s-chip-hover: rgba(107, 181, 255, 0.24);
      }
      :is(.dark, [data-theme="dark"]) .ao3s-icon {
        filter: drop-shadow(0 0 1px rgba(255, 255, 255, 0.25));
      }

      /* Card Header */
      .ao3s-header {
        display: flex;
        align-items: center;
        gap: 12px;
        padding-bottom: 20px;
        border-bottom: 2px solid var(--ao3s-header-border);
        min-width: 0;
      }
      .ao3s-icon {
        display: block;
        height: 34px;
        width: auto;
        max-width: 56px;
        object-fit: contain;
        flex: 0 0 auto;
        border: none !important;
        background: transparent !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .ao3s-icon-fallback {
        width: 34px;
        height: 34px;
        border-radius: 7px;
        flex: 0 0 34px;
        background: var(--ao3s-brand);
        color: #fff;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: var(--ao3s-title-font);
        font-weight: 700;
        font-size: 16px;
      }
      .ao3s-title {
        margin: 0;
        font-family: var(--ao3s-title-font);
        font-size: 22px;
        font-weight: 700;
        letter-spacing: 0.2px;
        line-height: 1.2;
        min-width: 0;
      }
      .ao3s-title-brand {
        color: var(--ao3s-ink);
        font-weight: 700;
      }
      .ao3s-title-accent {
        color: var(--ao3s-accent-text);
        font-weight: 700;
      }

      /* Collapsible Dropdown Sections (borderless, divider only) */
      .ao3s-card {
        width: 100%;
        max-width: 100%;
        min-width: 0;
        border: none !important;
        border-radius: 0 !important;
        background: transparent !important;
        box-shadow: none !important;
      }
      .ao3s-card + .ao3s-card {
        padding-top: 14px;
        border-top: 1px solid #8884 !important;
      }
      .ao3s-card-summary {
        list-style: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 4px 0;
        background: transparent !important;
        cursor: pointer;
        user-select: none;
        min-width: 0;
      }
      .ao3s-card-summary::-webkit-details-marker {
        display: none;
      }
      .ao3s-card-head {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .ao3s-chevron {
        flex: 0 0 auto;
        color: var(--ao3s-accent-text);
        transition: transform 0.15s ease;
      }
      .ao3s-card[open] .ao3s-chevron {
        transform: rotate(90deg);
      }
      .ao3s-card-title {
        font-family: var(--ao3s-title-font);
        font-size: 16px;
        font-weight: 700;
        color: var(--ao3s-accent-text);
        letter-spacing: 0.2px;
      }
      .ao3s-card-sub {
        font-size: 11px;
        opacity: 0.7;
        white-space: nowrap;
      }
      .ao3s-card-body {
        display: flex;
        flex-direction: column;
        gap: 10px;
        width: 100%;
        max-width: 100%;
        min-width: 0;
        padding: 10px 0 2px;
        border: none !important;
        background: transparent !important;
      }

      /* Responsive Single-Line Toolbar */
      .ao3s-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        width: 100%;
        min-width: 0;
      }
      .ao3s-search-pair {
        display: flex;
        flex-wrap: nowrap;
        align-items: center;
        gap: 6px;
        flex: 1 1 205px;
        min-width: 0;
      }
      .ao3s-scope,
      .ao3s-select {
        flex: 0 0 auto !important;
        width: auto !important;
        min-width: 0 !important;
        max-width: 100% !important;
        height: 34px !important;
        padding: 0 26px 0 10px !important;
        margin: 0 !important;
        border-radius: 6px;
        border: 1px solid #8885;
        background-color: #8881;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
        background-repeat: no-repeat;
        background-position: right 8px center;
        background-size: 12px 12px;
        -webkit-appearance: none;
        appearance: none;
        color: inherit;
        font-size: 13px !important;
        font-weight: 600;
        line-height: 32px !important;
        cursor: pointer;
        box-sizing: border-box;
      }
      .ao3s-scope:focus,
      .ao3s-select:focus {
        outline: none;
        border-color: var(--ao3s-accent-text);
      }
      .ao3s-input-box {
        position: relative;
        flex: 1 1 115px;
        min-width: 0;
        display: flex;
        align-items: center;
      }
      .ao3s-input {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        height: 34px !important;
        padding: 0 44px 0 10px !important;
        margin: 0 !important;
        border-radius: 6px;
        border: 1px solid #8885;
        background: inherit;
        color: inherit;
        font-size: 14px !important;
        box-sizing: border-box;
      }
      .ao3s-input.plain {
        padding-right: 10px !important;
      }
      .ao3s-input:focus {
        outline: none;
        border-color: var(--ao3s-accent-text);
      }
      .ao3s-bytes {
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
        font-size: 11px;
        opacity: 0.6;
        pointer-events: none;
      }
      .ao3s-bytes.warn {
        color: #f87171;
        opacity: 1;
        font-weight: 700;
      }
      .ao3s-toolbar-btns {
        display: flex;
        flex-wrap: nowrap;
        align-items: center;
        gap: 6px;
        flex: 0 0 auto;
        margin-left: auto;
      }

      /* Compact Buttons */
      .ao3s-btn {
        position: static !important;
        z-index: auto !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        flex: 0 0 auto !important;
        width: auto !important;
        min-width: 0 !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 6px 11px !important;
        border-radius: 6px;
        border: 1px solid transparent;
        font-size: 13px !important;
        font-weight: 600;
        line-height: 1.1 !important;
        white-space: nowrap;
        cursor: pointer;
        box-sizing: border-box;
        transition: background-color 0.12s ease, border-color 0.12s ease, opacity 0.12s ease;
      }
      .ao3s-toolbar .ao3s-btn {
        height: 34px !important;
        padding: 0 12px !important;
      }
      .ao3s-btn:disabled {
        opacity: 0.42;
        cursor: not-allowed;
      }
      .ao3s-btn.brand {
        background: var(--ao3s-brand) !important;
        border-color: var(--ao3s-brand) !important;
        color: #fff !important;
      }
      .ao3s-btn.brand:hover:not(:disabled) {
        background: var(--ao3s-brand-hover) !important;
        border-color: var(--ao3s-brand-hover) !important;
      }
      .ao3s-btn.io {
        background: #8882;
        border-color: #8885;
        color: inherit;
      }
      .ao3s-btn.cancel {
        background: transparent;
        border-color: #8885;
        color: inherit;
      }
      .ao3s-btn.io:hover:not(:disabled),
      .ao3s-btn.cancel:hover:not(:disabled) {
        border-color: var(--ao3s-accent-text);
      }
      .ao3s-btn:active:not(:disabled) {
        background: var(--ao3s-brand);
        border-color: var(--ao3s-brand);
        color: #fff;
      }

      /* Tag & Fandom Suggestions */
      .ao3s-suggest {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        width: 100%;
        min-width: 0;
      }
      .ao3s-suggest:empty {
        display: none;
      }
      .ao3s-suggest-note {
        font-size: 11px;
        opacity: 0.65;
      }
      .ao3s-chip {
        width: auto !important;
        min-width: 0 !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 3px 9px !important;
        border-radius: 999px;
        border: 1px solid var(--ao3s-chip-border);
        background: var(--ao3s-chip-bg);
        color: inherit;
        font-size: 12px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .ao3s-chip > span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .ao3s-chip:hover { background: var(--ao3s-chip-hover); }
      .ao3s-chip:active { background: var(--ao3s-brand); color: #fff; }
      .ao3s-chip.assigned {
        border-color: rgba(47, 133, 90, 0.48);
        background: rgba(47, 133, 90, 0.14);
        color: #276749;
      }
      .ao3s-chip.assigned:hover {
        background: rgba(47, 133, 90, 0.24);
      }
      @media (prefers-color-scheme: dark) {
        .ao3s-chip.assigned {
          border-color: rgba(72, 187, 120, 0.45);
          background: rgba(72, 187, 120, 0.16);
          color: #68d391;
        }
        .ao3s-chip.assigned:hover {
          background: rgba(72, 187, 120, 0.26);
        }
      }
      :is(.dark, [data-theme="dark"]) .ao3s-chip.assigned {
        border-color: rgba(72, 187, 120, 0.45);
        background: rgba(72, 187, 120, 0.16);
        color: #68d391;
      }
      :is(.dark, [data-theme="dark"]) .ao3s-chip.assigned:hover {
        background: rgba(72, 187, 120, 0.26);
      }
      .ao3s-chip small {
        opacity: 0.7;
        flex: 0 0 auto;
      }

      /* Meta & Grouped List */
      .ao3s-meta {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        width: 100%;
        min-width: 0;
        font-size: 12px;
        opacity: 0.8;
      }
      .ao3s-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        width: 100%;
        min-width: 0;
      }
      .ao3s-sep {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 8px;
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        opacity: 0.75;
      }
      .ao3s-sep:first-child { margin-top: 0; }
      .ao3s-sep::after {
        content: "";
        flex: 1;
        height: 1px;
        background: #8884;
      }

      /* Neutral row container; only the small scope badge is color-coded */
      .ao3s-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 8px 6px 10px;
        border-radius: 6px;
        border: 1px solid #8883;
        background: #8881;
        min-width: 0;
      }
      .ao3s-row.editing {
        border-color: var(--ao3s-accent-text);
        outline: 1px solid var(--ao3s-accent-text);
      }
      .ao3s-row-main {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1;
        min-width: 0;
        cursor: pointer;
      }
      .ao3s-badge {
        font-size: 11px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 4px;
        white-space: nowrap;
        flex: 0 0 auto;
      }
      .ao3s-badge-tags   { background: #d45d6a; color: #fff; }
      .ao3s-badge-author { background: #2f855a; color: #fff; }
      .ao3s-badge-series { background: #d97706; color: #fff; }
      .ao3s-badge-title  { background: #2c8ec4; color: #fff; }
      .ao3s-badge-all    { background: #64748b; color: #fff; }

      .ao3s-query {
        font-size: 14px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ao3s-del {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        flex: 0 0 24px !important;
        width: 24px !important;
        height: 24px !important;
        min-width: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.65;
        cursor: pointer;
        border-radius: 4px;
      }
      .ao3s-del svg {
        display: block;
        pointer-events: none;
      }
      .ao3s-del:hover {
        opacity: 1;
        background: #dc2626;
        color: #fff;
      }

      .ao3s-status {
        font-size: 12px;
        min-height: 18px;
        word-break: break-word;
      }
      .ao3s-status.err { color: #f87171; font-weight: 600; }
      .ao3s-status.ok  { color: var(--ao3s-accent-text); font-weight: 600; }

      .ao3s-footer {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
      }
      .ao3s-footer-group {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }

      /* Fandom Icon Converter */
      .ao3s-conv-box {
        display: flex;
        flex-direction: column;
        gap: 10px;
        width: 100%;
        min-width: 0;
      }
      .ao3s-conv-top {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        align-items: center;
        width: 100%;
        min-width: 0;
      }
      .ao3s-prev-col {
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex: 0 0 auto;
        max-width: 100%;
      }
      .ao3s-prev-col .ao3s-btn {
        width: 100% !important;
      }
      .ao3s-previews {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      .ao3s-prev-card {
        display: flex;
        flex-direction: column;
        align-items: center;
      }
      .ao3s-prev-frame {
        width: 76px;
        height: 76px;
        border-radius: 6px;
        border: 1px solid #8885;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .ao3s-prev-frame.light { background: #ffffff; }
      .ao3s-prev-frame.dark  { background: #111827; }
      .ao3s-prev-frame canvas {
        width: 76px;
        height: 76px;
        image-rendering: pixelated;
        display: block;
      }
      .ao3s-conv-controls {
        display: flex;
        flex-direction: column;
        gap: 8px;
        flex: 1 1 145px;
        min-width: 0;
        font-size: 12px;
      }
      .ao3s-ctrl-row {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        min-width: 0;
      }
      .ao3s-conv-controls label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
      }
      .ao3s-range {
        flex: 1 1 auto;
        width: 100%;
        min-width: 0;
        margin: 0 !important;
        accent-color: var(--ao3s-brand);
      }
      .ao3s-assign-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
        width: 100%;
        min-width: 0;
      }
      .ao3s-assign-fandom {
        width: auto !important;
        flex: 2 1 190px;
        min-width: 150px;
      }
      .ao3s-assign-file {
        width: auto !important;
        flex: 1 1 125px;
        min-width: 105px;
      }

      /* Responsive 3-Column Icon Grid */
      .ao3s-icon-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
        width: 100%;
        min-width: 0;
      }
      @media (min-width: 560px) {
        .ao3s-icon-grid {
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 8px;
        }
      }
      @media (min-width: 760px) {
        .ao3s-icon-grid {
          grid-template-columns: repeat(5, minmax(0, 1fr));
        }
      }

      .ao3s-grid-card {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 5px;
        padding: 7px 6px 6px;
        border-radius: 8px;
        border: none;
        background: #8881;
        min-width: 0;
        overflow: hidden;
      }

      .ao3s-grid-hit {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 4px;
        width: 100%;
        min-width: 0;
        cursor: pointer;
      }
      .ao3s-grid-thumb-box {
        position: relative;
        width: 56px;
        height: 56px;
        border-radius: 6px;
        border: 1px solid #8885;
        background: #ffffff;
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
      }
      .ao3s-grid-thumb {
        width: 52px;
        height: 52px;
        object-fit: contain;
        image-rendering: pixelated;
        display: block;
      }
      .ao3s-grid-extra {
        position: absolute;
        top: -4px;
        right: -5px;
        padding: 1px 4px;
        border-radius: 999px;
        background: var(--ao3s-brand);
        color: #fff;
        font-size: 9px;
        font-weight: 700;
        line-height: 1.2;
      }
      .ao3s-grid-name {
        width: 100%;
        font-size: 11px;
        font-weight: 600;
        text-align: center;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ao3s-grid-select {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        height: 26px !important;
        padding: 0 18px 0 6px !important;
        background-position: right 5px center;
        background-size: 10px 10px;
        font-size: 11px !important;
        line-height: 24px !important;
        text-overflow: ellipsis;
      }
      .ao3s-grid-select.unassigned {
        opacity: 0.72;
      }
    `;
    container.appendChild(style);

    const root = document.createElement("div");
    root.className = "ao3s-wrap";

    // Header: Icon + "AvesO3 Web Studio"
    const header = document.createElement("div");
    header.className = "ao3s-header";

    const iconImg = document.createElement("img");
    iconImg.className = "ao3s-icon";
    iconImg.alt = "AvesO3 icon";
    iconImg.src = pluginAssetUrl(ICON_FILE);
    iconImg.addEventListener("error", () => {
      const fallback = document.createElement("div");
      fallback.className = "ao3s-icon-fallback";
      fallback.textContent = "A3";
      iconImg.replaceWith(fallback);
    });

    const titleEl = document.createElement("h3");
    titleEl.className = "ao3s-title";

    const titleBrand = document.createElement("span");
    titleBrand.className = "ao3s-title-brand";
    titleBrand.textContent = "AvesO3 ";

    const titleAccent = document.createElement("span");
    titleAccent.className = "ao3s-title-accent";
    titleAccent.textContent = "Web Studio";

    titleEl.append(titleBrand, titleAccent);
    header.append(iconImg, titleEl);

    function createDropdownCard(titleText, subtitleText = "", isOpen = false) {
      const details = document.createElement("details");
      details.className = "ao3s-card";
      if (isOpen) details.open = true;

      const summary = document.createElement("summary");
      summary.className = "ao3s-card-summary";

      const left = document.createElement("span");
      left.className = "ao3s-card-head";
      left.innerHTML = `<svg class="ao3s-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

      const titleSpan = document.createElement("span");
      titleSpan.className = "ao3s-card-title";
      titleSpan.textContent = titleText;
      left.appendChild(titleSpan);
      summary.appendChild(left);

      if (subtitleText) {
        const subSpan = document.createElement("span");
        subSpan.className = "ao3s-card-sub";
        subSpan.textContent = subtitleText;
        summary.appendChild(subSpan);
      }

      const body = document.createElement("div");
      body.className = "ao3s-card-body";
      details.append(summary, body);
      return { details, body };
    }

    // =========================================================================
    // SECTION 1: SAVED SEARCHES
    // =========================================================================
    const searchesCard = createDropdownCard("Saved Searches Editor", "", false);

    const toolbar = document.createElement("div");
    toolbar.className = "ao3s-toolbar";

    const searchPair = document.createElement("div");
    searchPair.className = "ao3s-search-pair";

    const scopeSelect = document.createElement("select");
    scopeSelect.className = "ao3s-scope";
    for (const s of SCOPES) {
      const opt = document.createElement("option");
      opt.value = String(s.value);
      opt.textContent = s.label;
      scopeSelect.appendChild(opt);
    }

    const inputBox = document.createElement("div");
    inputBox.className = "ao3s-input-box";

    const queryInput = document.createElement("input");
    queryInput.type = "text";
    queryInput.className = "ao3s-input";
    queryInput.placeholder = "Type a tag or filter...";

    const byteCounter = document.createElement("span");
    byteCounter.className = "ao3s-bytes";
    byteCounter.textContent = "0/31";

    inputBox.append(queryInput, byteCounter);
    searchPair.append(scopeSelect, inputBox);

    const toolbarBtns = document.createElement("div");
    toolbarBtns.className = "ao3s-toolbar-btns";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "ao3s-btn brand";
    addBtn.textContent = "Add";

    const cancelEditBtn = document.createElement("button");
    cancelEditBtn.type = "button";
    cancelEditBtn.className = "ao3s-btn cancel";
    cancelEditBtn.textContent = "Cancel";
    cancelEditBtn.hidden = true;

    toolbarBtns.append(addBtn, cancelEditBtn);
    toolbar.append(searchPair, toolbarBtns);

    const suggestBox = document.createElement("div");
    suggestBox.className = "ao3s-suggest";

    const metaBar = document.createElement("div");
    metaBar.className = "ao3s-meta";
    const countLabel = document.createElement("span");
    const hintLabel = document.createElement("span");
    hintLabel.textContent = "Click any item to edit";
    metaBar.append(countLabel, hintLabel);

    const listEl = document.createElement("div");
    listEl.className = "ao3s-list";

    const statusEl = document.createElement("div");
    statusEl.className = "ao3s-status";

    const footer = document.createElement("div");
    footer.className = "ao3s-footer";

    const leftActions = document.createElement("div");
    leftActions.className = "ao3s-footer-group";

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "ao3s-btn io";
    reloadBtn.textContent = "Reload";

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "ao3s-btn io";
    exportBtn.textContent = "Export JSON";

    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "ao3s-btn io";
    importBtn.textContent = "Import JSON";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".json,application/json";
    fileInput.hidden = true;

    leftActions.append(reloadBtn, exportBtn, importBtn, fileInput);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "ao3s-btn brand";
    saveBtn.textContent = "Save to Reader";

    footer.append(leftActions, saveBtn);
    searchesCard.body.append(toolbar, suggestBox, metaBar, listEl, statusEl, footer);

    // =========================================================================
    // SECTION 2: FANDOM ICONS (1-BIT BMP CONVERTER & GRID)
    // =========================================================================
    const iconsCard = createDropdownCard("Fandom Icon Generator", "", false);

    const convBox = document.createElement("div");
    convBox.className = "ao3s-conv-box";

    const convTop = document.createElement("div");
    convTop.className = "ao3s-conv-top";

    // Left column: Dual 80×80 previews + Choose Image button below
    const prevCol = document.createElement("div");
    prevCol.className = "ao3s-prev-col";

    const previews = document.createElement("div");
    previews.className = "ao3s-previews";

    const lightCard = document.createElement("div");
    lightCard.className = "ao3s-prev-card";
    const lightFrame = document.createElement("div");
    lightFrame.className = "ao3s-prev-frame light";
    const lightCanvas = document.createElement("canvas");
    lightCanvas.width = 80;
    lightCanvas.height = 80;
    lightFrame.appendChild(lightCanvas);
    lightCard.append(lightFrame);

    const darkCard = document.createElement("div");
    darkCard.className = "ao3s-prev-card";
    const darkFrame = document.createElement("div");
    darkFrame.className = "ao3s-prev-frame dark";
    const darkCanvas = document.createElement("canvas");
    darkCanvas.width = 80;
    darkCanvas.height = 80;
    darkFrame.appendChild(darkCanvas);
    darkCard.append(darkFrame);

    previews.append(lightCard, darkCard);

    const pickImgBtn = document.createElement("button");
    pickImgBtn.type = "button";
    pickImgBtn.className = "ao3s-btn io";
    pickImgBtn.textContent = "Choose Image";

    const imgFileInput = document.createElement("input");
    imgFileInput.type = "file";
    imgFileInput.accept = "image/*";
    imgFileInput.hidden = true;

    prevCol.append(previews, pickImgBtn, imgFileInput);

    // Two-line controls: [Threshold/Dither + Invert] above [Cutoff slider]
    const convControls = document.createElement("div");
    convControls.className = "ao3s-conv-controls";

    const modeRow = document.createElement("div");
    modeRow.className = "ao3s-ctrl-row";

    const modeSelect = document.createElement("select");
    modeSelect.className = "ao3s-select";
    for (const [val, label] of [["threshold", "Threshold"], ["dither", "Dither"]]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      modeSelect.appendChild(opt);
    }

    const invertLabel = document.createElement("label");
    const invertCheck = document.createElement("input");
    invertCheck.type = "checkbox";
    invertLabel.append(invertCheck, document.createTextNode("Invert"));

    modeRow.append(modeSelect, invertLabel);

    const cutoffRow = document.createElement("div");
    cutoffRow.className = "ao3s-ctrl-row";

    const threshLabel = document.createElement("span");
    threshLabel.textContent = "Cutoff:";

    const threshSlider = document.createElement("input");
    threshSlider.type = "range";
    threshSlider.className = "ao3s-range";
    threshSlider.min = "16";
    threshSlider.max = "240";
    threshSlider.value = "128";

    cutoffRow.append(threshLabel, threshSlider);
    convControls.append(modeRow, cutoffRow);
    convTop.append(prevCol, convControls);

    // Assign & Save Row
    const assignRow = document.createElement("div");
    assignRow.className = "ao3s-assign-row";

    const fandomInput = document.createElement("input");
    fandomInput.type = "text";
    fandomInput.className = "ao3s-input plain ao3s-assign-fandom";
    fandomInput.placeholder = "Fandom name (e.g. Star Wars)...";

    const bmpNameInput = document.createElement("input");
    bmpNameInput.type = "text";
    bmpNameInput.className = "ao3s-input plain ao3s-assign-file";
    bmpNameInput.placeholder = "icon_name.bmp";

    const downloadBmpBtn = document.createElement("button");
    downloadBmpBtn.type = "button";
    downloadBmpBtn.className = "ao3s-btn io";
    downloadBmpBtn.textContent = "Download .bmp";
    downloadBmpBtn.disabled = true;

    const saveIconBtn = document.createElement("button");
    saveIconBtn.type = "button";
    saveIconBtn.className = "ao3s-btn brand";
    saveIconBtn.textContent = "Save & Assign";
    saveIconBtn.disabled = true;

    assignRow.append(fandomInput, bmpNameInput, downloadBmpBtn, saveIconBtn);

    const fandomSuggestBox = document.createElement("div");
    fandomSuggestBox.className = "ao3s-suggest";

    convBox.append(convTop, assignRow, fandomSuggestBox);

    const iconsMetaBar = document.createElement("div");
    iconsMetaBar.className = "ao3s-meta";
    const iconsCountLabel = document.createElement("span");
    const iconsReloadBtn = document.createElement("button");
    iconsReloadBtn.type = "button";
    iconsReloadBtn.className = "ao3s-btn io";
    iconsReloadBtn.textContent = "Reload Icons";
    iconsMetaBar.append(iconsCountLabel, iconsReloadBtn);

    const iconsGridEl = document.createElement("div");
    iconsGridEl.className = "ao3s-icon-grid";

    const iconsStatusEl = document.createElement("div");
    iconsStatusEl.className = "ao3s-status";

    iconsCard.body.append(convBox, iconsMetaBar, iconsGridEl, iconsStatusEl);

    root.append(header, searchesCard.details, iconsCard.details);
    container.appendChild(root);

    // =========================================================================
    // SAVED SEARCHES LOGIC
    // =========================================================================
    function setStatus(msg, kind = "") {
      statusEl.textContent = msg;
      statusEl.className = kind ? `ao3s-status ${kind}` : "ao3s-status";
    }

    function updateByteCounter() {
      const bytes = utf8ByteLength(queryInput.value);
      byteCounter.textContent = `${bytes}/${MAX_QUERY_BYTES}`;
      byteCounter.className = bytes > MAX_QUERY_BYTES ? "ao3s-bytes warn" : "ao3s-bytes";
    }

    function renderSuggestions() {
      suggestBox.replaceChildren();
      const term = queryInput.value.trim().toLowerCase();
      if (!term) return;

      const scope = Number(scopeSelect.value);
      if (scope !== 4 && scope !== 0) return;

      if (!tagsLoaded || tagCatalog.length === 0) {
        if (scope === 4 && tagLoadNote) {
          const note = document.createElement("span");
          note.className = "ao3s-suggest-note";
          note.textContent = tagLoadNote;
          suggestBox.appendChild(note);
        }
        return;
      }

      const matches = [];
      for (const item of tagCatalog) {
        if (!item.tag.toLowerCase().includes(term)) continue;
        matches.push(item);
        if (matches.length >= 10) break;
      }

      for (const item of matches) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "ao3s-chip";
        const text = document.createElement("span");
        text.textContent = item.tag;
        const count = document.createElement("small");
        count.textContent = `(${item.count})`;
        chip.append(text, count);
        chip.addEventListener("click", () => {
          if (Number(scopeSelect.value) === 0) {
            scopeSelect.value = "4";
          }
          queryInput.value = item.tag;
          updateByteCounter();
          renderSuggestions();
          queryInput.focus();
        });
        suggestBox.appendChild(chip);
      }
    }

    function resetEditor() {
      editingIndex = -1;
      queryInput.value = "";
      addBtn.textContent = "Add";
      cancelEditBtn.hidden = true;
      updateByteCounter();
      renderSuggestions();
    }

    function renderList() {
      listEl.replaceChildren();
      countLabel.textContent = `${searches.length} / ${MAX_ENTRIES} saved searches${dirty ? " (unsaved)" : ""}`;
      saveBtn.disabled = !dirty;

      if (searches.length === 0) {
        const empty = document.createElement("div");
        empty.style.opacity = "0.7";
        empty.style.fontSize = "13px";
        empty.textContent = "No saved searches yet. Add a tag or filter above.";
        listEl.appendChild(empty);
        return;
      }

      let lastScope = null;
      searches.forEach((entry, idx) => {
        const scopeMeta = scopeByValue.get(entry.scope) || SCOPES[4];

        if (entry.scope !== lastScope) {
          lastScope = entry.scope;
          const sep = document.createElement("div");
          sep.className = "ao3s-sep";
          sep.textContent = scopeMeta.label;
          listEl.appendChild(sep);
        }

        const row = document.createElement("div");
        row.className = idx === editingIndex ? "ao3s-row editing" : "ao3s-row";

        const main = document.createElement("div");
        main.className = "ao3s-row-main";

        const badge = document.createElement("span");
        badge.className = `ao3s-badge ao3s-badge-${scopeMeta.key}`;
        badge.textContent = scopeMeta.label;

        const text = document.createElement("span");
        text.className = "ao3s-query";
        text.textContent = entry.query;

        main.append(badge, text);
        main.addEventListener("click", () => {
          editingIndex = idx;
          scopeSelect.value = String(entry.scope);
          queryInput.value = entry.query;
          addBtn.textContent = "Update";
          cancelEditBtn.hidden = false;
          updateByteCounter();
          renderSuggestions();
          renderList();
          queryInput.focus();
        });

        const del = document.createElement("button");
        del.type = "button";
        del.className = "ao3s-del";
        del.title = "Remove";
        del.setAttribute("aria-label", "Remove");
        del.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
        del.addEventListener("click", () => {
          searches.splice(idx, 1);
          if (editingIndex === idx) resetEditor();
          else if (editingIndex > idx) editingIndex--;
          dirty = true;
          renderList();
          setStatus("Removed entry. Click 'Save to Reader' to apply.");
        });

        row.append(main, del);
        listEl.appendChild(row);
      });
    }

    function commitEditor() {
      const scope = Number(scopeSelect.value);
      const trimmed = queryInput.value.trim();
      if (!trimmed) {
        setStatus("Enter a search query first.", "err");
        return;
      }
      if (utf8ByteLength(trimmed) > MAX_QUERY_BYTES) {
        setStatus(`Query exceeds ${MAX_QUERY_BYTES} bytes.`, "err");
        return;
      }

      const dupIndex = searches.findIndex(
        (e, i) => i !== editingIndex && e.scope === scope && e.query.toLowerCase() === trimmed.toLowerCase()
      );
      if (dupIndex !== -1) {
        setStatus("That filter already exists in the selected scope.", "err");
        return;
      }

      if (editingIndex >= 0 && editingIndex < searches.length) {
        searches[editingIndex] = { query: trimmed, scope };
      } else {
        if (searches.length >= MAX_ENTRIES) {
          setStatus(`Maximum of ${MAX_ENTRIES} saved searches reached.`, "err");
          return;
        }
        searches.push({ query: trimmed, scope });
      }

      searches = sortSearches(searches);
      dirty = true;
      resetEditor();
      renderList();
      setStatus("Updated list. Click 'Save to Reader' to write changes.");
    }

    async function loadSavedSearches() {
      setStatus("Loading saved searches...");
      try {
        const res = await fetch(`/download?path=${encodeURIComponent(SEARCHES_PATH)}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          searches = normalizeList(data);
          dirty = false;
          resetEditor();
          renderList();
          setStatus(`Loaded ${searches.length} saved search(es).`, "ok");
        } else if (res.status === 404) {
          searches = [];
          dirty = false;
          resetEditor();
          renderList();
          setStatus("No saved searches file on device yet.");
        } else {
          searches = [];
          dirty = false;
          resetEditor();
          renderList();
          setStatus(`Could not read ${SEARCHES_PATH} (HTTP ${res.status}).`, "err");
        }
      } catch (err) {
        setStatus(`Load error: ${err.message}`, "err");
      }
    }

    async function loadTagSuggestions() {
      tagLoadNote = "Loading tag suggestions...";
      renderSuggestions();
      try {
        const res = await fetch(`/download?path=${encodeURIComponent(TAGS_TSV_PATH)}`, { cache: "no-store" });
        if (!res.ok) {
          tagLoadNote = res.status === 404
            ? "Tag suggestions appear after downloading AO3 works with tags."
            : `Tag suggestions unavailable (${TAGS_TSV_PATH}: HTTP ${res.status}).`;
          renderSuggestions();
          return;
        }

        const text = await res.text();
        const latestByKey = new Map();
        for (const rawLine of text.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line[0] === "#") continue;
          const firstTab = line.indexOf("\t");
          if (firstTab <= 0) continue;

          const key = line.slice(0, firstTab);
          const rest = line.slice(firstTab + 1);
          const secondTab = rest.indexOf("\t");
          const tagPayload = secondTab !== -1
            ? `${rest.slice(0, secondTab)},${rest.slice(secondTab + 1)}`
            : rest;
          latestByKey.set(key, tagPayload);
        }

        const counts = new Map();
        for (const tagLine of latestByKey.values()) {
          for (const rawTag of tagLine.split(/[,|;]/)) {
            const tag = rawTag.trim();
            if (!tag || utf8ByteLength(tag) > MAX_QUERY_BYTES) continue;
            counts.set(tag, (counts.get(tag) || 0) + 1);
          }
        }

        tagCatalog = Array.from(counts.entries())
          .map(([tag, count]) => ({ tag, count }))
          .sort((a, b) => (b.count - a.count) || a.tag.localeCompare(b.tag));
        tagsLoaded = true;
        tagLoadNote = tagCatalog.length === 0
          ? "No tags ≤ 31 bytes found in ao3_tag_text.tsv."
          : "";
        renderSuggestions();
      } catch (err) {
        tagLoadNote = `Tag suggestions error: ${err.message || err}`;
        renderSuggestions();
      }
    }

    async function saveToReader() {
      saveBtn.disabled = true;
      setStatus("Saving to reader...");
      try {
        const payload = JSON.stringify({ searches }, null, 2) + "\n";
        await api.writeFile(SEARCHES_PATH, toBase64Utf8(payload));
        dirty = false;
        renderList();
        setStatus(`Saved ${searches.length} search(es) to ${SEARCHES_PATH}.`, "ok");
      } catch (err) {
        saveBtn.disabled = false;
        setStatus(`Save failed: ${err.message || err}`, "err");
      }
    }

    // =========================================================================
    // FANDOM ICONS CONVERTER & GRID LOGIC
    // =========================================================================
    function setIconsStatus(msg, kind = "") {
      iconsStatusEl.textContent = msg;
      iconsStatusEl.className = kind ? `ao3s-status ${kind}` : "ao3s-status";
    }

    function drawPlaceholderPreviews() {
      for (const [canvas, fg, bg] of [[lightCanvas, "#94a3b8", "#ffffff"], [darkCanvas, "#64748b", "#111827"]]) {
        canvas.width = 80;
        canvas.height = 80;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, 80, 80);
        ctx.strokeStyle = fg;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(10.5, 10.5, 59, 59);
        ctx.setLineDash([]);
        ctx.fillStyle = fg;
        ctx.font = "11px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("80×80", 40, 40);
      }
    }

    function rebuildIconPreview() {
      if (!sourceImage) {
        lastBmpBytes = null;
        downloadBmpBtn.disabled = true;
        saveIconBtn.disabled = true;
        drawPlaceholderPreviews();
        return;
      }

      const size = 80;
      const mode = modeSelect.value;
      const threshold = Number(threshSlider.value) || 128;
      const invert = invertCheck.checked;

      const work = document.createElement("canvas");
      work.width = size;
      work.height = size;
      const wctx = work.getContext("2d");
      wctx.clearRect(0, 0, size, size);
      wctx.imageSmoothingEnabled = true;
      wctx.imageSmoothingQuality = "high";

      const sw = sourceImage.naturalWidth || sourceImage.width || size;
      const sh = sourceImage.naturalHeight || sourceImage.height || size;
      const scale = Math.min(size / sw, size / sh);
      const dw = sw * scale;
      const dh = sh * scale;
      const dx = (size - dw) / 2;
      const dy = (size - dh) / 2;
      wctx.drawImage(sourceImage, dx, dy, dw, dh);

      const imgData = wctx.getImageData(0, 0, size, size).data;
      const count = size * size;
      const lum = new Float32Array(count);
      const opaque = new Uint8Array(count);

      for (let i = 0; i < count; i++) {
        const p = i * 4;
        if (imgData[p + 3] >= 128) {
          opaque[i] = 1;
          const rawLum = 0.299 * imgData[p] + 0.587 * imgData[p + 1] + 0.114 * imgData[p + 2];
          lum[i] = invert ? 255 - rawLum : rawLum;
        } else {
          opaque[i] = 0;
          lum[i] = 255;
        }
      }

      const inkMask = new Uint8Array(count);
      if (mode === "dither") {
        // Atkinson dithering preserves crisp e-ink contrast
        const bias = threshold - 128;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const idx = y * size + x;
            if (!opaque[idx]) continue;
            const oldVal = lum[idx];
            const newVal = oldVal - bias < 128 ? 0 : 255;
            inkMask[idx] = newVal === 0 ? 1 : 0;
            const err = (oldVal - newVal) / 8;
            if (x + 1 < size && opaque[idx + 1]) lum[idx + 1] += err;
            if (x + 2 < size && opaque[idx + 2]) lum[idx + 2] += err;
            if (y + 1 < size) {
              if (x - 1 >= 0 && opaque[idx + size - 1]) lum[idx + size - 1] += err;
              if (opaque[idx + size]) lum[idx + size] += err;
              if (x + 1 < size && opaque[idx + size + 1]) lum[idx + size + 1] += err;
            }
            if (y + 2 < size && opaque[idx + size * 2]) lum[idx + size * 2] += err;
          }
        }
      } else {
        for (let i = 0; i < count; i++) {
          if (opaque[i] && lum[i] < threshold) {
            inkMask[i] = 1;
          }
        }
      }

      lastBmpBytes = encode1BitBmp(size, size, inkMask);
      downloadBmpBtn.disabled = false;
      saveIconBtn.disabled = false;

      // Render both Light (black=false) and Dark (black=true) stencil previews
      for (const [canvas, isDark] of [[lightCanvas, false], [darkCanvas, true]]) {
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const out = ctx.createImageData(size, size);
        const bgR = isDark ? 17 : 255, bgG = isDark ? 24 : 255, bgB = isDark ? 39 : 255;
        const fgR = isDark ? 255 : 0, fgG = isDark ? 255 : 0, fgB = isDark ? 255 : 0;
        for (let i = 0; i < count; i++) {
          const p = i * 4;
          const ink = inkMask[i] === 1;
          out.data[p] = ink ? fgR : bgR;
          out.data[p + 1] = ink ? fgG : bgG;
          out.data[p + 2] = ink ? fgB : bgB;
          out.data[p + 3] = 255;
        }
        ctx.putImageData(out, 0, 0);
      }
    }

    function loadImageFromFile(file) {
      if (!file || !file.type.startsWith("image/")) {
        setIconsStatus("Please choose a valid image file.", "err");
        return;
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        sourceImage = img;
        if (!filenameManuallyEdited && !bmpNameInput.value.trim()) {
          const baseName = file.name.replace(/\.[^.]+$/, "");
          bmpNameInput.value = slugifyBmpFilename(baseName);
        }
        rebuildIconPreview();
        setIconsStatus(`Loaded ${img.naturalWidth}×${img.naturalHeight} image (${lastBmpBytes.length} B .bmp).`);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setIconsStatus("Could not decode the selected image.", "err");
      };
      img.src = url;
    }

    function getDropdownFandomOptions() {
      const byNorm = new Map();
      for (const item of fandomCatalog) {
        byNorm.set(item.key, item.fandom);
      }
      for (const mappedKey of Object.keys(fandomCovers)) {
        const nk = normalizeFandomKey(mappedKey);
        if (nk && !byNorm.has(nk)) {
          byNorm.set(nk, mappedKey);
        }
      }
      return Array.from(byNorm.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    }

    async function reassignBmpFile(filename, nextFandom, selectEl) {
      if (selectEl) selectEl.disabled = true;
      setIconsStatus(`Updating assignment for ${filename}...`);
      try {
        // Remove previous fandom(s) pointing to this .bmp file
        for (const [k, v] of Object.entries(fandomCovers)) {
          if (v === filename) {
            delete fandomCovers[k];
          }
        }
        if (nextFandom) {
          fandomCovers[nextFandom] = filename;
        }
        const payload = JSON.stringify(fandomCovers, null, 2) + "\n";
        await api.writeFile(FANDOM_COVERS_PATH, toBase64Utf8(payload));
        renderFandomCoversList();
        renderFandomSuggestions(document.activeElement === fandomInput);
        setIconsStatus(
          nextFandom ? `Assigned ${filename} to "${nextFandom}".` : `Unassigned ${filename}.`,
          "ok"
        );
      } catch (err) {
        if (selectEl) selectEl.disabled = false;
        setIconsStatus(`Failed to update mapping: ${err.message || err}`, "err");
      }
    }

    function renderFandomCoversList() {
      iconsGridEl.replaceChildren();

      // Merge all .bmp files found in /.fandom_covers with any mapped filenames in ao3_fandom_covers.json
      const fileSet = new Set(fandomFolderFiles);
      for (const mappedFile of Object.values(fandomCovers)) {
        if (typeof mappedFile === "string" && mappedFile.trim()) {
          fileSet.add(mappedFile.trim());
        }
      }
      const allFiles = Array.from(fileSet).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

      // Reverse lookup: filename -> [fandom1, fandom2, ...]
      const fandomsByFile = new Map();
      for (const [fandomName, bmpFile] of Object.entries(fandomCovers)) {
        if (!fandomsByFile.has(bmpFile)) fandomsByFile.set(bmpFile, []);
        fandomsByFile.get(bmpFile).push(fandomName);
      }

      const assignedFileCount = allFiles.filter((f) => fandomsByFile.has(f)).length;
      iconsCountLabel.textContent = `${allFiles.length} icon file(s) (${assignedFileCount} assigned)`;

      if (allFiles.length === 0) {
        const empty = document.createElement("div");
        empty.style.gridColumn = "1 / -1";
        empty.style.opacity = "0.7";
        empty.style.fontSize = "13px";
        empty.textContent = "No .bmp icons found in /.fandom_covers yet. Convert and save an image above.";
        iconsGridEl.appendChild(empty);
        return;
      }

      const fandomOptions = getDropdownFandomOptions();
      const cacheBust = Date.now();

      for (const filename of allFiles) {
        const assignedList = fandomsByFile.get(filename) || [];
        const primaryFandom = assignedList[0] || "";

        const card = document.createElement("div");
        card.className = primaryFandom ? "ao3s-grid-card assigned" : "ao3s-grid-card";

        const hitArea = document.createElement("div");
        hitArea.className = "ao3s-grid-hit";
        hitArea.title = primaryFandom ? `${filename} → ${assignedList.join(", ")}` : `${filename} (unassigned)`;

        const thumbBox = document.createElement("div");
        thumbBox.className = "ao3s-grid-thumb-box";

        const thumb = document.createElement("img");
        thumb.className = "ao3s-grid-thumb";
        thumb.alt = filename;
        thumb.src = `/download?path=${encodeURIComponent(`${FANDOM_COVERS_DIR}/${filename}`)}&t=${cacheBust}`;
        thumb.addEventListener("error", () => {
          thumb.style.visibility = "hidden";
        });
        thumbBox.appendChild(thumb);

        if (assignedList.length > 1) {
          const extra = document.createElement("span");
          extra.className = "ao3s-grid-extra";
          extra.textContent = `+${assignedList.length - 1}`;
          thumbBox.appendChild(extra);
        }

        const nameEl = document.createElement("div");
        nameEl.className = "ao3s-grid-name";
        nameEl.textContent = filename;

        hitArea.append(thumbBox, nameEl);
        hitArea.addEventListener("click", () => {
          bmpNameInput.value = filename;
          filenameManuallyEdited = true;
          if (primaryFandom) fandomInput.value = primaryFandom;
          setIconsStatus(`Selected ${filename}.`);
        });

        const select = document.createElement("select");
        select.className = primaryFandom
          ? "ao3s-select ao3s-grid-select"
          : "ao3s-select ao3s-grid-select unassigned";
        select.title = primaryFandom ? `Assigned: ${primaryFandom}` : "Assign fandom";

        const unassignOpt = document.createElement("option");
        unassignOpt.value = "";
        unassignOpt.textContent = "Unassigned";
        select.appendChild(unassignOpt);

        for (const fandomName of fandomOptions) {
          const opt = document.createElement("option");
          opt.value = fandomName;
          opt.textContent = fandomName;
          select.appendChild(opt);
        }

        select.value = primaryFandom;
        select.addEventListener("change", () => {
          reassignBmpFile(filename, select.value, select);
        });

        card.append(hitArea, select);
        iconsGridEl.appendChild(card);
      }
    }

    async function loadFandomIconFiles() {
      try {
        let rawEntries = null;
        if (api && typeof api.listDir === "function") {
          rawEntries = await api.listDir(FANDOM_COVERS_DIR);
        } else if (api && typeof api.listFiles === "function") {
          rawEntries = await api.listFiles(FANDOM_COVERS_DIR);
        } else {
          let res = await fetch(`/api/files?path=${encodeURIComponent(FANDOM_COVERS_DIR)}`, { cache: "no-store" });
          if (!res.ok) {
            res = await fetch(`/api/files?path=${encodeURIComponent(".fandom_covers")}`, { cache: "no-store" });
          }
          if (res.ok) {
            rawEntries = await res.json();
          }
        }

        const list = Array.isArray(rawEntries)
          ? rawEntries
          : (rawEntries && (rawEntries.files || rawEntries.entries || rawEntries.items)) || [];

        const bmps = [];
        for (const entry of list) {
          if (typeof entry === "string") {
            const base = entry.split("/").pop().trim();
            if (base.toLowerCase().endsWith(".bmp")) bmps.push(base);
          } else if (entry && typeof entry === "object") {
            if (entry.isDir || entry.isDirectory || entry.dir === true || entry.type === "dir" || entry.type === "directory") continue;
            const rawName = String(entry.name || entry.filename || entry.path || "").split("/").pop().trim();
            if (rawName.toLowerCase().endsWith(".bmp")) bmps.push(rawName);
          }
        }

        fandomFolderFiles = Array.from(new Set(bmps));
        renderFandomCoversList();
      } catch (_) {
        // Fallback cleanly to mapped files in ao3_fandom_covers.json
      }
    }

    function renderFandomSuggestions(showTopWhenEmpty = false) {
      fandomSuggestBox.replaceChildren();
      const rawTerm = fandomInput.value.trim().toLowerCase();
      if (!rawTerm && !showTopWhenEmpty) return;

      // Combine indexed fandoms with any keys already mapped in ao3_fandom_covers.json
      const merged = new Map();
      for (const item of fandomCatalog) {
        merged.set(item.key, { fandom: item.fandom, key: item.key, count: item.count });
      }
      for (const mappedKey of Object.keys(fandomCovers)) {
        const normKey = normalizeFandomKey(mappedKey);
        if (normKey && !merged.has(normKey)) {
          merged.set(normKey, { fandom: mappedKey, key: normKey, count: 0 });
        }
      }

      if (merged.size === 0) {
        if (fandomCatalogNote) {
          const note = document.createElement("span");
          note.className = "ao3s-suggest-note";
          note.textContent = fandomCatalogNote;
          fandomSuggestBox.appendChild(note);
        }
        return;
      }

      const matches = [];
      for (const item of merged.values()) {
        if (rawTerm && !item.fandom.toLowerCase().includes(rawTerm)) continue;
        matches.push(item);
      }

      // Prioritize unassigned fandoms first, then sort by work count and name
      matches.sort((a, b) => {
        const aDone = findCoverEntry(a.fandom) ? 1 : 0;
        const bDone = findCoverEntry(b.fandom) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        if (b.count !== a.count) return b.count - a.count;
        return a.fandom.localeCompare(b.fandom, undefined, { sensitivity: "base" });
      });

      for (const item of matches.slice(0, 12)) {
        const assignedEntry = findCoverEntry(item.fandom);
        const assignedFile = assignedEntry ? assignedEntry.filename : "";
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = assignedFile ? "ao3s-chip assigned" : "ao3s-chip";

        const label = document.createElement("span");
        label.textContent = assignedFile ? `✓ ${item.fandom}` : item.fandom;
        chip.appendChild(label);

        if (item.count > 0) {
          const count = document.createElement("small");
          count.textContent = `(${item.count})`;
          chip.appendChild(count);
        }

        chip.addEventListener("click", () => {
          fandomInput.value = item.fandom;
          if (assignedFile && !filenameManuallyEdited) {
            bmpNameInput.value = assignedFile;
          } else if (!filenameManuallyEdited) {
            bmpNameInput.value = slugifyBmpFilename(item.fandom);
          }
          fandomSuggestBox.replaceChildren();
          fandomInput.focus();
        });
        fandomSuggestBox.appendChild(chip);
      }
    }

    async function loadFandomSuggestions() {
      fandomCatalogNote = "Loading library fandoms...";
      try {
        const idxRes = await fetch(`/download?path=${encodeURIComponent(INDEX_BIN_PATH)}`, { cache: "no-store" });

        if (!idxRes.ok) {
          fandomCatalog = [];
          fandomCatalogNote = idxRes.status === 404
            ? "No ao3_library_index.bin found on device yet."
            : `Could not read ${INDEX_BIN_PATH} (HTTP ${idxRes.status}).`;
          renderFandomCoversList();
          return;
        }

        const buf = await idxRes.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (bytes.length < 12 || bytes[0] !== 0x41 || bytes[1] !== 0x4f || bytes[2] !== 0x33 || bytes[3] !== 0x58) {
          fandomCatalog = [];
          fandomCatalogNote = "Unrecognized ao3_library_index.bin header.";
          renderFandomCoversList();
          return;
        }

        const view = new DataView(buf);
        const recordCount = view.getUint16(5, true);
        const stride = 239; // sizeof(CompactIndexRecord)
        if (recordCount === 0 || bytes.length < 12 + stride) {
          fandomCatalog = [];
          fandomCatalogNote = "No indexed works found.";
          renderFandomCoversList();
          return;
        }

        // CompactIndexRecord (239B): title[64](0), author[32](64), wordCount(96), addedSeq(100),
        // seriesName[32](104), seriesPart(136), fandom[32](138), rel1[32](170), rel2[32](202), cacheHash(234), flags(238)
        // Read raw unmerged fandoms so each sub-fandom can have its own cover.
        const counts = new Map();
        const displayByKey = new Map();
        for (let i = 0; i < recordCount; i++) {
          const base = 12 + i * stride;
          if (base + stride > bytes.length) break;

          // Skip tombstoned records (AO3_FLAG_TOMBSTONE = 0x01 at offset 238)
          if (bytes[base + 238] & 0x01) continue;

          const rawFandom = readCStr(bytes, base + 138, 32);
          if (!rawFandom) continue;

          const key = normalizeFandomKey(rawFandom);
          if (!key) continue;

          counts.set(key, (counts.get(key) || 0) + 1);
          if (!displayByKey.has(key)) displayByKey.set(key, rawFandom);
        }

        fandomCatalog = Array.from(counts.entries())
          .map(([key, count]) => ({ fandom: displayByKey.get(key) || key, key, count }))
          .sort((a, b) => (b.count - a.count) || a.fandom.localeCompare(b.fandom, undefined, { sensitivity: "base" }));

        fandomCatalogNote = fandomCatalog.length === 0 ? "No fandoms found in index." : "";
        renderFandomCoversList();
      } catch (err) {
        fandomCatalog = [];
        fandomCatalogNote = `Fandom index error: ${err.message || err}`;
      }
    }

    async function loadFandomCovers() {
      setIconsStatus("Loading fandom icon mappings...");
      try {
        const res = await fetch(`/download?path=${encodeURIComponent(FANDOM_COVERS_PATH)}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          const cleaned = {};
          if (data && typeof data === "object" && !Array.isArray(data)) {
            for (const [k, v] of Object.entries(data)) {
              const exactKey = String(k || "").trim();
              if (exactKey && typeof v === "string" && v.trim()) {
                cleaned[exactKey] = v.trim();
              }
            }
          }
          fandomCovers = cleaned;
          renderFandomCoversList();
          setIconsStatus(`Loaded ${Object.keys(fandomCovers).length} fandom icon mapping(s).`, "ok");
        } else if (res.status === 404) {
          fandomCovers = {};
          renderFandomCoversList();
          setIconsStatus("No ao3_fandom_covers.json on device yet.");
        } else {
          fandomCovers = {};
          renderFandomCoversList();
          setIconsStatus(`Could not read ${FANDOM_COVERS_PATH} (HTTP ${res.status}).`, "err");
        }
      } catch (err) {
        setIconsStatus(`Load error: ${err.message}`, "err");
      }
    }

    async function saveAndAssignIcon() {
      if (!lastBmpBytes) {
        setIconsStatus("Choose an image to convert first.", "err");
        return;
      }
      const rawInput = fandomInput.value.trim().replace(/\s+/g, " ");
      if (!rawInput) {
        setIconsStatus("Enter a fandom name first.", "err");
        fandomInput.focus();
        return;
      }

      // Preserve exact casing: reuse existing mapped key, match indexed fandom casing, or keep user input
      const existing = findCoverEntry(rawInput);
      const normInput = normalizeFandomKey(rawInput);
      const catalogMatch = fandomCatalog.find((item) => item.key === normInput);
      const targetKey = existing ? existing.key : (catalogMatch ? catalogMatch.fandom : rawInput);

      const filename = sanitizeBmpFilename(bmpNameInput.value || slugifyBmpFilename(targetKey));
      bmpNameInput.value = filename;

      saveIconBtn.disabled = true;
      setIconsStatus(`Uploading ${filename} and updating mapping...`);
      try {
        await api.writeFile(`${FANDOM_COVERS_DIR}/${filename}`, bytesToBase64(lastBmpBytes));
        fandomCovers[targetKey] = filename;
        if (!fandomFolderFiles.includes(filename)) {
          fandomFolderFiles.push(filename);
        }
        const mapPayload = JSON.stringify(fandomCovers, null, 2) + "\n";
        await api.writeFile(FANDOM_COVERS_PATH, toBase64Utf8(mapPayload));
        fandomInput.value = "";
        bmpNameInput.value = "";
        filenameManuallyEdited = false;
        renderFandomCoversList();
        renderFandomSuggestions(true);
        setIconsStatus(`Assigned ${filename} to "${targetKey}".`, "ok");
      } catch (err) {
        setIconsStatus(`Save failed: ${err.message || err}`, "err");
      } finally {
        saveIconBtn.disabled = !lastBmpBytes;
      }
    }

    // =========================================================================
    // EVENT WIRING
    // =========================================================================
    queryInput.addEventListener("input", () => {
      updateByteCounter();
      renderSuggestions();
    });
    queryInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitEditor();
      } else if (e.key === "Escape" && editingIndex >= 0) {
        resetEditor();
        renderList();
      }
    });
    scopeSelect.addEventListener("change", renderSuggestions);
    addBtn.addEventListener("click", commitEditor);
    cancelEditBtn.addEventListener("click", () => {
      resetEditor();
      renderList();
    });
    reloadBtn.addEventListener("click", loadSavedSearches);
    saveBtn.addEventListener("click", saveToReader);

    exportBtn.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ searches }, null, 2) + "\n"], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "ao3_saved_searches.json";
      a.click();
      URL.revokeObjectURL(url);
    });

    importBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        searches = normalizeList(parsed);
        dirty = true;
        resetEditor();
        renderList();
        setStatus(`Imported ${searches.length} search(es). Click 'Save to Reader' to apply.`);
      } catch (err) {
        setStatus(`Invalid JSON file: ${err.message}`, "err");
      }
    });

    // Fandom Icon Converter events
    pickImgBtn.addEventListener("click", () => imgFileInput.click());
    imgFileInput.addEventListener("change", () => {
      const file = imgFileInput.files && imgFileInput.files[0];
      imgFileInput.value = "";
      if (file) loadImageFromFile(file);
    });
    convBox.addEventListener("paste", (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) loadImageFromFile(file);
          break;
        }
      }
    });

    modeSelect.addEventListener("change", rebuildIconPreview);
    threshSlider.addEventListener("input", rebuildIconPreview);
    invertCheck.addEventListener("change", rebuildIconPreview);

    fandomInput.addEventListener("focus", () => {
      renderFandomSuggestions(true);
    });
    fandomInput.addEventListener("input", () => {
      if (!filenameManuallyEdited) {
        bmpNameInput.value = fandomInput.value.trim() ? slugifyBmpFilename(fandomInput.value) : "";
      }
      renderFandomSuggestions(true);
    });
    bmpNameInput.addEventListener("input", () => {
      filenameManuallyEdited = bmpNameInput.value.trim().length > 0;
    });

    downloadBmpBtn.addEventListener("click", () => {
      if (!lastBmpBytes) return;
      const filename = sanitizeBmpFilename(bmpNameInput.value || slugifyBmpFilename(fandomInput.value));
      const blob = new Blob([lastBmpBytes], { type: "image/bmp" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    });

    saveIconBtn.addEventListener("click", saveAndAssignIcon);
    iconsReloadBtn.addEventListener("click", () => {
      loadFandomCovers();
      loadFandomSuggestions();
      loadFandomIconFiles();
    });

    // Initial load
    drawPlaceholderPreviews();
    loadSavedSearches();
    loadTagSuggestions();
    loadFandomCovers();
    loadFandomSuggestions();
    loadFandomIconFiles();
  } catch (err) {
    const errBox = document.createElement("pre");
    errBox.style.cssText = "color:#dc2626;white-space:pre-wrap;font-size:12px;margin:0;";
    errBox.textContent = `AvesO3 Web Studio error: ${err && err.stack ? err.stack : err}`;
    container.appendChild(errBox);
  }
});