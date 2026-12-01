/**
 * Pure statistical primitives for behavioral detection. Kept dependency-free
 * and side-effect-free so they are trivially unit-testable and so every score
 * the detector produces can be traced back to a transparent calculation.
 */

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Population standard deviation. */
export function stdDev(values: number[]): number {
  if (values.length === 0) return 0;
  const m = mean(values);
  const variance = mean(values.map((v) => (v - m) ** 2));
  return Math.sqrt(variance);
}

/**
 * z-score of `value` against a distribution. When the distribution has no
 * spread (std ≈ 0) we fall back to a small epsilon so a value above the mean
 * still registers as anomalous rather than dividing by zero.
 */
export function zScore(value: number, distMean: number, distStd: number): number {
  const denom = distStd < 1e-9 ? 1e-9 : distStd;
  return (value - distMean) / denom;
}

/** Map a z-score to a bounded 0..1 anomaly score (saturating around z=4). */
export function zToScore(z: number): number {
  if (z <= 0) return 0;
  return Math.min(1, z / 4);
}

/**
 * Does `pattern` occur as an ordered (not necessarily contiguous) subsequence
 * of `sequence`? Used for session sequence-anomaly detection.
 */
export function isOrderedSubsequence<T>(pattern: T[], sequence: T[]): boolean {
  let i = 0;
  for (const item of sequence) {
    if (item === pattern[i]) i++;
    if (i === pattern.length) return true;
  }
  return pattern.length === 0;
}
