# InDesign preview evaluation

Evaluated 2026-12-02 against the published `@file-viewer/renderer-design@3.3.7` package. This is a feasibility check, not certification of InDesign translation or full-page fidelity.

## Real manual

The private JLTC_2017 folder was inspected in place, without committing documents or uploading them to a service. It contains one INDD, two PDFs, and 147 linked artwork files (114 EPS, 21 TIFF, 12 PSD), totaling 506,404,617 bytes. No IDML or font files were found.

The body PDF contains 76 pages and records Adobe InDesign CS6 (Windows) as its creator. This is an important distinction: the document date is 2017, but the producing application is older. The compatibility corpus must track producing versions, not just filenames or document dates.

Both the package's standalone parser and its actual module Worker in headless Chrome successfully read the INDD. Each returned an XMP JPEG thumbnail of **181 × 256 pixels**, 4,081 bytes. Two warnings reported declared thumbnail dimensions differing from the actual raster header. The thumbnail visually corresponds to the manual's first page, but cannot support page-by-page layout review. No story text or editable layout was returned by this preview path.

The supplied 76-page PDF is a source reference; it is not evidence that translated INDD can be rendered. The current application still needs an IDML export or native conversion service to translate this manual.

## Package API and assets

Use `designRenderer` from `@file-viewer/renderer-design`; `pdfRenderer` belongs to `@file-viewer/renderer-pdf`. The design renderer is an explicit opt-in and is not included automatically in the Full package.

```ts
import { designRenderer } from '@file-viewer/renderer-design'

const options = {
  rendererMode: 'replace',
  renderers: [designRenderer],
  design: {
    containerWorkerUrl: '/file-viewer/vendor/design/adobe-container.worker.js',
    idmlWorkerUrl: '/file-viewer/vendor/design/idml.worker.js',
    idmlWasmUrl: '/file-viewer/vendor/design/paged_introspect_wasm_bg.wasm',
  },
}
```

Self-host version-matched assets with `@file-viewer/vite-plugin` and `copyAssets: true`, or the explicit `@file-viewer/assets-design` path. Confirm the build manifest and network requests for the selected formats. Serve JS as JavaScript and WASM as `application/wasm`, preserve license notices, and avoid mixing asset versions. INDD uses the container Worker for thumbnail extraction; its native preview path does not require the IDML WASM. IDML uses the separate introspection WASM engine. Browser IDML fidelity still needs qualification with exported manuals, assets, and fonts.

## Measured sizes

These are package and individual-file measurements, **not an application bundle measurement**. Vue/core dependencies, lazy chunks, fonts and the separate introspection WASM are additional.

| Item | Bytes | Gzip bytes |
| --- | ---: | ---: |
| npm tarball | 12,097,549 | Already compressed |
| Unpacked package (registry metadata) | 18,409,847 | — |
| Entry module | 3,148 | 1,002 |
| Container Worker (INDD and other containers) | 195,086 | 62,648 |
| IDML Worker | 59,303 | 18,333 |
| PostScript WASM (EPS/PS, not required for INDD thumbnails) | 14,706,940 | 11,336,995 |

A production bundle budget requires measuring the actual Vue integration and its lazy-loaded runtime payload. The tiny entry module is not the renderer's total download cost.

## Editing and recommendation

The evaluated native INDD path is a read-only thumbnail/metadata preview. It does not expose a native layout editor, translation writer, or INDD export API. Browser-local processing therefore does not replace native conversion/composition.

Keep native INDD translation gated on conversion availability. Use the existing PDF preview infrastructure for authoritative source and translated composition PDFs. Consider this renderer as an optional labeled thumbnail view and evaluate its IDML engine separately once an actual IDML export is available. Never show a saved source thumbnail as the rendered translated result.

## Repeat the Worker test

Download the pinned public package into a temporary directory, extract it, and run:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
node scripts/check-indesign-preview.mjs \
  /path/to/manual.indd \
  /path/to/renderer-design/dist/adobe-container.worker.js \
  /tmp/indesign-preview-check
```

The script intercepts all browser requests. Only the in-memory test page, local Worker bytes and local INDD bytes are served; other requests are aborted. It produces `report.json` and `embedded-preview.png`, omits raw XMP, and does not change the source document. Keep generated private output outside the repository. This tests the Worker boundary, not the complete Vue component.

Sources: [renderer README](https://github.com/flyfish-dev/file-viewer/blob/main/packages/renderers/design/README.md), [renderer configuration](https://doc.file-viewer.app/guide/on-demand-renderers), [Vue integration](https://doc.file-viewer.app/guide/quickstart-vue3), and the inspected published 3.3.7 tarball.
