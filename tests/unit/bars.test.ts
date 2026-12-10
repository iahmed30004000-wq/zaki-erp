import { describe, expect, it } from 'vitest';
import { barWidths } from '@/core/analytics/bars';
import { bucketEdges, bucketLabels } from '@/core/analytics/aging';

describe('chart bars and age buckets', () => {
  it('each bar is its share of the biggest, a tiny value still shows, a negative one is as long as its size', () => {
    expect(barWidths(['100', '50', '0', '-25', '0.5'])).toEqual([100, 50, 0, 25, 2]);
    expect(barWidths(['0', '0'])).toEqual([0, 0]);
    expect(barWidths([])).toEqual([]);
  });
  it('the owner’s age edges become buckets; a bad list falls back to 30 / 60 / 90', () => {
    expect(bucketEdges('30,60,90')).toEqual([30, 60, 90]);
    expect(bucketEdges(' 90 , 30,30 ,x')).toEqual([30, 90]);
    expect(bucketEdges('')).toEqual([30, 60, 90]);
    expect(bucketEdges('0,-5,abc')).toEqual([30, 60, 90]);
    expect(bucketLabels([30, 60]).map((b) => b.label)).toEqual(['لحد 30 يوم', '31 – 60 يوم', 'أكتر من 60 يوم']);
  });
});
