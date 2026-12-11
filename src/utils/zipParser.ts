/**
 * Pure TypeScript ZIP, PPTX, and DOCX parser using Web Streams DecompressionStream.
 * Enforces strict path normalization and zip-bomb resource limits.
 */

export interface ExtractedZipEntry {
  path: string;
  data: Uint8Array;
  mimeType: string;
  size: number;
}

export interface ParsedPptxSlide {
  slideNumber: number;
  title: string;
  paragraphs: string[];
  images: Array<{ name: string; dataUrl: string }>;
}

export interface ParsedDocxContent {
  paragraphs: Array<{ text: string; isHeading: boolean }>;
}

const MAX_ZIP_FILES = 400;
const MAX_SINGLE_FILE_BYTES = 30 * 1024 * 1024; // 30 MB
const MAX_TOTAL_UNCOMPRESSED_BYTES = 80 * 1024 * 1024; // 80 MB

const MIME_MAP: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  avif: 'image/avif',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
};

export function guessMimeType(filename: string, fallback = 'application/octet-stream'): string {
  const clean = filename.split('?')[0].split('#')[0].toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot === -1) return fallback;
  const ext = clean.slice(dot + 1);
  return MIME_MAP[ext] || fallback;
}

/**
 * Normalizes and validates an archive member path to prevent path traversal.
 */
function sanitizeArchivePath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '..' || seg === '.' || seg.includes('\0')) {
      return null;
    }
  }

  // Skip macOS archive junk files
  if (segments[0] === '__MACOSX' || segments[segments.length - 1] === '.DS_Store') {
    return null;
  }

  return segments.join('/');
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support built-in ZIP decompression.');
  }
  const bufferCopy = new Uint8Array(compressed.byteLength);
  bufferCopy.set(compressed);
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bufferCopy]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Extracts all safe file entries from a ZIP ArrayBuffer.
 */
export async function extractZipArchive(
  arrayBuffer: ArrayBuffer,
  options?: { stripCommonRoot?: boolean }
): Promise<ExtractedZipEntry[]> {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  if (bytes.byteLength < 22) {
    throw new Error('File is too small to be a valid ZIP archive.');
  }

  // Find End of Central Directory (EOCD) signature 0x06054b50
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP file: could not locate central directory.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries > MAX_ZIP_FILES) {
    throw new Error(`Archive contains too many files (maximum ${MAX_ZIP_FILES}).`);
  }

  const decoder = new TextDecoder('utf-8');
  const rawEntries: ExtractedZipEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.byteLength) break;
    const sig = view.getUint32(cursor, true);
    if (sig !== 0x02014b50) break;

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const fileNameBytes = bytes.subarray(cursor + 46, cursor + 46 + fileNameLen);
    const rawName = decoder.decode(fileNameBytes);
    cursor += 46 + fileNameLen + extraLen + commentLen;

    const safePath = sanitizeArchivePath(rawName);
    if (!safePath) continue;

    if (uncompressedSize > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`File "${safePath}" exceeds the 30 MB per-file safety limit.`);
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Total extracted archive size exceeds the 80 MB safety limit.');
    }

    if (localHeaderOffset + 30 > bytes.byteLength) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.byteLength) continue;

    const compressedSlice = bytes.subarray(dataStart, dataEnd);
    let fileData: Uint8Array;

    if (compressionMethod === 0) {
      fileData = new Uint8Array(compressedSlice);
    } else if (compressionMethod === 8) {
      fileData = await inflateRawBytes(compressedSlice);
    } else {
      throw new Error(
        `Unsupported ZIP compression method (${compressionMethod}) for "${safePath}".`
      );
    }

    if (fileData.byteLength > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`Decompressed file "${safePath}" exceeds the 30 MB limit.`);
    }

    rawEntries.push({
      path: safePath,
      data: fileData,
      mimeType: guessMimeType(safePath),
      size: fileData.byteLength,
    });
  }

  if (rawEntries.length === 0) {
    throw new Error('No deployable files were found inside this ZIP archive.');
  }

  // Strip a single wrapping root folder (e.g. "my-site/index.html" -> "index.html")
  if (options?.stripCommonRoot !== false && rawEntries.length > 0) {
    const firstParts = rawEntries.map((e) => e.path.split('/'));
    const allNested = firstParts.every((p) => p.length > 1);
    if (allNested) {
      const commonPrefix = firstParts[0][0];
      const sharesRoot = firstParts.every((p) => p[0] === commonPrefix);
      if (sharesRoot) {
        return rawEntries.map((e) => ({
          ...e,
          path: e.path.slice(commonPrefix.length + 1),
        }));
      }
    }
  }

  return rawEntries;
}

