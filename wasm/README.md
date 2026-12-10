# WebAssembly path engine

This is an optional Rust implementation of hierarchy path generation. The browser loads it **inside a Web Worker**; it is never required to start the application.

To compile locally, install Rust and `wasm-pack`, then from the repository root run:

```bash
npm run build:wasm
npm run build
```

The WASM binary and generated JS glue are written into `public/wasm/`. The normal Render build continues working without Rust; the worker uses the TypeScript generator as a fallback.

The UI reports which engine was actually used. The WASM module currently accelerates only path creation. Rule evaluation, rollup, JSON serialization and browser rendering remain JavaScript, so WASM performance is not guaranteed to be faster on small datasets. Benchmark before extending the Rust boundary.
