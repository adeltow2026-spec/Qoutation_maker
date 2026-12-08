import { toCanvas } from 'html-to-image';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

/**
 * Browser-native high-DPI PDF export utility using html-to-image (SVG foreignObject -> Canvas -> jsPDF).
 *
 * Why browser-native rendering instead of html2canvas-first:
 * - Uses the browser's own CSS, font, flex/grid, and Tailwind CSS v4 (oklch/color-mix) layout engine.
 * - Eliminates html2canvas v1.4.1 text-baseline shifts, floating bullets, misplaced underlines,
 *   badge/pill overlaps, and dropped object-contain scope photos.
 * - Retains an oklch-sanitized html2canvas fallback only if SVG foreignObject rasterization fails.
 */

const yieldToUiThread = (ms = 24) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Waits for web fonts and every <img> inside root to finish loading & decoding
 * so no company logo or uploaded scope/site photo ever renders blank.
 */
async function waitForImagesAndFonts(root: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([document.fonts.ready.catch(() => {}), yieldToUiThread(1200)]);
  }

  const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img'));
  if (imgs.length === 0) return;

  await Promise.all(
    imgs.map(async (img) => {
      if (!img.complete) {
        await Promise.race([
          new Promise<void>((resolve) => {
            const done = () => {
              img.removeEventListener('load', done);
              img.removeEventListener('error', done);
              resolve();
            };
            img.addEventListener('load', done);
            img.addEventListener('error', done);
          }),
          yieldToUiThread(4000),
        ]);
      }
      if (typeof img.decode === 'function' && img.naturalWidth > 0) {
        await Promise.race([img.decode().catch(() => {}), yieldToUiThread(1500)]);
      }
    })
  );
}

/**
 * Checks whether a rendered canvas actually contains visible non-white pixels.
 */
