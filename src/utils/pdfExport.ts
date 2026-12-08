import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

/**
 * Resolves any modern CSS Color 4 expression (oklch, oklab, lab, lch, color-mix, color)
 * into a standard sRGB rgb()/rgba() string via a 1x1 2D canvas.
 *
 * html2canvas v1.4.1 crashes whenever it parses Tailwind CSS v4's oklch()/color-mix() rules.
 * Rasterizing each color token onto a 1x1 canvas guarantees exact browser-matched sRGB output
 * across Chrome, Edge, Safari, Firefox, and mobile browsers.
 */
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
    // Check if the browser accepts the expression as a valid fillStyle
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

/**
 * Replaces every oklch(), oklab(), lch(), lab(), color-mix(), and color() call
 * (including nested parentheses) in a CSS string with browser-resolved rgb()/rgba().
 */
function sanitizeCssTextForHtml2Canvas(
  cssText: string,
  rootComputedStyle: CSSStyleDeclaration | null
): string {
  if (!cssText) return cssText;
  if (!/(oklch|oklab|color-mix|\blch\(|\blab\(|\bcolor\()/i.test(cssText)) {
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

    // Walk balanced parentheses to capture the full expression (including nested color functions)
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

    // Resolve any var(--foo) references inside the expression using :root computed values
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

    // If unresolved var() or currentcolor still remains inside color-mix, fall back safely
    let replacement: string;
    if (/var\(|currentcolor/i.test(resolvedExpr)) {
      replacement = 'rgba(15, 23, 42, 0.14)';
    } else {
      replacement = resolveCssColorToRgba(resolvedExpr, 'rgb(30, 41, 59)');
    }

    out += cssText.slice(cursor, fnStart) + replacement;
    cursor = fnEnd;
    UNSUPPORTED_COLOR_FN_RE.lastIndex = fnEnd;
  }

  out += cssText.slice(cursor);
  return out;
}

/**
 * Collects all same-origin CSS rules from the live document and sanitizes them once per export
 * so multi-page PDF exports don't re-parse Tailwind stylesheets 11 times.
 */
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
      // Cross-origin stylesheets (e.g. Google Fonts) cannot be read via cssRules and don't contain oklch()
    }
  }

  return chunks.join('\n');
}

/**
 * Sanitizes the html2canvas cloned document:
 * 1. Replaces all same-origin <style> and <link rel="stylesheet"> tags with pre-sanitized sRGB CSS.
 * 2. Neutralizes any inline oklch()/color-mix() styles on elements inside the cloned document.
 * 3. Resets any preview CSS transform/scaling on ancestor wrappers ONLY in the clone (zero live DOM mutation, zero ResizeObserver loops).
 */
function prepareClonedDocument(
  clonedDoc: Document,
  sanitizedCssBundle: string,
  clonedTarget: HTMLElement
): void {
  const rootStyle =
    typeof window !== 'undefined' ? window.getComputedStyle(document.documentElement) : null;

  // Remove existing inline <style> tags and same-origin <link rel="stylesheet"> tags in the clone
  clonedDoc.querySelectorAll('style').forEach((el) => el.remove());
  clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
    const href = link.getAttribute('href') || '';
    const isExternalFont = /^https?:\/\/fonts\.googleapis\.com/i.test(href);
    if (!isExternalFont) {
      link.remove();
    }
  });

  // Inject our single pre-sanitized sRGB stylesheet bundle + clean PDF overrides
  const styleEl = clonedDoc.createElement('style');
  styleEl.textContent = `
    ${sanitizedCssBundle}
    .print-paper-sheet {
      transform: none !important;
      transition: none !important;
    }
    .a4-sheet {
      box-shadow: none !important;
      outline: none !important;
      --tw-ring-shadow: 0 0 #0000 !important;
      --tw-shadow: 0 0 #0000 !important;
    }
  `;
  clonedDoc.head.appendChild(styleEl);

  // Neutralize any inline style attributes containing unsupported color functions
  clonedDoc.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    const rawStyle = el.getAttribute('style');
    if (rawStyle && /(oklch|oklab|color-mix|\blch\(|\blab\(|\bcolor\()/i.test(rawStyle)) {
      el.setAttribute('style', sanitizeCssTextForHtml2Canvas(rawStyle, rootStyle));
    }
  });

  // Remove any preview CSS transform on ancestors of the target strictly inside the clone
  let parent: HTMLElement | null = clonedTarget;
  while (parent && parent !== clonedDoc.body) {
    if (parent.style.transform && parent.style.transform !== 'none') {
      parent.style.transform = 'none';
    }
    if (parent.style.boxShadow) {
      parent.style.boxShadow = 'none';
    }
    parent = parent.parentElement;
  }
}

