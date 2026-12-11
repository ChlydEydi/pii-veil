// Runs pii-veil's own gliner-lite.mjs (the code the extension uses) on cases.json, with
// onnxruntime-web in Node. Compare its output with python_reference.py: they should match.
// Setup (outside the repo):  npm install onnxruntime-web @huggingface/tokenizers
//   and download onnx/model.onnx of knowledgator/gliner-pii-<size>-v1.0 into MODEL_DIR.
// Usage: MODEL=/path/model.onnx node tests/gliner/compare_js.mjs [threshold]
import * as ort from "onnxruntime-web";
import { Tokenizer } from "@huggingface/tokenizers";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GlinerLite } from "../../extension/gliner-lite.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
const tokDir = path.join(here, "../../extension/models/gliner-pii");
const tj = JSON.parse(fs.readFileSync(path.join(tokDir, "tokenizer.json"))), tc = JSON.parse(fs.readFileSync(path.join(tokDir, "tokenizer_config.json")));
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(fs.readFileSync(process.env.MODEL), { executionProviders: ["wasm"] });
const g = new GlinerLite({ ort, session, tokenizer: new Tokenizer(tj, tc), tokenizerJson: tj });
const cases = JSON.parse(fs.readFileSync(path.join(here, "cases.json")));
const LABELS = ["person", "organization", "address", "account number"];
let hit = 0, total = 0;
for (const c of cases) {
  const t0 = performance.now();
  const found = await g.predict(c.text, LABELS, { threshold: +(process.argv[2] || 0.3) });
  const low = found.map((e) => e.text.toLowerCase());
  const missed = c.must.filter((m) => !low.some((f) => f.includes(m.toLowerCase())));
  hit += c.must.length - missed.length; total += c.must.length;
  console.log(`${c.id.padEnd(16)} ${(performance.now() - t0).toFixed(0).padStart(5)} ms  missed: ${missed.join(" | ") || "-"}  found: ${found.map((e) => `${e.text} [${e.label}]`).join("; ")}`);
}
console.log(`caught ${hit}/${total}`);
