/* pii-veil: the built-in name finder (GLiNER), running in a hidden extension page.
 *
 * The model file is downloaded once from Hugging Face, at a fixed version, and checked against
 * its SHA-256 fingerprint before use; then it's kept in this extension's own storage.
 * Messages are checked here, on this computer: nothing is sent anywhere.
 */
import * as ort from "./vendor/ort/ort.wasm.bundle.min.mjs";
import { Tokenizer } from "./vendor/tokenizers.min.mjs";
import { GlinerLite } from "./gliner-lite.mjs";

ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/ort/");
ort.env.wasm.numThreads = 1; // extension pages aren't cross-origin isolated, so no worker threads

export const MODELS = {
  small: { repo: "knowledgator/gliner-pii-small-v1.0", rev: "d21aad5b4a7ec82b3d0970fd1ac74a12c087d85e",
    bytes: 326820148, sha256: "c60fd671a30798c1bfad5828f8bbf6214eb44cbc5e2f0fb968563ae935a17454" },
  edge: { repo: "knowledgator/gliner-pii-edge-v1.0", rev: "9b7f39b0a2da971a5beea78d35f1539d4009c891",
    bytes: 181078966, sha256: "4ca588722e6d79447ad4c9c230eeba3d9d472c672a9598184a34e9f77fc35836" },
};
// What to look for, and the kind pii-veil gives each (tested: tests/gliner/cases.json)
const LABELS = { "person": "PERSON", "organization": "ORG", "address": "ADDRESS", "account number": "ID" };
const THRESHOLD = 0.3;
const CACHE = "pii-veil-models-v1";

const state = { small: { phase: "unknown", got: 0 }, edge: { phase: "unknown", got: 0 } };
const engines = {};   // size -> Promise<GlinerLite>
let tokenizer = null;

// Normal use downloads from Hugging Face. The background worker may pass another address
// (tests point this at a local copy); hidden pages can't read settings themselves.
let baseUrl = "https://huggingface.co";
const urlFor = (m) => `${baseUrl}/${m.repo}/resolve/${m.rev}/onnx/model.onnx`;
const cacheKey = (m) => `https://pii-veil.local/${m.repo}/${m.rev}/model.onnx`;

async function sha256(buf) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function stored(size) {
  const cache = await caches.open(CACHE);
  return cache.match(cacheKey(MODELS[size]));
}

async function download(size) {
  const m = MODELS[size], st = state[size];
  st.phase = "downloading"; st.got = 0;
  const res = await fetch(urlFor(m), { cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error(`download failed (HTTP ${res.status})`), { status: "download" });
  const reader = res.body.getReader();
  const buf = new Uint8Array(m.bytes);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (st.got + value.length > m.bytes) throw Object.assign(new Error("the downloaded file is larger than expected"), { status: "download" });
    buf.set(value, st.got);
    st.got += value.length;
  }
  if (st.got !== m.bytes) throw Object.assign(new Error(`the download stopped early (${st.got} of ${m.bytes} bytes)`), { status: "download" });
  st.phase = "verifying";
  if ((await sha256(buf.buffer)) !== m.sha256) throw Object.assign(new Error("the downloaded file didn't match its fingerprint, so it wasn't used"), { status: "download" });
  const cache = await caches.open(CACHE);
  await cache.put(cacheKey(m), new Response(buf, { headers: { "Content-Type": "application/octet-stream" } }));
  return buf;
}

async function loadTokenizer() {
  if (tokenizer) return tokenizer;
  const [json, cfg] = await Promise.all(["tokenizer.json", "tokenizer_config.json"].map((f) =>
    fetch(chrome.runtime.getURL(`models/gliner-pii/${f}`)).then((r) => r.json())));
  tokenizer = { tok: new Tokenizer(json, cfg), json };
  return tokenizer;
}

function engine(size, allowDownload) {
  if (engines[size]) return engines[size];
  const st = state[size];
  engines[size] = (async () => {
    let buf;
    const hit = await stored(size);
    if (hit) buf = new Uint8Array(await hit.arrayBuffer());
    else if (allowDownload) buf = await download(size);
    else throw Object.assign(new Error("the built-in model isn't downloaded yet"), { status: "not-downloaded" });
    st.phase = "loading";
    const { tok, json } = await loadTokenizer();
    const session = await ort.InferenceSession.create(buf, { executionProviders: ["wasm"] });
    st.phase = "ready";
    return new GlinerLite({ ort, session, tokenizer: tok, tokenizerJson: json });
  })();
  engines[size].catch((e) => { delete engines[size]; st.phase = "failed"; st.error = e.message; });
  return engines[size];
}

// Whole lines, up to ~1200 characters at a time (well inside the model's 2048-token limit).
function parts(text) {
  const out = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (line.length > 1200) {
      if (cur) { out.push(cur); cur = ""; }
      for (let i = 0; i < line.length; i += 1200) out.push(line.slice(i, i + 1200));
    } else if ((cur + "\n" + line).length > 1200 && cur) { out.push(cur); cur = line; }
    else cur = cur ? cur + "\n" + line : line;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

async function detect(size, text) {
  const g = await engine(size, false);
  const labels = Object.keys(LABELS), found = [];
  for (const part of parts(text)) {
    for (const e of await g.predict(part, labels, { threshold: THRESHOLD })) {
      // a find never runs across lines ("Wong\nKevin Ng" -> "Wong", "Kevin Ng")
      for (const piece of e.text.split(/\n+/)) {
        const t = piece.trim();
        if (t.length >= 2) found.push({ text: t, kind: LABELS[e.label] || "ORG" });
      }
    }
  }
  return found;
}

async function status(size) {
  const st = state[size];
  if (st.phase === "unknown" || st.phase === "failed") {
    const hit = await stored(size);
    if (st.phase === "unknown") st.phase = hit ? "downloaded" : "missing";
  }
  return { ok: true, phase: st.phase, got: st.got, bytes: MODELS[size].bytes, error: st.error };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!msg || msg.target !== "offscreen") return false;
  const size = MODELS[msg.size] ? msg.size : "small";
  if (typeof msg.base === "string" && /^https?:\/\//.test(msg.base)) baseUrl = msg.base.replace(/\/$/, "");
  const t0 = performance.now();
  const done = (p) => p.then((v) => reply(Object.assign({ ok: true, ms: Math.round(performance.now() - t0) }, v)),
    (e) => reply({ ok: false, status: e.status || "error", error: e.message }));
  if (msg.type === "gliner-status") { done(status(size)); return true; }
  if (msg.type === "gliner-load") { done(engine(size, !!msg.download).then(() => ({ phase: "ready" }))); return true; }
  if (msg.type === "gliner-detect") { done(detect(size, msg.text).then((entities) => ({ entities }))); return true; }
  if (msg.type === "gliner-forget") {
    done((async () => { delete engines[size]; state[size] = { phase: "missing", got: 0 }; const c = await caches.open(CACHE); await c.delete(cacheKey(MODELS[size])); return {}; })());
    return true;
  }
  return false;
});
