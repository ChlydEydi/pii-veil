/* pii-veil background worker: talks to a local AI (Ollama) on this computer.
 *
 * The page asks: "which words in this message are personal or confidential?"
 * The local model only LISTS them; the extension's own code does the hiding.
 * Requests go to 127.0.0.1 / localhost only, never to the internet.
 */
"use strict";

const PROMPT = `You find personal and confidential information in a message.
List every:
- person name (also lower-case names, nicknames and usernames)
- company or organisation name
- street address
- account number, ID number or customer number
Copy each item exactly as it is written in the message. Do not list common words, dates, money amounts, job titles or product names.
Reply ONLY with JSON in this shape: {"entities":[{"text":"...","kind":"PERSON"}]}
kind is one of PERSON, ORG, ADDRESS, ID. If there is nothing, reply {"entities":[]}.`;

const KINDS = new Set(["PERSON", "ORG", "ADDRESS", "ID"]);
const KEEP_ALIVE = "30m"; // keep the model in memory between messages (Ollama's default is 5 minutes)
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/;

// Split long messages so a small model reads each part properly.
function chunks(text, size = 2500) {
  if (text.length <= size) return [text];
  const out = [];
  let cur = "";
  for (const para of text.split(/(\n\s*\n)/)) {
    if ((cur + para).length > size && cur) { out.push(cur); cur = ""; }
    if (para.length > size) { for (let i = 0; i < para.length; i += size) out.push(para.slice(i, i + size)); }
    else cur += para;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

async function call(url, path, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url.replace(/\/$/, "") + path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      const err = new Error(`HTTP ${res.status}${detail ? ": " + detail : ""}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } catch (e) {
    if (e.name === "AbortError") { const err = new Error("TIMEOUT"); err.status = "timeout"; throw err; }
    if (!e.status) e.status = "offline";
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function status(url) {
  if (!LOCAL.test(url)) return { ok: false, status: "not-local", error: "Only a local address (127.0.0.1 or localhost) is allowed." };
  try {
    const tags = await call(url, "/api/tags", null, 5000);
    return { ok: true, models: (tags.models || []).map((m) => m.name) };
  } catch (e) {
    return { ok: false, status: e.status, error: e.message };
  }
}

async function detect(url, model, text) {
  if (!LOCAL.test(url)) return { ok: false, status: "not-local", error: "Only a local address is allowed." };
  const found = [];
  try {
    for (const part of chunks(text)) {
      // Short answers are faster: without a graphics card most of the time goes into writing
      // the answer. If the list didn't fit, ask once more with room for a long one.
      const ask = (num_predict, num_ctx) => call(url, "/api/chat", {
        model, stream: false, format: "json", options: { temperature: 0, num_predict, num_ctx }, keep_alive: KEEP_ALIVE,
        messages: [{ role: "system", content: PROMPT }, { role: "user", content: part }],
      }, 90000);
      let res = await ask(384, 2048), items = null;
      try { items = JSON.parse(res.message.content).entities || []; } catch { items = null; }
      if (items === null || res.done_reason === "length") {
        res = await ask(1536, 4096);
        try { items = JSON.parse(res.message.content).entities || []; } catch { throw Object.assign(new Error("the local AI's answer couldn't be read"), { status: "bad-answer" }); }
      }
      for (const it of items) {
        const t = String((it && it.text) || "").trim();
        const kind = String((it && it.kind) || "PERSON").toUpperCase();
        if (t.length >= 2 && part.toLowerCase().includes(t.toLowerCase())) found.push({ text: t, kind: KINDS.has(kind) ? kind : "ORG" });
      }
    }
    return { ok: true, entities: found };
  } catch (e) {
    return { ok: false, status: e.status, error: e.message };
  }
}

// Load the model into memory ahead of time, so the first message isn't slow.
// (Ollama loads a model when it gets an empty prompt.)
async function warm(url, model) {
  if (!LOCAL.test(url)) return { ok: false, status: "not-local" };
  const t0 = Date.now();
  try {
    await call(url, "/api/generate", { model, prompt: "", keep_alive: KEEP_ALIVE, stream: false }, 120000);
    return { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, status: e.status, error: e.message };
  }
}

// ---- built-in name finder (GLiNER): runs in a hidden extension page (offscreen document),
// which keeps the model loaded between messages. See offscreen.js.
let offscreenReady = null;
function ensureOffscreen() {
  if (offscreenReady) return offscreenReady;
  offscreenReady = (async () => {
    if (chrome.offscreen.hasDocument && await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: "offscreen.html", reasons: ["WORKERS"],
      justification: "Runs pii-veil's built-in name-finding model on this computer.",
    });
  })().catch((e) => { offscreenReady = null; throw e; });
  return offscreenReady;
}
async function gliner(op, msg) {
  try {
    await ensureOffscreen();
    const { veilModelBase } = await chrome.storage.local.get("veilModelBase"); // only set by tests
    const res = await chrome.runtime.sendMessage({ target: "offscreen", type: `gliner-${op}`, size: msg.size, text: msg.text,
      download: msg.download, base: veilModelBase || "https://huggingface.co" });
    return res || { ok: false, status: "offline", error: "the built-in model didn't answer" };
  } catch (e) {
    offscreenReady = null; // the page may have been closed; make a new one next time
    return { ok: false, status: "offline", error: e.message };
  }
}

// Which claude.ai chats are open in other tabs? (Needs access to claude.ai tab addresses.)
async function openChats(sender) {
  try {
    const tabs = await chrome.tabs.query({ url: "https://claude.ai/*" });
    const me = sender && sender.tab ? sender.tab.id : -1;
    return { ok: true, tabs: tabs.filter((t) => t.id !== me).map((t) => {
      const m = /\/chat\/([0-9a-f-]{8,})/i.exec(t.url || t.pendingUrl || "");
      return m ? { tabId: t.id, chat: m[1] } : null;
    }).filter(Boolean) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Ollama rejects requests from browser extensions unless OLLAMA_ORIGINS is set.
// Our own requests to the local AI don't need an Origin header, so drop it for them
// (only requests from this extension's worker, tabId -1, to the local Ollama port).
async function allowLocalAI() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1],
      addRules: [{
        id: 1, priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "remove" }] },
        condition: { regexFilter: "^http://(127\\.0\\.0\\.1|localhost):11434/", tabIds: [-1], resourceTypes: ["xmlhttprequest", "other"] },
      }],
    });
  } catch (e) {
    console.warn("[pii-veil] couldn't set the local AI header rule", e);
  }
}

if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  if (chrome.declarativeNetRequest) allowLocalAI();
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg && msg.target === "offscreen") return false; // for the hidden page, not for us
    if (msg && msg.type === "gliner") { gliner(msg.op, msg).then(reply); return true; }
    if (msg && msg.type === "llm-status") { status(msg.url).then(reply); return true; }
    if (msg && msg.type === "llm-detect") { detect(msg.url, msg.model, msg.text).then(reply); return true; }
    if (msg && msg.type === "llm-warm") { warm(msg.url, msg.model).then(reply); return true; }
    if (msg && msg.type === "open-chats") { openChats(_sender).then(reply); return true; }
    if (msg && msg.type === "go-to-tab") {
      chrome.tabs.update(msg.tabId, { active: true }).then((t) => chrome.windows.update(t.windowId, { focused: true }))
        .then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message }));
      return true;
    }
    return false;
  });
}
if (typeof module !== "undefined") module.exports = { chunks, status, detect, warm, PROMPT };
