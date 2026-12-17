export function mountSearches(body, ctx) {
  const { api, paths, utils } = ctx;
  const { SEARCHES_PATH, TAGS_TSV_PATH } = paths;
  const {
    SCOPES,
    MAX_ENTRIES,
    MAX_QUERY_BYTES,
    utf8ByteLength,
    truncateUtf8Bytes,
    toBase64Utf8
  } = utils;

  const scopeByValue = new Map(SCOPES.map((s) => [s.value, s]));

  // Per-scope byte cap (All/Title/Tags 63, Author/Series 31)
  function maxBytesFor(scope) {
    const meta = scopeByValue.get(Number(scope));
    return meta && meta.maxBytes ? meta.maxBytes : MAX_QUERY_BYTES;
  }

  // Saved Searches state
  let searches = [];
  let tagCatalog = [];
  let tagsLoaded = false;
  let tagLoadNote = "";
  let editingIndex = -1;
  let dirty = false;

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
      const scope = Number.isFinite(Number(item.scope)) ? ((Number(item.scope) % 5) + 5) % 5 : 0;
      const trimmed = truncateUtf8Bytes(item.query.trim(), maxBytesFor(scope));
      if (!trimmed) continue;
      const key = `${scope}:${trimmed.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ query: trimmed, scope });
      if (out.length >= MAX_ENTRIES) break;
    }
    return sortSearches(out);
  }

  // UI Construction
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
  byteCounter.textContent = "0/63";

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
  body.append(toolbar, suggestBox, metaBar, listEl, statusEl, footer);

  function setStatus(msg, kind = "") {
    statusEl.textContent = msg;
    statusEl.className = kind ? `ao3s-status ${kind}` : "ao3s-status";
  }

  function updateByteCounter() {
    const bytes = utf8ByteLength(queryInput.value);
    const cap = maxBytesFor(scopeSelect.value);
    byteCounter.textContent = `${bytes}/${cap}`;
    byteCounter.className = bytes > cap ? "ao3s-bytes warn" : "ao3s-bytes";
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
        queryInput.value = truncateUtf8Bytes(item.tag, maxBytesFor(scopeSelect.value));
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
    let trimmed = queryInput.value.trim();
    if (!trimmed) {
      setStatus("Enter a search query first.", "err");
      return;
    }
    const cap = maxBytesFor(scope);
    if (utf8ByteLength(trimmed) > cap) {
      if (scope === 4) {
        // Tags scope: firmware truncates on save, so truncate here at a safe UTF-8 boundary
        trimmed = truncateUtf8Bytes(trimmed, cap).trim();
      } else {
        setStatus(`Query exceeds ${cap} bytes for this scope.`, "err");
        return;
      }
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
        // "key<TAB>F<TAB>tags" = full scraped line; "key<TAB>tags" = 4-tag fallback line
        const isFull = rest.startsWith("F\t");
        const tagPayload = isFull ? rest.slice(2) : rest;

        // A fallback line never replaces a full line for the same work
        const prev = latestByKey.get(key);
        if (prev && prev.full && !isFull) continue;
        latestByKey.set(key, { payload: tagPayload, full: isFull });
      }

      const counts = new Map();
      for (const { payload } of latestByKey.values()) {
        for (const rawTag of payload.split(";")) {
          const tag = rawTag.trim();
          if (!tag) continue;
          counts.set(tag, (counts.get(tag) || 0) + 1);
        }
      }

      tagCatalog = Array.from(counts.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => (b.count - a.count) || a.tag.localeCompare(b.tag));
      tagsLoaded = true;
      tagLoadNote = tagCatalog.length === 0
        ? "No tags found in ao3_tag_text.tsv."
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

  // Event wiring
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
  scopeSelect.addEventListener("change", () => {
    updateByteCounter();
    renderSuggestions();
  });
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

  Promise.resolve(ctx.deferLoad).then(() => {
    loadSavedSearches();
    loadTagSuggestions();
  });
}