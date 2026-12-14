import { jsPDF, GState } from 'jspdf';
import { DensityMode, PathologyReport } from '../types/pathology';
import { encodeCode39Modules } from './localReportStorage';
import { evaluateAllVitals } from './rangeEvaluator';

const PAGE_W = 210; // exact ISO A4 width in mm
const PAGE_H = 297; // exact ISO A4 height in mm
const MARGIN_X = 11;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 188 mm
const FOOTER_H = 32; // bottom curved wave footer height in mm
const FOOTER_Y = PAGE_H - FOOTER_H; // 265 mm

type RGB = [number, number, number];

function hexToRgb(hex: string, fallback: RGB = [0, 84, 147]): RGB {
  if (!hex || typeof hex !== 'string') return fallback;
  const cleaned = hex.trim().replace('#', '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r, g, b];
  } else if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r, g, b];
  }
  return fallback;
}

function mixWithWhite(rgb: RGB, alpha: number): RGB {
  return [
    Math.round(255 - (255 - rgb[0]) * alpha),
    Math.round(255 - (255 - rgb[1]) * alpha),
    Math.round(255 - (255 - rgb[2]) * alpha),
  ];
}

/**
 * Standard PDF Type-1 fonts (Helvetica / Courier) use WinAnsiEncoding.
 * Normalize unsupported Unicode symbols (e.g., subscript 2, en-dash, arrows)
 * so every single string renders cleanly as selectable native PDF text.
 */
