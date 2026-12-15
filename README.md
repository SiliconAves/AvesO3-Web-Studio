# AvesO3 Web Studio Plugin

Manage your AO3 saved searches, tag filters, and custom fandom icons from a phone or computer browser.

## Setup & Access

1. Enable Plugins in Settings > Connectivity > Plugins.
2. Start File Transfer mode (Wi-Fi or Hotspot).
3. Open `http://crosspoint.local` in your browser and navigate to the Plugins tab.
4. Select AvesO3 Web Studio.

## Features

### Saved Searches Editor

![Saved Searches Editor](docs/saved-searches.png)

![Tag suggestions](docs/tag-suggestions.png)

- Add, edit, delete, and organize saved filters across Tags, Author, Series, Title, and All scopes.
- Click Save to Reader to write directly to `/.crosspoint/ao3_saved_searches.json`.
- Saved entries appear under the Saved Searches section in the AO3 Library filter panel.

### Fandom Icons Manager

![Fandom Icons Manager](docs/fandom-icons.png)

- Convert any image into an 80×80 1-bit monochrome `.bmp` icon.
- Tweak the settings and preview light and dark icon versions.
- Enter a fandom name or pick from indexed library fandom suggestions to assign the icon.
- View all `.bmp` files stored in `/.fandom_covers` and use the inline dropdown next to each icon to assign, reassign, or unassign its fandom.