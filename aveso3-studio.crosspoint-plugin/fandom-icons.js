export function mountFandomIcons(body, ctx) {
  const { api, paths, utils } = ctx;
  const { INDEX_BIN_PATH, FANDOM_COVERS_PATH, FANDOM_COVERS_DIR } = paths;
  const {
    bytesToBase64,
    toBase64Utf8,
    normalizeFandomKey,
    readCStr,
    slugifyBmpFilename,
    sanitizeBmpFilename,
    encode1BitBmp,
    listSdDir
  } = utils;

  // Fandom Icons state
  let fandomCovers = {}; // { "Exact Fandom Name": "filename.bmp" }
  let fandomFolderFiles = []; // ["hazbin.bmp", ...]
  let fandomCatalog = []; // [{ fandom, key, count }]
  let fandomCatalogNote = "";
  let sourceImage = null;
  let lastBmpBytes = null;
  let filenameManuallyEdited = false;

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

  // UI Construction
  const convBox = document.createElement("div");
  convBox.className = "ao3s-conv-box";

  const convTop = document.createElement("div");
  convTop.className = "ao3s-conv-top";

  // Left column: Dual 80x80 previews + Choose Image button below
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

  body.append(convBox, iconsMetaBar, iconsGridEl, iconsStatusEl);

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

    const fileSet = new Set(fandomFolderFiles);
    for (const mappedFile of Object.values(fandomCovers)) {
      if (typeof mappedFile === "string" && mappedFile.trim()) {
        fileSet.add(mappedFile.trim());
      }
    }
    const allFiles = Array.from(fileSet).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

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
      const entries = await listSdDir(api, FANDOM_COVERS_DIR);
      const bmps = entries
        .filter((e) => !e.isDir && e.name.toLowerCase().endsWith(".bmp"))
        .map((e) => e.name);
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

      const counts = new Map();
      const displayByKey = new Map();
      for (let i = 0; i < recordCount; i++) {
        const base = 12 + i * stride;
        if (base + stride > bytes.length) break;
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

  // Event wiring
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

  drawPlaceholderPreviews();
  Promise.resolve(ctx.deferLoad).then(() => {
    loadFandomCovers();
    loadFandomSuggestions();
    loadFandomIconFiles();
  });
}