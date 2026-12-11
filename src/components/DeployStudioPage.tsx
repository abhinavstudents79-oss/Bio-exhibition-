import React, { useEffect, useRef, useState } from 'react';
import {
  DeploymentKind,
  DeploymentRecord,
  deleteDeployment,
  deployUploadedFile,
  formatBytes,
  listDeployments,
  renameDeployment,
  sanitizeSlug,
  validateSlug,
} from '../utils/deployStore';
import {
  UploadCloud,
  Globe,
  FileArchive,
  FileText,
  Presentation,
  Image as ImageIcon,
  Film,
  Music,
  Code2,
  File as FileIcon,
  ExternalLink,
  Copy,
  Check,
  Trash2,
  Pencil,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';

interface DeployStudioPageProps {
  initialSlug?: string;
  onNavigate: (path: string) => void;
}

const KIND_LABELS: Record<DeploymentKind, string> = {
  'zip-site': 'ZIP Website',
  html: 'HTML Page',
  pdf: 'PDF Document',
  pptx: 'PowerPoint Deck',
  ppt: 'PPT Presentation',
  docx: 'Word Document',
  image: 'Image Asset',
  video: 'Video Media',
  audio: 'Audio Media',
  text: 'Text / Data',
  file: 'Hosted File',
};

function renderKindIcon(kind: DeploymentKind) {
  switch (kind) {
    case 'zip-site':
      return <FileArchive className="w-4 h-4 text-blue-700 shrink-0" />;
    case 'html':
      return <Globe className="w-4 h-4 text-emerald-700 shrink-0" />;
    case 'pdf':
      return <FileText className="w-4 h-4 text-rose-700 shrink-0" />;
    case 'pptx':
    case 'ppt':
      return <Presentation className="w-4 h-4 text-amber-700 shrink-0" />;
    case 'image':
      return <ImageIcon className="w-4 h-4 text-indigo-700 shrink-0" />;
    case 'video':
      return <Film className="w-4 h-4 text-slate-700 shrink-0" />;
    case 'audio':
      return <Music className="w-4 h-4 text-slate-700 shrink-0" />;
    case 'text':
      return <Code2 className="w-4 h-4 text-slate-700 shrink-0" />;
    default:
      return <FileIcon className="w-4 h-4 text-slate-600 shrink-0" />;
  }
}

export const DeployStudioPage: React.FC<DeployStudioPageProps> = ({
  initialSlug = '',
  onNavigate,
}) => {
  const [deployments, setDeployments] = useState<DeploymentRecord[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [customSlug, setCustomSlug] = useState(initialSlug);
  const [autoDeployOnDrop, setAutoDeployOnDrop] = useState(true);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isDeploying, setIsDeploying] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
    slug?: string;
  } | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [renamingSlug, setRenamingSlug] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://site';

  const refreshList = async () => {
    try {
      const list = await listDeployments();
      setDeployments(list);
    } catch (err) {
      console.error('Failed to list deployments:', err);
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    refreshList();
  }, []);

  useEffect(() => {
    if (initialSlug) {
      setCustomSlug(initialSlug);
    }
  }, [initialSlug]);

  const executeDeploy = async (file: File, slugOverride?: string) => {
    setIsDeploying(true);
    setStatusMessage(null);
    try {
      const targetSlug = slugOverride?.trim()
        ? slugOverride.trim().toLowerCase()
        : sanitizeSlug(file.name);
      const slugErr = validateSlug(targetSlug);
      if (slugErr) {
        throw new Error(slugErr);
      }

      const deployed = await deployUploadedFile(file, targetSlug);
      await refreshList();
      setPendingFile(null);
      setCustomSlug('');
      setStatusMessage({
        type: 'success',
        text: `Deployed "${deployed.originalFileName}" live at /${deployed.slug}`,
        slug: deployed.slug,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Deployment failed. Please check the file and try again.',
      });
    } finally {
      setIsDeploying(false);
    }
  };

  const handleFilePicked = async (file: File | null) => {
    if (!file) return;
    const derivedSlug = customSlug.trim()
      ? customSlug.trim().toLowerCase()
      : sanitizeSlug(file.name);

    if (autoDeployOnDrop) {
      await executeDeploy(file, derivedSlug);
    } else {
      setPendingFile(file);
      if (!customSlug.trim()) {
        setCustomSlug(derivedSlug);
      }
      setStatusMessage(null);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleFilePicked(file);
    }
  };

  const handleCopyUrl = async (slug: string) => {
    const fullUrl = `${origin}/${slug}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(null), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const handleDelete = async (slug: string) => {
    await deleteDeployment(slug);
    await refreshList();
    if (statusMessage?.slug === slug) {
      setStatusMessage(null);
    }
  };

  const handleConfirmRename = async (oldSlug: string) => {
    try {
      const updated = await renameDeployment(oldSlug, renameValue);
      setRenamingSlug(null);
      setRenameValue('');
      await refreshList();
      setStatusMessage({
        type: 'success',
        text: `Updated URL to /${updated.slug}`,
        slug: updated.slug,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not rename URL.',
      });
    }
  };

  const filteredDeployments = deployments.filter(
    (d) =>
      d.slug.toLowerCase().includes(searchQuery.toLowerCase()) ||
      d.originalFileName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      d.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const previewSlug = customSlug.trim()
    ? customSlug.trim().toLowerCase()
    : pendingFile
    ? sanitizeSlug(pendingFile.name)
    : 'your-page-name';

  return (
    <div className="min-h-screen bg-[#EEF2F6] text-slate-900 pb-16">
      {/* STRICT 3-ZONE TOP BAR CONTRACT */}
      <div className="bg-white border-b border-slate-300 sticky top-0 z-30">
        <header className="flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 h-[54px] max-w-[1160px] mx-auto">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
            className="font-display text-base font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
          >
            PathoLab A4
          </a>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="hover:text-slate-950 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Report Studio
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/new')}
              className="text-slate-950 font-semibold underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Deploy Studio
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to A4 Report
            </button>
          </div>
        </header>
      </div>

      {/* MAIN DEPLOY WORKSPACE */}
      <main className="max-w-[1160px] mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Page Heading */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
              Instant Page & File Deploy
            </h1>
            <p className="text-sm text-slate-600 max-w-2xl">
              Drop a <span className="font-mono text-slate-900">.zip</span>{' '}
              website, <span className="font-mono text-slate-900">.pdf</span>,{' '}
              <span className="font-mono text-slate-900">.pptx / .ppt</span>,{' '}
              <span className="font-mono text-slate-900">.docx</span>,{' '}
              <span className="font-mono text-slate-900">.html</span>, image, or
              media file to publish it immediately at a custom{' '}
              <span className="font-mono text-[#005493]">/name</span> URL.
            </p>
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
            Route: /new · {deployments.length} Deployed
          </div>
        </div>

        {/* Status Feedback Banner */}
        {statusMessage && (
          <div
            className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : 'bg-rose-50 border-rose-300 text-rose-950'
            }`}
          >
            <div className="flex items-center gap-2.5 text-sm font-medium">
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>

            {statusMessage.type === 'success' && statusMessage.slug && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopyUrl(statusMessage.slug!)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold bg-white border border-emerald-300 text-emerald-900 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                >
                  {copiedSlug === statusMessage.slug ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copied URL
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
                  onClick={() => onNavigate(`/${statusMessage.slug}`)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open /{statusMessage.slug}
                </button>
              </div>
            )}
          </div>
        )}

        {/* 1. UPLOAD & AUTO-DEPLOY CARD */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs space-y-5">
          {/* Custom URL Slug Bar */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-8 space-y-1.5">
              <label
                htmlFor="deploy-slug-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Custom Page URL Name (optional — auto-generated from filename if
                blank)
              </label>
              <div className="flex items-stretch rounded-lg border border-slate-300 overflow-hidden bg-slate-50 focus-within:border-[#005493] focus-within:bg-white transition-colors">
                <span className="px-3 py-2.5 text-xs font-mono text-slate-500 border-r border-slate-200 flex items-center max-w-[46%] truncate select-none">
                  {origin}/
                </span>
                <input
                  id="deploy-slug-input"
                  type="text"
                  value={customSlug}
                  onChange={(e) =>
                    setCustomSlug(
                      e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, '-')
                    )
                  }
                  placeholder="my-site or physics-ppt"
                  className="flex-1 min-w-0 px-3 py-2.5 min-h-[42px] text-sm font-mono font-semibold text-slate-950 bg-transparent focus:outline-none"
                />
              </div>
            </div>

            <div className="lg:col-span-4 flex flex-wrap items-center justify-between lg:justify-end gap-3 pb-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer min-h-[38px]">
                <input
                  type="checkbox"
                  checked={autoDeployOnDrop}
                  onChange={(e) => setAutoDeployOnDrop(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 accent-[#005493]"
                />
                Auto-deploy immediately on upload
              </label>
            </div>
          </div>

          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`rounded-xl border-2 border-dashed p-8 sm:p-10 text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#005493] bg-blue-50/70'
                : 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.pdf,.ppt,.pptx,.doc,.docx,.html,.htm,.png,.jpg,.jpeg,.webp,.gif,.svg,.mp4,.webm,.mp3,.wav,.txt,.md,.csv,.json,*/*"
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                handleFilePicked(file);
                e.target.value = '';
              }}
              className="hidden"
            />

            <div className="mx-auto w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center mb-3.5 shadow-2xs">
              <UploadCloud className="w-6 h-6 text-[#005493]" />
            </div>

            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
              {isDeploying
                ? 'Extracting & Deploying Live Page...'
                : pendingFile
                ? `Selected: ${pendingFile.name} (${formatBytes(pendingFile.size)})`
                : 'Drop your ZIP website, PDF, PPT/PPTX, or any file here'}
            </h2>

            <p className="text-xs text-slate-600 mt-1.5">
              Click to browse files · Target URL:{' '}
              <span className="font-mono font-semibold text-[#005493]">
                /{previewSlug}
              </span>
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-slate-500 font-mono">
              <span>.ZIP Website</span>
              <span aria-hidden="true">·</span>
              <span>.PDF Viewer</span>
              <span aria-hidden="true">·</span>
              <span>.PPTX / .PPT Slides</span>
              <span aria-hidden="true">·</span>
              <span>.DOCX Reader</span>
              <span aria-hidden="true">·</span>
              <span>.HTML</span>
              <span aria-hidden="true">·</span>
              <span>Images & Video</span>
              <span aria-hidden="true">·</span>
              <span>CSV / JSON / Text</span>
            </div>
          </div>

          {/* Manual Deploy Button when Auto-Deploy is off and file is staged */}
          {!autoDeployOnDrop && pendingFile && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <div className="text-xs text-slate-600">
                Ready to publish{' '}
                <strong className="text-slate-900">{pendingFile.name}</strong>{' '}
                to{' '}
                <span className="font-mono font-semibold text-[#005493]">
                  /{previewSlug}
                </span>
              </div>
              <button
                type="button"
                disabled={isDeploying}
                onClick={() => executeDeploy(pendingFile, previewSlug)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                {isDeploying ? 'Deploying...' : `Deploy to /${previewSlug}`}
              </button>
            </div>
          )}
        </section>

        {/* 2. DEPLOYED PAGES DIRECTORY */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Deployed Pages & Files ({deployments.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Stored persistently in your browser database. Open any URL
                directly at <span className="font-mono">/name</span>.
              </p>
            </div>

            {deployments.length > 0 && (
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by /name or filename..."
                className="w-full sm:w-64 min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-[#005493]"
              />
            )}
          </div>

          {isLoadingList ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Loading deployed pages...
            </div>
          ) : filteredDeployments.length === 0 ? (
            <div className="py-12 text-center space-y-2 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
              <p className="text-sm font-semibold text-slate-800">
                {deployments.length === 0
                  ? 'No pages deployed yet'
                  : 'No matching deployments found'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Upload a ZIP website archive, PDF report, PowerPoint deck
                (.pptx), or media file above to launch your first live URL.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
              {filteredDeployments.map((item) => (
                <div
                  key={item.slug}
                  className="p-3.5 sm:p-4 bg-white hover:bg-slate-50/70 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                      {renderKindIcon(item.kind)}
                    </div>

                    <div className="min-w-0 flex-1">
                      {renamingSlug === item.slug ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleConfirmRename(item.slug);
                          }}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                            <span className="px-2 py-1 text-xs font-mono text-slate-500 bg-slate-50 border-r border-slate-200">
                              /
                            </span>
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) =>
                                setRenameValue(
                                  e.target.value
                                    .toLowerCase()
                                    .replace(/[^a-z0-9-_]/g, '-')
                                )
                              }
                              autoFocus
                              className="px-2 py-1 text-xs font-mono font-semibold text-slate-950 focus:outline-none w-44"
                            />
                          </div>
                          <button
                            type="submit"
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-[#005493] rounded-md"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingSlug(null)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 rounded-md"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <a
                            href={`/${item.slug}`}
                            onClick={(e) => {
                              e.preventDefault();
                              onNavigate(`/${item.slug}`);
                            }}
                            className="font-mono text-sm font-bold text-[#005493] hover:underline truncate"
                          >
                            /{item.slug}
                          </a>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs font-medium text-slate-700 truncate">
                            {item.originalFileName}
                          </span>
                        </div>
                      )}

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                        <span>{KIND_LABELS[item.kind]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(item.totalSize)}</span>
                        {item.kind === 'zip-site' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.fileCount} files</span>
                          </>
                        )}
                        {item.kind === 'pptx' && item.pptxSlides && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.pptxSlides.length} slides</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {new Date(item.updatedAt).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/${item.slug}`)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-md transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Page
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyUrl(item.slug)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[36px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                      title={`Copy ${origin}/${item.slug}`}
                    >
                      {copiedSlug === item.slug ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy Link
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRenamingSlug(item.slug);
                        setRenameValue(item.slug);
                      }}
                      className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                      title="Rename Page URL"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(item.slug)}
                      className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-600 hover:text-rose-700 bg-slate-100 hover:bg-rose-50 rounded-md transition-colors"
                      title="Delete Deployed Page"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
