# GF3044 production-preview WASM smoke (P2-D)

`preview-smoke.mjs` serves the production build with `vite preview` and:

1. asserts the kernel is **not** fetched without `?gf3044WasmKernel=1`;
2. asserts the `?gf3044WasmKernel=1` run fetches a wasm module with a 200
   status, that the bytes instantiate, and that the exports include
   `gf3044A39040Surface0`;
3. runs the downhill corner 11 key-path (s≈3546 early drift, 230 km/h
   approach) with the kernel on and off, writing the per-frame A/B CSV and
   the first wall-hit / exit lateral offset deltas.

Usage:

```sh
npm run build
node experiments/gf3044-preview-smoke/preview-smoke.mjs
```

`--build` runs `npm run build` first. Outputs are written next to the
script (`preview-smoke-summary.json`, `preview-downhill-ab.csv`) and are
regenerated on every run; only the script and this README are committed.