function sanitizePdfText(raw: string | undefined | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/₂/g, '2')
    .replace(/₃/g, '3')
    .replace(/₁/g, '1')
    .replace(/₀/g, '0')
    .replace(/[–—−]/g, '-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/×/g, 'x')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/•|●/g, '-')
    .replace(/▲/g, 'HIGH:')
    .replace(/▼/g, 'LOW:')
    .replace(/→/g, '->')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

interface PreparedImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

/**
 * Loads a user-uploaded logo data URL and normalizes/downscales it (max 320px)
 * so logos stay crisp while keeping total PDF file size well below 150 KB.
 */
function prepareLogoImage(src?: string): Promise<PreparedImage | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width || 128;
        const natH = img.naturalHeight || img.height || 128;
        const maxDim = 320;
        const scale = Math.min(1, maxDim / Math.max(natW, natH));
        const outW = Math.max(1, Math.round(natW * scale));
        const outH = Math.max(1, Math.round(natH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.clearRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        // Preserve transparency as PNG when small; use PNG for logos
        const pngData = canvas.toDataURL('image/png');
        resolve({
          dataUrl: pngData,
          format: 'PNG',
          width: outW,
          height: outH,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawFittedImage(
  pdf: jsPDF,
  img: PreparedImage,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  pad = 0.8
) {
  const availW = Math.max(1, boxW - pad * 2);
  const availH = Math.max(1, boxH - pad * 2);
  const imgRatio = img.width / img.height;
  const boxRatio = availW / availH;

  let drawW = availW;
  let drawH = availH;
  if (imgRatio > boxRatio) {
    drawH = availW / imgRatio;
  } else {
    drawW = availH * imgRatio;
  }
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  pdf.addImage(img.dataUrl, img.format, drawX, drawY, drawW, drawH, undefined, 'FAST');
}

/**
 * Pure vector Default Club Emblem (concentric circle, star, medical cross)
 */
function drawVectorClubEmblem(
  pdf: jsPDF,
  cx: number,
  cy: number,
  radius: number,
  primary: RGB,
  secondary: RGB
) {
  const lightFill = mixWithWhite(primary, 0.1);
  pdf.setFillColor(...lightFill);
  pdf.setDrawColor(...primary);
  pdf.setLineWidth(Math.max(0.35, radius * 0.08));
  pdf.circle(cx, cy, radius, 'FD');

  // Inner ring
  pdf.setDrawColor(...secondary);
  pdf.setLineWidth(Math.max(0.2, radius * 0.045));
  pdf.circle(cx, cy, radius * 0.78, 'S');

  // 5-point star polygon
  const outerR = radius * 0.54;
  const innerR = radius * 0.25;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const angle = (-90 + i * 36) * (Math.PI / 180);
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  const starSegs: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) {
    starSegs.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  }
  pdf.setFillColor(...mixWithWhite(secondary, 0.22));
  pdf.setDrawColor(...primary);
  pdf.setLineWidth(Math.max(0.28, radius * 0.06));
  pdf.lines(starSegs, pts[0][0], pts[0][1], [1, 1], 'FD', true);

  // Center wellness cross
  const crossArm = radius * 0.2;
  pdf.setDrawColor(...primary);
  pdf.setLineWidth(Math.max(0.35, radius * 0.075));
  pdf.line(cx - crossArm, cy, cx + crossArm, cy);
  pdf.line(cx, cy - crossArm, cx, cy + crossArm);
}

/**
 * Pure vector Default School Crest (shield + inner shield + open book)
 */
function drawVectorSchoolCrest(
  pdf: jsPDF,
  cx: number,
  cy: number,
  radius: number,
  primary: RGB,
  secondary: RGB
) {
  const s = radius / 26;
  // Shield outline relative to center
  const shieldPts: Array<[number, number]> = [
    [cx, cy - 23 * s],
    [cx + 19 * s, cy - 16 * s],
    [cx + 19 * s, cy - 1 * s],
    [cx + 13 * s, cy + 15 * s],
    [cx, cy + 24 * s],
    [cx - 13 * s, cy + 15 * s],
    [cx - 19 * s, cy - 1 * s],
    [cx - 19 * s, cy - 16 * s],
  ];
  const shieldSegs: Array<[number, number]> = [];
  for (let i = 1; i < shieldPts.length; i++) {
    shieldSegs.push([
      shieldPts[i][0] - shieldPts[i - 1][0],
      shieldPts[i][1] - shieldPts[i - 1][1],
    ]);
  }
  pdf.setFillColor(...mixWithWhite(primary, 0.1));
  pdf.setDrawColor(...primary);
  pdf.setLineWidth(Math.max(0.35, radius * 0.08));
  pdf.lines(shieldSegs, shieldPts[0][0], shieldPts[0][1], [1, 1], 'FD', true);

  // Inner shield highlight
  const is = s * 0.76;
  const innerPts: Array<[number, number]> = [
    [cx, cy - 21 * is],
    [cx + 18 * is, cy - 14 * is],
    [cx + 18 * is, cy - 1 * is],
    [cx + 12 * is, cy + 14 * is],
    [cx, cy + 22 * is],
    [cx - 12 * is, cy + 14 * is],
    [cx - 18 * is, cy - 1 * is],
    [cx - 18 * is, cy - 14 * is],
  ];
  const innerSegs: Array<[number, number]> = [];
  for (let i = 1; i < innerPts.length; i++) {
    innerSegs.push([
      innerPts[i][0] - innerPts[i - 1][0],
      innerPts[i][1] - innerPts[i - 1][1],
    ]);
  }
  pdf.setDrawColor(...secondary);
  pdf.setLineWidth(Math.max(0.2, radius * 0.045));
  pdf.lines(innerSegs, innerPts[0][0], innerPts[0][1], [1, 1], 'S', true);

  // Open book in center
  const bw = 9.5 * s;
  const bh = 9 * s;
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(...primary);
  pdf.setLineWidth(Math.max(0.25, radius * 0.055));
  pdf.rect(cx - bw, cy - bh * 0.45, bw, bh, 'FD');
  pdf.rect(cx, cy - bh * 0.45, bw, bh, 'FD');
}

function drawCornerLogoBox(
  pdf: jsPDF,
  x: number,
  y: number,
  size: number,
  side: 'left-club' | 'right-school',
  img: PreparedImage | null,
  primary: RGB,
  secondary: RGB,
  whiteWrap = false
) {
  if (whiteWrap) {
    pdf.setFillColor(255, 255, 255);
    pdf.roundedRect(x - 1, y - 1, size + 2, size + 2, 1.5, 1.5, 'F');
  }
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(...primary);
  pdf.setLineWidth(0.5);
  pdf.roundedRect(x, y, size, size, 1.4, 1.4, 'FD');

  if (img) {
    drawFittedImage(pdf, img, x, y, size, size, 1.0);
  } else if (side === 'left-club') {
    drawVectorClubEmblem(
      pdf,
      x + size / 2,
      y + size / 2,
      size * 0.38,
      primary,
      secondary
    );
  } else {
    drawVectorSchoolCrest(
      pdf,
      x + size / 2,
      y + size / 2,
      size * 0.38,
      primary,
      secondary
    );
  }
}

/**
 * Draws centered page watermark + optional institutional double page border
 */
function drawPageBackdrop(
  pdf: jsPDF,
  report: PathologyReport,
  primary: RGB,
  secondary: RGB,
  clubImg: PreparedImage | null
) {
  // Optional Institutional Page Border
  if (report.header.showPageBorder) {
    pdf.setDrawColor(...mixWithWhite(primary, 0.25));
    pdf.setLineWidth(0.35);
    pdf.roundedRect(3.2, 3.2, PAGE_W - 6.4, PAGE_H - 6.4, 0.8, 0.8, 'S');
  }

  // Centered Club Watermark
  if (report.header.showClubWatermark) {
    const rawOpacity = report.header.watermarkOpacity ?? 0.08;
    const opacity = Math.max(0.03, Math.min(0.26, rawOpacity));
    const cx = PAGE_W / 2;
    const cy = PAGE_H / 2 - 4;

    pdf.saveGraphicsState();
    try {
      pdf.setGState(new GState({ opacity }));
    } catch {
      // Fallback: continue with blended color below
    }

    if (clubImg) {
      drawFittedImage(pdf, clubImg, cx - 42, cy - 42, 84, 84, 0);
    } else {
      drawVectorClubEmblem(pdf, cx, cy, 38, primary, secondary);
    }

    const clubLabel = sanitizePdfText(report.header.leftClubName).toUpperCase();
    if (clubLabel) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(17);
      pdf.setTextColor(...primary);
      pdf.text(clubLabel, cx, cy + 48, { align: 'center' });
    }

    pdf.restoreGraphicsState();
  }
}

/**
 * Draws the selected Report Header Style (all 4 UI styles supported natively!)
 * Returns the Y coordinate where the next section (Patient Details) begins.
 */
function drawReportHeader(
  pdf: jsPDF,
  report: PathologyReport,
  primary: RGB,
  secondary: RGB,
  clubImg: PreparedImage | null,
  schoolImg: PreparedImage | null
): number {
  const style = report.header.headerStyle || 'curved_wave';
  const labName = sanitizePdfText(report.header.labName);
  const subtitle = sanitizePdfText(report.header.subtitle).toUpperCase();
  const tagline = sanitizePdfText(report.header.tagline).toUpperCase();
  const clubLabel = sanitizePdfText(
    report.header.leftClubName || 'CLUB LOGO'
  ).toUpperCase();
  const schoolName = sanitizePdfText(report.header.rightSchoolName);
  const address = sanitizePdfText(report.header.address);
  const phone = sanitizePdfText(report.header.phone);

  const logoSize = 16.5;

  // 1. EXECUTIVE SPLIT HEADER
  if (style === 'executive_split') {
    const bannerH = 32;
    pdf.setFillColor(...primary);
    pdf.rect(0, 0, PAGE_W, bannerH, 'F');
    pdf.setFillColor(...secondary);
    pdf.rect(0, bannerH, PAGE_W, 1.3, 'F');

    drawCornerLogoBox(
      pdf,
      MARGIN_X,
      6,
      logoSize,
      'left-club',
      clubImg,
      primary,
      secondary,
      true
    );
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.2);
    pdf.setTextColor(255, 255, 255);
    pdf.text(clubLabel.slice(0, 18), MARGIN_X + logoSize / 2, 26.8, {
      align: 'center',
    });

    const leftTextX = MARGIN_X + logoSize + 4.5;
    const leftMaxW = 90;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12.2);
    pdf.setTextColor(255, 255, 255);
    const titleLines = pdf.splitTextToSize(labName, leftMaxW).slice(0, 2);
    pdf.text(titleLines, leftTextX, 12.2);

    const subY = 12.2 + titleLines.length * 4.6 + 0.5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(236, 244, 252);
    pdf.text(pdf.splitTextToSize(subtitle, leftMaxW).slice(0, 1), leftTextX, subY);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.4);
    pdf.setTextColor(203, 213, 225);
    pdf.text(
      pdf.splitTextToSize(tagline, leftMaxW).slice(0, 1),
      leftTextX,
      subY + 4
    );

    // Right side
    const rightLogoX = PAGE_W - MARGIN_X - logoSize;
    drawCornerLogoBox(
      pdf,
      rightLogoX,
      6.5,
      logoSize,
      'right-school',
      schoolImg,
      primary,
      secondary,
      true
    );

    const rightTextX = rightLogoX - 3.5;
    const rightMaxW = 60;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(255, 255, 255);
    pdf.text(
      pdf.splitTextToSize(schoolName, rightMaxW).slice(0, 1),
      rightTextX,
      12,
      { align: 'right' }
    );

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.8);
    pdf.setTextColor(226, 232, 240);
    const addrLines = pdf.splitTextToSize(address, rightMaxW).slice(0, 2);
    pdf.text(addrLines, rightTextX, 16.5, { align: 'right' });

    pdf.setFont('courier', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(241, 245, 249);
    pdf.text(phone, rightTextX, 16.5 + addrLines.length * 3.5 + 1.2, {
      align: 'right',
    });

    return bannerH + 5;
  }

  // 2. CLINICAL FRAMED HEADER
  if (style === 'clinical_framed') {
    const barY = 6;
    const splitW = CONTENT_W * 0.7;
    pdf.setFillColor(...primary);
    pdf.rect(MARGIN_X, barY, splitW, 1.8, 'F');
    pdf.setFillColor(...secondary);
    pdf.rect(MARGIN_X + splitW, barY, CONTENT_W - splitW, 1.8, 'F');

    const topY = 10.5;
    drawCornerLogoBox(
      pdf,
      MARGIN_X,
      topY,
      logoSize,
      'left-club',
      clubImg,
      primary,
      secondary
    );
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6);
    pdf.setTextColor(51, 65, 85);
    pdf.text(clubLabel.slice(0, 18), MARGIN_X + logoSize / 2, topY + logoSize + 3.4, {
      align: 'center',
    });

    drawCornerLogoBox(
      pdf,
      PAGE_W - MARGIN_X - logoSize,
      topY,
      logoSize,
      'right-school',
      schoolImg,
      primary,
      secondary
    );

    const centerMaxW = CONTENT_W - logoSize * 2 - 12;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13.5);
    pdf.setTextColor(...primary);
    const titleLines = pdf.splitTextToSize(labName, centerMaxW).slice(0, 2);
    pdf.text(titleLines, PAGE_W / 2, topY + 6.5, { align: 'center' });

    const subY = topY + 6.5 + titleLines.length * 5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(51, 65, 85);
    pdf.text(
      pdf.splitTextToSize(subtitle, centerMaxW).slice(0, 1),
      PAGE_W / 2,
      subY,
      { align: 'center' }
    );

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      sanitizePdfText(`${schoolName}  ·  ${phone}`),
      PAGE_W / 2,
      subY + 4.2,
      { align: 'center' }
    );

    const lineY = topY + logoSize + 6;
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.5);
    pdf.line(MARGIN_X, lineY, PAGE_W - MARGIN_X, lineY);
    return lineY + 4;
  }

  // 3. MINIMAL SWISS HEADER
  if (style === 'minimal_swiss') {
    const topY = 8;
    drawCornerLogoBox(
      pdf,
      MARGIN_X,
      topY,
      logoSize,
      'left-club',
      clubImg,
      primary,
      secondary
    );
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6);
    pdf.setTextColor(51, 65, 85);
    pdf.text(clubLabel.slice(0, 18), MARGIN_X + logoSize / 2, topY + logoSize + 3.2, {
      align: 'center',
    });

    const leftTextX = MARGIN_X + logoSize + 4;
    const leftMaxW = 94;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13.2);
    pdf.setTextColor(15, 23, 42);
    const titleLines = pdf.splitTextToSize(labName, leftMaxW).slice(0, 2);
    pdf.text(titleLines, leftTextX, topY + 7);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      pdf.splitTextToSize(subtitle, leftMaxW).slice(0, 1),
      leftTextX,
      topY + 7 + titleLines.length * 4.8
    );

    const rightLogoX = PAGE_W - MARGIN_X - logoSize;
    drawCornerLogoBox(
      pdf,
      rightLogoX,
      topY,
      logoSize,
      'right-school',
      schoolImg,
      primary,
      secondary
    );

    const rightTextX = rightLogoX - 3.5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(15, 23, 42);
    pdf.text(
      pdf.splitTextToSize(schoolName, 56).slice(0, 1),
      rightTextX,
      topY + 7.5,
      { align: 'right' }
    );
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(100, 116, 139);
    pdf.text(phone, rightTextX, topY + 12, { align: 'right' });

    const lineY = topY + logoSize + 5.5;
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.5);
    pdf.line(MARGIN_X, lineY, PAGE_W - MARGIN_X, lineY);
    return lineY + 4;
  }

  // 4. DEFAULT: CURVED WAVE BANNER HEADER
  const headerBottomY = 33.5;

  // Decorative Right Banner Polygon (matching curved chevron banner on screen)
  pdf.setFillColor(...primary);
  const bx1 = 123;
  const bxMid = 119;
  const bxBot = 114;
  const byTop = 4;
  const byBot = 30.5;
  pdf.lines(
    [
      [PAGE_W - bx1, 0],
      [0, byBot - byTop],
      [-(PAGE_W - bxBot), 0],
      [bxMid - bxBot, -(byBot - byTop) / 2],
      [bx1 - bxMid, -(byBot - byTop) / 2],
    ],
    bx1,
    byTop,
    [1, 1],
    'F',
    true
  );

  // Subtle horizontal divider at bottom of header
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.35);
  pdf.line(0, headerBottomY, PAGE_W, headerBottomY);

  // Left Club Logo + Label
  drawCornerLogoBox(
    pdf,
    MARGIN_X,
    6,
    logoSize,
    'left-club',
    clubImg,
    primary,
    secondary
  );
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(6);
  pdf.setTextColor(51, 65, 85);
  pdf.text(clubLabel.slice(0, 18), MARGIN_X + logoSize / 2, 26.2, {
    align: 'center',
  });

  // Left Title, Subtitle, Tagline
  const leftTextX = MARGIN_X + logoSize + 4;
  const leftMaxW = 84;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12.2);
  pdf.setTextColor(...primary);
  const titleLines = pdf.splitTextToSize(labName, leftMaxW).slice(0, 2);
  pdf.text(titleLines, leftTextX, 12);

  const subY = 12 + titleLines.length * 4.8 + 0.4;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.3);
  pdf.setTextColor(51, 65, 85);
  pdf.text(
    pdf.splitTextToSize(subtitle, leftMaxW).slice(0, 1),
    leftTextX,
    subY
  );

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.4);
  pdf.setTextColor(148, 163, 184);
  pdf.text(
    pdf.splitTextToSize(tagline, leftMaxW).slice(0, 1),
    leftTextX,
    subY + 4
  );

  // Right side inside Primary Banner: School Info + School Logo
  const rightLogoX = PAGE_W - MARGIN_X - logoSize;
  drawCornerLogoBox(
    pdf,
    rightLogoX,
    8.5,
    logoSize,
    'right-school',
    schoolImg,
    primary,
    secondary,
    true
  );

  const rightTextX = rightLogoX - 3.5;
  const rightMaxW = 55;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(255, 255, 255);
  pdf.text(
    pdf.splitTextToSize(schoolName, rightMaxW).slice(0, 1),
    rightTextX,
    13.2,
    { align: 'right' }
  );

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.6);
  pdf.setTextColor(236, 244, 252);
  const addrLines = pdf.splitTextToSize(address, rightMaxW).slice(0, 2);
  pdf.text(addrLines, rightTextX, 17.5, { align: 'right' });

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(7.2);
  pdf.setTextColor(255, 255, 255);
  pdf.text(phone, rightTextX, 17.5 + addrLines.length * 3.4 + 1.2, {
    align: 'right',
  });

  return headerBottomY + 4.5;
}

