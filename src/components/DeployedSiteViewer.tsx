import React, { useEffect, useMemo, useState } from 'react';
import {
  DeployedAssetFile,
  DeploymentRecord,
  formatBytes,
  getDeploymentBySlug,
} from '../utils/deployStore';
import {
  ArrowLeft,
  Download,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  FileArchive,
  FileText,
  Presentation,
  UploadCloud,
  FolderOpen,
} from 'lucide-react';

interface DeployedSiteViewerProps {
  slug: string;
  onNavigate: (path: string) => void;
}

/**
 * Resolves a relative path inside a ZIP site against the current HTML file's directory.
 */
function resolveZipRelativePath(baseFilePath: string, relativeRef: string): string {
  const cleanRef = relativeRef.split('?')[0].split('#')[0].trim();
  if (cleanRef.startsWith('/')) {
    return cleanRef.replace(/^\/+/, '');
  }
  const baseParts = baseFilePath.split('/');
  baseParts.pop(); // remove filename
  for (const seg of cleanRef.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return baseParts.join('/');
}

function isExternalOrSpecialUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    !trimmed ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('#')
  );
}

/**
 * Builds a live self-contained HTML string for a ZIP website by rewriting CSS/JS/img/media
 * references to local Blob URLs and inlining CSS with rewritten url(...) references.
 */
