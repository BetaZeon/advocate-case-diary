import { PDFDocument, PageSizes } from 'pdf-lib';
import { fitWithin, mergeImagesToPdf } from '../mergeImagesToPdf';
import { LANDSCAPE_JPEG_40x30, PORTRAIT_JPEG_30x40 } from './fixtures';

const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

describe('mergeImagesToPdf', () => {
  it('combines two JPEGs into a 2-page A4 PDF (portrait + landscape)', async () => {
    const out = await mergeImagesToPdf([fromB64(PORTRAIT_JPEG_30x40), fromB64(LANDSCAPE_JPEG_40x30).buffer as ArrayBuffer], {
      title: 'Scan',
    });
    expect(String.fromCharCode(...out.slice(0, 5))).toBe('%PDF-');
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const [p1, p2] = doc.getPages();
    const [a4w, a4h] = PageSizes.A4;
    expect(p1!.getWidth()).toBeCloseTo(a4w);
    expect(p1!.getHeight()).toBeCloseTo(a4h);
    expect(p2!.getWidth()).toBeCloseTo(a4h); // landscape image → landscape page
    expect(p2!.getHeight()).toBeCloseTo(a4w);
    expect(doc.getTitle()).toBe('Scan');
  });

  it('rejects empty input and non-image bytes', async () => {
    await expect(mergeImagesToPdf([])).rejects.toThrow('No pages');
    await expect(mergeImagesToPdf([new Uint8Array([1, 2, 3, 4, 5])])).rejects.toThrow('Unsupported image');
  });

  it('fitWithin preserves aspect ratio', () => {
    expect(fitWithin(300, 400, 150, 150)).toEqual({ width: 112.5, height: 150 });
    expect(fitWithin(400, 100, 200, 200)).toEqual({ width: 200, height: 50 });
  });
});