/**
 * Draws the 4-column Patient Identification Row with crisp dotted baselines
 */
function drawPatientDetailsRow(
  pdf: jsPDF,
  report: PathologyReport,
  startY: number
): number {
  const y = startY + 3.5;
  const fields = [
    {
      label: 'Patient Name:',
      value: sanitizePdfText(report.patient.patientName),
      x: MARGIN_X,
      w: 61,
      mono: false,
    },
    {
      label: 'Age/Sex:',
      value: sanitizePdfText(report.patient.ageSex),
      x: MARGIN_X + 64,
      w: 44,
      mono: true,
    },
    {
      label: 'Date:',
      value: sanitizePdfText(report.patient.date),
      x: MARGIN_X + 111,
      w: 32,
      mono: true,
    },
    {
      label: 'Report No.:',
      value: sanitizePdfText(report.patient.reportNo),
      x: MARGIN_X + 146,
      w: 42,
      mono: true,
    },
  ];

  for (const field of fields) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(30, 41, 59);
    pdf.text(field.label, field.x, y);

    const labelW = pdf.getTextWidth(field.label) + 1.5;
    const lineStartX = field.x + labelW;
    const lineEndX = field.x + field.w;

    if (field.value) {
      pdf.setFont(field.mono ? 'courier' : 'helvetica', 'bold');
      pdf.setFontSize(8.3);
      pdf.setTextColor(15, 23, 42);
      const maxValW = Math.max(8, lineEndX - lineStartX - 1);
      const fitted = pdf.splitTextToSize(field.value, maxValW)[0] || '';
      pdf.text(fitted, lineStartX + 0.8, y - 0.2);
    }

    // Dotted write-in underline
    pdf.setDrawColor(100, 116, 139);
    pdf.setLineWidth(0.32);
    pdf.setLineDashPattern([0.7, 0.9], 0);
    pdf.line(lineStartX, y + 1.1, lineEndX, y + 1.1);
    pdf.setLineDashPattern([], 0);
  }

  return y + 5.2;
}

