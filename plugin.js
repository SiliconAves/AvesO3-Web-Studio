CrossPoint.registerPlugin((container, api) => {
  try {
    const PLUGIN_NAME = "aveso3-studio";
    const ICON_FILE = "icon.png";
    const SEARCHES_PATH = "/.crosspoint/ao3_saved_searches.json";
    const TAGS_TSV_PATH = "/.crosspoint/ao3_tag_text.tsv";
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

    let searches = [];
    let tagCatalog = [];
    let tagsLoaded = false;
    let tagLoadNote = "";
    let editingIndex = -1;
    let dirty = false;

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

    function toBase64Utf8(str) {
      const bytes = encoder.encode(str);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      return btoa(bin);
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

    const style = document.createElement("style");
    style.textContent = `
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
        gap: 14px;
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
        padding-bottom: 14px;
        margin-bottom: 2px;
        border-bottom: 2px solid var(--ao3s-header-border);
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
      }
      .ao3s-title-brand {
        color: var(--ao3s-ink);
        font-weight: 700;
      }
      .ao3s-title-accent {
        color: var(--ao3s-accent-text);
        font-weight: 700;
      }

      /* Section Wrapper & Heading */
      .ao3s-section {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .ao3s-section-title {
        margin: 0;
        font-family: var(--ao3s-title-font);
        font-size: 16px;
        font-weight: 700;
        color: var(--ao3s-accent-text);
        letter-spacing: 0.2px;
      }

      /* Responsive Single-Line Toolbar */
      .ao3s-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        width: 100%;
      }
      .ao3s-search-pair {
        display: flex;
        flex-wrap: nowrap;
        align-items: center;
        gap: 6px;
        flex: 1 1 205px;
        min-width: 0;
      }
      .ao3s-scope {
        flex: 0 0 auto !important;
        width: auto !important;
        min-width: 0 !important;
        max-width: none !important;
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
      .ao3s-scope:focus {
        outline: none;
        border-color: var(--ao3s-accent-text);
      }
      .ao3s-input-box {
        position: relative;
        flex: 1 1 115px;
        min-width: 115px;
        display: flex;
        align-items: center;
      }
      .ao3s-input {
        width: 100% !important;
        min-width: 0 !important;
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
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        flex: 0 0 auto !important;
        width: auto !important;
        min-width: 0 !important;
        max-width: none !important;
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
      .ao3s-btn.brand,
      .ao3s-btn.save:not(:disabled) {
        background: var(--ao3s-brand);
        color: #fff;
      }
      .ao3s-btn.brand:hover:not(:disabled),
      .ao3s-btn.save:hover:not(:disabled) {
        background: var(--ao3s-brand-hover);
      }
      .ao3s-btn.save:disabled {
        background: #64748b;
        color: #fff;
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

      /* Tag Suggestions */
      .ao3s-suggest {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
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
      .ao3s-chip:hover { background: var(--ao3s-chip-hover); }
      .ao3s-chip:active { background: var(--ao3s-brand); color: #fff; }
      .ao3s-chip small { opacity: 0.7; }

      /* Meta & Grouped List */
      .ao3s-meta {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        font-size: 12px;
        opacity: 0.8;
      }
      .ao3s-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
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

      .ao3s-status { font-size: 12px; min-height: 18px; }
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

    // Section: Saved Searches
    const savedSearchesSection = document.createElement("section");
    savedSearchesSection.className = "ao3s-section";

    const sectionTitle = document.createElement("h4");
    sectionTitle.className = "ao3s-section-title";
    sectionTitle.textContent = "Saved Searches";

    // Responsive Toolbar: [Scope + Search] + [Add / Cancel]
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
    saveBtn.className = "ao3s-btn save";
    saveBtn.textContent = "Save to Reader";

    footer.append(leftActions, saveBtn);
    savedSearchesSection.append(sectionTitle, toolbar, suggestBox, metaBar, listEl, statusEl, footer);
    root.append(header, savedSearchesSection);
    container.appendChild(root);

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
          // Support both 2-column (id\ttags) and 3-column (id\tfandom\ttags) TSV formats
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

    loadSavedSearches();
    loadTagSuggestions();
  } catch (err) {
    const errBox = document.createElement("pre");
    errBox.style.cssText = "color:#dc2626;white-space:pre-wrap;font-size:12px;margin:0;";
    errBox.textContent = `AvesO3 Web Studio error: ${err && err.stack ? err.stack : err}`;
    container.appendChild(errBox);
  }
});