const yieldToUiThread = (ms = 24) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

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
  const { sheets, filename, scale = 1.5, jpegQuality = 0.92, onProgress } = options;
  if (!sheets || sheets.length === 0) {
    throw new Error('No printable pages found.');
  }

  const sanitizedCssBundle = buildSanitizedStylesheetBundle();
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
    // Yield to browser paint/event loop before each sheet so the tab never freezes
    await yieldToUiThread(24);

    const sheetWidth = Math.max(sheet.offsetWidth || 794, 794);
    const sheetHeight = Math.max(sheet.offsetHeight || 1123, 100);

    const canvas = await html2canvas(sheet, {
      scale,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: Math.max(1024, sheetWidth + 40),
      width: sheetWidth,
      height: sheetHeight,
      onclone: (clonedDoc, clonedEl) => {
        prepareClonedDocument(clonedDoc, sanitizedCssBundle, clonedEl);
      },
    });

    if (idx > 0) {
      pdf.addPage('a4', 'portrait');
    }

    const imgData = canvas.toDataURL('image/jpeg', jpegQuality);
    const renderedRatio = canvas.height / canvas.width;
    let drawW = pageWidthMm;
    let drawH = drawW * renderedRatio;

    // Fit cleanly on a single A4 page if slightly taller than 297mm
    if (drawH > pageHeightMm) {
      const shrink = pageHeightMm / drawH;
      drawH = pageHeightMm;
      drawW = pageWidthMm * shrink;
    }
    const offsetX = (pageWidthMm - drawW) / 2;

    pdf.addImage(imgData, 'JPEG', offsetX, 0, drawW, drawH, undefined, 'FAST');

    // Immediately release canvas memory
    canvas.width = 0;
    canvas.height = 0;
  }

  await yieldToUiThread(16);
  pdf.save(filename);
}

/**
 * Exports a continuous flow element (e.g. Quotation or Landscape Timeline) to a paginated A4 PDF
 * with Tailwind v4 oklch/color-mix sanitization and zero live-DOM mutation.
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
    scale = 1.5,
    jpegQuality = 0.94,
    onProgress,
  } = options;

  if (onProgress) onProgress('Preparing document styles...');
  await yieldToUiThread(24);

  const sanitizedCssBundle = buildSanitizedStylesheetBundle();
  const targetWidth = Math.max(element.offsetWidth || 794, 794);
  const targetHeight = Math.max(element.scrollHeight || element.offsetHeight || 1123, 200);

  // Cap scale automatically on very long quotations so canvas stays well inside browser pixel limits
  const maxSafeCanvasHeight = 14000;
  const effectiveScale =
    targetHeight * scale > maxSafeCanvasHeight
      ? Math.max(1, maxSafeCanvasHeight / targetHeight)
      : scale;

  if (onProgress) onProgress('Rendering high-resolution pages...');
  await yieldToUiThread(24);

  const fullCanvas = await html2canvas(element, {
    scale: effectiveScale,
    useCORS: true,
    allowTaint: false,
    backgroundColor: '#ffffff',
    logging: false,
    windowWidth: Math.max(1024, targetWidth + 40),
    width: targetWidth,
    height: targetHeight,
    onclone: (clonedDoc, clonedEl) => {
      prepareClonedDocument(clonedDoc, sanitizedCssBundle, clonedEl);
    },
  });

  const pdf = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation,
    compress: true,
  });

  const pageWidthMm = orientation === 'landscape' ? 297 : 210;
  const pageHeightMm = orientation === 'landscape' ? 210 : 297;
  const printableW = pageWidthMm - marginMm * 2;
  const printableH = pageHeightMm - marginMm * 2;

  const pxPerMm = fullCanvas.width / printableW;
  const sliceHeightPx = Math.max(1, Math.floor(printableH * pxPerMm));
  const totalPages = Math.max(1, Math.ceil(fullCanvas.height / sliceHeightPx));

  const sliceCanvas = document.createElement('canvas');
  const sliceCtx = sliceCanvas.getContext('2d');
  if (!sliceCtx) {
    fullCanvas.width = 0;
    fullCanvas.height = 0;
    throw new Error('Could not create canvas context for PDF pagination.');
  }

  for (let page = 0; page < totalPages; page++) {
    if (onProgress && totalPages > 1) {
      onProgress(`Packaging page ${page + 1} of ${totalPages}...`);
    }
    await yieldToUiThread(16);

    const srcY = page * sliceHeightPx;
    const srcH = Math.min(sliceHeightPx, fullCanvas.height - srcY);
    if (srcH <= 0) break;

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

    if (page > 0) {
      pdf.addPage('a4', orientation);
    }

    const sliceHeightMm = srcH / pxPerMm;
    const imgData = sliceCanvas.toDataURL('image/jpeg', jpegQuality);
    pdf.addImage(imgData, 'JPEG', marginMm, marginMm, printableW, sliceHeightMm, undefined, 'FAST');
  }

  // Release canvas memory
  sliceCanvas.width = 0;
  sliceCanvas.height = 0;
  fullCanvas.width = 0;
  fullCanvas.height = 0;

  await yieldToUiThread(16);
  pdf.save(filename);
}
