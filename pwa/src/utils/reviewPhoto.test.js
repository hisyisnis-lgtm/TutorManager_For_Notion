import { File } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareReviewPhoto } from './reviewPhoto.js';

const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const MAX_BYTES = 300 * 1024;
const png = () => new File([PNG_SIGNATURE], 'synthetic.png', { type: 'image/png' });

let bitmap, canvas, context, calls;

beforeEach(() => {
  calls = [];
  bitmap = { width: 2000, height: 1000, close: vi.fn() };
  context = { fillRect: vi.fn(), drawImage: vi.fn() };
  canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn(),
  };
  vi.stubGlobal('File', File);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  vi.spyOn(document, 'createElement').mockReturnValue(canvas);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('prepareReviewPhoto', () => {
  it('tries the JPEG quality levels before redrawing the original at 80% size', async () => {
    canvas.toBlob.mockImplementation(function (callback, type, quality) {
      calls.push([this.width, this.height, type, quality]);
      const size = this.width === 1600 ? MAX_BYTES + 1 : MAX_BYTES;
      callback(new File([new Uint8Array(size)], 'encoded.jpg', { type }));
    });
    const result = await prepareReviewPhoto(png());
    expect(result.type).toBe('image/jpeg');
    expect(result.size).toBe(MAX_BYTES);
    expect(calls).toEqual([
      [1600, 800, 'image/jpeg', 0.82],
      [1600, 800, 'image/jpeg', 0.7],
      [1600, 800, 'image/jpeg', 0.58],
      [1280, 640, 'image/jpeg', 0.82],
    ]);
    expect(context.drawImage.mock.calls).toEqual([[bitmap, 0, 0, 1600, 800], [bitmap, 0, 0, 1280, 640]]);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('keeps the dimensions of an already small source and still re-encodes it', async () => {
    bitmap.width = 800;
    bitmap.height = 1200;
    canvas.toBlob.mockImplementation(function (callback, type, quality) {
      calls.push([this.width, this.height, type, quality]);
      callback(new File([new Uint8Array(100)], 'encoded.jpg', { type }));
    });
    const result = await prepareReviewPhoto(png());
    expect(result.type).toBe('image/jpeg');
    expect(calls).toEqual([[800, 1200, 'image/jpeg', 0.82]]);
  });

  it('rejects an encoder failure instead of returning the original file', async () => {
    canvas.toBlob.mockImplementation(callback => callback(null));
    await expect(prepareReviewPhoto(png())).rejects.toThrow('더 작은 사진으로 다시 시도해 주세요.');
    expect(canvas.toBlob).toHaveBeenCalledTimes(3);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
