# AvesO3 Web Studio

> **For AvesO3 firmware only.** Built for the AvesO3 CrossPoint fork using CrossPoint's browser plugin API.

Manage your AO3 saved searches and generate custom 1-bit fandom icons.

This is a **modular plugin**: read [`HOW_TO_BUILD_ADD_ONS.md`](HOW_TO_BUILD_ADD_ONS.md) and build your own add-ons.

## Setup & Access

1. Enable Plugins in **Settings > Connectivity > Plugins**.
2. Start **File Transfer** mode (Wi-Fi or Hotspot).
3. Open `http://crosspoint.local` in your browser and navigate to the **Plugins** tab.
4. Select **AvesO3 Web Studio**.

## Features

### Saved Searches Editor

![Saved Searches Editor](docs/saved-searches.png)

![Tag suggestions](docs/tag-suggestions.png)

- Add, edit, delete, and organize saved filters across **Tags**, **Author**, **Series**, **Title**, and **All** scopes.
- Pick tags from live suggestions (taken from `/.crosspoint/ao3_tag_text.tsv`)
- Import or export `ao3_saved_searches.json`, or click **Save to Reader** to save your changes.
- Saved entries appear under the **Saved Searches** section in the AO3 Library filter panel.

### Fandom Icon Generator

![Fandom Icons Manager](docs/fandom-icons.png)

- Convert any uploaded image into an **80×80 1-bit monochrome `.bmp`** icon
- Preview light and dark e-ink versions and tweak your preferred conversion settings before saving.
- Enter a fandom name or pick from indexed library fandom suggestions to upload the `.bmp` to `/.fandom_covers` and update `/.crosspoint/ao3_fandom_covers.json`.
- View all `.bmp` files stored in `/.fandom_covers` and use each card's dropdown to assign, reassign, or unassign its fandom.

## Community Add-ons


AvesO3 Web Studio exposes a `window.AvesO3Studio.registerCard(...)` host API so community developers can add new collapsible cards without modifying core files.

> The main advantages of building an add-on instead of a full plugin are mainly cosmetic and organizational, and it allows you to build single .js files and drop them in instead of a full plugin folder. You can still build your own standalone plugin without issue.

![Cards](docs/cards.png)

To install a studio add-on on your SD card, place it inside `/plugins/aveso3-studio-addons/` (or `/.crosspoint/plugins/aveso3-studio-addons/`) in either format:

- **Single-file add-on:** `/plugins/aveso3-studio-addons/aveso3-studio-<feature>.js`
- **Multi-file folder add-on:** `/plugins/aveso3-studio-addons/<addon-folder>/addon.js`

See [`HOW_TO_BUILD_ADD_ONS.md`](HOW_TO_BUILD_ADD_ONS.md) for the full add-on developer guide and starter templates.

## Repository Structure

```text
aveso3-studio/
├── README.md
├── HOW_TO_BUILD_ADD_ONS.md
├── docs/
│   ├── cards.png
│   ├── saved-searches.png
│   ├── tag-suggestions.png
│   └── fandom-icons.png
└── aveso3-studio.crosspoint-plugin/
    ├── manifest.json
    ├── plugin.js          # Studio shell, module loader, and community add-on host
    ├── studio.css         # Shared theme tokens and component styles
    ├── utils.js           # Shared SD-card, UTF-8/Base64, and 1-bit BMP helpers
    ├── searches.js        # Saved Searches Editor card
    ├── fandom-icons.js    # Fandom Icon Generator & grid card
    ├── icon.png
    └── README.md          # Plain-text on-reader documentation
```