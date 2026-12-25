/**
 * 最小间隔闸门：保证两次请求之间至少间隔 minIntervalMs。
 * reserve(now) 返回本次需要等待的毫秒数，并占用对应的时间点。
 */
export interface RateGate {
  reserve(now: number): number;
  reset(): void;
}

export function createRateGate(minIntervalMs: number): RateGate {
  let nextFreeAt = 0;
  return {
    reserve(now) {
      const startAt = Math.max(now, nextFreeAt);
      nextFreeAt = startAt + minIntervalMs;
      return startAt - now;
    },
    reset() {
      nextFreeAt = 0;
    },
  };
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
