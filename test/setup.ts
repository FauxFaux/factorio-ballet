// OR-Tools sizes its WASM pthread pool from this value even for single-worker solves.
// On high-core hosts the pool can exhaust the 2 GiB WASM heap.
if (typeof window === 'undefined' && navigator.hardwareConcurrency > 9) {
  Object.defineProperty(navigator, 'hardwareConcurrency', { value: 9, configurable: true });
}
