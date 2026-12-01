import { describe, it, expect } from 'vitest';
import { mean, stdDev, zScore, zToScore, isOrderedSubsequence } from '../src/stats.js';

describe('stats', () => {
  it('computes mean', () => {
    expect(mean([2, 4, 6])).toBe(4);
    expect(mean([])).toBe(0);
  });

  it('computes population stdDev', () => {
    expect(stdDev([2, 4, 6])).toBeCloseTo(1.632, 2);
    expect(stdDev([5, 5, 5])).toBe(0);
  });

  it('computes z-score and guards zero spread', () => {
    expect(zScore(10, 5, 2.5)).toBe(2);
    expect(zScore(10, 5, 0)).toBeGreaterThan(1000); // no divide-by-zero
    expect(zScore(5, 5, 0)).toBe(0);
  });

  it('maps z-score to a bounded 0..1 score', () => {
    expect(zToScore(-1)).toBe(0);
    expect(zToScore(0)).toBe(0);
    expect(zToScore(2)).toBe(0.5);
    expect(zToScore(8)).toBe(1);
  });

  it('detects ordered subsequences', () => {
    const session = ['LOGIN', 'DATA_ACCESS', 'PERMISSION_CHANGE', 'DATA_ACCESS', 'DATA_EXPORT'];
    expect(isOrderedSubsequence(['PERMISSION_CHANGE', 'DATA_EXPORT'], session)).toBe(true);
    expect(isOrderedSubsequence(['DATA_EXPORT', 'PERMISSION_CHANGE'], session)).toBe(false);
    expect(isOrderedSubsequence(['LOGIN', 'DATA_EXPORT'], session)).toBe(true);
    expect(isOrderedSubsequence([], session)).toBe(true);
  });
});
