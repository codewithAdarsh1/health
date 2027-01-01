/**
 * Pure browser-only HTML5 Canvas computer vision preprocessing pipeline
 * for prescription photos (zero external dependencies, fast, offline).
 *
 * Steps:
 *  1. Resize down if oversized (caps max dimension for crisp, fast OCR)
 *  2. Grayscale luminance conversion (BT.601 weights)
 *  3. Percentile auto-contrast stretch (2nd → 98th percentile so dim/shadowed photos pop)
 *  4. Mild 3×3 unsharp mask to crisp up printed/faint edges
 *  5. Optional Otsu global thresholding (binarization) for strong foreground separation
 */

export interface PreprocessOptions {
  /** Maximum width or height before OCR (default 1400px) */
  maxDimension?: number;
  /** Apply mild unsharp mask sharpening (default true) */
  sharpen?: boolean;
  /** Apply Otsu binarization (default false — best toggled on dim/shadowed photos) */
  binarize?: boolean;
}

export interface PreprocessStats {
  meanBrightness: number;
  contrastBoostPct: number;
  binarized: boolean;
  otsuThreshold: number | null;
}

export interface PreprocessResult {
  processedBlob: Blob;
  processedDataUrl: string;
  originalDataUrl: string;
  width: number;
  height: number;
  stats: PreprocessStats;
}

/**
 * Pure numeric helper: computes Otsu's optimal global threshold from a 256-bin histogram.
 * Exported so unit tests can verify thresholding math in Node without a Canvas!
 */
export function computeOtsuThreshold(histogram: ArrayLike<number>, totalPixels: number): number {
  if (totalPixels <= 0) return 128;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) {
    sumAll += i * (histogram[i] ?? 0);
  }

  let sumBg = 0;
  let weightBg = 0;
  let maxVariance = -1;
  let bestThreshold = 128;

  for (let t = 0; t < 256; t++) {
    const count = histogram[t] ?? 0;
    weightBg += count;
    if (weightBg === 0) continue;
    const weightFg = totalPixels - weightBg;
    if (weightFg === 0) break;

    sumBg += t * count;
    const meanBg = sumBg / weightBg;
    const meanFg = (sumAll - sumBg) / weightFg;
    const diff = meanBg - meanFg;
    const betweenVariance = weightBg * weightFg * diff * diff;
    if (betweenVariance > maxVariance) {
      maxVariance = betweenVariance;
      bestThreshold = t;
    }
  }
  return bestThreshold;
}

/**
 * Pure numeric helper: percentile-based contrast stretch lookup + stats.
 * Exported for deterministic Node unit testing!
 */
export function computeContrastStretchParams(
  gray: Uint8ClampedArray,
  lowPercentile = 0.02,
  highPercentile = 0.98,
): { low: number; high: number; meanBefore: number; contrastBoostPct: number; histogram: Uint32Array } {
  const histogram = new Uint32Array(256);
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const v = gray[i] ?? 0;
    histogram[v] = (histogram[v] ?? 0) + 1;
    sum += v;
  }
  const meanBefore = total > 0 ? Math.round(sum / total) : 0;

  const lowTarget = total > 0 ? Math.max(1, Math.floor(total * lowPercentile)) : 0;
  const highTarget = total > 0 ? Math.max(lowTarget, Math.ceil(total * highPercentile)) : 0;
  let acc = 0;
  let low = 0;
  let high = 255;

  for (let i = 0; i < 256; i++) {
    acc += histogram[i] ?? 0;
    if (acc >= lowTarget) {
      low = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += histogram[i] ?? 0;
    if (acc >= highTarget) {
      high = i;
      break;
    }
  }

  const span = Math.max(1, high - low);
  const contrastBoostPct = span >= 255 ? 0 : Math.min(400, Math.round(((255 - span) / span) * 100));
  return { low, high, meanBefore, contrastBoostPct, histogram };
}

/**
 * Pure numeric helper: Bradley–Roth local adaptive thresholding using an integral image.
 * Eliminates uneven lighting and diagonal phone shadows far better than global Otsu!
 */