/**
 * Draws a crisp pure-vector ISO Code-39 linear barcode box + selectable label
 */
function drawVectorBarcodeBox(
  pdf: jsPDF,
  report: PathologyReport,
  x: number,
  y: number,
  boxW: number,
  boxH: number
) {
  const { cleanCode, modules, totalUnits } = encodeCode39Modules(
    report.patient.reportNo || `REP-${new Date().getFullYear()}-101`
  );

  // White bordered card
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.32);
  pdf.roundedRect(x, y, boxW, boxH, 1.2, 1.2, 'FD');

  const padX = 2.6;
  const barAreaW = boxW - padX * 2;
  const barY = y + 2.2;
  const barH = Math.max(7, boxH - 7.8);
  const unitW = barAreaW / Math.max(1, totalUnits);

  let cursor = 0;
  pdf.setFillColor(0, 0, 0);
  for (const mod of modules) {
    if (mod.isBar) {
      pdf.rect(x + padX + cursor * unitW, barY, mod.width * unitW, barH, 'F');
    }
    cursor += mod.width;
  }

  // Crisp monospace selectable code label
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(7.2);
  pdf.setTextColor(30, 41, 59);
  pdf.text(`*${sanitizePdfText(cleanCode)}*`, x + boxW / 2, y + boxH - 1.9, {
    align: 'center',
  });
}