function buildZipPageHtml(
  files: DeployedAssetFile[],
  entryPath: string,
  blobUrlMap: Map<string, string>
): string {
  const fileMap = new Map<string, DeployedAssetFile>();
  for (const f of files) {
    fileMap.set(f.path.toLowerCase(), f);
  }

  const entryFile = fileMap.get(entryPath.toLowerCase());
  if (!entryFile) {
    return '<!doctype html><html><body><p>Entry HTML file not found in archive.</p></body></html>';
  }

  const decoder = new TextDecoder('utf-8');
  let html = decoder.decode(entryFile.data);

  const lookupBlob = (ref: string): string | null => {
    if (isExternalOrSpecialUrl(ref)) return null;
    const resolved = resolveZipRelativePath(entryFile.path, ref).toLowerCase();
    return blobUrlMap.get(resolved) || blobUrlMap.get(ref.replace(/^\.?\//, '').toLowerCase()) || null;
  };

  // Rewrite CSS files referenced via <link rel="stylesheet" href="..."> into rewritten CSS blobs
  html = html.replace(
    /(<link\b[^>]*\bhref\s*=\s*["'])([^"']+)(["'][^>]*>)/gi,
    (full, prefix, href, suffix) => {
      if (isExternalOrSpecialUrl(href)) return full;
      const resolved = resolveZipRelativePath(entryFile.path, href).toLowerCase();
      const cssFile = fileMap.get(resolved);
      if (cssFile && cssFile.mimeType.startsWith('text/css')) {
        let cssText = decoder.decode(cssFile.data);
        cssText = cssText.replace(
          /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
          (cssFull, quote, assetUrl) => {
            if (isExternalOrSpecialUrl(assetUrl)) return cssFull;
            const resolvedAsset = resolveZipRelativePath(
              cssFile.path,
              assetUrl
            ).toLowerCase();
            const mapped = blobUrlMap.get(resolvedAsset);
            return mapped ? `url(${quote}${mapped}${quote})` : cssFull;
          }
        );
        const cssBlobUrl = URL.createObjectURL(
          new Blob([cssText], { type: 'text/css; charset=utf-8' })
        );
        blobUrlMap.set(`__css_rewritten_${resolved}`, cssBlobUrl);
        return `${prefix}${cssBlobUrl}${suffix}`;
      }
      const mapped = lookupBlob(href);
      return mapped ? `${prefix}${mapped}${suffix}` : full;
    }
  );

  // Rewrite src="..." and poster="..." attributes (scripts, images, videos, audio, iframes)
  html = html.replace(
    /(\b(?:src|poster)\s*=\s*["'])([^"']+)(["'])/gi,
    (full, prefix, ref, suffix) => {
      const mapped = lookupBlob(ref);
      return mapped ? `${prefix}${mapped}${suffix}` : full;
    }
  );

  // Rewrite inline style url(...) references
  html = html.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    (full, quote, assetUrl) => {
      const mapped = lookupBlob(assetUrl);
      return mapped ? `url(${quote}${mapped}${quote})` : full;
    }
  );

  return html;
}

export const DeployedSiteViewer: React.FC<DeployedSiteViewerProps> = ({
  slug,
  onNavigate,
}) => {
  const [record, setRecord] = useState<DeploymentRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeZipEntry, setActiveZipEntry] = useState<string>('');
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [zipSrcDoc, setZipSrcDoc] = useState<string>('');
  const [rawBlobUrl, setRawBlobUrl] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setActiveSlideIndex(0);

    getDeploymentBySlug(slug)
      .then((found) => {
        if (cancelled) return;
        setRecord(found);
        if (found?.entryPath) {
          setActiveZipEntry(found.entryPath);
        }
      })
      .catch((err) => {
        console.error('Failed to load deployment:', err);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  // Create Blob URLs for raw file and ZIP assets; revoke cleanly on unmount/change
  useEffect(() => {
    if (!record) return;

    const createdUrls: string[] = [];
    const mainBlob = new Blob([record.rawData], {
      type: record.mimeType || 'application/octet-stream',
    });
    const mainUrl = URL.createObjectURL(mainBlob);
    createdUrls.push(mainUrl);
    setRawBlobUrl(mainUrl);

    if (record.kind === 'zip-site' && record.files && activeZipEntry) {
      const blobMap = new Map<string, string>();
      for (const f of record.files) {
        const bUrl = URL.createObjectURL(
          new Blob([f.data], { type: f.mimeType })
        );
        blobMap.set(f.path.toLowerCase(), bUrl);
        createdUrls.push(bUrl);
      }

      const builtHtml = buildZipPageHtml(record.files, activeZipEntry, blobMap);
      // Track any rewritten CSS blobs added during buildZipPageHtml
      blobMap.forEach((url) => {
        if (!createdUrls.includes(url)) createdUrls.push(url);
      });
      setZipSrcDoc(builtHtml);
    } else if (record.kind === 'html') {
      const htmlText = new TextDecoder('utf-8').decode(record.rawData);
      setZipSrcDoc(htmlText);
    } else {
      setZipSrcDoc('');
    }

    return () => {
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [record, activeZipEntry]);

  // Keyboard slide navigation for PPTX presentations
  useEffect(() => {
    if (record?.kind !== 'pptx' || !record.pptxSlides?.length) return;
    const total = record.pptxSlides.length;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        setActiveSlideIndex((i) => Math.min(total - 1, i + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        setActiveSlideIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [record]);

  const decodedTextContent = useMemo(() => {
    if (!record || record.kind !== 'text') return '';
    return new TextDecoder('utf-8').decode(record.rawData);
  }, [record]);

  const csvRows = useMemo(() => {
    if (!record || !record.originalFileName.toLowerCase().endsWith('.csv')) {
      return null;
    }
    return decodedTextContent
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .slice(0, 300)
      .map((line) => line.split(',').map((cell) => cell.trim()));
  }, [record, decodedTextContent]);

  const zipHtmlPages = useMemo(() => {
    if (!record?.files) return [];
    return record.files.filter((f) => /\.html?$/i.test(f.path));
  }, [record]);

  const handleDownloadOriginal = () => {
    if (!record || !rawBlobUrl) return;
    const a = document.createElement('a');
    a.href = rawBlobUrl;
    a.download = record.originalFileName;
    a.click();
  };

  const handleDownloadZipMember = (file: DeployedAssetFile) => {
    const url = URL.createObjectURL(
      new Blob([file.data], { type: file.mimeType })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = file.path.split('/').pop() || 'file';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#EEF2F6] flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">
          Loading /{slug}...
        </div>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="min-h-screen bg-[#EEF2F6] flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full text-center shadow-xs space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
            <UploadCloud className="w-6 h-6 text-[#005493]" />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold text-slate-950">
              /{slug} is available
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              No website, PDF, or presentation is currently deployed at{' '}
              <span className="font-mono font-semibold text-slate-900">
                /{slug}
              </span>{' '}
              on this browser. Deploy a ZIP, PDF, PPTX, or file here now.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigate(`/new?name=${encodeURIComponent(slug)}`)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[40px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-lg whitespace-nowrap"
            >
              <UploadCloud className="w-4 h-4" />
              Deploy to /{slug}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[40px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#EEF2F6] flex flex-col">
      {/* Compact Live Deployment Header Bar (Collapsible via Fullscreen) */}
      {!isFullscreen && (
        <header className="bg-white border-b border-slate-300 px-3 sm:px-5 h-[52px] flex items-center justify-between gap-3 shrink-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/new')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              /new
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono font-bold text-[#005493] truncate">
                  /{record.slug}
                </span>
                <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                  ·
                </span>
                <span className="text-slate-600 truncate hidden sm:inline">
                  {record.originalFileName}
                </span>
                <span className="text-slate-300 hidden md:inline" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11px] text-slate-500 hidden md:inline tabular-nums">
                  {formatBytes(record.totalSize)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Multi-page HTML selector inside ZIP sites */}
            {record.kind === 'zip-site' && zipHtmlPages.length > 1 && (
              <select
                value={activeZipEntry}
                onChange={(e) => setActiveZipEntry(e.target.value)}
                aria-label="Select HTML Page in Archive"
                className="hidden sm:block bg-slate-100 border border-slate-300 rounded-md px-2 py-1.5 text-xs font-mono text-slate-800 max-w-[180px]"
              >
                {zipHtmlPages.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.path}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy URL
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsFullscreen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
              title="Fullscreen View"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Fullscreen</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadOriginal}
              className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-md whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
          </div>
        </header>
      )}

      {/* Floating Exit Fullscreen Button */}
      {isFullscreen && (
        <button
          type="button"
          onClick={() => setIsFullscreen(false)}
          className="fixed top-3 right-3 z-50 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900/90 hover:bg-slate-900 text-white rounded-lg shadow-lg"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          Exit Fullscreen
        </button>
      )}

      {/* LIVE RENDERED CONTENT VIEWPORT */}
      <div className="flex-1 flex flex-col min-h-0">
        {/* 1. DEPLOYED ZIP WEBSITE OR SINGLE HTML FILE (Sandboxed for Origin Isolation) */}
        {(record.kind === 'html' ||
          (record.kind === 'zip-site' && record.entryPath)) && (
          <iframe
            title={`Deployed site ${record.slug}`}
            srcDoc={zipSrcDoc}
            sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
            className="w-full flex-1 bg-white border-0"
            style={{ minHeight: isFullscreen ? '100vh' : 'calc(100vh - 52px)' }}
          />
        )}

        {/* 2. ZIP ARCHIVE WITHOUT HTML -> CLEAN FILE EXPLORER */}
        {record.kind === 'zip-site' && !record.entryPath && record.files && (
          <div className="max-w-4xl w-full mx-auto p-5 sm:p-8 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2.5">
                  <FolderOpen className="w-5 h-5 text-[#005493]" />
                  <div>
                    <h1 className="font-display text-base font-bold text-slate-950">
                      {record.originalFileName}
                    </h1>
                    <p className="text-xs text-slate-500">
                      {record.files.length} extracted files · No index.html
                      found, showing archive directory
                    </p>
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                {record.files.map((f) => (
                  <div
                    key={f.path}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                  >
                    <span className="font-mono text-slate-800 truncate">
                      {f.path}
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-slate-500 tabular-nums">
                        {formatBytes(f.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDownloadZipMember(f)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#005493] bg-blue-50 hover:bg-blue-100 rounded"
                      >
                        <Download className="w-3 h-3" />
                        Download
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 3. DEPLOYED PDF DOCUMENT VIEWER */}
        {record.kind === 'pdf' && rawBlobUrl && (
          <div className="flex-1 flex flex-col bg-slate-800">
            <iframe
              title={record.originalFileName}
              src={`${rawBlobUrl}#view=FitH`}
              className="w-full flex-1 border-0"
              style={{
                minHeight: isFullscreen ? '100vh' : 'calc(100vh - 52px)',
              }}
            />
          </div>
        )}

        {/* 4. DEPLOYED PPTX INTERACTIVE SLIDE DECK VIEWER */}
        {record.kind === 'pptx' && (
          <div className="flex-1 flex flex-col max-w-5xl w-full mx-auto p-4 sm:p-6 gap-4">
            {record.pptxSlides && record.pptxSlides.length > 0 ? (
              <>
                {/* Main 16:9 Slide Stage */}
                <div className="bg-white border border-slate-300 rounded-xl shadow-md overflow-hidden flex flex-col">
                  <div className="bg-slate-900 text-white px-5 py-3 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-display font-semibold">
                      <Presentation className="w-4 h-4 text-amber-400" />
                      <span>{record.title}</span>
                    </div>
                    <span className="font-mono text-slate-300 tabular-nums">
                      Slide {activeSlideIndex + 1} / {record.pptxSlides.length}
                    </span>
                  </div>

                  <div className="p-6 sm:p-10 min-h-[380px] sm:min-h-[460px] flex flex-col justify-between bg-white">
                    <div className="space-y-5">
                      <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 leading-tight">
                        {record.pptxSlides[activeSlideIndex].title}
                      </h2>

                      {record.pptxSlides[activeSlideIndex].paragraphs.length >
                        0 && (
                        <ul className="space-y-2.5 text-sm sm:text-base text-slate-700 leading-relaxed list-disc pl-5">
                          {record.pptxSlides[activeSlideIndex].paragraphs.map(
                            (p, idx) => (
                              <li key={idx}>{p}</li>
                            )
                          )}
                        </ul>
                      )}

                      {record.pptxSlides[activeSlideIndex].images.length >
                        0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                          {record.pptxSlides[activeSlideIndex].images.map(
                            (img, i) => (
                              <div
                                key={i}
                                className="border border-slate-200 rounded-lg p-2 bg-slate-50 flex items-center justify-center"
                              >
                                <img
                                  src={img.dataUrl}
                                  alt={img.name}
                                  referrerPolicy="no-referrer"
                                  className="max-h-64 object-contain"
                                />
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </div>

                    {/* Slide Controls */}
                    <div className="pt-6 mt-6 border-t border-slate-200 flex items-center justify-between">
                      <button
                        type="button"
                        disabled={activeSlideIndex === 0}
                        onClick={() =>
                          setActiveSlideIndex((i) => Math.max(0, i - 1))
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        Previous Slide
                      </button>

                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        Use ← / → Arrow Keys
                      </span>

                      <button
                        type="button"
                        disabled={
                          activeSlideIndex === record.pptxSlides.length - 1
                        }
                        onClick={() =>
                          setActiveSlideIndex((i) =>
                            Math.min(record.pptxSlides!.length - 1, i + 1)
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] disabled:opacity-40 rounded-md"
                      >
                        Next Slide
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Slide Selector Strip */}
                <div className="flex items-center gap-2 overflow-x-auto pb-2">
                  {record.pptxSlides.map((s, idx) => (
                    <button
                      key={s.slideNumber}
                      type="button"
                      onClick={() => setActiveSlideIndex(idx)}
                      className={`px-3 py-2 min-w-[140px] max-w-[180px] text-left rounded-lg border text-xs transition-colors shrink-0 ${
                        activeSlideIndex === idx
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      <div className="font-mono text-[10px] opacity-75">
                        Slide {s.slideNumber}
                      </div>
                      <div className="font-semibold truncate mt-0.5">
                        {s.title}
                      </div>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
                <Presentation className="w-10 h-10 text-amber-600 mx-auto" />
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {record.originalFileName}
                </h2>
                <p className="text-xs text-slate-600">
                  This PowerPoint presentation is hosted at /{record.slug}.
                  Download to open in PowerPoint or Keynote.
                </p>
                <button
                  type="button"
                  onClick={handleDownloadOriginal}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-lg"
                >
                  <Download className="w-4 h-4" />
                  Download Presentation ({formatBytes(record.totalSize)})
                </button>
              </div>
            )}
          </div>
        )}

        {/* 5. DEPLOYED DOCX READER */}
        {record.kind === 'docx' && (
          <div className="max-w-[794px] w-full mx-auto my-6 px-4">
            <article className="bg-white border border-slate-300 shadow-sm rounded-sm p-8 sm:p-12 space-y-4 min-h-[700px]">
              <div className="border-b border-slate-200 pb-4 flex items-center justify-between gap-3">
                <div>
                  <h1 className="font-display text-xl font-bold text-slate-950">
                    {record.title}
                  </h1>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {record.originalFileName} · {formatBytes(record.totalSize)}
                  </p>
                </div>
                <FileText className="w-6 h-6 text-[#005493] shrink-0" />
              </div>

              {record.docxContent &&
              record.docxContent.paragraphs.length > 0 ? (
                <div className="space-y-3 text-sm text-slate-800 leading-relaxed">
                  {record.docxContent.paragraphs.map((p, idx) =>
                    p.isHeading ? (
                      <h2
                        key={idx}
                        className="font-display text-lg font-bold text-slate-950 pt-2"
                      >
                        {p.text}
                      </h2>
                    ) : (
                      <p key={idx}>{p.text}</p>
                    )
                  )}
                </div>
              ) : (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm text-slate-600">
                    Document hosted at /{record.slug}. Download to view full
                    formatting.
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadOriginal}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#005493] rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    Download DOCX
                  </button>
                </div>
              )}
            </article>
          </div>
        )}

        {/* 6. DEPLOYED IMAGE / SVG VIEWER (Rendered safely via <img>) */}
        {record.kind === 'image' && rawBlobUrl && (
          <div className="flex-1 flex items-center justify-center p-6 bg-slate-900">
            <img
              src={rawBlobUrl}
              alt={record.originalFileName}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[85vh] object-contain rounded shadow-2xl bg-white/5"
            />
          </div>
        )}

        {/* 7. DEPLOYED VIDEO PLAYER */}
        {record.kind === 'video' && rawBlobUrl && (
          <div className="flex-1 flex items-center justify-center p-6 bg-slate-950">
            <video
              src={rawBlobUrl}
              controls
              className="max-w-full max-h-[85vh] rounded-lg shadow-2xl"
            />
          </div>
        )}

        {/* 8. DEPLOYED AUDIO PLAYER */}
        {record.kind === 'audio' && rawBlobUrl && (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full space-y-4 text-center shadow-xs">
              <h2 className="font-display text-lg font-bold text-slate-950">
                {record.originalFileName}
              </h2>
              <audio src={rawBlobUrl} controls className="w-full" />
            </div>
          </div>
        )}

        {/* 9. DEPLOYED TEXT / CSV / JSON / MARKDOWN */}
        {record.kind === 'text' && (
          <div className="max-w-5xl w-full mx-auto p-4 sm:p-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-mono text-slate-600">
                <span>{record.originalFileName}</span>
                <span>{formatBytes(record.totalSize)}</span>
              </div>

              {csvRows ? (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs font-mono">
                    <tbody>
                      {csvRows.map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={
                            rIdx === 0
                              ? 'bg-slate-100 font-bold text-slate-900 border-b border-slate-300'
                              : 'border-b border-slate-100 hover:bg-slate-50'
                          }
                        >
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-3 py-2 whitespace-nowrap tabular-nums"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <pre className="p-5 text-xs font-mono text-slate-800 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                  {decodedTextContent}
                </pre>
              )}
            </div>
          </div>
        )}

        {/* 10. LEGACY .PPT OR GENERIC DOWNLOADABLE HOSTED FILE */}
        {(record.kind === 'ppt' || record.kind === 'file') && (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full text-center space-y-4 shadow-xs">
              <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
                {record.kind === 'ppt' ? (
                  <Presentation className="w-6 h-6 text-amber-600" />
                ) : (
                  <FileArchive className="w-6 h-6 text-[#005493]" />
                )}
              </div>
              <div className="space-y-1">
                <h1 className="font-display text-lg font-bold text-slate-950 break-all">
                  {record.originalFileName}
                </h1>
                <p className="text-xs font-mono text-slate-500 tabular-nums">
                  /{record.slug} · {formatBytes(record.totalSize)}
                </p>
                <p className="text-xs text-slate-600 pt-1">
                  {record.kind === 'ppt'
                    ? 'Legacy binary .ppt format is hosted and ready for download. For live browser slide playback, upload a .pptx file.'
                    : 'This file is hosted and ready to download from this URL.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadOriginal}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-lg"
              >
                <Download className="w-4 h-4" />
                Download {record.originalFileName}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