function uint8ToBase64DataUrl(data: Uint8Array, mimeType: string): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < data.length; i += chunkSize) {
    const slice = data.subarray(i, Math.min(i + chunkSize, data.length));
    binary += String.fromCharCode(...slice);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/**
 * Extracts slide text and embedded media images from a .pptx PowerPoint archive.
 */
export async function parsePptxSlides(
  arrayBuffer: ArrayBuffer
): Promise<ParsedPptxSlide[]> {
  const entries = await extractZipArchive(arrayBuffer, { stripCommonRoot: false });
  const entryMap = new Map<string, ExtractedZipEntry>();
  for (const e of entries) {
    entryMap.set(e.path.toLowerCase(), e);
  }

  const slideEntries = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.path))
    .sort((a, b) => {
      const numA = parseInt(a.path.match(/slide(\d+)\.xml$/i)?.[1] || '0', 10);
      const numB = parseInt(b.path.match(/slide(\d+)\.xml$/i)?.[1] || '0', 10);
      return numA - numB;
    });

  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();
  const slides: ParsedPptxSlide[] = [];

  for (let idx = 0; idx < slideEntries.length; idx++) {
    const slideEntry = slideEntries[idx];
    const xmlStr = decoder.decode(slideEntry.data);
    const doc = parser.parseFromString(xmlStr, 'application/xml');

    // Collect paragraphs from DrawingML <a:p> elements
    const pNodes = Array.from(doc.getElementsByTagName('*')).filter(
      (el) => el.localName === 'p'
    );

    const lines: string[] = [];
    for (const pNode of pNodes) {
      const tNodes = Array.from(pNode.getElementsByTagName('*')).filter(
        (el) => el.localName === 't'
      );
      const text = tNodes
        .map((n) => n.textContent || '')
        .join('')
        .trim();
      if (text) {
        lines.push(text);
      }
    }

    // Look for images linked via slide relationship file
    const slideFileName = slideEntry.path.split('/').pop() || '';
    const relsPath = `ppt/slides/_rels/${slideFileName}.rels`.toLowerCase();
    const relsEntry = entryMap.get(relsPath);
    const images: Array<{ name: string; dataUrl: string }> = [];

    if (relsEntry) {
      const relsXml = decoder.decode(relsEntry.data);
      const relsDoc = parser.parseFromString(relsXml, 'application/xml');
      const relNodes = Array.from(relsDoc.getElementsByTagName('*')).filter(
        (el) => el.localName === 'Relationship'
      );

      for (const rel of relNodes) {
        const target = rel.getAttribute('Target') || '';
        const type = rel.getAttribute('Type') || '';
        if (!type.toLowerCase().includes('image')) continue;
        const cleanTarget = target.replace(/^\.\.\//, 'ppt/').replace(/^\/+/, '');
        const mediaEntry = entryMap.get(cleanTarget.toLowerCase());
        if (mediaEntry && mediaEntry.size < 6 * 1024 * 1024) {
          images.push({
            name: cleanTarget.split('/').pop() || 'slide-image',
            dataUrl: uint8ToBase64DataUrl(mediaEntry.data, mediaEntry.mimeType),
          });
        }
      }
    }

    const title = lines[0] || `Slide ${idx + 1}`;
    const paragraphs = lines.slice(1);

    slides.push({
      slideNumber: idx + 1,
      title,
      paragraphs,
      images,
    });
  }

  return slides;
}

/**
 * Extracts structured paragraphs and headings from a .docx Word archive.
 */
export async function parseDocxContent(
  arrayBuffer: ArrayBuffer
): Promise<ParsedDocxContent> {
  const entries = await extractZipArchive(arrayBuffer, { stripCommonRoot: false });
  const docEntry = entries.find(
    (e) => e.path.toLowerCase() === 'word/document.xml'
  );
  if (!docEntry) {
    return { paragraphs: [] };
  }

  const xmlStr = new TextDecoder('utf-8').decode(docEntry.data);
  const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
  const pNodes = Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'p'
  );

  const paragraphs: Array<{ text: string; isHeading: boolean }> = [];
  for (const pNode of pNodes) {
    const pStyle = Array.from(pNode.getElementsByTagName('*')).find(
      (el) => el.localName === 'pStyle'
    );
    const styleVal = (pStyle?.getAttribute('w:val') || pStyle?.getAttribute('val') || '').toLowerCase();
    const isHeading = styleVal.includes('heading') || styleVal.includes('title');

    const tNodes = Array.from(pNode.getElementsByTagName('*')).filter(
      (el) => el.localName === 't'
    );
    const text = tNodes
      .map((n) => n.textContent || '')
      .join('')
      .trim();

    if (text) {
      paragraphs.push({ text, isHeading });
    }
  }

  return { paragraphs };
}
