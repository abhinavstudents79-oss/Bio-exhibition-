import React, { useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  DensityMode,
  PathologyReport,
  ReportHeaderStyle,
  ReportTableStyle,
  VitalSignBox,
} from '../types/pathology';
import {
  DEFAULT_VITALS_VERTICAL_BLANK,
  DEFAULT_VITALS_VERTICAL_SAMPLE,
  EXTRA_PHYSICAL_ITEMS,
} from '../data/presets';
import {
  DefaultClubEmblemSvg,
  DefaultSchoolCrestSvg,
} from './ClinicalGraphics';
import { BarcodeScannerCorner } from './BarcodeScannerCorner';
import { exportReportToLocalFile } from '../utils/localReportStorage';
import { evaluateAllVitals } from '../utils/rangeEvaluator';
import {
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Copy,
  Upload,
  Sparkles,
  Eraser,
  Calculator,
  FileCheck2,
  Calendar,
  Hash,
  RotateCcw,
  Layers,
  Save,
  CheckCircle2,
  AlertTriangle,
  Maximize2,
  Minimize2,
  RefreshCw,
  Download,
} from 'lucide-react';

interface CreatorDashboardProps {
  report: PathologyReport;
  vault: PathologyReport[];
  onChange: (updated: PathologyReport) => void;
  onGenerateReport: () => void;
  onDownloadPdf: () => void;
  isExporting: boolean;
  onLoadReportFromScan: (loaded: PathologyReport, message: string) => void;
  onSaveCurrentToVault: () => void;
  onVaultChange: (updatedVault: PathologyReport[]) => void;
  isGenerating: boolean;
}

const THEME_OPTIONS = [
  {
    id: 'oracare_blue' as const,
    label: 'Royal Blue',
    primary: '#005493',
    secondary: '#94A3B8',
  },
  {
    id: 'redcliffe' as const,
    label: 'Redcliffe Navy',
    primary: '#0A2540',
    secondary: '#E11D48',
  },
  {
    id: 'lalpath' as const,
    label: 'Lal PathLabs',
    primary: '#004B8D',
    secondary: '#D97706',
  },
  {
    id: 'clinical' as const,
    label: 'Emerald Teal',
    primary: '#0F766E',
    secondary: '#10B981',
  },
  {
    id: 'burgundy' as const,
    label: 'Imperial Burgundy',
    primary: '#7C2D12',
    secondary: '#B45309',
  },
  {
    id: 'obsidian_indigo' as const,
    label: 'Obsidian Indigo',
    primary: '#1E293B',
    secondary: '#4F46E5',
  },
  {
    id: 'monochrome' as const,
    label: 'Monochrome',
    primary: '#18181B',
    secondary: '#71717A',
  },
];

const HEADER_STYLES: Array<{ id: ReportHeaderStyle; label: string }> = [
  { id: 'curved_wave', label: 'Curved Wave' },
  { id: 'executive_split', label: 'Executive Split' },
  { id: 'clinical_framed', label: 'Clinical Framed' },
  { id: 'minimal_swiss', label: 'Minimal Swiss' },
];

const TABLE_STYLES: Array<{ id: ReportTableStyle; label: string }> = [
  { id: 'bordered_boxes', label: 'Boxed Grid' },
  { id: 'striped_clinical', label: 'Striped Clinical' },
  { id: 'modern_cards', label: 'Modern Chambers' },
];

const REMARKS_SIZE_PRESETS = [
  { label: 'Compact', height: 68 },
  { label: 'Medium', height: 112 },
  { label: 'Large', height: 164 },
  { label: 'XL', height: 220 },
];

