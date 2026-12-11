# Third-party code and models used by pii-veil's built-in name finder

| What | Files | Version | Licence | Source |
| --- | --- | --- | --- | --- |
| ONNX Runtime Web (WebAssembly build) | `vendor/ort/ort.wasm.bundle.min.mjs`, `vendor/ort/ort-wasm-simd-threaded.mjs`, `vendor/ort/ort-wasm-simd-threaded.wasm` | 1.31.1 | MIT, © Microsoft Corporation | https://www.npmjs.com/package/onnxruntime-web |
| tokenizers.js | `vendor/tokenizers.min.mjs` (licence: `vendor/tokenizers.LICENSE`) | 0.2.0 | Apache-2.0, © Hugging Face | https://www.npmjs.com/package/@huggingface/tokenizers |
| GLiNER PII tokenizer files | `models/gliner-pii/tokenizer.json`, `tokenizer_config.json` | from knowledgator/gliner-pii-small-v1.0 @ d21aad5 | Apache-2.0, © Knowledgator | https://huggingface.co/knowledgator/gliner-pii-small-v1.0 |
| GLiNER PII models (downloaded on first use, not in this repo) | `onnx/model.onnx` of knowledgator/gliner-pii-small-v1.0 @ d21aad5 or gliner-pii-edge-v1.0 @ 9b7f39b | | Apache-2.0, © Knowledgator | https://huggingface.co/knowledgator |

`gliner-lite.mjs` is pii-veil's own code: a small re-implementation of the input preparation and
decoding of the GLiNER Python package (https://github.com/urchade/GLiNER, Apache-2.0).

ONNX Runtime licence (MIT):

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
