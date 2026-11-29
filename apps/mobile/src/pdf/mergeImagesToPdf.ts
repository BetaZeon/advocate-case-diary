import { PDFDocument, PageSizes } from 'pdf-lib';

export type ImageBytes = Uint8Array | ArrayBuffer;

export interface MergeOptions {
  /** Margin around the image in PDF points (1/72 in). Default 18 (~6 mm). */
  margin?: number;
  title?: string;
}

function isPng(b: Uint8Array): boolean {
  return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}

function isJpeg(b: Uint8Array): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/** Scale (w,h) to fit inside (maxW,maxH), preserving aspect ratio. */
export function fitWithin(w: number, h: number, maxW: number, maxH: number): { width: number; height: number } {
  const scale = Math.min(maxW / w, maxH / h);
  return { width: w * scale, height: h * scale };
}

/**
 * Combine scanned page images (JPEG or PNG bytes, one per page) into a single A4 PDF.
 * Each page is A4 portrait — or A4 landscape for landscape images — with the image centred and
 * scaled to fit inside the margins. Pure JS (pdf-lib): runs in Hermes and in Node (tests).
 */
export async function mergeImagesToPdf(images: ImageBytes[], opts: MergeOptions = {}): Promise<Uint8Array> {
  if (images.length === 0) throw new Error('No pages to combine');
  const margin = opts.margin ?? 18;
  const pdf = await PDFDocument.create();
  if (opts.title) pdf.setTitle(opts.title);
  pdf.setCreator('Case Diary');
  pdf.setProducer('Case Diary (pdf-lib)');

  for (const raw of images) {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    let img;
    if (isJpeg(bytes)) img = await pdf.embedJpg(bytes);
    else if (isPng(bytes)) img = await pdf.embedPng(bytes);
    else throw new Error('Unsupported image format (expected JPEG or PNG)');

    const [a4w, a4h] = PageSizes.A4;
    const landscape = img.width > img.height;
    const pageW = landscape ? a4h : a4w;
    const pageH = landscape ? a4w : a4h;
    const { width, height } = fitWithin(img.width, img.height, pageW - 2 * margin, pageH - 2 * margin);
    const page = pdf.addPage([pageW, pageH]);
    page.drawImage(img, { x: (pageW - width) / 2, y: (pageH - height) / 2, width, height });
  }
  return pdf.save();
}
