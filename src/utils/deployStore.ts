import {
  extractZipArchive,
  guessMimeType,
  parseDocxContent,
  parsePptxSlides,
  ParsedDocxContent,
  ParsedPptxSlide,
} from './zipParser';

export type DeploymentKind =
  | 'zip-site'
  | 'html'
  | 'pdf'
  | 'pptx'
  | 'ppt'
  | 'docx'
  | 'image'
  | 'video'
  | 'audio'
  | 'text'
  | 'file';

export interface DeployedAssetFile {
  path: string;
  mimeType: string;
  size: number;
  data: ArrayBuffer;
}

export interface DeploymentRecord {
  slug: string;
  title: string;
  originalFileName: string;
  kind: DeploymentKind;
  mimeType: string;
  totalSize: number;
  fileCount: number;
  entryPath?: string;
  createdAt: string;
  updatedAt: string;
  rawData: ArrayBuffer;
  files?: DeployedAssetFile[];
  pptxSlides?: ParsedPptxSlide[];
  docxContent?: ParsedDocxContent;
}

const DB_NAME = 'patholab_instant_deploy_db_v1';
const STORE_NAME = 'deployments';
const DB_VERSION = 1;

export const RESERVED_SLUGS = new Set([
  'new',
  'vppt',
  'api',
  'assets',
  'public',
  'src',
  'index',
  'index.html',
  'favicon.ico',
  'robots.txt',
  '404',
  '404.html',
]);

export function sanitizeSlug(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/\.[^.]+$/, '') // strip file extension if provided
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60);

  if (!base || RESERVED_SLUGS.has(base)) {
    return `site-${Math.floor(1000 + Math.random() * 9000)}`;
  }
  return base;
}

export function validateSlug(slug: string): string | null {
  const clean = slug.trim().toLowerCase();
  if (!clean) return 'Please enter a page name for the URL.';
  if (RESERVED_SLUGS.has(clean)) {
    return `"/${clean}" is a reserved route. Please choose a different page name.`;
  }
  if (!/^[a-z0-9][a-z0-9-_]{0,59}$/.test(clean)) {
    return 'Use lowercase letters, numbers, hyphens (-), or underscores (_).';
  }
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function openDeployDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'slug' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error('Failed to open deployment storage.'));
  });
}

export async function listDeployments(): Promise<DeploymentRecord[]> {
  const db = await openDeployDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (req.result as DeploymentRecord[]) || [];
      items.sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getDeploymentBySlug(
  slug: string
): Promise<DeploymentRecord | null> {
  const db = await openDeployDb();
  const key = slug.trim().toLowerCase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as DeploymentRecord) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDeployment(
  record: DeploymentRecord
): Promise<DeploymentRecord> {
  const db = await openDeployDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve(record);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteDeployment(slug: string): Promise<void> {
  const db = await openDeployDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(slug.trim().toLowerCase());
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function renameDeployment(
  oldSlug: string,
  newSlugRaw: string
): Promise<DeploymentRecord> {
  const cleanNew = newSlugRaw.trim().toLowerCase();
  const validationErr = validateSlug(cleanNew);
  if (validationErr) throw new Error(validationErr);

  const existing = await getDeploymentBySlug(oldSlug);
  if (!existing) throw new Error('Deployment not found.');

  if (cleanNew === oldSlug) return existing;

  const collision = await getDeploymentBySlug(cleanNew);
  if (collision) {
    throw new Error(`URL "/${cleanNew}" is already in use. Choose another name.`);
  }

  const updated: DeploymentRecord = {
    ...existing,
    slug: cleanNew,
    updatedAt: new Date().toISOString(),
  };

  await saveDeployment(updated);
  await deleteDeployment(oldSlug);
  return updated;
}

function detectKind(fileName: string, mimeType: string): DeploymentKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip-site';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.ppt')) return 'ppt';
  if (lower.endsWith('.docx')) return 'docx';
  if (
    mimeType.startsWith('image/') ||
    /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(lower)
  ) {
    return 'image';
  }
  if (mimeType.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(lower)) {
    return 'video';
  }
  if (mimeType.startsWith('audio/') || /\.(mp3|wav|ogg|m4a)$/i.test(lower)) {
    return 'audio';
  }
  if (
    mimeType.startsWith('text/') ||
    /\.(txt|md|markdown|csv|json|xml|js|ts|css|py|java|c|cpp)$/i.test(lower)
  ) {
    return 'text';
  }
  return 'file';
}

function findZipEntryHtml(paths: string[]): string | undefined {
  const lowerMap = new Map(paths.map((p) => [p.toLowerCase(), p]));
  if (lowerMap.has('index.html')) return lowerMap.get('index.html');
  if (lowerMap.has('index.htm')) return lowerMap.get('index.htm');

  // Look for shallowest index.html or any .html file
  const htmlFiles = paths
    .filter((p) => /\.html?$/i.test(p))
    .sort((a, b) => {
      const depthA = a.split('/').length;
      const depthB = b.split('/').length;
      if (depthA !== depthB) return depthA - depthB;
      const aIndex = a.toLowerCase().endsWith('/index.html') ? 0 : 1;
      const bIndex = b.toLowerCase().endsWith('/index.html') ? 0 : 1;
      return aIndex - bIndex;
    });

  return htmlFiles[0];
}

/**
 * Processes and deploys any uploaded file (.zip, .pdf, .pptx, .ppt, .docx, .html, images, video, etc.)
 * into persistent local IndexedDB storage under /<slug>.
 */
export async function deployUploadedFile(
  file: File,
  preferredSlug?: string
): Promise<DeploymentRecord> {
  const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB cap
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 50 MB upload size limit.');
  }

  const rawSlug = preferredSlug?.trim()
    ? preferredSlug.trim().toLowerCase()
    : sanitizeSlug(file.name);

  const err = validateSlug(rawSlug);
  if (err) {
    throw new Error(err);
  }

  const rawData = await file.arrayBuffer();
  const mimeType = file.type || guessMimeType(file.name);
  const kind = detectKind(file.name, mimeType);
  const now = new Date().toISOString();

  const title =
    file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || rawSlug;

  const record: DeploymentRecord = {
    slug: rawSlug,
    title,
    originalFileName: file.name,
    kind,
    mimeType,
    totalSize: file.size,
    fileCount: 1,
    createdAt: now,
    updatedAt: now,
    rawData,
  };

  if (kind === 'zip-site') {
    const entries = await extractZipArchive(rawData, { stripCommonRoot: true });
    record.files = entries.map((e) => ({
      path: e.path,
      mimeType: e.mimeType,
      size: e.size,
      data: e.data.buffer.slice(
        e.data.byteOffset,
        e.data.byteOffset + e.data.byteLength
      ) as ArrayBuffer,
    }));
    record.fileCount = record.files.length;
    record.entryPath = findZipEntryHtml(record.files.map((f) => f.path));
  } else if (kind === 'pptx') {
    try {
      const slides = await parsePptxSlides(rawData);
      record.pptxSlides = slides;
      record.fileCount = Math.max(1, slides.length);
    } catch {
      record.pptxSlides = [];
    }
  } else if (kind === 'docx') {
    try {
      const docx = await parseDocxContent(rawData);
      record.docxContent = docx;
    } catch {
      record.docxContent = { paragraphs: [] };
    }
  }

  await saveDeployment(record);
  return record;
}
