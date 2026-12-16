CrossPoint.registerPlugin(async (container, api) => {
  try {
    const PLUGIN_NAME = "aveso3-studio";
    const ICON_FILE = "icon.png";

    function pluginAssetUrl(filename) {
      try {
        if (api && typeof api.pluginFile === "function") {
          return api.pluginFile(filename);
        }
      } catch (_) {}
      return `/plugin?name=${encodeURIComponent(PLUGIN_NAME)}&file=${encodeURIComponent(filename)}`;
    }

    // Load studio.css once
    const existingCss = document.getElementById("ao3s-studio-css");
    if (existingCss) existingCss.remove();
    const cssLink = document.createElement("link");
    cssLink.id = "ao3s-studio-css";
    cssLink.rel = "stylesheet";
    cssLink.href = pluginAssetUrl("studio.css");
    const cssReady = new Promise((resolve) => {
      cssLink.onload = resolve;
      cssLink.onerror = resolve;
      setTimeout(resolve, 400);
    });
    container.appendChild(cssLink);
    await cssReady;

    // Load core modules in parallel
    const [utils, searchesMod, iconsMod] = await Promise.all([
      import(pluginAssetUrl("utils.js")),
      import(pluginAssetUrl("searches.js")),
      import(pluginAssetUrl("fandom-icons.js"))
    ]);

    const { PATHS, STUDIO_VERSION, listSdDir, importSdScript } = utils;

    function formatVersion(raw) {
      const clean = String(raw || "").trim();
      if (!clean) return "";
      return /^v/i.test(clean) ? clean : `v${clean}`;
    }

    // Root & Header
    const root = document.createElement("div");
    root.className = "ao3s-wrap";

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

    const versionBadge = document.createElement("span");
    versionBadge.className = "ao3s-version";
    versionBadge.textContent = formatVersion(STUDIO_VERSION);

    header.append(iconImg, titleEl, versionBadge);

    const cardsHost = document.createElement("div");
    cardsHost.className = "ao3s-cards-host";

    root.append(header, cardsHost);
    container.appendChild(root);

    // Gate so collapsed core cards don't saturate ESP32 HTTP before add-ons discover & mount
    let resolveAddonsReady;
    const addonsReadyPromise = new Promise((resolve) => {
      resolveAddonsReady = resolve;
    });

    // Card factory & ordered registry
    const mountedCards = []; // [{ id, order, details }]
    let activeAddonDir = PATHS.ADDONS_DIRS[0];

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

    function insertOrderedCard(entry) {
      const existingIdx = mountedCards.findIndex((c) => c.id === entry.id);
      if (existingIdx !== -1) {
        mountedCards[existingIdx].details.remove();
        mountedCards.splice(existingIdx, 1);
      }
      const nextCard = mountedCards.find((c) => c.order > entry.order);
      if (nextCard) {
        cardsHost.insertBefore(entry.details, nextCard.details);
        mountedCards.splice(mountedCards.indexOf(nextCard), 0, entry);
      } else {
        cardsHost.appendChild(entry.details);
        mountedCards.push(entry);
      }
    }

    function registerCard(def, isCore = false) {
      if (!def || typeof def.mount !== "function") return;
      const id = String(def.id || def.title || `card-${mountedCards.length + 1}`);
      const title = String(def.title || id);
      const author = String(def.author || (isCore ? "SiliconAves" : "")).trim();
      const rawVersion = String(def.version || (isCore ? STUDIO_VERSION : "")).trim();
      const version = formatVersion(rawVersion);
      const order = Number.isFinite(Number(def.order)) ? Number(def.order) : 50;
      const isOpen = Boolean(def.open);
      const addonDir = def.addonDir || activeAddonDir;

      // Require author and version on all community add-ons
      if (!isCore && (!author || !version)) {
        const { details, body } = createDropdownCard(title, "Invalid add-on", true);
        const errEl = document.createElement("div");
        errEl.className = "ao3s-status err";
        errEl.textContent = `Add-on "${id}" must define both "author" and "version" in registerCard().`;
        body.appendChild(errEl);
        insertOrderedCard({ id, order: 99, details });
        return;
      }

      let subtitle = "";
      if (isCore) {
        subtitle = def.subtitle !== undefined ? String(def.subtitle) : "";
      } else {
        const metaParts = [version, `by ${author}`];
        if (def.subtitle && String(def.subtitle).trim()) {
          metaParts.unshift(String(def.subtitle).trim());
        }
        subtitle = metaParts.join(" • ");
      }

      const { details, body } = createDropdownCard(title, subtitle, isOpen);

      // Default per-card status line if the card uses ctx.setStatus()
      let defaultStatusEl = null;
      function setStatus(msg, kind = "") {
        if (!defaultStatusEl) {
          defaultStatusEl = document.createElement("div");
          defaultStatusEl.className = "ao3s-status";
          body.appendChild(defaultStatusEl);
        }
        defaultStatusEl.textContent = msg;
        defaultStatusEl.className = kind ? `ao3s-status ${kind}` : "ao3s-status";
      }

      // Resolves once add-on discovery completes OR immediately if the user opens this card
      const deferLoad = new Promise((resolve) => {
        if (details.open) {
          resolve();
          return;
        }
        const onToggle = () => {
          if (details.open) {
            details.removeEventListener("toggle", onToggle);
            resolve();
          }
        };
        details.addEventListener("toggle", onToggle);
        addonsReadyPromise.then(() => {
          details.removeEventListener("toggle", onToggle);
          resolve();
        });
      });

      const ctx = {
        api,
        paths: PATHS,
        utils,
        card: { id, title, author, version },
        deferLoad,
        pluginAssetUrl,
        addonDir,
        addonAssetUrl(relPath) {
          const cleanRel = String(relPath || "").replace(/^\/+/, "");
          return `/download?path=${encodeURIComponent(`${addonDir}/${cleanRel}`)}`;
        },
        setStatus
      };

      insertOrderedCard({ id, order, details });

      try {
        def.mount(body, ctx);
      } catch (err) {
        setStatus(`Card error: ${err && err.message ? err.message : err}`, "err");
      }
    }

    // Public global API for community add-ons
    window.AvesO3Studio = {
      version: STUDIO_VERSION,
      registerCard(def) {
        registerCard(def, false);
      }
    };

    // Mount built-in studio cards
    registerCard(
      { id: "saved-searches", title: "Saved Searches Editor", order: 10, mount: searchesMod.mountSearches },
      true
    );
    registerCard(
      { id: "fandom-icons", title: "Fandom Icon Generator", order: 20, mount: iconsMod.mountFandomIcons },
      true
    );

    // Discover & load community add-ons from /plugins/aveso3-studio-addons/ (and /.plugins, /.crosspoint/plugins)
    async function loadCommunityAddons() {
      try {
        const dirResults = await Promise.all(
          PATHS.ADDONS_DIRS.map(async (addonsDir) => ({
            addonsDir,
            entries: await listSdDir(api, addonsDir)
          }))
        );

        for (const { addonsDir, entries } of dirResults) {
          if (!entries.length) continue;

          for (const entry of entries) {
            try {
              if (entry.isDir) {
                const folderPath = `${addonsDir}/${entry.name}`;
                const subFiles = await listSdDir(api, folderPath);
                const candidates = ["addon.js", `${entry.name}.js`, "plugin.js"];
                const match = candidates
                  .map((c) => subFiles.find((f) => !f.isDir && f.name.toLowerCase() === c.toLowerCase()))
                  .find(Boolean);
                if (!match) continue;

                activeAddonDir = folderPath;
                await importSdScript(`${folderPath}/${match.name}`);
              } else if (/^aveso3-studio-.+\.js$/i.test(entry.name)) {
                activeAddonDir = addonsDir;
                await importSdScript(`${addonsDir}/${entry.name}`);
              }
            } catch (err) {
              registerCard(
                {
                  id: `addon-err-${entry.name}`,
                  title: entry.name,
                  author: "System",
                  version: STUDIO_VERSION,
                  subtitle: "Add-on error",
                  order: 99,
                  open: true,
                  mount(body, ctx) {
                    ctx.setStatus(`Failed to load: ${err && err.message ? err.message : err}`, "err");
                  }
                },
                false
              );
            } finally {
              activeAddonDir = PATHS.ADDONS_DIRS[0];
            }
          }
        }
      } finally {
        resolveAddonsReady();
      }
    }

    await loadCommunityAddons();
  } catch (err) {
    const errBox = document.createElement("pre");
    errBox.style.cssText = "color:#dc2626;white-space:pre-wrap;font-size:12px;margin:0;";
    errBox.textContent = `AvesO3 Web Studio error: ${err && err.stack ? err.stack : err}`;
    container.appendChild(errBox);
  }
});