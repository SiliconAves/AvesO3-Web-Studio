# How to Build Add-ons for AvesO3 Web Studio

AvesO3 Web Studio is a modular plugin for the AvesO3 CrossPoint fork. The studio shell (`plugin.js`) renders a header and a stack of collapsible **cards**. The two built-in cards (Saved Searches Editor and Fandom Icon Generator) are registered through the same API that community add-ons use, so anything the built-ins can do, your add-on can do.

An add-on is a plain JavaScript file on the reader's SD card. It doesn't require any build step.

---

## Contents

1. [Quick start](#quick-start)
2. [Installing an add-on](#installing-an-add-on)
3. [The card definition](#the-card-definition)
4. [The `ctx` object](#the-ctx-object)
5. [Reading and writing files on the reader](#reading-and-writing-files-on-the-reader)
6. [Shared helpers (`ctx.utils`)](#shared-helpers-ctxutils)
7. [Styling](#styling)
8. [Folder add-ons with extra files](#folder-add-ons-with-extra-files)
9. [Full example: Backup & Restore](#full-example-backup--restore)
10. [Data formats you may touch](#data-formats-you-may-touch)
11. [Important design & runtime rules](#important-design--runtime-rules)
12. [Troubleshooting](#troubleshooting)
13. [Checklist before you share](#checklist-before-you-share)

---

## Quick start

Create a file named `aveso3-studio-hello.js`:

```js
window.AvesO3Studio.registerCard({
  id: "hello",
  title: "Hello World",
  author: "YourName",
  version: "1.0.0",
  subtitle: "Example",
  order: 50,
  open: true,
  mount(body, ctx) {
    const p = document.createElement("p");
    p.textContent = "Hello from my add-on!";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ao3s-btn brand";
    btn.textContent = "Click me";
    btn.addEventListener("click", () => ctx.setStatus("It works.", "ok"));

    body.append(p, btn);
  }
});
```

Copy it to `/plugins/aveso3-studio-addons/` (or `/.crosspoint/plugins/aveso3-studio-addons/`) on the SD card, start File Transfer mode on the reader, open `http://crosspoint.local` in your browser, go to the **Plugins** tab, and select **AvesO3 Web Studio**. Your card appears below the built-in ones.

---

## Installing an add-on

Add-ons are discovered automatically every time the studio page loads. Place them inside an `aveso3-studio-addons/` folder inside your CrossPoint plugins directory (`/plugins/aveso3-studio-addons/`, `/.plugins/aveso3-studio-addons/`, or `/.crosspoint/plugins/aveso3-studio-addons/`) in one of two formats:

| Format | Path | Use when |
|---|---|---|
| **Single file** | `/plugins/aveso3-studio-addons/aveso3-studio-<feature>.js` | Everything fits in one script |
| **Folder** | `/plugins/aveso3-studio-addons/<folder>/addon.js` | You need extra CSS, images, JSON, or helper scripts |

### Loader Rules

- **Single files** must match `aveso3-studio-<feature>.js` (case-insensitive). Other loose files in `aveso3-studio-addons/` are ignored.
- **Folders** are checked for an entry script in this exact order (case-insensitive): `addon.js`, `<folder-name>.js`, then `plugin.js`. The first match is executed; folders with none of these are skipped silently.
- **Isolation:** Storing add-ons in a sibling `aveso3-studio-addons/` directory keeps the SD card root clean, ensures that updating or reinstalling `aveso3-studio` never overwrites user-installed cards, and avoids adding separate entries to CrossPoint's top-level **Plugins** menu.
- **Load order:** Add-ons load **after** the built-in cards, one at a time, in directory-listing order. Do not rely on load order between add-ons; use `order` to control card position.

To uninstall an add-on, delete its file or folder from `aveso3-studio-addons/` and reload the page.

---

## The card definition

Register a card by calling:

```js
window.AvesO3Studio.registerCard(def);
```

`window.AvesO3Studio.version` is exposed as a string (currently `"1.0.0"`) if you need to check host compatibility.

| Field | Type | Default | Notes |
|---|---|---|---|
| `mount` | `function(body, ctx)` | **required** | If missing or not a function, the call is silently ignored. |
| `author` | `string` | **required** | Author name shown in the card header (`v1.0.0 • by Author`). Omitting it renders an `"Invalid add-on"` error card. |
| `version` | `string` | **required** | Version string (e.g., `"1.0.0"` or `"v1.0.0"`). Omitting it renders an `"Invalid add-on"` error card. |
| `id` | `string` | `def.title`, else `card-N` | Unique key. Registering an existing `id` **replaces** that card in place. |
| `title` | `string` | `id` | Heading shown in the collapsible card header. |
| `subtitle` | `string` | `""` | Optional prefix prepended to the right-aligned `v<version> • by <author>` label. |
| `order` | `number` | `50` | Lower numbers appear higher. Built-ins use `10` (Saved Searches) and `20` (Fandom Icons). Ties appear after existing cards; load-error cards use `99`. |
| `open` | `boolean` | `false` | Whether the card starts expanded. |
| `addonDir` | `string` | The add-on's own folder | Override only if registering asynchronously (see [Important design & runtime rules](#important-design--runtime-rules)). |

`mount(body, ctx)` receives:

- `body`: an empty `div.ao3s-card-body` (a flex column with a `10px` gap). Append your DOM elements here.
- `ctx`: the context object described below.

---

## The `ctx` object

| Property | What it is |
|---|---|
| `ctx.api` | The raw CrossPoint browser plugin API object passed to the studio (unwrapped and unrestricted). `api.writeFile(path, base64)` is used to write files to the SD card. |
| `ctx.paths` | Predefined AvesO3 SD-card paths (see below). |
| `ctx.utils` | Shared helper functions and constants exported from `utils.js` (see [Shared helpers](#shared-helpers-ctxutils)). |
| `ctx.card` | Normalized metadata for the mounted card: `{ id, title, author, version }`. |
| `ctx.deferLoad` | A `Promise` that resolves once add-on discovery finishes or immediately when the user expands the card. Await it before heavy SD-card fetches if your card starts collapsed. |
| `ctx.pluginAssetUrl(filename)` | Resolves the URL of an asset bundled **inside the studio plugin** (e.g., `icon.png`). Not for add-on files. |
| `ctx.addonDir` | SD-card directory your add-on was loaded from: e.g., `/plugins/aveso3-studio-addons` for single files, or `/plugins/aveso3-studio-addons/<folder>` for folder add-ons. |
| `ctx.addonAssetUrl(relPath)` | Builds a `/download?path=...` URL for a companion file inside `ctx.addonDir` (e.g., `ctx.addonAssetUrl("style.css")`). |
| `ctx.setStatus(msg, kind)` | Writes to a per-card status line (`div.ao3s-status`). `kind` is `"ok"` (accent color), `"err"` (red), or `""` (neutral). Created and appended to `body` on first call. |

### `ctx.paths`

```js
SEARCHES_PATH      "/.crosspoint/ao3_saved_searches.json"
TAGS_TSV_PATH      "/.crosspoint/ao3_tag_text.tsv"
INDEX_BIN_PATH     "/.crosspoint/ao3_library_index.bin"
FANDOM_COVERS_PATH "/.crosspoint/ao3_fandom_covers.json"
FANDOM_COVERS_DIR  "/.fandom_covers"
ADDONS_DIRS        ["/plugins/aveso3-studio-addons", "/.plugins/aveso3-studio-addons", "/.crosspoint/plugins/aveso3-studio-addons"]
```

---

## Reading and writing files on the reader

**Reading** uses `fetch` against CrossPoint's file-transfer download endpoint:

```js
const res = await fetch(`/download?path=${encodeURIComponent(path)}`, { cache: "no-store" });
if (res.status === 404) {
  // File does not exist yet on this device
} else if (res.ok) {
  const data = await res.json(); // or .text(), .arrayBuffer()
}
```

Always pass `cache: "no-store"`, and treat **HTTP 404 as an empty/uninitialized state** rather than an error.

**Writing** uses `ctx.api.writeFile(path, base64String)`. The payload must be Base64-encoded:

```js
// Text / JSON
const payload = JSON.stringify(obj, null, 2) + "\n";
await ctx.api.writeFile(path, ctx.utils.toBase64Utf8(payload));

// Binary (Uint8Array)
await ctx.api.writeFile(path, ctx.utils.bytesToBase64(bytes));
```

`api.writeFile` returns a promise that rejects on failure. Always wrap writes in `try/catch` and surface errors via `ctx.setStatus(..., "err")`.

**Listing a directory** (normalizes API variants and returns `[{ name, isDir }]`):

```js
const entries = await ctx.utils.listSdDir(ctx.api, "/.fandom_covers");
```

---

## Shared helpers (`ctx.utils`)

`ctx.utils` exposes the full module exports of `utils.js` so add-ons do not need to duplicate boilerplate:

| Helper | Purpose |
|---|---|
| `utf8ByteLength(str)` | Returns the UTF-8 byte length of `str`. |
| `truncateUtf8Bytes(str, maxBytes)` | Truncates `str` to fit within `maxBytes` without splitting multi-byte characters. |
| `toBase64Utf8(str)` | Encodes a UTF-8 string to Base64 for `api.writeFile`. |
| `bytesToBase64(uint8)` | Encodes a `Uint8Array` to Base64 for `api.writeFile`. |
| `normalizeFandomKey(str)` | Trims, collapses internal whitespace, and lowercases a fandom name for case-insensitive matching. |
| `readCStr(bytes, offset, maxLen)` | Reads a NUL-terminated UTF-8 string from a `Uint8Array`. |
| `slugifyBmpFilename(name)` | Converts `"Star Wars"` → `"star_wars.bmp"` (clamped to 48 chars + `.bmp`). |
| `sanitizeBmpFilename(name)` | Sanitizes any filename and ensures it ends with `.bmp`. |
| `encode1BitBmp(w, h, inkMask)` | Encodes a `1` (black ink) / `0` (white background) `Uint8Array` mask into an uncompressed 1-bit Windows `.bmp` `Uint8Array`. |
| `listSdDir(api, dirPath)` | Returns normalized `[{ name, isDir }]` entries for any SD directory. |
| `importSdScript(sdPath)` | Fetches a `.js` file from the SD card and imports it as an ES module via a `Blob` URL. |
| `createPluginAssetUrl(api)` | Factory used internally to build `ctx.pluginAssetUrl`. |
| `PLUGIN_NAME`, `STUDIO_VERSION`, `ICON_FILE` | Core studio constants (`"aveso3-studio"`, `"1.0.0"`, `"icon.png"`). |
| `PATHS`, `SCOPES` | Predefined SD paths and the saved-search scope table (`Tags`, `Author`, `Series`, `Title`, `All`). |
| `MAX_ENTRIES`, `MAX_QUERY_BYTES` | Saved-search firmware limits: `128` entries and `31` UTF-8 bytes per query. |

---

## Styling

`studio.css` is loaded before any card mounts. Reusing its `.ao3s-*` classes gives your add-on native styling across both light and dark themes automatically.

**Buttons**: combine `ao3s-btn` with `brand` (filled primary blue), `io` (neutral secondary), or `cancel` (outlined):

```js
btn.className = "ao3s-btn brand";
```

**Form controls**

| Class | Element |
|---|---|
| `ao3s-input` | Text input with right-side padding reserved for an overlay badge/counter. |
| `ao3s-input plain` | Standard text input with symmetric horizontal padding (use this by default). |
| `ao3s-select` | Styled dropdown `<select>`. |
| `ao3s-range` | Styled `<input type="range">` slider. |

**Layout and content**

| Class | Use |
|---|---|
| `ao3s-toolbar`, `ao3s-assign-row` | Wrapping horizontal rows of controls (`6px` gap). |
| `ao3s-ctrl-row` | Non-wrapping control row (`8px` gap). |
| `ao3s-meta` | Small space-between header/summary bar for counts and hints. |
| `ao3s-footer`, `ao3s-footer-group` | Card footer row with grouped action buttons. |
| `ao3s-list`, `ao3s-sep` | Vertical item list and uppercase section divider. |
| `ao3s-row`, `ao3s-row-main` | Neutral rounded list row (`.editing` adds an accent outline). |
| `ao3s-suggest`, `ao3s-chip`, `ao3s-chip.assigned` | Wrapping pill buttons for tags/fandoms. |
| `ao3s-badge` + `ao3s-badge-tags/author/series/title/all` | Color-coded scope badges. |
| `ao3s-icon-grid`, `ao3s-grid-card` | Responsive thumbnail grid (3 columns on phones, up to 5 on desktop). |
| `ao3s-status`, `ao3s-status.err`, `ao3s-status.ok` | Status message line (prefer calling `ctx.setStatus()`). |

**Theme variables** (scoped to `.ao3s-wrap`, adapting automatically to light and dark mode):

`--ao3s-brand`, `--ao3s-brand-hover`, `--ao3s-ink`, `--ao3s-accent-text`, `--ao3s-header-border`, `--ao3s-chip-border`, `--ao3s-chip-bg`, `--ao3s-chip-hover`, `--ao3s-title-font`, `--ao3s-ui-font`

Neutral surfaces in the built-in cards use translucent greys (`#8881`, `#8883`, `#8885`) so they blend cleanly on any background without hard-coded white or black colors.

**Custom CSS**: if you inject your own `<style>` element, prefix every class with a unique namespace (e.g., `.myaddon-*`) so it never collides with `.ao3s-*` or CrossPoint's host WebUI. Note that `.ao3s-btn`, `.ao3s-input`, and `.ao3s-select` use `!important` to override CrossPoint's global form rules.

---

## Folder add-ons with extra files

For multi-file add-ons, create a subfolder inside `aveso3-studio-addons/`:

```text
/plugins/aveso3-studio-addons/
└── my-addon/
    ├── addon.js        ← entry point (required; see "Installing an add-on")
    ├── helper.js
    ├── style.css
    ├── data.json
    └── logo.png
```

Load companion assets with `ctx.addonAssetUrl`:

```js
// JSON config
const cfgRes = await fetch(ctx.addonAssetUrl("data.json"), { cache: "no-store" });
const cfg = await cfgRes.json();

// Images work directly in <img> tags
img.src = ctx.addonAssetUrl("logo.png");

// CSS: fetch the text and inject a <style> tag (see Rule 3 below)
const css = await (await fetch(ctx.addonAssetUrl("style.css"), { cache: "no-store" })).text();
const style = document.createElement("style");
style.textContent = css;
body.appendChild(style);
```

**Extra JavaScript modules**: relative `import "./helper.js"` will not resolve because add-ons execute from a `Blob` URL. Use `ctx.utils.importSdScript()`, which returns the module's exports:

```js
async mount(body, ctx) {
  const helper = await ctx.utils.importSdScript(`${ctx.addonDir}/helper.js`);
  helper.doThing();
}
```

---

## Full example: Backup & Restore

A complete single-file add-on that downloads a JSON bundle containing your saved searches and fandom icon mappings (JSON files only, excluding `.bmp` files in `/.fandom_covers/`), and restores them later. Save as `/plugins/aveso3-studio-addons/aveso3-studio-backup.js`.

```js
window.AvesO3Studio.registerCard({
  id: "backup-restore",
  title: "Backup & Restore",
  author: "YourName",
  version: "1.0.0",
  order: 60,

  mount(body, ctx) {
    const { api, paths, utils } = ctx;
    const FILES = {
      searches: paths.SEARCHES_PATH,
      fandomCovers: paths.FANDOM_COVERS_PATH
    };

    // --- UI ---
    const note = document.createElement("div");
    note.className = "ao3s-meta";
    note.textContent = "Bundles saved searches and fandom icon mappings (excluding .bmp files) into one JSON file.";

    const row = document.createElement("div");
    row.className = "ao3s-footer-group";

    const backupBtn = document.createElement("button");
    backupBtn.type = "button";
    backupBtn.className = "ao3s-btn io";
    backupBtn.textContent = "Download backup";

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "ao3s-btn brand";
    restoreBtn.textContent = "Restore from file";

    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".json,application/json";
    picker.hidden = true;

    row.append(backupBtn, restoreBtn, picker);
    body.append(note, row);

    // --- Helpers ---
    async function readJson(path) {
      const res = await fetch(`/download?path=${encodeURIComponent(path)}`, { cache: "no-store" });
      if (res.status === 404) return null; // Not created yet
      if (!res.ok) throw new Error(`HTTP ${res.status} reading ${path}`);
      return res.json();
    }

    // --- Backup ---
    backupBtn.addEventListener("click", async () => {
      ctx.setStatus("Reading files...");
      try {
        const bundle = { version: 1, createdAt: new Date().toISOString() };
        for (const [key, path] of Object.entries(FILES)) {
          bundle[key] = await readJson(path);
        }
        const blob = new Blob([JSON.stringify(bundle, null, 2) + "\n"], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "aveso3_backup.json";
        a.click();
        URL.revokeObjectURL(url);
        ctx.setStatus("Backup downloaded.", "ok");
      } catch (err) {
        ctx.setStatus(`Backup failed: ${err.message || err}`, "err");
      }
    });

    // --- Restore ---
    restoreBtn.addEventListener("click", () => picker.click());
    picker.addEventListener("change", async () => {
      const file = picker.files && picker.files[0];
      picker.value = "";
      if (!file) return;
      try {
        const bundle = JSON.parse(await file.text());
        if (!bundle || bundle.version !== 1) throw new Error("Not a recognized backup file.");

        let restored = 0;
        for (const [key, path] of Object.entries(FILES)) {
          if (bundle[key] == null) continue;
          const text = JSON.stringify(bundle[key], null, 2) + "\n";
          await api.writeFile(path, utils.toBase64Utf8(text));
          restored++;
        }
        ctx.setStatus(
          `Restored ${restored} file(s). Click Reload on the other cards (or refresh) to load the changes.`,
          "ok"
        );
      } catch (err) {
        ctx.setStatus(`Restore failed: ${err.message || err}`, "err");
      }
    });
  }
});
```

---

## Data formats you may touch

These files are used by the AvesO3 firmware. Read them freely; validate carefully before writing.

### `/.crosspoint/ao3_saved_searches.json`

```json
{
  "searches": [
    { "query": "Fluff", "scope": 4 },
    { "query": "some author", "scope": 2 }
  ]
}
```

- **Scope values:** `4` = Tags, `2` = Author, `3` = Series, `1` = Title, `0` = All.
- **Limits:** Maximum **128 entries**, maximum **31 UTF-8 bytes** per `query`. The Saved Searches card deduplicates by `scope + lowercase query`, sorts by scope rank (`Tags`, `Author`, `Series`, `Title`, `All`), and sorts alphabetically within each scope.

### `/.crosspoint/ao3_fandom_covers.json`

```json
{
  "Exact Fandom Name": "icon_file.bmp"
}
```

- Keys are exact fandom names as indexed in `ao3_library_index.bin`. Values are `.bmp` filenames inside `/.fandom_covers/`. Multiple fandoms can reference the same `.bmp` file. Compare fandom names with `normalizeFandomKey()` rather than strict `===`.

### `/.fandom_covers/*.bmp`

- Uncompressed **80×80, 1-bit Windows BMP** (`BI_RGB`, bottom-up rows, 2-color black/white palette). Generate with `utils.encode1BitBmp(80, 80, inkMask)`.

### `/.crosspoint/ao3_tag_text.tsv` (read-only)

- Tab-separated lines (`workKey \t tags...`). Remaining fields are comma-, pipe-, or semicolon-delimited tags. Lines starting with `#` are comments. If a `workKey` appears multiple times, the **last** occurrence supersedes earlier ones.

### `/.crosspoint/ao3_library_index.bin` (read-only)

Little-endian binary file written by the AvesO3 firmware:

- **Header (12 bytes):** bytes `0–3` magic `"AO3X"` (`0x41 0x4F 0x33 0x58`), format byte at offset `4`, and `uint16` little-endian `recordCount` at offset `5`.
- **Records:** start at offset `12`, fixed stride of `239` bytes (`CompactIndexRecord`):
  - `0..63`: `title[64]` (NUL-terminated UTF-8)
  - `64..95`: `author[32]`
  - `96..99`: `wordCount` (`uint32` LE)
  - `100..103`: `addedSeq` (`uint32` LE)
  - `104..135`: `seriesName[32]`
  - `136..137`: `seriesPart` (`uint16` LE)
  - `138..169`: `fandom[32]`
  - `170..201`: `rel1[32]`
  - `202..233`: `rel2[32]`
  - `234..237`: `cacheHash` (`uint32` LE)
  - `238`: `flags` (bit `0x01` = tombstoned/deleted record — skip when reading)

Always validate the `"AO3X"` magic header and buffer bounds before reading records.

---

## Important design & runtime rules

**1. Call `registerCard` synchronously at the top level.**
The loader tracks the active add-on folder while evaluating your entry script and resets it as soon as module evaluation finishes. If you call `registerCard` inside a `setTimeout` or after an `await`, `ctx.addonDir` defaults to `/plugins/aveso3-studio-addons` and `ctx.addonAssetUrl()` will point to the wrong folder. Call `registerCard` synchronously at the top level (or pass `addonDir` explicitly if you must register later).

**2. Add-ons execute from a `Blob` URL.**
Because the ESP32 file-transfer server does not always serve `.js` files from the SD card with a JavaScript MIME type, `importSdScript()` fetches script text and imports it via an `application/javascript` `Blob` URL. Consequently:
- Relative imports (`import "./helper.js"`) will fail.
- Bare package specifiers (`import "lodash"`) will fail.
- `import.meta.url` points to a `blob:` URL rather than the SD card path.

Use `ctx.utils.importSdScript()` to load extra local modules, or bundle your logic into a single file.

**3. Inject companion CSS via `<style>`, not `<link>`.**
For the same MIME-type reason, do not use `<link rel="stylesheet" href="...">` pointing to `/download?path=...`. Fetch the CSS file as text and append a `<style>` element. Images (`<img src="...">`) work normally via `ctx.addonAssetUrl(...)`.

**4. Wrap `async` work inside `mount` in `try/catch`.**
The studio wraps `mount(body, ctx)` in a `try/catch` that catches **synchronous** errors and displays them in the card status line. Rejected promises inside an `async mount` escape that block, so wrap your `await` calls in `try/catch` and report failures with `ctx.setStatus(..., "err")`.

**5. Core cards hold in-memory state until reloaded.**
Both **Saved Searches Editor** and **Fandom Icon Generator** load their JSON files once at startup and overwrite them from memory when the user saves. If your add-on modifies `ao3_saved_searches.json` or `ao3_fandom_covers.json`:
- Always **re-read the file right before modifying and writing it** so you never overwrite recent user edits with stale data.
- Remind users in your status message to click **Reload** / **Reload Icons** on the other cards (or refresh the page) so their next save does not overwrite your changes.

**6. Enforce firmware limits before writing.**
If your add-on writes to `ao3_saved_searches.json`, enforce `MAX_ENTRIES` (`128`) and `MAX_QUERY_BYTES` (`31` UTF-8 bytes) using `ctx.utils.truncateUtf8Bytes()`.

**7. Escape untrusted text with `textContent`.**
Fandom names, tags, and filenames come from user libraries. Always render dynamic strings with `textContent` rather than `innerHTML`.

**8. Keep ESP32 network traffic lightweight.**
CrossPoint's WebUI runs on an ESP32 reading from an SD card over SPI. Avoid polling loops or large bursts of parallel requests—fetch data once on mount and on explicit user actions.

**9. Use unique `id` values.**
Registering a card whose `id` matches an existing card replaces it. Prefix your `id` (e.g., `"yourname-feature"`) to avoid collisions with built-in cards (`"saved-searches"`, `"fandom-icons"`) or other add-ons.

**10. Feature-detect optional `api` methods.**
`api.writeFile` is guaranteed on CrossPoint's plugin API, while `listDir`, `listFiles`, and `pluginFile` vary by firmware build. Use `ctx.utils.listSdDir()` for directory listings and feature-detect any other `api` helpers before calling them.

---

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Add-on does not appear | Filename does not match `aveso3-studio-*.js`; folder lacks `addon.js` / `<folder>.js` / `plugin.js`; folder is not inside `/plugins/aveso3-studio-addons/` (or `/.plugins/aveso3-studio-addons/` / `/.crosspoint/plugins/aveso3-studio-addons/`); or `def.mount` is not a function. |
| A card appears with your filename and `"Add-on error"` | Your script threw during evaluation (syntax error, invalid `import`, or `window.AvesO3Studio` undefined). Check the card's red error message. |
| A card appears with `"Invalid add-on"` | `author` or `version` was omitted in `registerCard()`. Both fields are required for community add-ons. |
| Card appears but body is empty | `mount` returned without appending elements to `body`, or threw after an `await` without a `try/catch` (Rule 4). Check the browser console. |
| `ctx.addonAssetUrl()` returns 404 | `registerCard` was called asynchronously (Rule 1), or the relative filename/casing does not match the file on the SD card. |
| Inputs or buttons look unstyled or oversized | Use `ao3s-btn`, `ao3s-input plain`, and `ao3s-select` so your controls match the studio's `!important` overrides. |
| Changes written by your add-on disappear later | Another card still had older data in memory and saved over it. Press **Reload** on that card after writing (Rule 5). |
| Updated `.js` file on SD card has no effect | Hard-refresh the browser page (`Ctrl+Shift+R` / `Cmd+Shift+R`) so the host page fetches the updated script. |

**Debugging tip:** Open your browser's Developer Tools console while viewing the Plugins tab to inspect unhandled promise rejections or network errors.

---

## Checklist before you share

- [ ] File or folder path matches the [installing rules](#installing-an-add-on).
- [ ] Unique `id`, clear `title`, `author`, `version`, and an `order` lower than `99`.
- [ ] `registerCard` is called synchronously at the top level.
- [ ] All dynamic text is inserted via `textContent`.
- [ ] Every `await` that can fail is wrapped in `try/catch` and reported with `ctx.setStatus`.
- [ ] Missing SD files (`HTTP 404`) are handled cleanly as an empty state.
- [ ] Shared JSON files are re-read immediately before writing, and users are prompted to click **Reload** on other cards.
- [ ] Any custom CSS classes use your own unique prefix.
- [ ] Tested in both light and dark themes and on a narrow (`360px`) phone viewport.
- [ ] Included a short README explaining what files your add-on reads and writes on the SD card.