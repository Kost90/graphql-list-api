import { afterEach, describe, expect, it, vi } from "vitest";
import { NotFoundError, RetryTransactionError } from "../../src/errors.js";
import { withRetry } from "../../src/services/with-retry.js";
import { prismaError, TASK_ID } from "../helpers/fixtures.js";

describe("withRetry", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns the result of the first run when it succeeds", async () => {
    const fn = vi.fn().mockResolvedValue("done");

    await expect(withRetry(fn)).resolves.toBe("done");
    expect(fn).toHaveBeenCalledOnce();
  });

  it("runs again after a retryable error and returns the result of the next run", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockRejectedValueOnce(new RetryTransactionError("moved"))
      .mockResolvedValue("done");

    await expect(withRetry(fn, { baseDelayMs: 0 })).resolves.toBe("done");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("rethrows the last error unchanged when every attempt fails", async () => {
    const lastError = prismaError("P2034");
    const fn = vi
      .fn()
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockRejectedValueOnce(lastError);

    await expect(withRetry(fn, { attempts: 3, baseDelayMs: 0 })).rejects.toBe(lastError);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["NOT_FOUND", new NotFoundError("Task", TASK_ID)],
    ["a unique violation (P2002)", prismaError("P2002")],
    ["a plain Error", new Error("boom")],
  ])("does not run again after %s", async (_label, error) => {
    const fn = vi.fn().mockRejectedValue(error);

    await expect(withRetry(fn, { baseDelayMs: 0 })).rejects.toBe(error);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("waits up to baseDelayMs before the first retry and doubles it for the next one", async () => {
    vi.useFakeTimers();
    // The largest random factor, so each delay is exactly its upper bound.
    vi.spyOn(Math, "random").mockReturnValue(1);
    const fn = vi
      .fn()
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockRejectedValueOnce(prismaError("P2034"))
      .mockResolvedValue("done");

    const result = withRetry(fn, { attempts: 3, baseDelayMs: 20 });

    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(19);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(39);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(3);
    await expect(result).resolves.toBe("done");
  });
});
