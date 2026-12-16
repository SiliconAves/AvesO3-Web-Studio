AvesO3 Web Studio

--For AvesO3 firmware only.--

Manage your AO3 saved searches and generate 1-bit fandom icons.

This is a modular plugin: read HOW_TO_BUILD_ADD_ONS.md in the repository to build your own add-ons.

How to use:
1. Enable Plugins in Settings > Connectivity > Plugins.
2. Start File Transfer mode (Wi-Fi or Hotspot).
3. Open http://crosspoint.local in your browser and open the Plugins tab.
4. Select AvesO3 Web Studio.

Saved Searches Editor:
- Add, edit, delete, and organize saved filters across Tags, Author, Series, Title, and All scopes.
- Pick from indexed AO3 library tag suggestions (/.crosspoint/ao3_tag_text.tsv) while typing in Tags or All scope.
- Import or export ao3_saved_searches.json, or click Save to Reader to write directly to /.crosspoint/ao3_saved_searches.json.
- Saved entries appear under the Saved Searches section in the AO3 Library filter panel.

Fandom Icon Generator:
- Convert any uploaded or pasted image into an 80x80 1-bit monochrome .bmp icon with Threshold or Atkinson Dither, Invert, and Cutoff controls.
- Preview light and dark e-ink rendering before saving.
- Enter a fandom name or pick from indexed library fandom suggestions (/.crosspoint/ao3_library_index.bin) to save to /.fandom_covers and update /.crosspoint/ao3_fandom_covers.json.
- Browse all .bmp files in /.fandom_covers in a 3-column grid and use each card's dropdown to assign, reassign, or unassign its fandom.

Community Add-ons:
- Drop add-ons into /plugins/aveso3-studio-addons/ (or /.crosspoint/plugins/aveso3-studio-addons/) on the SD card to add new cards automatically.
- Supports single files (/plugins/aveso3-studio-addons/aveso3-studio-<feature>.js) and folders (/plugins/aveso3-studio-addons/<folder>/addon.js).