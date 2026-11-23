export const MAX_PHOTO_LONG_EDGE = 1024;
export const PHOTO_JPEG_QUALITY = 0.85;
export const MAX_TRANSCRIPT_NOTES = 6;
export const PHOTO_READ_TIMEOUT_MS = 45_000;

export interface ScaledDimensions {
  width: number;
  height: number;
  scaled: boolean;
}

export interface TranscriptNote {
  text: string;
  hasUnclear: boolean;
}

export interface PreparedPhoto {
  base64: string;
  mimeType: "image/jpeg";
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
}

/**
 * Computes target dimensions constrained so the longer edge is at most `maxLongEdge`.
 * Never upscales images that are already within the limit.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxLongEdge: number = MAX_PHOTO_LONG_EDGE,
): ScaledDimensions {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(maxLongEdge) ||
    width <= 0 ||
    height <= 0 ||
    maxLongEdge <= 0
  ) {
    throw new Error("Invalid image dimensions");
  }

  const roundedLimit = Math.max(1, Math.round(maxLongEdge));
  const longEdge = Math.max(width, height);
  if (longEdge <= roundedLimit) {
    return {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      scaled: false,
    };
  }

  if (width >= height) {
    return {
      width: roundedLimit,
      height: Math.max(1, Math.round((height * roundedLimit) / width)),
      scaled: true,
    };
  }

  return {
    width: Math.max(1, Math.round((width * roundedLimit) / height)),
    height: roundedLimit,
    scaled: true,
  };
}

/** True when a transcribed note contains an `[unclear]` marker. */
export function hasUnclearMarker(text: string): boolean {
  return /\[unclear\]/i.test(text);
}

const NO_NOTES_RE = /^no\s+notes\.?$/i;

/**
 * Splits a streamed plain-text transcript on standalone `---` separator lines,
 * drops empties and `NO NOTES`, caps at `maxNotes` (6), and flags `[unclear]` items.
 */
export function splitTranscript(
  raw: string,
  maxNotes: number = MAX_TRANSCRIPT_NOTES,
): TranscriptNote[] {
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  if (!normalized || NO_NOTES_RE.test(normalized)) {
    return [];
  }

  const blocks = normalized.split(/^\s*---+\s*$/m);
  const notes: TranscriptNote[] = [];

  for (const rawBlock of blocks) {
    const trimmed = rawBlock.trim();
    if (!trimmed || NO_NOTES_RE.test(trimmed)) {
      continue;
    }
    notes.push({
      text: trimmed,
      hasUnclear: hasUnclearMarker(trimmed),
    });
    if (notes.length >= maxNotes) {
      break;
    }
  }

  return notes;
}

function loadImageFallback(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const tempUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(tempUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      reject(new Error("Could not decode image"));
    };
    img.src = tempUrl;
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not encode photo"));
        return;
      }
      const commaIdx = result.indexOf(",");
      if (commaIdx === -1) {
        reject(new Error("Could not encode photo"));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => {
      reject(new Error("Could not encode photo"));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Downscales an image in a canvas to at most 1024 px on the long edge and re-encodes
 * as JPEG (~0.85 quality), stripping EXIF metadata and returning an in-memory preview URL.
 */
export async function preparePhotoForReading(file: Blob): Promise<PreparedPhoto> {
  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      bitmap = null;
    }
  }

  if (!bitmap) {
    fallbackImg = await loadImageFallback(file);
  }

  try {
    const srcWidth = bitmap ? bitmap.width : (fallbackImg?.naturalWidth ?? 0);
    const srcHeight = bitmap ? bitmap.height : (fallbackImg?.naturalHeight ?? 0);
    const { width, height } = computeScaledDimensions(srcWidth, srcHeight, MAX_PHOTO_LONG_EDGE);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not prepare canvas for photo");
    }

    // Fill white first so PNGs with transparency do not turn black when encoded as JPEG.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, width, height);
    } else if (fallbackImg) {
      ctx.drawImage(fallbackImg, 0, 0, width, height);
    }

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error("Could not encode photo as JPEG"));
          }
        },
        "image/jpeg",
        PHOTO_JPEG_QUALITY,
      );
    });

    canvas.width = 0;
    canvas.height = 0;

    const base64 = await blobToBase64(jpegBlob);
    const previewUrl = URL.createObjectURL(jpegBlob);

    return {
      base64,
      mimeType: "image/jpeg",
      previewUrl,
      width,
      height,
      byteLength: jpegBlob.size,
    };
  } finally {
    bitmap?.close();
  }
}

/** Releases an in-memory object URL created for a photo thumbnail. */
export function revokePhotoPreview(url: string | null | undefined): void {
  if (url) {
    URL.revokeObjectURL(url);
  }
}