/**
 * Draws the Curved Wave Footer anchored at the exact bottom of the A4 page
 * using native PDF cubic Bezier curves + selectable white typography.
 */
function drawCurvedWaveFooter(
  pdf: jsPDF,
  report: PathologyReport,
  primary: RGB,
  secondary: RGB
) {
  const sx = PAGE_W / 794;
  const sy = FOOTER_H / 120;

  // 1. Secondary upper wave (blended softly with white)
  const softSecondary = mixWithWhite(secondary, 0.58);
  pdf.setFillColor(...softSecondary);
  pdf.moveTo(0, FOOTER_Y + 28 * sy);
  pdf.curveTo(
    210 * sx,
    FOOTER_Y - 10 * sy,
    490 * sx,
    FOOTER_Y + 65 * sy,
    PAGE_W,
    FOOTER_Y + 14 * sy
  );
  pdf.lineTo(PAGE_W, PAGE_H);
  pdf.lineTo(0, PAGE_H);
  pdf.close();
  pdf.fill();

  // 2. Primary foreground wave
  pdf.setFillColor(...primary);
  pdf.moveTo(0, FOOTER_Y + 36 * sy);
  pdf.curveTo(
    230 * sx,
    FOOTER_Y + 2 * sy,
    510 * sx,
    FOOTER_Y + 76 * sy,
    PAGE_W,
    FOOTER_Y + 26 * sy
  );
  pdf.lineTo(PAGE_W, PAGE_H);
  pdf.lineTo(0, PAGE_H);
  pdf.close();
  pdf.fill();

  // Left Contact Block (white selectable text)
  const textX = MARGIN_X;
  const labName = sanitizePdfText(report.header.labName);
  const phone = sanitizePdfText(report.header.phone);
  const website = sanitizePdfText(report.header.website);
  const address = sanitizePdfText(report.header.address);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.6);
  pdf.setTextColor(255, 255, 255);
  pdf.text(pdf.splitTextToSize(labName, 118)[0] || '', textX, FOOTER_Y + 14.2);

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(248, 250, 252);
  pdf.text(`Tel: ${phone}`, textX, FOOTER_Y + 19.0);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(236, 244, 252);
  pdf.text(`Web: ${website}`, textX, FOOTER_Y + 23.3);
  pdf.text(
    pdf.splitTextToSize(`Addr: ${address}`, 118)[0] || '',
    textX,
    FOOTER_Y + 27.5
  );

  // Right Disclaimer Badge + ISO-A4 Tag
  const badgeText = 'THIS IS NOT FOR MEDICAL PURPOSE';
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(7.2);
  const badgeW = pdf.getTextWidth(badgeText) + 6;
  const badgeH = 5.8;
  const badgeX = PAGE_W - MARGIN_X - badgeW;
  const badgeY = FOOTER_Y + 18.2;

  pdf.saveGraphicsState();
  try {
    pdf.setGState(new GState({ opacity: 0.18 }));
  } catch {
    // Fallback
  }
  pdf.setFillColor(255, 255, 255);
  pdf.roundedRect(badgeX, badgeY, badgeW, badgeH, 1, 1, 'F');
  pdf.restoreGraphicsState();

  pdf.setTextColor(255, 255, 255);
  pdf.text(badgeText, badgeX + badgeW / 2, badgeY + 4.0, { align: 'center' });

  pdf.setFont('courier', 'normal');
  pdf.setFontSize(7);
  pdf.setTextColor(226, 232, 240);
  pdf.text('ISO-A4 (210 x 297 mm)', PAGE_W - MARGIN_X, FOOTER_Y + 28.0, {
    align: 'right',
  });
}