function hasNonBlankPixels(canvas: HTMLCanvasElement): boolean {
  if (canvas.width <= 0 || canvas.height <= 0) return false;
  try {
    const probe = document.createElement('canvas');
    probe.width = 24;
    probe.height = 24;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 24, 24);
    ctx.drawImage(canvas, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

// =========================================================================
// Fallback html2canvas color sanitizer (used ONLY if browser-native SVG render fails)
// =========================================================================
const colorResolveCache = new Map<string, string>();
let colorProbeCanvas: HTMLCanvasElement | null = null;
let colorProbeCtx: CanvasRenderingContext2D | null = null;

function getColorProbeContext(): CanvasRenderingContext2D | null {
  if (colorProbeCtx) return colorProbeCtx;
  if (typeof document === 'undefined') return null;
  colorProbeCanvas = document.createElement('canvas');
  colorProbeCanvas.width = 1;
  colorProbeCanvas.height = 1;
  colorProbeCtx = colorProbeCanvas.getContext('2d', { willReadFrequently: true });
  return colorProbeCtx;
}

function resolveCssColorToRgba(expr: string, fallback = 'rgb(30, 41, 59)'): string {
  const key = expr.trim();
  const cached = colorResolveCache.get(key);
  if (cached) return cached;

  const ctx = getColorProbeContext();
  if (!ctx) return fallback;

  try {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'rgba(0, 0, 0, 0)';
    ctx.fillStyle = '#010203';
    const sentinel = ctx.fillStyle;
    ctx.fillStyle = key;
    if (ctx.fillStyle === sentinel && key !== '#010203') {
      colorResolveCache.set(key, fallback);
      return fallback;
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    const r = data[0];
    const g = data[1];
    const b = data[2];
    const a = data[3];
    const result =
      a >= 255
        ? `rgb(${r}, ${g}, ${b})`
        : a <= 0
          ? 'rgba(0, 0, 0, 0)'
          : `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
    colorResolveCache.set(key, result);
    return result;
  } catch {
    colorResolveCache.set(key, fallback);
    return fallback;
  }
}

const UNSUPPORTED_COLOR_FN_RE = /(^|[^a-zA-Z0-9_-])(oklch|oklab|color-mix|lch|lab|color)\s*\(/gi;

function sanitizeCssTextForHtml2Canvas(
  cssText: string,
  rootComputedStyle: CSSStyleDeclaration | null
): string {
  if (!cssText || !/(oklch|oklab|color-mix|\blch\(|\blab\(|\bcolor\()/i.test(cssText)) {
    return cssText;
  }

  let out = '';
  let cursor = 0;
  UNSUPPORTED_COLOR_FN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = UNSUPPORTED_COLOR_FN_RE.exec(cssText)) !== null) {
    const prefixLen = match[1].length;
    const fnStart = match.index + prefixLen;
    const openParenIdx = cssText.indexOf('(', fnStart);
    if (openParenIdx === -1) break;

    let depth = 1;
    let i = openParenIdx + 1;
    while (i < cssText.length && depth > 0) {
      const ch = cssText[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    const fnEnd = i;
    const rawExpr = cssText.slice(fnStart, fnEnd);

    let resolvedExpr = rawExpr;
    if (resolvedExpr.includes('var(') && rootComputedStyle) {
      resolvedExpr = resolvedExpr.replace(
        /var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/g,
        (_m, varName: string, varFallback?: string) => {
          const val = rootComputedStyle.getPropertyValue(varName).trim();
          return val || (varFallback ? varFallback.trim() : '');
        }
      );
    }

    const replacement = /var\(|currentcolor/i.test(resolvedExpr)
      ? 'rgba(15, 23, 42, 0.14)'
      : resolveCssColorToRgba(resolvedExpr, 'rgb(30, 41, 59)');

    out += cssText.slice(cursor, fnStart) + replacement;
    cursor = fnEnd;
    UNSUPPORTED_COLOR_FN_RE.lastIndex = fnEnd;
  }

  out += cssText.slice(cursor);
  return out;
}

function buildSanitizedStylesheetBundle(): string {
  const rootStyle =
    typeof window !== 'undefined' ? window.getComputedStyle(document.documentElement) : null;
  const chunks: string[] = [];

  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      let rawCss = '';
      for (let i = 0; i < rules.length; i++) {
        rawCss += rules[i].cssText + '\n';
      }
      chunks.push(sanitizeCssTextForHtml2Canvas(rawCss, rootStyle));
    } catch {
      // Skip cross-origin font stylesheets
    }
  }

  return chunks.join('\n');
}

async function renderFallbackHtml2Canvas(
  element: HTMLElement,
  width: number,
  height: number,
  scale: number
): Promise<HTMLCanvasElement> {
  const sanitizedCssBundle = buildSanitizedStylesheetBundle();
  const rootStyle =
    typeof window !== 'undefined' ? window.getComputedStyle(document.documentElement) : null;

  return html2canvas(element, {
    scale,
    useCORS: true,
    allowTaint: false,
    backgroundColor: '#ffffff',
    logging: false,
    windowWidth: Math.max(1024, width + 40),
    width,
    height,
    onclone: (clonedDoc, clonedEl) => {
      clonedDoc.querySelectorAll('style').forEach((el) => el.remove());
      clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
        const href = link.getAttribute('href') || '';
        if (!/^https?:\/\/fonts\.googleapis\.com/i.test(href)) {
          link.remove();
        }
      });

      const styleEl = clonedDoc.createElement('style');
      styleEl.textContent = `
        ${sanitizedCssBundle}
        .print-paper-sheet { transform: none !important; transition: none !important; }
        .a4-sheet { box-shadow: none !important; outline: none !important; }
      `;
      clonedDoc.head.appendChild(styleEl);

      clonedDoc.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
        const rawStyle = el.getAttribute('style');
        if (rawStyle && /(oklch|oklab|color-mix|\blch\(|\blab\(|\bcolor\()/i.test(rawStyle)) {
          el.setAttribute('style', sanitizeCssTextForHtml2Canvas(rawStyle, rootStyle));
        }
      });

      let parent: HTMLElement | null = clonedEl;
      while (parent && parent !== clonedDoc.body) {
        if (parent.style.transform && parent.style.transform !== 'none') {
          parent.style.transform = 'none';
        }
        if (parent.style.boxShadow) {
          parent.style.boxShadow = 'none';
        }
        parent = parent.parentElement;
      }
    },
  });
}

/**
 * Renders an HTMLElement to a crisp high-DPI canvas using the browser's real rendering engine
 * (html-to-image), falling back to sanitized html2canvas only if needed.
 */
async function renderElementToCanvas(
  element: HTMLElement,
  width: number,
  height: number,
  pixelRatio: number
): Promise<HTMLCanvasElement> {
  await waitForImagesAndFonts(element);

  try {
    const canvas = await toCanvas(element, {
      width,
      height,
      pixelRatio,
      backgroundColor: '#ffffff',
      cacheBust: false,
      skipFonts: true,
      style: {
        transform: 'none',
        transformOrigin: 'top left',
        margin: '0',
        boxShadow: 'none',
        outline: 'none',
      },
    });
    if (hasNonBlankPixels(canvas)) {
      return canvas;
    }
    canvas.width = 0;
    canvas.height = 0;
  } catch (nativeErr) {
    console.warn('[DocuSuit PDF] Native browser rasterizer fell back to html2canvas:', nativeErr);
  }

  return renderFallbackHtml2Canvas(element, width, height, pixelRatio);
}

/**
 * Measures atomic DOM blocks inside a continuous flow element (in unscaled CSS pixels relative
 * to the element's top edge) so pagination breaks strictly between cards/rows/paragraphs and
 * NEVER slices through a line of text or an image.
 */
interface BlockRange {
  top: number;
  bottom: number;
  height: number;
}

function collectSmartBreakBlocks(
  root: HTMLElement,
  targetWidth: number
): { majorBlocks: BlockRange[]; lineBlocks: BlockRange[] } {
  const rootRect = root.getBoundingClientRect();
  const domScale = rootRect.width > 0 && targetWidth > 0 ? rootRect.width / targetWidth : 1;

  const toRange = (el: HTMLElement): BlockRange | null => {
    const r = el.getBoundingClientRect();
    if (r.height <= 0 || r.width <= 0) return null;
    const top = (r.top - rootRect.top) / domScale;
    const bottom = (r.bottom - rootRect.top) / domScale;
    const height = bottom - top;
    if (!Number.isFinite(top) || !Number.isFinite(bottom) || height <= 0) return null;
    return { top, bottom, height };
  };

  const majorSet = new Set<HTMLElement>();
  root.querySelectorAll<HTMLElement>('.print-avoid-break, tbody > tr').forEach((el) => {
    majorSet.add(el);
  });

  const majorBlocks: BlockRange[] = [];
  majorSet.forEach((el) => {
    const range = toRange(el);
    if (range && range.height >= 12) {
      majorBlocks.push(range);
    }
  });
  majorBlocks.sort((a, b) => a.top - b.top);

  const lineBlocks: BlockRange[] = [];
  root.querySelectorAll<HTMLElement>('p, li, img').forEach((el) => {
    const range = toRange(el);
    if (range && range.height >= 6) {
      lineBlocks.push(range);
    }
  });
  lineBlocks.sort((a, b) => a.top - b.top);

  return { majorBlocks, lineBlocks };
}

function computeSmartPageSlices(
  totalHeightCssPx: number,
  pageCapacityCssPx: number,
  majorBlocks: BlockRange[],
  lineBlocks: BlockRange[]
): Array<{ startY: number; endY: number }> {
  const slices: Array<{ startY: number; endY: number }> = [];
  const minSlicePx = Math.max(80, pageCapacityCssPx * 0.32);
  let cursorY = 0;

  while (cursorY < totalHeightCssPx - 2) {
    const idealEndY = Math.min(totalHeightCssPx, cursorY + pageCapacityCssPx);
    if (idealEndY >= totalHeightCssPx - 4) {
      slices.push({ startY: cursorY, endY: totalHeightCssPx });
      break;
    }

    let cutY = idealEndY;

    // 1. Keep whole atomic blocks (.print-avoid-break, table rows) intact whenever they fit on a single page
    for (let pass = 0; pass < 3; pass++) {
      let adjusted = false;
      for (const block of majorBlocks) {
        if (
          block.top < cutY &&
          block.bottom > cutY &&
          block.height <= pageCapacityCssPx * 0.88 &&
          block.top >= cursorY + minSlicePx
        ) {
          cutY = Math.max(cursorY + minSlicePx, Math.floor(block.top) - 6);
          adjusted = true;
          break;
        }
      }
      if (!adjusted) break;
    }

    // 2. Never slice through an individual paragraph, bullet item, or image
    for (const line of lineBlocks) {
      if (
        line.top < cutY &&
        line.bottom > cutY &&
        line.height <= pageCapacityCssPx * 0.85 &&
        line.top >= cursorY + 40
      ) {
        cutY = Math.max(cursorY + 40, Math.floor(line.top) - 3);
        break;
      }
    }

    if (cutY <= cursorY + 20) {
      cutY = idealEndY;
    }

    slices.push({ startY: cursorY, endY: cutY });
    cursorY = cutY;

    // Hard safety cap against malformed DOM loops
    if (slices.length >= 60) break;
  }

  return slices;
}

/**
 * Exports an array of discrete A4 sheet elements (.a4-sheet) ONE PAGE AT A TIME into a crisp A4 PDF.
 * Yields to the browser UI thread between every page so multi-page contracts (10+ pages) NEVER freeze.
 */
export async function exportA4SheetsToPdf(options: {
  sheets: HTMLElement[];
  filename: string;
  scale?: number;
  jpegQuality?: number;
  onProgress?: (currentPage: number, totalPages: number) => void;
}): Promise<void> {
  const { sheets, filename, scale = 2, jpegQuality = 0.94, onProgress } = options;
  if (!sheets || sheets.length === 0) {
    throw new Error('No printable pages found.');
  }

  const pdf = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation: 'portrait',
    compress: true,
  });

  const pageWidthMm = 210;
  const pageHeightMm = 297;

  for (let idx = 0; idx < sheets.length; idx++) {
    const sheet = sheets[idx];
    if (onProgress) {
      onProgress(idx + 1, sheets.length);
    }
    await yieldToUiThread(24);

    const sheetWidth = Math.max(sheet.offsetWidth || 794, 794);
    const sheetHeight = Math.max(sheet.scrollHeight || sheet.offsetHeight || 1123, 100);

    const canvas = await renderElementToCanvas(sheet, sheetWidth, sheetHeight, scale);

    if (idx > 0) {
      pdf.addPage('a4', 'portrait');
    }

    const imgData = canvas.toDataURL('image/jpeg', jpegQuality);
    const renderedRatio = canvas.height / canvas.width;
    let drawW = pageWidthMm;
    let drawH = drawW * renderedRatio;

    if (drawH > pageHeightMm) {
      const shrink = pageHeightMm / drawH;
      drawH = pageHeightMm;
      drawW = pageWidthMm * shrink;
    }
    const offsetX = (pageWidthMm - drawW) / 2;

    pdf.addImage(imgData, 'JPEG', offsetX, 0, drawW, drawH, undefined, 'FAST');

    canvas.width = 0;
    canvas.height = 0;
  }

  await yieldToUiThread(16);
  pdf.save(filename);
}

/**
 * Exports a continuous flow element (e.g. Quotation or Landscape Timeline) to a cleanly paginated A4 PDF
 * using browser-native rendering and DOM-aware page breaks that never slice through text or photos.
 */
export async function exportFlowElementToPdf(options: {
  element: HTMLElement;
  filename: string;
  orientation?: 'portrait' | 'landscape';
  marginMm?: number;
  scale?: number;
  jpegQuality?: number;
  onProgress?: (message: string) => void;
}): Promise<void> {
  const {
    element,
    filename,
    orientation = 'portrait',
    marginMm = 8,
    scale = 2,
    jpegQuality = 0.94,
    onProgress,
  } = options;

  if (onProgress) onProgress('Preparing document layout & photos...');
  await yieldToUiThread(24);

  const targetWidth = Math.max(element.offsetWidth || 794, 794);
  const targetHeight = Math.max(element.scrollHeight || element.offsetHeight || 1123, 200);

  // Measure clean block boundaries BEFORE rasterizing so page breaks never slice text or images
  const { majorBlocks, lineBlocks } = collectSmartBreakBlocks(element, targetWidth);

  const pageWidthMm = orientation === 'landscape' ? 297 : 210;
  const pageHeightMm = orientation === 'landscape' ? 210 : 297;
  const printableW = pageWidthMm - marginMm * 2;
  const printableH = pageHeightMm - marginMm * 2;
  const pageCapacityCssPx = (printableH / printableW) * targetWidth;

  const slices = computeSmartPageSlices(
    targetHeight,
    pageCapacityCssPx,
    majorBlocks,
    lineBlocks
  );

  // Cap scale automatically on very tall quotations so canvas stays well inside browser pixel limits
  const maxSafeCanvasHeight = 14000;
  const effectiveScale =
    targetHeight * scale > maxSafeCanvasHeight
      ? Math.max(1.25, maxSafeCanvasHeight / targetHeight)
      : scale;

  if (onProgress) onProgress('Rendering high-resolution pages...');
  await yieldToUiThread(24);

  const fullCanvas = await renderElementToCanvas(
    element,
    targetWidth,
    targetHeight,
    effectiveScale
  );

  const pdf = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation,
    compress: true,
  });

  const canvasScaleX = fullCanvas.width / targetWidth;
  const canvasScaleY = fullCanvas.height / targetHeight;
  const pxPerMm = fullCanvas.width / printableW;

  const sliceCanvas = document.createElement('canvas');
  const sliceCtx = sliceCanvas.getContext('2d');
  if (!sliceCtx) {
    fullCanvas.width = 0;
    fullCanvas.height = 0;
    throw new Error('Could not create canvas context for PDF pagination.');
  }

  for (let pageIdx = 0; pageIdx < slices.length; pageIdx++) {
    if (onProgress && slices.length > 1) {
      onProgress(`Packaging page ${pageIdx + 1} of ${slices.length}...`);
    }
    await yieldToUiThread(16);

    const { startY, endY } = slices[pageIdx];
    const srcY = Math.max(0, Math.round(startY * canvasScaleY));
    const srcBottom = Math.min(fullCanvas.height, Math.round(endY * canvasScaleY));
    const srcH = srcBottom - srcY;
    if (srcH <= 0) continue;

    sliceCanvas.width = fullCanvas.width;
    sliceCanvas.height = srcH;
    sliceCtx.fillStyle = '#ffffff';
    sliceCtx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
    sliceCtx.drawImage(
      fullCanvas,
      0,
      srcY,
      fullCanvas.width,
      srcH,
      0,
      0,
      sliceCanvas.width,
      srcH
    );

    if (pageIdx > 0) {
      pdf.addPage('a4', orientation);
    }

    const sliceHeightMm = Math.min(printableH, srcH / pxPerMm);
    const sliceWidthMm = (sliceCanvas.width / canvasScaleX / targetWidth) * printableW;
    const imgData = sliceCanvas.toDataURL('image/jpeg', jpegQuality);
    pdf.addImage(
      imgData,
      'JPEG',
      marginMm,
      marginMm,
      sliceWidthMm,
      sliceHeightMm,
      undefined,
      'FAST'
    );
  }

  sliceCanvas.width = 0;
  sliceCanvas.height = 0;
  fullCanvas.width = 0;
  fullCanvas.height = 0;

  await yieldToUiThread(16);
  pdf.save(filename);
}
