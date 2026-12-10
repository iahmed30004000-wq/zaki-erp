import { describe, expect, it } from 'vitest';
import { DEFAULT_GEOMETRY, clampIndex, keyStep, poseOf, rubber, settled, snapTarget, springStep } from '@/lib/cover-flow-math';
import { RING, RING_WINDOW, ringOffset, ringPose, windowIndices } from '@/lib/ring-pose';

describe('the ported cover-flow maths', () => {
  it('the centre card faces you; neighbours tilt, recede and fade', () => {
    const c = poseOf(3, 3);
    expect(Math.abs(c.x)).toBe(0);
    expect(Math.abs(c.rotateY)).toBe(0);
    expect(c).toMatchObject({ active: true, opacity: 1 });
    const n = poseOf(4, 3);
    expect(Math.abs(n.rotateY)).toBeGreaterThan(0);
    expect(n.z).toBeLessThan(c.z);
    expect(n.opacity).toBeLessThan(1);
    expect(poseOf(9, 3).opacity).toBe(0);
    expect(poseOf(2, 3, 1, DEFAULT_GEOMETRY).x).toBe(-poseOf(4, 3, 1, DEFAULT_GEOMETRY).x);
  });
  it('a spring settles on its target, and a flick lands on a clamped card', () => {
    let s = { p: 0, v: 0 };
    for (let i = 0; i < 400 && !settled(s, 5); i++) s = springStep(s, 5, 1 / 60);
    expect(settled(s, 5)).toBe(true);
    expect(snapTarget(2.2, 0.01, 10)).toBe(4);
    expect(snapTarget(0.1, -1, 10)).toBe(0);
    expect(snapTarget(8.9, 1, 10)).toBe(9);
    expect(clampIndex(3.6, 5)).toBe(4);
    expect(rubber(-1, 5)).toBeCloseTo(-0.35);
    expect(keyStep('ArrowLeft', -1)).toBe(1); // reading runs right to left: the left arrow is «next»
    expect(keyStep('ArrowRight', -1)).toBe(-1);
  });
});

describe('the ring (numbers of the pages admin)', () => {
  it('keeps the numbers it was ported with', () => {
    expect(RING).toEqual({ ROTATE: 42, DEPTH: 0.6, FALLOFF: 0.56, FADE: 0.12, GAP: 0.06, DIR: -1 });
    expect(RING_WINDOW).toBe(4);
  });
  it('the centre card sits on the centre line facing you; the next one is on the left, tilted and further back', () => {
    const c = ringPose(0, 200, 10, true);
    expect([Math.abs(c.x), Math.abs(c.z), Math.abs(c.rotateY)]).toEqual([0, 0, 0]);
    expect(c).toMatchObject({ opacity: 1, active: true });
    const next = ringPose(1, 200, 10, true);
    expect(next.x).toBeLessThan(0);
    expect(next.z).toBeLessThan(0);
    expect(next.rotateY).not.toBe(0);
    expect(next.opacity).toBeLessThan(1);
    expect(ringPose(-1, 200, 10, true).x).toBeGreaterThan(0);
  });
  it('on a loop the shorter way round wins; off a loop it does not wrap', () => {
    expect(ringOffset(9, 0, 10, true)).toBe(-1);
    expect(ringOffset(1, 9, 10, true)).toBe(2);
    expect(ringOffset(9, 0, 10, false)).toBe(9);
  });
  it('only the nearest nine cards are drawn, whatever the length', () => {
    expect(windowIndices(0, 100, true)).toHaveLength(9);
    expect(windowIndices(50, 100, true)).toHaveLength(9);
    expect(windowIndices(0, 100, false)).toEqual([0, 1, 2, 3, 4]);
    expect(windowIndices(0, 3, true)).toEqual([0, 1, 2]);
    expect(windowIndices(2, 2, false)).toEqual([0, 1]);
  });
  it('a card far from the centre cannot be tapped', () => {
    expect(ringPose(2, 200, 20, true).interactive).toBe(true);
    expect(ringPose(4, 200, 20, true).interactive).toBe(false);
  });
});