/**
 * Generates a 100% TRUE NATIVE VECTOR & SELECTABLE-TEXT A4 PDF directly from the
 * PathologyReport data model (no page screenshots / no image-in-PDF rasterization).
 */
export async function generateNativeA4Pdf(
  report: PathologyReport
): Promise<{ pdf: jsPDF; blob: Blob; sizeKb: number }> {
  const primary = hexToRgb(report.header.accentColor || '#005493', [0, 84, 147]);
  const secondary = hexToRgb(
    report.header.secondaryAccentColor || '#94A3B8',
    [148, 163, 184]
  );

  const [clubImg, schoolImg] = await Promise.all([
    prepareLogoImage(report.header.leftClubLogoUrl),
    prepareLogoImage(report.header.rightSchoolLogoUrl),
  ]);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pdf.setProperties({
    title: sanitizePdfText(
      `${report.header.labName || 'Physical Health Report'} - ${
        report.patient.patientName || report.patient.reportNo || 'A4'
      }`
    ),
    subject: 'Physical Health & Wellness Assessment Report (ISO A4)',
    creator: 'PathoLab A4',
  });

  const rangeSummary = evaluateAllVitals(report.vitals);
  const tableStyle = report.header.tableStyle || 'bordered_boxes';
  const showStatusColumn = report.showStatusColumn !== false;
  const showRefColumn = report.showReferenceColumn !== false;

  // Dynamic column geometry adding up strictly to CONTENT_W (188 mm)
  const wSno = 12;
  const wVal = 40;
  const wUnit = 20;
  const wStatus = showStatusColumn ? 22 : 0;
  const wRef = showRefColumn ? 37 : 0;
  const wParam = CONTENT_W - wSno - wVal - wUnit - wStatus - wRef;

  const colX = {
    sno: MARGIN_X,
    param: MARGIN_X + wSno,
    val: MARGIN_X + wSno + wParam,
    unit: MARGIN_X + wSno + wParam + wVal,
    status: MARGIN_X + wSno + wParam + wVal + wUnit,
    ref: MARGIN_X + wSno + wParam + wVal + wUnit + wStatus,
  };

  const rowH =
    report.density === DensityMode.COMPACT
      ? 8.5
      : report.density === DensityMode.SPACIOUS
      ? 12.6
      : 10.4;

  const drawTableHeader = (yPos: number, isContinued = false): number => {
    // Section Banner
    const bannerH = 7.4;
    pdf.setFillColor(...primary);
    pdf.roundedRect(MARGIN_X, yPos, CONTENT_W, bannerH, 0.8, 0.8, 'F');
    pdf.rect(MARGIN_X, yPos + bannerH - 1.5, CONTENT_W, 1.5, 'F');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(255, 255, 255);
    const titleStr = sanitizePdfText(
      report.vitalsTitle || 'PHYSICAL VITALS & BODY COMPOSITION ASSESSMENT'
    ).toUpperCase();
    pdf.text(
      isContinued ? `${titleStr} (CONTINUED)` : titleStr,
      MARGIN_X + 3,
      yPos + 5.0
    );

    // Table Column Header Row
    const headY = yPos + bannerH;
    const headH = 6.8;
    pdf.setFillColor(241, 245, 249);
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.3);
    pdf.rect(MARGIN_X, headY, CONTENT_W, headH, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(51, 65, 85);

    const textY = headY + 4.6;
    pdf.text('S.NO', colX.sno + 2.5, textY);
    pdf.text('PHYSICAL PARAMETER', colX.param + 2, textY);
    pdf.text('OBSERVED VALUE', colX.val + wVal / 2, textY, { align: 'center' });
    pdf.text('UNIT', colX.unit + 1.8, textY);
    if (showStatusColumn) {
      pdf.text('STATUS', colX.status + wStatus / 2, textY, { align: 'center' });
    }
    if (showRefColumn) {
      pdf.text('REFERENCE LIMIT', colX.ref + wRef - 2.5, textY, {
        align: 'right',
      });
    }

    return headY + headH;
  };

  // --- PAGE 1 SETUP ---
  drawPageBackdrop(pdf, report, primary, secondary, clubImg);
  let cursorY = drawReportHeader(pdf, report, primary, secondary, clubImg, schoolImg);
  cursorY = drawPatientDetailsRow(pdf, report, cursorY);
  cursorY = drawTableHeader(cursorY, false);

  const maxTableYPerPage = FOOTER_Y - 8;

  // --- RENDER VERTICAL PARAMETER ROWS ---
  for (let idx = 0; idx < report.vitals.length; idx++) {
    const vital = report.vitals[idx];
    const ev = rangeSummary.evaluations[vital.id];
    const isHigh = ev?.status === 'HIGH';
    const isLow = ev?.status === 'LOW';
    const isNormal = ev?.status === 'NORMAL';
    const isFlagged = isHigh || isLow;

    // Add new A4 page if row would collide with footer
    if (cursorY + rowH > maxTableYPerPage) {
      drawCurvedWaveFooter(pdf, report, primary, secondary);
      pdf.addPage();
      drawPageBackdrop(pdf, report, primary, secondary, clubImg);
      cursorY = drawTableHeader(12, true);
    }

    // Row Background
    if (isFlagged) {
      pdf.setFillColor(255, 241, 242); // soft rose-50
      pdf.rect(MARGIN_X, cursorY, CONTENT_W, rowH, 'F');
    } else if (tableStyle === 'striped_clinical' && idx % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(MARGIN_X, cursorY, CONTENT_W, rowH, 'F');
    }

    // Outer Left/Right & Bottom Row Border
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.28);
    pdf.line(MARGIN_X, cursorY, MARGIN_X, cursorY + rowH);
    pdf.line(MARGIN_X + CONTENT_W, cursorY, MARGIN_X + CONTENT_W, cursorY + rowH);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.22);
    pdf.line(MARGIN_X, cursorY + rowH, MARGIN_X + CONTENT_W, cursorY + rowH);

    const midTextY = cursorY + rowH / 2 + 1.1;

    // 1. S.No
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(148, 163, 184);
    pdf.text(String(idx + 1).padStart(2, '0'), colX.sno + 2.5, midTextY);

    // 2. Parameter Name
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(15, 23, 42);
    const paramText = sanitizePdfText(vital.label);
    const paramLines = pdf.splitTextToSize(paramText, wParam - 4).slice(0, 2);
    if (paramLines.length === 1) {
      pdf.text(paramLines[0], colX.param + 2, midTextY);
    } else {
      pdf.text(paramLines, colX.param + 2, cursorY + rowH / 2 - 0.6);
    }

    // 3. Observed Value Box
    const boxMarginX = 2.2;
    const boxH = Math.min(rowH - 2.2, 6.8);
    const boxY = cursorY + (rowH - boxH) / 2;
    const boxX = colX.val + boxMarginX;
    const boxW = wVal - boxMarginX * 2;

    if (tableStyle === 'modern_cards') {
      pdf.setFillColor(isFlagged ? 255 : 248, isFlagged ? 241 : 250, isFlagged ? 242 : 252);
      pdf.setDrawColor(isFlagged ? 244 : 203, isFlagged ? 63 : 213, isFlagged ? 94 : 225);
      pdf.setLineWidth(0.32);
      pdf.roundedRect(boxX, boxY, boxW, boxH, 1.2, 1.2, 'FD');
    } else if (tableStyle === 'striped_clinical') {
      pdf.setFillColor(isFlagged ? 255 : 255, isFlagged ? 241 : 255, isFlagged ? 242 : 255);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.rect(boxX, boxY, boxW, boxH, 'FD');
      if (isFlagged) {
        pdf.setDrawColor(244, 63, 94);
        pdf.setLineWidth(0.55);
        pdf.line(boxX, boxY + boxH, boxX + boxW, boxY + boxH);
      }
    } else {
      // bordered_boxes (classic high-contrast write-in box)
      pdf.setFillColor(isFlagged ? 255 : 255, isFlagged ? 241 : 255, isFlagged ? 242 : 255);
      pdf.setDrawColor(isFlagged ? 225 : 148, isFlagged ? 29 : 163, isFlagged ? 72 : 184);
      pdf.setLineWidth(0.45);
      pdf.roundedRect(boxX, boxY, boxW, boxH, 0.5, 0.5, 'FD');
    }

    const valStr = sanitizePdfText(vital.value);
    if (valStr) {
      pdf.setFont('courier', 'bold');
      pdf.setFontSize(8.5);
      if (isFlagged) {
        pdf.setTextColor(159, 18, 57);
      } else {
        pdf.setTextColor(15, 23, 42);
      }
      pdf.text(
        pdf.splitTextToSize(valStr, boxW - 2)[0] || '',
        boxX + boxW / 2,
        boxY + boxH / 2 + 1.1,
        { align: 'center' }
      );
    }

    // 4. Unit
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(
      pdf.splitTextToSize(sanitizePdfText(vital.unit), wUnit - 2)[0] || '',
      colX.unit + 1.8,
      midTextY
    );

    // 5. Status (Crisp vector icon + native text)
    if (showStatusColumn) {
      const centerS = colX.status + wStatus / 2;
      pdf.setFont('courier', 'bold');
      pdf.setFontSize(7);
      if (isHigh) {
        pdf.setFillColor(190, 18, 60);
        pdf.setTextColor(190, 18, 60);
        const tx = centerS - 6.2;
        const ty = midTextY - 0.8;
        pdf.triangle(tx, ty - 1.3, tx - 1.1, ty + 0.7, tx + 1.1, ty + 0.7, 'F');
        pdf.text('HIGH', tx + 2.2, midTextY);
      } else if (isLow) {
        pdf.setFillColor(180, 83, 9);
        pdf.setTextColor(180, 83, 9);
        const tx = centerS - 5.4;
        const ty = midTextY - 0.8;
        pdf.triangle(tx - 1.1, ty - 1.1, tx + 1.1, ty - 1.1, tx, ty + 0.9, 'F');
        pdf.text('LOW', tx + 2.2, midTextY);
      } else if (isNormal) {
        pdf.setFillColor(4, 120, 87);
        pdf.setTextColor(4, 120, 87);
        const cxDot = centerS - 7.4;
        pdf.circle(cxDot, midTextY - 0.9, 0.85, 'F');
        pdf.text('NORMAL', cxDot + 2.0, midTextY);
      }
    }

    // 6. Reference Limit
    if (showRefColumn) {
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(71, 85, 105);
      const refStr = sanitizePdfText(vital.normalRange);
      pdf.text(
        pdf.splitTextToSize(refStr, wRef - 3.5)[0] || '',
        colX.ref + wRef - 2.5,
        midTextY,
        { align: 'right' }
      );
    }

    cursorY += rowH;
  }

  // Crisp bottom border closing table
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.32);
  pdf.line(MARGIN_X, cursorY, MARGIN_X + CONTENT_W, cursorY);

  // --- BOTTOM SECTION: EXTENDABLE REMARKS + DISCLAIMER + VECTOR BARCODE ---
  const showBarcode = report.showBarcode !== false;
  const barcodeW = 46;
  const barcodeGap = 4;
  const leftBlockW = showBarcode ? CONTENT_W - barcodeW - barcodeGap : CONTENT_W;

  const remarksText = sanitizePdfText(report.generalRemarks);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  const remarksLines = remarksText
    ? pdf.splitTextToSize(remarksText, leftBlockW - 6)
    : [];

  // Convert user's extendable remarksHeightPx into mm, and auto-grow if text needs more height
  const userRemarksMm = ((report.remarksHeightPx ?? 68) * PAGE_W) / 794;
  const textNeededMm = Math.max(12, remarksLines.length * 3.8 + 4);
  const remarksContentH = Math.max(userRemarksMm, textNeededMm);
  const remarksBoxH = 6.5 + remarksContentH;

  const disclaimerText = sanitizePdfText(
    report.nonMedicalDisclaimer ||
      'DISCLAIMER: THIS IS NOT FOR MEDICAL PURPOSE.'
  );
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.1);
  const disclaimerLines = pdf.splitTextToSize(disclaimerText, leftBlockW - 10);
  const disclaimerBoxH = Math.max(8.5, disclaimerLines.length * 3.4 + 3.8);

  const totalBottomBlockH = remarksBoxH + 2.5 + disclaimerBoxH;

  // Check if bottom block fits above footer on current page; otherwise add a clean page
  if (cursorY + 4 + totalBottomBlockH > FOOTER_Y - 2) {
    drawCurvedWaveFooter(pdf, report, primary, secondary);
    pdf.addPage();
    drawPageBackdrop(pdf, report, primary, secondary, clubImg);
    cursorY = 14;
  }

  // Anchor bottom block neatly above footer (matching flex justify-between A4 aesthetic)
  const anchoredY = Math.max(cursorY + 4, FOOTER_Y - totalBottomBlockH - 3.5);

  // 1. General Remarks Box
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(MARGIN_X, anchoredY, leftBlockW, remarksBoxH, 0.8, 0.8, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(30, 41, 59);
  pdf.text('General Remarks / Clinical Notes:', MARGIN_X + 3, anchoredY + 4.8);

  if (rangeSummary.evaluatedCount > 0) {
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(7);
    if (rangeSummary.allNormal) {
      pdf.setTextColor(4, 120, 87);
      pdf.text(
        'All Parameters Normal',
        MARGIN_X + leftBlockW - 3,
        anchoredY + 4.8,
        { align: 'right' }
      );
    } else {
      pdf.setTextColor(190, 18, 60);
      const count = rangeSummary.abnormalItems.length;
      pdf.text(
        `${count} Parameter${count > 1 ? 's' : ''} Outside Limit`,
        MARGIN_X + leftBlockW - 3,
        anchoredY + 4.8,
        { align: 'right' }
      );
    }
  }

  if (remarksLines.length > 0) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);
    pdf.setTextColor(30, 41, 59);
    pdf.text(remarksLines, MARGIN_X + 3, anchoredY + 9.6, {
      lineHeightFactor: 1.38,
    });
  }

  // 2. Mandatory Non-Medical Disclaimer Banner
  const disclaimerY = anchoredY + remarksBoxH + 2.5;
  pdf.setFillColor(255, 251, 235); // amber-50
  pdf.setDrawColor(252, 211, 77); // amber-300
  pdf.setLineWidth(0.32);
  pdf.roundedRect(
    MARGIN_X,
    disclaimerY,
    leftBlockW,
    disclaimerBoxH,
    0.8,
    0.8,
    'FD'
  );

  // Small crisp vector exclamation badge
  const iconCx = MARGIN_X + 4.2;
  const iconCy = disclaimerY + disclaimerBoxH / 2;
  pdf.setDrawColor(180, 83, 9);
  pdf.setLineWidth(0.35);
  pdf.circle(iconCx, iconCy, 1.8, 'S');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(6.5);
  pdf.setTextColor(180, 83, 9);
  pdf.text('!', iconCx, iconCy + 0.9, { align: 'center' });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.1);
  pdf.setTextColor(120, 53, 15);
  pdf.text(disclaimerLines, MARGIN_X + 7.8, disclaimerY + 4.4, {
    lineHeightFactor: 1.32,
  });

  // 3. Vector Auto-Generated Barcode (bottom-right, aligned with bottom of disclaimer)
  if (showBarcode) {
    const barcodeH = 18.5;
    const barcodeX = MARGIN_X + leftBlockW + barcodeGap;
    const barcodeY = disclaimerY + disclaimerBoxH - barcodeH;
    drawVectorBarcodeBox(pdf, report, barcodeX, barcodeY, barcodeW, barcodeH);
  }

  // 4. Curved Wave Footer on the final page
  drawCurvedWaveFooter(pdf, report, primary, secondary);

  const blob = pdf.output('blob');
  const sizeKb = Math.max(1, Math.round(blob.size / 1024));
  return { pdf, blob, sizeKb };
}
