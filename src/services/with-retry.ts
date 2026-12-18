import { isRetryableTransactionError } from "../errors.js";

export type RetryOptions = {
  /** Total number of runs, the first one included. */
  attempts?: number;
  /** Upper bound of the delay before the first retry; it doubles for each next one. */
  baseDelayMs?: number;
};

/**
 * Run `fn` again when it fails with an error that `isRetryableTransactionError` accepts.
 *
 * `fn` must start a whole transaction: after an error PostgreSQL aborts the transaction, so
 * only running it again from the beginning makes sense, never a single statement inside it.
 * Between runs it waits a random time up to `baseDelayMs * 2^(retry - 1)` (exponential backoff
 * with full jitter), so that transactions that failed together do not collide again.
 * The last error is rethrown unchanged, so callers map it as before.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  { attempts = 3, baseDelayMs = 20 }: RetryOptions = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= attempts || !isRetryableTransactionError(error)) throw error;
      const delayMs = Math.random() * baseDelayMs * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