function applyAdaptiveThreshold(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  sensitivity = 0.14,
): Uint8ClampedArray<ArrayBuffer> {
  const total = width * height;
  const integral = new Uint32Array((width + 1) * (height + 1));
  const stride = width + 1;

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const srcRow = y * width;
    const intRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += src[srcRow + x] ?? 0;
      integral[intRow + x + 1] = (integral[prevRow + x + 1] ?? 0) + rowSum;
    }
  }

  const radius = Math.max(2, Math.round(Math.min(width, height) / 18));
  const out = new Uint8ClampedArray(total);
  const factor = 1 - sensitivity;

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        (integral[(y1 + 1) * stride + (x1 + 1)] ?? 0) -
        (integral[y0 * stride + (x1 + 1)] ?? 0) -
        (integral[(y1 + 1) * stride + x0] ?? 0) +
        (integral[y0 * stride + x0] ?? 0);
      const mean = sum / count;
      const val = src[y * width + x] ?? 0;
      // Preserve very dark ink even inside thick uniform regions, keep bright paper clean white
      out[y * width + x] = val < mean * factor ? 0 : 255;
    }
  }
  return out;
}

/**
 * Pure numeric helper: applies grayscale + percentile contrast stretch + optional unsharp mask
 * + optional local adaptive binarization (with Otsu threshold reported in stats) onto an RGBA buffer.
 */
export function enhanceRgbaPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: { sharpen?: boolean; binarize?: boolean } = {},
): { output: Uint8ClampedArray; stats: PreprocessStats } {
  const total = width * height;
  const gray = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i++) {
    const r = rgba[i * 4] ?? 0;
    const g = rgba[i * 4 + 1] ?? 0;
    const b = rgba[i * 4 + 2] ?? 0;
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }

  const { low, high, meanBefore, contrastBoostPct } = computeContrastStretchParams(gray);
  const span = Math.max(1, high - low);
  const stretched = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i++) {
    const v = gray[i] ?? 0;
    const mapped = Math.round(((v - low) / span) * 255);
    stretched[i] = Math.max(0, Math.min(255, mapped));
  }

  // Optional mild 3×3 unsharp mask: center*1.65 - neighborAvg*0.65
  let working = stretched;
  if (options.sharpen !== false && width >= 3 && height >= 3) {
    const sharp = new Uint8ClampedArray(total);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
          sharp[idx] = stretched[idx] ?? 0;
          continue;
        }
        const center = stretched[idx] ?? 0;
        const avgNeighbors =
          ((stretched[idx - 1] ?? 0) +
            (stretched[idx + 1] ?? 0) +
            (stretched[idx - width] ?? 0) +
            (stretched[idx + width] ?? 0)) /
          4;
        const val = Math.round(center + 0.65 * (center - avgNeighbors));
        sharp[idx] = Math.max(0, Math.min(255, val));
      }
    }
    working = sharp;
  }

  // Compute global Otsu threshold for reference stats; apply local Bradley–Roth adaptive
  // binarization so diagonal shadows never turn solid black.
  let otsuThreshold: number | null = null;
  if (options.binarize) {
    const postHist = new Uint32Array(256);
    for (let i = 0; i < total; i++) {
      const v = working[i] ?? 0;
      postHist[v] = (postHist[v] ?? 0) + 1;
    }
    otsuThreshold = computeOtsuThreshold(postHist, total);
    working = applyAdaptiveThreshold(working, width, height, 0.14);
  }

  const output = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < total; i++) {
    const v = working[i] ?? 0;
    output[i * 4] = v;
    output[i * 4 + 1] = v;
    output[i * 4 + 2] = v;
    output[i * 4 + 3] = 255;
  }

  return {
    output,
    stats: {
      meanBrightness: meanBefore,
      contrastBoostPct,
      binarized: Boolean(options.binarize),
      otsuThreshold,
    },
  };
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

/**
 * Main browser entry point: preprocesses a prescription image file via HTML5 Canvas.
 */
export async function preprocessPrescriptionImage(
  file: File,
  options: PreprocessOptions = {},
): Promise<PreprocessResult> {
  const maxDim = options.maxDimension ?? 1400;
  const originalDataUrl = await readBlobAsDataUrl(file);
  const img = await loadHtmlImage(originalDataUrl);

  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.drawImage(img, 0, 0, width, height);
  const srcData = ctx.getImageData(0, 0, width, height);
  const { output, stats } = enhanceRgbaPixels(srcData.data, width, height, {
    sharpen: options.sharpen ?? true,
    binarize: options.binarize ?? false,
  });

  const outImageData = ctx.createImageData(width, height);
  outImageData.data.set(output);
  ctx.putImageData(outImageData, 0, 0);

  const processedDataUrl = canvas.toDataURL('image/png');
  const processedBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode processed PNG'));
    }, 'image/png');
  });

  return {
    processedBlob,
    processedDataUrl,
    originalDataUrl,
    width,
    height,
    stats,
  };
}
