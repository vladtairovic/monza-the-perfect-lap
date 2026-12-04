/**
 * Procedural textures that are deterministic (fixed seeds) but cost hundreds of milliseconds of main-thread
 * work: the studio marble (~770 ms), the lab floor plates (~360 ms) and the lab pedestal (~130 ms).
 * They used to be generated when the worlds mounted, after every asset had loaded. `once()` makes each
 * builder run a single time, and `prewarmProcedural()` (called by App.tsx right after loadAssets starts its requests) runs them while the models
 * are still downloading, so the worlds mount with the result already in hand. Same code, same pixels.
 */
export function once<T>(build: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) { value = build(); done = true; }
    return value;
  };
}

/** Runs each builder in its own macrotask, so network and decode callbacks can interleave between them. */
export function prewarmProcedural(builders: (() => unknown)[]): Promise<void> {
  return builders.reduce<Promise<void>>((p, b) => p.then(() => new Promise<void>((resolve) => setTimeout(() => {
    try { b(); } catch (e) { console.warn('[prewarm]', e); } // a failure here is retried (and reported) at mount
    resolve();
  }, 0))), Promise.resolve());
}
