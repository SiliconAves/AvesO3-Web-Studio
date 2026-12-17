export const PLUGIN_NAME = "aveso3-studio";
export const STUDIO_VERSION = "1.0.0";
export const ICON_FILE = "icon.png";

export const PATHS = {
     SEARCHES_PATH: "/.crosspoint/ao3_saved_searches.json",
     TAGS_TSV_PATH: "/.crosspoint/ao3_tag_text.tsv",
     INDEX_BIN_PATH: "/.crosspoint/ao3_library_index.bin",
     FANDOM_COVERS_PATH: "/.crosspoint/ao3_fandom_covers.json",
     FANDOM_COVERS_DIR: "/.fandom_covers",
     ADDONS_DIRS: [
       "/plugins/aveso3-studio-addons",
       "/.plugins/aveso3-studio-addons",
       "/.crosspoint/plugins/aveso3-studio-addons"
     ]
   };

export const MAX_ENTRIES = 128;
// Largest query buffer: char query[64] = 63 bytes + NUL. Per-scope caps are in SCOPES below.
export const MAX_QUERY_BYTES = 63;

// Badge colors: Tags (soft red), Author (green), Series (amber-gold), Title (soft light blue), All (grey)
export const SCOPES = [
  { value: 4, label: "Tags",   rank: 0, key: "tags",   maxBytes: 63 },
  { value: 2, label: "Author", rank: 1, key: "author", maxBytes: 31 },
  { value: 3, label: "Series", rank: 2, key: "series", maxBytes: 31 },
  { value: 1, label: "Title",  rank: 3, key: "title",  maxBytes: 63 },
  { value: 0, label: "All",    rank: 4, key: "all",    maxBytes: 63 }
];

const encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8");

export function createPluginAssetUrl(api) {
  return (filename) => {
    try {
      if (api && typeof api.pluginFile === "function") {
        return api.pluginFile(filename);
      }
    } catch (_) {}
    return `/plugin?name=${encodeURIComponent(PLUGIN_NAME)}&file=${encodeURIComponent(filename)}`;
  };
}

export function utf8ByteLength(str) {
  return encoder.encode(str).length;
}

export function truncateUtf8Bytes(str, maxBytes) {
  if (utf8ByteLength(str) <= maxBytes) return str;
  let out = "";
  for (const ch of str) {
    if (utf8ByteLength(out + ch) > maxBytes) break;
    out += ch;
  }
  return out;
}

export function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function toBase64Utf8(str) {
  return bytesToBase64(encoder.encode(str));
}

export function normalizeFandomKey(str) {
  return String(str || "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function readCStr(bytes, offset, maxLen) {
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) end++;
  return utf8Decoder.decode(bytes.subarray(offset, end)).trim();
}

export function slugifyBmpFilename(fandom) {
  const base = String(fandom || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return `${base || "fandom_icon"}.bmp`;
}

export function sanitizeBmpFilename(name) {
  let clean = String(name || "").trim().replace(/[\\/]+/g, "_").replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!clean) clean = "fandom_icon.bmp";
  if (!clean.toLowerCase().endsWith(".bmp")) clean += ".bmp";
  return clean;
}

// Encode a 1-bit bitmask (1 = black ink, 0 = white background) into an uncompressed 1-bit Windows BMP
export function encode1BitBmp(width, height, inkMask) {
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

// Normalized directory listing helper: returns [{ name, isDir }]
export async function listSdDir(api, dirPath) {
  let rawEntries = null;
  try {
    if (api && typeof api.listDir === "function") {
      rawEntries = await api.listDir(dirPath);
    } else if (api && typeof api.listFiles === "function") {
      rawEntries = await api.listFiles(dirPath);
    }
  } catch (_) {
    rawEntries = null;
  }

  if (!rawEntries) {
    try {
      const clean = dirPath.replace(/^\/+/, "");
      let res = await fetch(`/api/files?path=${encodeURIComponent(`/${clean}`)}`, { cache: "no-store" });
      if (res.status === 400) {
        res = await fetch(`/api/files?path=${encodeURIComponent(clean)}`, { cache: "no-store" });
      }
      if (!res.ok) return [];
      rawEntries = await res.json();
    } catch (_) {
      return [];
    }
  }

  const list = Array.isArray(rawEntries)
    ? rawEntries
    : (rawEntries && (rawEntries.files || rawEntries.entries || rawEntries.items)) || [];

  const out = [];
  for (const entry of list) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const isDir = trimmed.endsWith("/");
      const name = trimmed.replace(/\/+$/, "").split("/").pop().trim();
      if (name) out.push({ name, isDir });
    } else if (entry && typeof entry === "object") {
      const isDir = Boolean(
        entry.isDir || entry.isDirectory || entry.dir === true || entry.type === "dir" || entry.type === "directory"
      );
      const rawName = String(entry.name || entry.filename || entry.path || "")
        .replace(/\/+$/, "")
        .split("/")
        .pop()
        .trim();
      if (rawName) out.push({ name: rawName, isDir });
    }
  }
  return out;
}

// Fetch an SD-card JS file and execute it as an ES module via Blob URL (bypasses ESP32 MIME restrictions)
export async function importSdScript(sdPath) {
  const res = await fetch(`/download?path=${encodeURIComponent(sdPath)}`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading ${sdPath}`);
  }
  const code = await res.text();
  const blobUrl = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
  try {
    return await import(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}