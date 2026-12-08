// ROADMAP row 10: which uploads are drawn smaller, and to what size.
import { describe, expect, it } from 'vitest';
import { MAX_EDGE, renamed, shrinkPlan, UPLOAD_LIMIT } from '../src/ui/image-shrink.ts';

const jpeg = (size = 1_000_000) => ({ type: 'image/jpeg', size });

describe('shrinkPlan', () => {
  it('fits the longest side to MAX_EDGE, keeping the aspect ratio and the type', () => {
    expect(shrinkPlan(jpeg(), 4032, 3024)).toEqual({ width: MAX_EDGE, height: 1800, type: 'image/jpeg', quality: 0.85 });
    expect(shrinkPlan(jpeg(), 3024, 4032)).toEqual({ width: 1800, height: MAX_EDGE, type: 'image/jpeg', quality: 0.85 });
    expect(shrinkPlan({ type: 'image/png', size: 10 }, 4800, 100)).toEqual({ width: MAX_EDGE, height: 50, type: 'image/png' });
  });

  it('leaves small images alone, unless their bytes are over the limit', () => {
    expect(shrinkPlan(jpeg(), MAX_EDGE, 1000)).toBeNull();
    expect(shrinkPlan(jpeg(UPLOAD_LIMIT + 1), 2000, 1000)).toEqual({ width: 2000, height: 1000, type: 'image/jpeg', quality: 0.85 });
  });

  it('never touches GIF, SVG or an unknown size', () => {
    expect(shrinkPlan({ type: 'image/gif', size: UPLOAD_LIMIT * 2 }, 5000, 5000)).toBeNull();
    expect(shrinkPlan({ type: 'image/svg+xml', size: 10 }, 5000, 5000)).toBeNull();
    expect(shrinkPlan(jpeg(), 0, 0)).toBeNull();
  });

  it('renames for a changed type', () => {
    expect(renamed('IMG_0001.PNG', 'image/webp')).toBe('IMG_0001.webp');
    expect(renamed('photo.jpeg', 'image/jpeg')).toBe('photo.jpg');
    expect(renamed('', 'image/jpeg')).toBe('image.jpg');
  });
});
