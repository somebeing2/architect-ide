/**
 * Measure an async operation on the *caller's* clock.
 *
 * The previous implementation sent `performance.now()` from the page to a
 * Web Worker; the two contexts have different time origins, which produced
 * negative durations (e.g. -382 ms). Measuring around the awaited promise on
 * one timeline makes the result monotonic and non-negative.
 */
export async function measureDuration<T>(
  operation: () => Promise<T>,
): Promise<{ result: T; durationMs: number }> {
  const startedAt = performance.now();
  const result = await operation();
  return { result, durationMs: Math.max(0, Math.round(performance.now() - startedAt)) };
}