export const CreatorDashboard: React.FC<CreatorDashboardProps> = ({
  report,
  vault,
  onChange,
  onGenerateReport,
  onDownloadPdf,
  isExporting,
  onLoadReportFromScan,
  onSaveCurrentToVault,
  onVaultChange,
  isGenerating,
}) => {
  const clubInputRef = useRef<HTMLInputElement | null>(null);
  const schoolInputRef = useRef<HTMLInputElement | null>(null);

  const primaryColor = report.header.accentColor || '#005493';
  const secondaryColor = report.header.secondaryAccentColor || '#94A3B8';
  const activeHeaderStyle = report.header.headerStyle || 'curved_wave';
  const activeTableStyle = report.header.tableStyle || 'bordered_boxes';
  const autoSyncRemarks = report.autoSyncRemarks !== false;
  const remarksHeightPx = report.remarksHeightPx ?? 68;

  const rangeSummary = useMemo(
    () => evaluateAllVitals(report.vitals),
    [report.vitals]
  );

  const applyVitalsWithAutoRemarks = (
    nextVitals: VitalSignBox[],
    extraPatch?: Partial<PathologyReport>
  ) => {
    const nextReport: PathologyReport = {
      ...report,
      ...extraPatch,
      vitals: nextVitals,
    };

    if (nextReport.autoSyncRemarks !== false) {
      const nextSummary = evaluateAllVitals(nextVitals);
      if (nextSummary.evaluatedCount > 0) {
        nextReport.generalRemarks = nextSummary.autoRemarksText;
        if (
          nextSummary.abnormalItems.length >= 2 &&
          (nextReport.remarksHeightPx ?? 68) < 104
        ) {
          nextReport.remarksHeightPx = Math.min(
            200,
            68 + nextSummary.abnormalItems.length * 24
          );
        }
      } else if (extraPatch?.generalRemarks === undefined) {
        nextReport.generalRemarks = '';
      }
    }

    onChange(nextReport);
  };

  const updateHeader = (patch: Partial<PathologyReport['header']>) => {
    onChange({
      ...report,
      header: { ...report.header, ...patch },
    });
  };

  const updatePatient = (patch: Partial<PathologyReport['patient']>) => {
    onChange({
      ...report,
      patient: { ...report.patient, ...patch },
    });
  };

  const handleLogoFile = (
    field: 'leftClubLogoUrl' | 'rightSchoolLogoUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateHeader({ [field]: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const updateVital = (id: string, patch: Partial<VitalSignBox>) => {
    const nextVitals = report.vitals.map((v) =>
      v.id === id ? { ...v, ...patch } : v
    );

    if (
      (id === 'v-weight' || id === 'v-height') &&
      patch.value !== undefined
    ) {
      const wBox = nextVitals.find(
        (v) => v.id === 'v-weight' || v.label.toLowerCase().includes('weight')
      );
      const hBox = nextVitals.find(
        (v) => v.id === 'v-height' || v.label.toLowerCase().includes('height')
      );
      const wVal = parseFloat(wBox?.value || '');
      const hVal = parseFloat(hBox?.value || '');
      if (!isNaN(wVal) && !isNaN(hVal) && hVal > 30 && wVal > 5) {
        const hMeters = hVal / 100;
        const bmi = (wVal / (hMeters * hMeters)).toFixed(1);
        const bmiIdx = nextVitals.findIndex(
          (v) => v.id === 'v-bmi' || v.label.toLowerCase().includes('bmi')
        );
        if (bmiIdx !== -1) {
          nextVitals[bmiIdx] = { ...nextVitals[bmiIdx], value: bmi };
        }
      }
    }

    applyVitalsWithAutoRemarks(nextVitals);
  };

  const addBlankRow = () => {
    const newRow: VitalSignBox = {
      id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: 'Custom Physical Parameter',
      value: '',
      unit: 'Unit',
      normalRange: '10 – 50',
      remarks: '',
    };
    applyVitalsWithAutoRemarks([...report.vitals, newRow]);
  };

  const addQuickParameter = (item: Omit<VitalSignBox, 'id'>) => {
    const newRow: VitalSignBox = {
      ...item,
      id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    };
    applyVitalsWithAutoRemarks([...report.vitals, newRow]);
  };

  const removeRow = (id: string) => {
    applyVitalsWithAutoRemarks(report.vitals.filter((v) => v.id !== id));
  };

  const duplicateRow = (vital: VitalSignBox, index: number) => {
    const copy: VitalSignBox = {
      ...vital,
      id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    };
    const next = [...report.vitals];
    next.splice(index + 1, 0, copy);
    applyVitalsWithAutoRemarks(next);
  };

  const moveRow = (index: number, direction: -1 | 1) => {
    const next = [...report.vitals];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    const [removed] = next.splice(index, 1);
    next.splice(target, 0, removed);
    onChange({ ...report, vitals: next });
  };

  const clearAllValues = () => {
    onChange({
      ...report,
      patient: {
        patientName: '',
        ageSex: '',
        date: report.patient.date,
        reportNo: report.patient.reportNo,
      },
      vitals: report.vitals.map((v) => ({ ...v, value: '', remarks: '' })),
      generalRemarks: '',
    });
  };

  const fillSampleValues = () => {
    const sampleVitals: VitalSignBox[] = JSON.parse(
      JSON.stringify(DEFAULT_VITALS_VERTICAL_SAMPLE)
    );
    const evalRes = evaluateAllVitals(sampleVitals);
    onChange({
      ...report,
      patient: {
        patientName: 'Aarav Verma',
        ageSex: '16 Yrs / Male',
        date: '28/10/2026',
        reportNo: 'PHY-2026-0104',
      },
      vitals: sampleVitals,
      generalRemarks:
        evalRes.autoRemarksText ||
        'All parameters are normal and within standard reference limits.',
    });
  };

  const calculateBmiNow = () => {
    const wBox = report.vitals.find(
      (v) => v.id === 'v-weight' || v.label.toLowerCase().includes('weight')
    );
    const hBox = report.vitals.find(
      (v) => v.id === 'v-height' || v.label.toLowerCase().includes('height')
    );
    const wVal = parseFloat(wBox?.value || '');
    const hVal = parseFloat(hBox?.value || '');
    if (!isNaN(wVal) && !isNaN(hVal) && hVal > 30) {
      const bmi = (wVal / Math.pow(hVal / 100, 2)).toFixed(1);
      const nextVitals = report.vitals.map((v) =>
        v.id === 'v-bmi' || v.label.toLowerCase().includes('bmi')
          ? { ...v, value: bmi }
          : v
      );
      applyVitalsWithAutoRemarks(nextVitals);
    }
  };

  const appendSuggestionToRemarks = (line: string) => {
    const existing = (report.generalRemarks || '').trim();
    if (existing.includes(line)) return;
    const combined = existing ? `${existing}\n${line}` : line;
    const neededHeight = Math.min(
      240,
      Math.max(remarksHeightPx, combined.split('\n').length * 28 + 24)
    );
    onChange({
      ...report,
      generalRemarks: combined,
      remarksHeightPx: neededHeight,
    });
  };

  const syncSummaryNow = () => {
    if (!rangeSummary.autoRemarksText) return;
    const neededHeight = Math.min(
      240,
      Math.max(
        remarksHeightPx,
        rangeSummary.autoRemarksText.split('\n').length * 28 + 24
      )
    );
    onChange({
      ...report,
      generalRemarks: rangeSummary.autoRemarksText,
      remarksHeightPx: neededHeight,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
      className="space-y-5"
    >
      {/* 1. STUDIO BRANDING, LOGOS, CORNER BARCODE SCANNER & REPORT UI CUSTOMIZER */}
      <section className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
          {/* Left Corner: Club Logo + Watermark Control */}
          <div className="md:col-span-4 flex items-center gap-3.5 p-3.5 rounded-lg bg-slate-50/90 border border-slate-200/80">
            <div
              onClick={() => clubInputRef.current?.click()}
              className="w-16 h-16 rounded-lg border-2 bg-white flex items-center justify-center shrink-0 cursor-pointer overflow-hidden hover:border-blue-600 transition-colors"
              style={{ borderColor: primaryColor }}
              title="Tap to upload Club Logo (also used as A4 Watermark)"
            >
              {report.header.leftClubLogoUrl ? (
                <img
                  src={report.header.leftClubLogoUrl}
                  alt="Club Logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <DefaultClubEmblemSvg
                  accentColor={primaryColor}
                  secondaryColor={secondaryColor}
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-slate-500">
                Top-Left & Watermark
              </div>
              <input
                type="text"
                value={report.header.leftClubName}
                onChange={(e) =>
                  updateHeader({ leftClubName: e.target.value })
                }
                placeholder="Club Name..."
                className="w-full min-h-[36px] text-xs font-bold text-slate-900 bg-white border border-slate-300 rounded-md px-2.5 py-1 mt-1 focus:outline-none focus:border-blue-600"
              />
              <div className="flex items-center gap-1.5 mt-2">
                <button
                  type="button"
                  onClick={() => clubInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Club Logo
                </button>
                {report.header.leftClubLogoUrl && (
                  <button
                    type="button"
                    onClick={() => updateHeader({ leftClubLogoUrl: undefined })}
                    className="p-1.5 min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-500 hover:text-red-600 bg-white border border-slate-300 rounded-md"
                    title="Reset Club Logo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <input
              ref={clubInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => handleLogoFile('leftClubLogoUrl', e)}
              className="hidden"
            />
          </div>

          {/* Center: School Logo (Top-Right on Report) */}
          <div className="md:col-span-4 flex items-center gap-3.5 p-3.5 rounded-lg bg-slate-50/90 border border-slate-200/80">
            <div
              onClick={() => schoolInputRef.current?.click()}
              className="w-16 h-16 rounded-lg border-2 bg-white flex items-center justify-center shrink-0 cursor-pointer overflow-hidden hover:border-blue-600 transition-colors"
              style={{ borderColor: primaryColor }}
              title="Tap to upload School Logo (Top-Right Corner)"
            >
              {report.header.rightSchoolLogoUrl ? (
                <img
                  src={report.header.rightSchoolLogoUrl}
                  alt="School Logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <DefaultSchoolCrestSvg
                  accentColor={primaryColor}
                  secondaryColor={secondaryColor}
                />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-slate-500">
                Top-Right School Logo
              </div>
              <input
                type="text"
                value={report.header.rightSchoolName}
                onChange={(e) =>
                  updateHeader({ rightSchoolName: e.target.value })
                }
                placeholder="School Name..."
                className="w-full min-h-[36px] text-xs font-bold text-slate-900 bg-white border border-slate-300 rounded-md px-2.5 py-1 mt-1 focus:outline-none focus:border-blue-600"
              />
              <div className="flex items-center gap-1.5 mt-2">
                <button
                  type="button"
                  onClick={() => schoolInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-medium bg-[#005493] text-white rounded-md hover:bg-[#003f70] whitespace-nowrap transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  School Logo
                </button>
                {report.header.rightSchoolLogoUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      updateHeader({ rightSchoolLogoUrl: undefined })
                    }
                    className="p-1.5 min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-500 hover:text-red-600 bg-white border border-slate-300 rounded-md"
                    title="Reset School Logo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <input
              ref={schoolInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => handleLogoFile('rightSchoolLogoUrl', e)}
              className="hidden"
            />
          </div>

          {/* Top-Right Corner of Dashboard: Barcode Scanner & Local File Vault */}
          <div className="md:col-span-4">
            <BarcodeScannerCorner
              currentReport={report}
              vault={vault}
              onLoadReportFromScan={onLoadReportFromScan}
              onSaveCurrentToVault={onSaveCurrentToVault}
              onVaultChange={onVaultChange}
            />
          </div>
        </div>

        {/* Report UI Studio Options: Header Style, Table Style, Color Palettes & Switches */}
        <div className="pt-4 border-t border-slate-200 space-y-3.5 text-xs">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-center">
            {/* Header Layout Selector */}
            <div className="lg:col-span-5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">
                Header Style:
              </span>
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {HEADER_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => updateHeader({ headerStyle: style.id })}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeHeaderStyle === style.id
                        ? 'bg-white text-slate-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {style.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Table Style Selector */}
            <div className="lg:col-span-4 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">
                Table UI:
              </span>
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {TABLE_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => updateHeader({ tableStyle: style.id })}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeTableStyle === style.id
                        ? 'bg-white text-slate-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {style.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Watermark Opacity */}
            <div className="lg:col-span-3 flex items-center justify-start lg:justify-end gap-2">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={report.header.showClubWatermark}
                  onChange={(e) =>
                    updateHeader({ showClubWatermark: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 accent-blue-600"
                />
                Watermark
              </label>
              {report.header.showClubWatermark && (
                <>
                  <input
                    type="range"
                    min={0.04}
                    max={0.22}
                    step={0.01}
                    value={report.header.watermarkOpacity}
                    onChange={(e) =>
                      updateHeader({
                        watermarkOpacity: parseFloat(e.target.value),
                      })
                    }
                    className="w-20 accent-blue-600"
                    aria-label="Club Watermark Opacity"
                  />
                  <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                    {Math.round(report.header.watermarkOpacity * 100)}%
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Second Control Line: Color Palette Swatches + Structural Toggles */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2.5 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">
                Palette:
              </span>
              {THEME_OPTIONS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    updateHeader({
                      brandTheme: t.id,
                      accentColor: t.primary,
                      secondaryAccentColor: t.secondary,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[32px] text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                    report.header.accentColor === t.primary
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: t.primary }}
                  />
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={report.showBarcode}
                  onChange={(e) =>
                    onChange({ ...report, showBarcode: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 accent-blue-600"
                />
                Barcode
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={report.showStatusColumn !== false}
                  onChange={(e) =>
                    onChange({ ...report, showStatusColumn: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 accent-blue-600"
                />
                Limit Status Column
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(report.header.showPageBorder)}
                  onChange={(e) =>
                    updateHeader({ showPageBorder: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 accent-blue-600"
                />
                Page Frame
              </label>
            </div>
          </div>
        </div>
      </section>

      {/* 2. PATIENT & REPORT DETAILS + HEADER TEXT EDITOR */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Patient & Report No. Card */}
        <section className="lg:col-span-6 bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h3 className="font-display text-sm font-bold text-slate-900">
              01. Patient & Report Identification
            </h3>
            <span className="text-xs text-slate-500">
              A4 Header · Auto-Barcode
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Patient Name
              </label>
              <input
                type="text"
                value={report.patient.patientName}
                onChange={(e) =>
                  updatePatient({ patientName: e.target.value })
                }
                placeholder="Enter Patient Name (or leave blank)"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Age / Sex
              </label>
              <input
                type="text"
                value={report.patient.ageSex}
                onChange={(e) => updatePatient({ ageSex: e.target.value })}
                placeholder="e.g. 16 Yrs / Male"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-md font-mono focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">Date</label>
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date();
                    const formatted = `${String(d.getDate()).padStart(2, '0')}/${String(
                      d.getMonth() + 1
                    ).padStart(2, '0')}/${d.getFullYear()}`;
                    updatePatient({ date: formatted });
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline"
                >
                  <Calendar className="w-3 h-3" />
                  Set Today
                </button>
              </div>
              <input
                type="text"
                value={report.patient.date}
                onChange={(e) => updatePatient({ date: e.target.value })}
                placeholder="DD/MM/YYYY"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-md font-mono focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">
                  Report No.
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const rand = Math.floor(1000 + Math.random() * 9000);
                    updatePatient({
                      reportNo: `REP-${new Date().getFullYear()}-${rand}`,
                    });
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline"
                >
                  <Hash className="w-3 h-3" />
                  Auto No.
                </button>
              </div>
              <input
                type="text"
                value={report.patient.reportNo}
                onChange={(e) => updatePatient({ reportNo: e.target.value })}
                placeholder="e.g. REP-2026-101"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-md font-mono font-semibold focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>
          </div>
        </section>

        {/* Report Header & Footer Details Card */}
        <section className="lg:col-span-6 bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h3 className="font-display text-sm font-bold text-slate-900">
              02. Letterhead Title & Footer Contact
            </h3>
            <span className="text-xs text-slate-500">
              Header · Bottom Wave
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Main Report Heading
              </label>
              <input
                type="text"
                value={report.header.labName}
                onChange={(e) => updateHeader({ labName: e.target.value })}
                className="w-full min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-md font-semibold focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Department / Subtitle
              </label>
              <input
                type="text"
                value={report.header.subtitle}
                onChange={(e) => updateHeader({ subtitle: e.target.value })}
                className="w-full min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Phone / WhatsApp
              </label>
              <input
                type="text"
                value={report.header.phone}
                onChange={(e) => updateHeader({ phone: e.target.value })}
                className="w-full min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-md font-mono focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Website URL
              </label>
              <input
                type="text"
                value={report.header.website}
                onChange={(e) => updateHeader({ website: e.target.value })}
                className="w-full min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Campus / Clinic Address
              </label>
              <input
                type="text"
                value={report.header.address}
                onChange={(e) => updateHeader({ address: e.target.value })}
                className="w-full min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>
        </section>
      </div>

      {/* 3. VERTICAL PHYSICAL PARAMETERS MANAGER + LIVE LIMIT ANALYSIS */}
      <section className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
              03. Vertical Physical Parameters ({report.vitals.length} Rows)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Values outside reference limits are flagged automatically with actionable suggestions and saved directly onto the report.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={calculateBmiNow}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors whitespace-nowrap"
            >
              <Calculator className="w-3.5 h-3.5" />
              Auto BMI
            </button>

            <button
              type="button"
              onClick={clearAllValues}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <Eraser className="w-3.5 h-3.5" />
              Clear Boxes
            </button>

            <button
              type="button"
              onClick={fillSampleValues}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Sample Data
            </button>

            <button
              type="button"
              onClick={() =>
                applyVitalsWithAutoRemarks(
                  JSON.parse(JSON.stringify(DEFAULT_VITALS_VERTICAL_BLANK))
                )
              }
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset 12
            </button>

            <button
              type="button"
              onClick={addBlankRow}
              className="inline-flex items-center gap-1 px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white bg-[#005493] hover:bg-[#003f70] rounded-md shadow-2xs transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Row
            </button>
          </div>
        </div>

        {/* LIVE CLINICAL LIMIT CHECK & AUTO-SUGGESTIONS PANEL */}
        {rangeSummary.evaluatedCount > 0 && (
          <div
            className={`rounded-lg border p-4 space-y-2.5 ${
              rangeSummary.allNormal
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-rose-50/60 border-rose-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {rangeSummary.allNormal ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span
                  className={`font-display text-xs font-bold ${
                    rangeSummary.allNormal
                      ? 'text-emerald-900'
                      : 'text-rose-950'
                  }`}
                >
                  {rangeSummary.allNormal
                    ? `All Parameters Normal (${rangeSummary.normalCount} Checked)`
                    : `${rangeSummary.abnormalItems.length} Parameter${
                        rangeSummary.abnormalItems.length > 1 ? 's' : ''
                      } Outside Limit (${rangeSummary.highCount} High · ${
                        rangeSummary.lowCount
                      } Low)`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={autoSyncRemarks}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      onChange({
                        ...report,
                        autoSyncRemarks: enabled,
                        generalRemarks:
                          enabled && rangeSummary.autoRemarksText
                            ? rangeSummary.autoRemarksText
                            : report.generalRemarks,
                      });
                    }}
                    className="w-3.5 h-3.5 rounded border-slate-300 accent-blue-600"
                  />
                  Auto-Save to Report Remarks
                </label>

                <button
                  type="button"
                  onClick={syncSummaryNow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-md whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" />
                  Sync Remarks Now
                </button>
              </div>
            </div>

            {rangeSummary.allNormal ? (
              <p className="text-xs text-emerald-800">
                All measured parameters are normal and within standard reference limits. This status is automatically saved in General Remarks.
              </p>
            ) : (
              <div className="divide-y divide-rose-200/70 bg-white/90 border border-rose-200/80 rounded-md">
                {rangeSummary.abnormalItems.map((item) => {
                  const formattedLine = `[${item.shortTag}] ${item.finding} Suggestion: ${item.suggestion}`;
                  const isAdded = (report.generalRemarks || '').includes(
                    item.finding
                  );
                  return (
                    <div
                      key={item.vitalId}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 font-mono text-[11px] font-bold">
                          <span
                            className={
                              item.status === 'HIGH'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                            }
                          >
                            {item.status === 'HIGH' ? '▲ HIGH' : '▼ LOW'}
                          </span>
                          <span className="font-display text-slate-900 text-xs">
                            {item.label}: {item.value} {item.unit}
                          </span>
                          <span className="text-slate-400 font-normal">
                            (Limit: {item.normalRange})
                          </span>
                        </div>
                        <p className="text-[11.5px] text-slate-700 leading-snug">
                          <strong className="text-slate-900">
                            Suggested Note:
                          </strong>{' '}
                          {item.suggestion}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => appendSuggestionToRemarks(formattedLine)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold rounded-md border shrink-0 whitespace-nowrap transition-colors ${
                          isAdded
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900'
                        }`}
                      >
                        {isAdded ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Saved in Report
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            Add to Report
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Quick-Add Physical Parameter Buttons */}
        <div className="bg-slate-50/90 border border-slate-200/80 rounded-lg p-3">
          <span className="block text-[11px] font-semibold text-slate-600 mb-2">
            Quick-Add Extra Vertical Parameters (Tap to append row):
          </span>
          <div className="flex flex-wrap gap-1.5">
            {EXTRA_PHYSICAL_ITEMS.map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => addQuickParameter(item)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-300 hover:border-blue-300 rounded-md transition-colors whitespace-nowrap"
              >
                <Plus className="w-3 h-3 text-blue-600 shrink-0" />
                {item.label} ({item.unit})
              </button>
            ))}
          </div>
        </div>

        {/* A. MOBILE & SMALL TABLET CARD LIST (< 768px) */}
        <div className="md:hidden space-y-2.5">
          {report.vitals.map((vital, idx) => {
            const ev = rangeSummary.evaluations[vital.id];
            return (
              <div
                key={vital.id}
                className={`p-3 border rounded-lg space-y-2.5 ${
                  ev?.status === 'HIGH' || ev?.status === 'LOW'
                    ? 'border-rose-300 bg-rose-50/40'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                      Row #{String(idx + 1).padStart(2, '0')}
                    </span>
                    {ev?.status === 'HIGH' && (
                      <span className="font-mono text-[11px] font-bold text-rose-700">
                        ▲ HIGH
                      </span>
                    )}
                    {ev?.status === 'LOW' && (
                      <span className="font-mono text-[11px] font-bold text-amber-700">
                        ▼ LOW
                      </span>
                    )}
                    {ev?.status === 'NORMAL' && (
                      <span className="font-mono text-[11px] font-bold text-emerald-700">
                        ● NORMAL
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveRow(idx, -1)}
                      disabled={idx === 0}
                      className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center bg-white border border-slate-200 rounded text-slate-600 disabled:opacity-30"
                      title="Move Up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveRow(idx, 1)}
                      disabled={idx === report.vitals.length - 1}
                      className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center bg-white border border-slate-200 rounded text-slate-600 disabled:opacity-30"
                      title="Move Down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateRow(vital, idx)}
                      className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center bg-white border border-slate-200 rounded text-slate-600"
                      title="Duplicate"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {report.vitals.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeRow(vital.id)}
                        className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center bg-white border border-slate-200 rounded text-red-600"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-2 text-xs">
                  <div className="col-span-12">
                    <label className="block text-[10.5px] font-semibold text-slate-500 mb-0.5">
                      Parameter Name
                    </label>
                    <input
                      type="text"
                      value={vital.label}
                      onChange={(e) =>
                        updateVital(vital.id, { label: e.target.value })
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 font-semibold text-slate-900 bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div className="col-span-6">
                    <label className="block text-[10.5px] font-semibold text-slate-500 mb-0.5">
                      Observed Value
                    </label>
                    <input
                      type="text"
                      value={vital.value}
                      placeholder="Blank Box"
                      onChange={(e) =>
                        updateVital(vital.id, { value: e.target.value })
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 font-mono font-bold text-slate-950 bg-white border-2 border-slate-300 rounded text-center tabular-nums"
                    />
                  </div>
                  <div className="col-span-6">
                    <label className="block text-[10.5px] font-semibold text-slate-500 mb-0.5">
                      Unit
                    </label>
                    <input
                      type="text"
                      value={vital.unit}
                      onChange={(e) =>
                        updateVital(vital.id, { unit: e.target.value })
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 font-mono text-slate-700 bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div className="col-span-12">
                    <label className="block text-[10.5px] font-semibold text-slate-500 mb-0.5">
                      Standard Reference Limit
                    </label>
                    <input
                      type="text"
                      value={vital.normalRange}
                      onChange={(e) =>
                        updateVital(vital.id, { normalRange: e.target.value })
                      }
                      className="w-full min-h-[36px] px-2.5 py-1 font-mono text-slate-600 bg-white border border-slate-300 rounded tabular-nums"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* B. LAPTOP & DESKTOP TABLE VIEW (>= 768px) */}
        <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                <th className="py-2.5 pl-3 pr-2 w-12">S.No</th>
                <th className="py-2.5 px-2">Physical Parameter Name</th>
                <th className="py-2.5 px-2 w-36">Value (Blank = Box)</th>
                <th className="py-2.5 px-2 w-24">Unit</th>
                <th className="py-2.5 px-2 w-24 text-center">Limit Check</th>
                <th className="py-2.5 px-2 w-44">Reference Limit</th>
                <th className="py-2.5 pl-2 pr-3 w-28 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              <AnimatePresence initial={false}>
                {report.vitals.map((vital, idx) => {
                  const ev = rangeSummary.evaluations[vital.id];
                  const isFlagged =
                    ev?.status === 'HIGH' || ev?.status === 'LOW';
                  return (
                    <motion.tr
                      key={vital.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.12 }}
                      className={
                        isFlagged
                          ? 'bg-rose-50/45 hover:bg-rose-50/70'
                          : 'hover:bg-slate-50/80'
                      }
                    >
                      <td className="py-2 pl-3 pr-2 font-mono font-semibold text-slate-400 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </td>

                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={vital.label}
                          onChange={(e) =>
                            updateVital(vital.id, { label: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 font-semibold text-slate-900 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </td>

                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={vital.value}
                          placeholder="Blank Box"
                          onChange={(e) =>
                            updateVital(vital.id, { value: e.target.value })
                          }
                          className={`w-full px-2.5 py-1.5 font-mono font-bold text-center rounded-md focus:outline-none focus:border-blue-600 focus:bg-white tabular-nums ${
                            isFlagged
                              ? 'bg-rose-50 border-2 border-rose-400 text-rose-900'
                              : 'bg-slate-50 border border-slate-300 text-slate-950'
                          }`}
                        />
                      </td>

                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={vital.unit}
                          onChange={(e) =>
                            updateVital(vital.id, { unit: e.target.value })
                          }
                          className="w-full px-2 py-1.5 font-mono text-slate-700 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </td>

                      <td className="py-2 px-2 text-center font-mono text-[11px] font-bold whitespace-nowrap">
                        {ev?.status === 'HIGH' && (
                          <span className="text-rose-700">▲ HIGH</span>
                        )}
                        {ev?.status === 'LOW' && (
                          <span className="text-amber-700">▼ LOW</span>
                        )}
                        {ev?.status === 'NORMAL' && (
                          <span className="text-emerald-700">● NORMAL</span>
                        )}
                        {(ev?.status === 'EMPTY' || ev?.status === 'INFO') && (
                          <span className="text-slate-300 font-normal">—</span>
                        )}
                      </td>

                      <td className="py-2 px-2">
                        <input
                          type="text"
                          value={vital.normalRange}
                          onChange={(e) =>
                            updateVital(vital.id, {
                              normalRange: e.target.value,
                            })
                          }
                          className="w-full px-2.5 py-1.5 font-mono text-slate-600 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600 tabular-nums"
                        />
                      </td>

                      <td className="py-2 pl-2 pr-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => moveRow(idx, -1)}
                            disabled={idx === 0}
                            title="Move Row Up"
                            className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveRow(idx, 1)}
                            disabled={idx === report.vitals.length - 1}
                            title="Move Row Down"
                            className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateRow(vital, idx)}
                            title="Duplicate Row"
                            className="p-1 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          {report.vitals.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeRow(vital.id)}
                              title="Remove Row"
                              className="p-1 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </motion.tr>
                  );
                })}
              </AnimatePresence>
            </tbody>
          </table>
        </div>
      </section>

      {/* 4. EXTENDABLE GENERAL REMARKS, DISCLAIMER & GENERATE BUTTON */}
      <section className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-xs space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          {/* Extendable General Remarks Box */}
          <div className="lg:col-span-7 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-semibold text-slate-800">
                04. General Remarks / Clinical Notes (Extendable Box)
              </label>

              <div className="flex flex-wrap items-center gap-1">
                {REMARKS_SIZE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      onChange({ ...report, remarksHeightPx: preset.height })
                    }
                    className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                      Math.abs(remarksHeightPx - preset.height) < 15
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...report,
                      remarksHeightPx: Math.max(48, remarksHeightPx - 28),
                    })
                  }
                  title="Decrease Box Height"
                  className="p-1 text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded"
                >
                  <Minimize2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...report,
                      remarksHeightPx: Math.min(260, remarksHeightPx + 32),
                    })
                  }
                  title="Extend Box Height"
                  className="p-1 text-blue-700 hover:text-blue-900 bg-blue-50 border border-blue-200 rounded"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            <textarea
              value={report.generalRemarks}
              onChange={(e) =>
                onChange({ ...report, generalRemarks: e.target.value })
              }
              style={{ height: `${remarksHeightPx}px` }}
              placeholder="Auto-fills with 'All parameters are normal...' or flagged high/low suggestions — or type custom observations..."
              className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:border-blue-600 leading-relaxed resize-y"
            />
          </div>

          {/* Non-Medical Purpose Disclaimer */}
          <div className="lg:col-span-5 space-y-2">
            <label className="block font-semibold text-amber-900">
              Bottom Disclaimer ("This is not for medical purpose")
            </label>
            <textarea
              value={report.nonMedicalDisclaimer}
              onChange={(e) =>
                onChange({ ...report, nonMedicalDisclaimer: e.target.value })
              }
              rows={3}
              className="w-full px-3 py-2 border border-amber-300 bg-amber-50/50 text-amber-950 font-semibold rounded-md focus:outline-none focus:border-amber-500 leading-relaxed"
            />
          </div>
        </div>

        <div className="pt-3.5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <Layers className="w-4 h-4 text-blue-600 shrink-0" />
            <span>A4 Row Density:</span>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: DensityMode.COMPACT, label: 'Compact' },
                  { id: DensityMode.STANDARD, label: 'Standard' },
                  { id: DensityMode.SPACIOUS, label: 'Spacious' },
                ] as const
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onChange({ ...report, density: d.id })}
                  className={`px-3 py-1.5 min-h-[32px] rounded-md text-xs font-medium transition-colors ${
                    report.density === d.id
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                onSaveCurrentToVault();
                exportReportToLocalFile(report);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-3 min-h-[46px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <Save className="w-4 h-4 text-blue-700" />
              Save Local File (.json)
            </button>

            <button
              type="button"
              onClick={onGenerateReport}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] text-xs font-display font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-500 rounded-lg shadow-xs transition-colors whitespace-nowrap"
            >
              <FileCheck2 className="w-4 h-4" />
              {isGenerating ? 'Generating...' : 'Preview A4 & Save →'}
            </button>

            <button
              type="button"
              disabled={isExporting}
              onClick={onDownloadPdf}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[46px] text-sm font-display font-bold text-white bg-[#005493] hover:bg-[#003f70] disabled:opacity-60 rounded-lg shadow-sm transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              {isExporting ? 'Generating PDF...' : 'Download A4 PDF'}
            </button>
          </div>
        </div>
      </section>
    </motion.div>
  );
};
