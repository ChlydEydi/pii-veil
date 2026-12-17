/* pii-veil for claude.ai
 * 1. When you press Enter / Send, swap sensitive values for fakes, THEN send.
 * 2. Show real values on screen again (Claude's copy stays fake).
 * 3. Badge + panel: on/off, "What Claude saw", "Always hide" list.
 */
(() => {
  "use strict";
  const { Shield, isOrdinary, LEVELS, GROUPS, encryptText, decryptText, buildCheatsheet, parseCheatsheet, makeSelfOpening } = window.PiiVeil;
  const LOG = (...a) => console.debug("[pii-veil]", ...a);

  let shield = new Shield();  // the CURRENT chat's real <-> fake list
  let names = [];             // "Always hide" list (all chats)
  let enabled = true;
  let lastSent = "";          // what Claude saw (current chat, last message)
  let loaded = false;
  let bypass = false;         // true while WE trigger the real send
  let chats = {};             // chatId -> {state, last}   (one list per chat)
  let known = {};             // names found before, in any chat -> always detect them
  let legacy = null;          // list from version 0.1 (one list for all chats)
  let currentKey = null;
  let lastBackup = "";        // when the cheatsheet was last exported
  let level = 2;              // privacy level: 1 Basic, 2 Standard, 3 Strict
  // local AI: "gliner" = built into pii-veil (downloads a model once), "ollama" = Ollama app
  let llm = { on: false, engine: "gliner", size: "small", url: "http://127.0.0.1:11434", model: "qwen2.5:3b" };
  const SIZES = { small: { mb: 327, name: "Accurate" }, edge: { mb: 181, name: "Fast" } };
  let chatTitle = "";
  let titleAtSwitch = "";     // tab title when we switched chats; not this chat's title yet
  let switchedAt = 0;
  let lastWritten = "";        // our own last save, so we don't react to it as if another tab wrote
  const openChats = new Set(); // chats the user expanded in All chats (kept across redraws)
         // real title of the current chat (for the cheatsheet)
  const cache = new Map();    // chatId -> Shield, for sidebar titles

  // ------------------------------------------------------------ storage
  const store = chrome.storage.local;
  const ready = store.get(["veilChats", "veilKnown", "veilLegacy", "veilState", "veilNames", "veilEnabled", "veilLastBackup", "veilLlm", "veilLevel"]).then((d) => {
    chats = d.veilChats || {};
    known = d.veilKnown || {};
    legacy = d.veilLegacy || d.veilState || null;       // migrate the old single list
    if (d.veilState) { store.set({ veilLegacy: d.veilState }); store.remove("veilState"); }
    names = d.veilNames || [];
    enabled = d.veilEnabled !== false;
    lastBackup = d.veilLastBackup || "";
    // people who set up Ollama before 0.9 keep it; new installs start with the built-in model
    llm = Object.assign(llm, d.veilLlm ? { engine: "ollama" } : {}, d.veilLlm || {});
    setTimeout(warmUp, 1500); // let the page settle first
    level = [1, 2, 3].includes(d.veilLevel) ? d.veilLevel : 2;
    loaded = true;
    switchChat(true);
  });
  // After the extension is updated, an old copy can keep running in open tabs,
  // cut off from storage. It must not send anything; the tab needs a refresh.
  function alive() { try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; } }
  const REFRESH_MSG = "⚠️ pii-veil was updated. Press F5 to refresh this page, then send again. Your message is still in the box.";

  function save() {
    if (currentKey && currentKey !== "new") {
      chats[currentKey] = { state: shield.toJSON(), last: lastSent, title: chatTitle || (chats[currentKey] || {}).title || "",
        opened: Date.now() };
      cache.set(currentKey, shield);
    }
    if (!alive()) return;
    try {
      lastWritten = JSON.stringify(chats);
      store.set({ veilChats: chats, veilKnown: known, veilNames: names, veilEnabled: enabled, veilLlm: llm, veilLevel: level }).catch((e) => LOG("save failed", e));
    } catch (e) { LOG("save failed", e); }
  }

  // Another claude.ai tab saved: take its lists (e.g. a chat forgotten there), but keep
  // this tab's open chat as it is here, so neither tab undoes the other.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !loaded) return;
      const fromHere = changes.veilChats && JSON.stringify(changes.veilChats.newValue || {}) === lastWritten;
      if (fromHere || !Object.keys(changes).some((k) => ["veilChats", "veilNames", "veilKnown"].includes(k))) return;
      if (changes.veilChats) {
        const theirs = changes.veilChats.newValue || {};
        const mine = currentKey && currentKey !== "new" ? chats[currentKey] : null;
        chats = Object.assign({}, theirs);
        if (mine) chats[currentKey] = mine;
        cache.clear();
      }
      if (changes.veilNames) names = changes.veilNames.newValue || [];
      if (changes.veilKnown) known = Object.assign({}, changes.veilKnown.newValue || {}, known);
      render();
    });
  } catch (e) { LOG("no storage sync", e); }

  // Which chat are we in? claude.ai/chat/<id>, or "new" before the first message.
  const chatKey = () => (location.pathname.match(/\/chat\/([0-9a-f-]{8,})/i) || [])[1] || "new";

  function switchChat(force) {
    if (!loaded) return;
    const key = chatKey();
    if (key === currentKey && !force) return;
    chatTitle = (chats[key] || {}).title || "";
    titleAtSwitch = document.title; // the tab may still show the previous chat's title for a moment
    if (key !== "new") openChats.add(key);
    switchedAt = Date.now();
    if (currentKey === "new" && key !== "new" && shield.mapping().length) {
      // the new chat just got its id: keep the list we used for its first message
      currentKey = key;
      save();
    } else {
      currentKey = key;
      if (key === "new") { shield = new Shield(); lastSent = ""; }
      else if (chats[key]) { shield = new Shield(chats[key].state); lastSent = chats[key].last || ""; }
      else if (legacy) { shield = new Shield(JSON.parse(JSON.stringify(legacy))); lastSent = ""; } // chats from v0.1
      else { shield = new Shield(); lastSent = ""; }
    }
    render();
    scheduleUnmask(document.body);
  }
  setInterval(switchChat, 400); // claude.ai changes pages without reloading

  function shieldForChat(id) {
    if (id === currentKey) return shield;
    if (!cache.has(id)) cache.set(id, chats[id] ? new Shield(chats[id].state) : legacy ? new Shield(JSON.parse(JSON.stringify(legacy))) : null);
    return cache.get(id);
  }

  // mask with this chat's fakes, but detect names found in ANY chat
  function maskText(text, found) {
    shield.known = Object.assign({}, known, shield.known);
    const res = shield.mask(text, names, found, level);
    Object.assign(known, shield.known);
    return res;
  }

  // ------------------------------------------------------------ claude.ai DOM
  function composer() {
    return document.querySelector('div.ProseMirror[contenteditable="true"]')
      || document.querySelector('fieldset [contenteditable="true"]')
      || document.querySelector('[contenteditable="true"]');
  }
  function sendButton() {
    return document.querySelector('button[aria-label="Send message"]')
      || document.querySelector('button[aria-label*="Send" i]');
  }
  // One line per paragraph, like the editor itself (innerText adds extra blank lines).
  function composerText(el) {
    const blocks = el.querySelectorAll(":scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > li, :scope > div");
    const raw = blocks.length && blocks.length === el.children.length
      ? [...blocks].map((b) => b.innerText.replace(/\n+$/, "")).join("\n")
      : el.innerText || "";
    return raw.replace(/\u00a0/g, " ").replace(/\n+$/, "");
  }

  // ------------------------------------------------------------ intercept send
  window.addEventListener("keydown", (e) => {
    if (bypass || !enabled || e.key !== "Enter" || e.shiftKey || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    const c = composer();
    if (!c || !c.contains(e.target)) return;
    if (!composerText(c).trim()) return;
    stop(e);
    if (!alive()) return toast(REFRESH_MSG, true);
    protectAndSend(c);
  }, true);

  window.addEventListener("click", (e) => {
    if (bypass || !enabled) return;
    const btn = e.target.closest && e.target.closest("button");
    if (!btn || btn !== sendButton()) return;
    const c = composer();
    if (!c || !composerText(c).trim()) return;
    stop(e);
    if (!alive()) return toast(REFRESH_MSG, true);
    protectAndSend(c);
  }, true);

  function stop(e) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }

  // Ask the local AI (via the background worker) what to hide. {ok, entities} or {ok:false, status, error}
  // Load the model ahead of time (page open, switch turned on), so the first message isn't slow.
  let warmState = "";   // "" | "loading" | "ready" | "failed"
  let lastCheck = 0;    // seconds the last local-AI check took
  const gliner = (op, extra) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(Object.assign({ type: "gliner", op, size: llm.size }, extra || {}), (r) =>
        resolve(r || { ok: false, status: "offline", error: (chrome.runtime.lastError || {}).message || "no answer" }));
    } catch (e) { resolve({ ok: false, status: "offline", error: e.message }); }
  });
  function warmUp() {
    if (!llm.on || warmState === "loading") return;
    warmState = "loading"; render();
    if (llm.engine === "gliner") {
      gliner("load").then((res) => { warmState = res.ok ? "ready" : "failed"; LOG("warm-up", res); render(); });
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: "llm-warm", url: llm.url, model: llm.model }, (res) => {
        warmState = res && res.ok ? "ready" : "failed";
        LOG("warm-up", res); render();
      });
    } catch (e) { warmState = "failed"; render(); }
  }

  function askLocalAI(text) {
    if (llm.engine === "gliner") return gliner("detect", { text });
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "llm-detect", url: llm.url, model: llm.model, text }, (res) =>
          resolve(res || { ok: false, status: "offline", error: (chrome.runtime.lastError || {}).message || "no answer" }));
      } catch (e) { resolve({ ok: false, status: "offline", error: e.message }); }
    });
  }
  function localAIProblem(res) {
    const keep = " Your message is still in the box.";
    if (llm.engine === "gliner") {
      if (res.status === "not-downloaded") return "⚠️ Not sent: the built-in model isn't downloaded yet. Open the pii-veil panel → Local AI tab and click Download." + keep;
      return `⚠️ Not sent: the built-in model couldn't check your message (${res.error || res.status}). Try again, or turn off Local AI in the panel.` + keep;
    }
    if (res.status === 403) return "⚠️ Not sent: Ollama blocked pii-veil. Open the pii-veil panel → Local AI tab for the one-time fix." + keep;
    if (res.status === 404) return `⚠️ Not sent: the model "${llm.model}" isn't installed. In Command Prompt run: ollama pull ${llm.model}` + keep;
    if (res.status === "timeout") return "⚠️ Not sent: the local AI took too long. Try again, or turn off Local AI in the panel." + keep;
    if (res.status === "offline") return "⚠️ Not sent: the local AI isn't running. Open the Ollama app, or turn off Local AI in the panel to use the built-in rules only." + keep;
    return `⚠️ Not sent: local AI error (${res.error}).` + keep;
  }

  // ------------------------------------------------------------ faster local-AI checks
  // 1. Each line is checked once and the answer kept, so on Enter only new or changed lines go
  //    to the local AI. 2. Lines with only ordinary words or names already known skip it.
  // 3. While you type, finished lines are checked in the background (after a short pause), so
  //    pressing Enter rarely has to wait. Anything not checked yet is still checked before sending.
  const aiCache = new Map(); // "model|line" -> entities found in that line
  const engineId = () => (llm.engine === "gliner" ? `gliner-${llm.size}` : `ollama-${llm.model}`);
  const pieceKey = (p) => `${engineId()}|${p.trim().replace(/\s+/g, " ").toLowerCase()}`;
  function splitPieces(text) {
    const out = [];
    for (const line of text.split(/\n+/)) {
      const l = line.trim();
      if (!l) continue;
      if (l.length <= 300) { out.push(l); continue; }
      // long line: split at sentence ends (not after Mr. / Dr. / etc.)
      out.push(...l.split(/(?<!\b(?:Mr|Mrs|Ms|Dr|St|No|vs|etc|e\.g|i\.e))(?<=[.!?])\s+(?=[A-Z"(])/).map((x) => x.trim()).filter(Boolean));
    }
    return out;
  }
  const knownNames = () => Object.keys(Object.assign({}, known, shield.known));
  async function checkWithLocalAI(text) {
    const pieces = splitPieces(text), todo = [];
    for (const p of pieces) {
      const k = pieceKey(p);
      if (aiCache.has(k) || todo.includes(p)) continue;
      if (isOrdinary(p, knownNames())) { aiCache.set(k, []); continue; }
      todo.push(p);
    }
    // Everything already remembered: still make sure the built-in model is on this computer.
    // Local AI on with no model means "not sent", even for lines checked before it was removed.
    if (!todo.length && llm.engine === "gliner") {
      const st = await gliner("status");
      if (st.ok && st.phase === "missing") return { ok: false, status: "not-downloaded" };
    }
    if (todo.length) {
      const res = await askLocalAI(todo.join("\n"));
      if (!res.ok) return res;
      for (const p of todo) { const low = p.toLowerCase(); aiCache.set(pieceKey(p), res.entities.filter((e) => low.includes(e.text.toLowerCase()))); }
      if (aiCache.size > 1000) for (const k of [...aiCache.keys()].slice(0, 300)) aiCache.delete(k);
    }
    const entities = [];
    for (const p of pieces) entities.push(...(aiCache.get(pieceKey(p)) || []));
    return { ok: true, entities, asked: todo.length };
  }
  let precheck = null, precheckAgain = false, precheckTimer = 0;
  function schedulePrecheck() {
    if (!enabled || !llm.on || !loaded) return;
    clearTimeout(precheckTimer);
    precheckTimer = setTimeout(runPrecheck, 900);
  }
  async function runPrecheck() {
    if (busy) return;
    if (precheck) { precheckAgain = true; return; }
    const c = composer();
    const text = c ? composerText(c) : "";
    if (!text.trim()) return;
    precheck = checkWithLocalAI(text).catch(() => null);
    await precheck;
    precheck = null;
    if (precheckAgain) { precheckAgain = false; runPrecheck(); }
  }
  document.addEventListener("input", (e) => {
    const c = composer();
    if (c && e.target instanceof Node && c.contains(e.target)) schedulePrecheck();
  }, true);

  let busy = false;
  async function protectAndSend(c) {
    if (busy) return;
    busy = true;
    try {
      if (!loaded) await ready;
      const original = composerText(c);
      let found = [], took = "";
      if (llm.on) {
        clearTimeout(precheckTimer);
        // only show "checking" if it actually takes a moment (often it's already done while typing)
        const waitToast = setTimeout(() => toast(warmState === "loading" ? "🔎 Local AI is loading the model, then checking (first time only)…" : `🔎 ${llm.engine === "gliner" ? "The built-in model" : "Local AI"} is checking your message…`, false, 0), 250);
        const t0 = performance.now();
        if (precheck) await precheck;
        const res = await checkWithLocalAI(original);
        clearTimeout(waitToast);
        lastCheck = (performance.now() - t0) / 1000;
        took = res.ok && !res.asked ? " · already checked while you typed" : ` · checked in ${lastCheck.toFixed(1)} s`;
        if (res.ok && res.asked) warmState = "ready";
        if (!res.ok) { toast(localAIProblem(res), true); LOG("local AI", res); return; }
        if (composerText(composer() || c) !== original) { toast("Your message changed while it was being checked. Press Enter again.", true); return; }
        found = res.entities;
      }
      const { text: masked, entities } = maskText(original, found);
      save();
      if (entities.length) {
        await replaceComposer(c, masked);
        const now = composerText(composer() || c);
        // Safety: the box must now hold exactly the masked text. If not, and any
        // real value is still in there (even glued to other text), don't send.
        const lowNow = now.toLowerCase();
        const leaked = norm(now) === norm(masked) ? [] :
          shield.mapping().map(([r]) => r).filter((r) => r.length > 1 && lowNow.includes(r.toLowerCase()));
        if (leaked.length) {
          toast(`⚠️ Not sent: pii-veil couldn't hide ${leaked.slice(0, 3).join(", ")}. Please try again.`, true);
          LOG("leak check failed", leaked);
          return;
        }
        lastSent = now;
        save();
        render();
        toast(`🛡 Hid ${entities.length} item${entities.length > 1 ? "s" : ""} before sending to Claude${took}`);
      } else {
        if (took) toast(`🛡 Nothing to hide${took}`);
        lastSent = original;
        save();
        render();
      }
      await sleep(60);
      realSend();
    } catch (err) {
      LOG(err);
      toast(alive() ? `⚠️ Not sent: pii-veil hit an error (${(err && err.message) || err}). Your message is still in the box.` : REFRESH_MSG, true);
    } finally {
      busy = false;
    }
  }

  const norm = (t) => t.replace(/\s+/g, " ").trim();

  async function replaceComposer(c, text) {
    c.focus();
    selectAll(c);
    await sleep(50); // let the editor notice the selection before pasting
    // 1st try: a synthetic paste (ProseMirror turns lines into paragraphs properly)
    try {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      c.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (e) { LOG("paste failed", e); }
    await sleep(80);
    if (norm(composerText(composer() || c)) === norm(text)) return;
    // 2nd try: insertText
    const c2 = composer() || c;
    c2.focus();
    selectAll(c2);
    await sleep(50);
    document.execCommand("insertText", false, text);
    await sleep(80);
  }

  function selectAll(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function realSend() {
    bypass = true;
    try {
      const btn = sendButton();
      if (btn && !btn.disabled) btn.click();
      else {
        const c = composer();
        c && c.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    } finally {
      bypass = false; // click()/dispatchEvent run synchronously, so the pass is over
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------ restore real values on screen
  const pending = new Set();
  let scheduled = false;
  function scheduleUnmask(node) {
    if (node) pending.add(node);
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      const nodes = [...pending];
      pending.clear();
      if (!enabled) return;
      for (const n of nodes) unmaskTree(n);
      unmaskDraftFields();
    }, 30);
  }
  function skip(el) {
    return !el || el.closest("#pii-veil-root, script, style, textarea, input, [contenteditable='true']");
  }
  function unmaskTree(root) {
    if (root.nodeType === Node.TEXT_NODE) return unmaskText(root);
    if (root.nodeType !== Node.ELEMENT_NODE || skip(root)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach(unmaskText);
  }
  // "Claude's view": show the page exactly as Claude has it. Every time we put real
  // values into a piece of text we remember the text that was there (Claude's version),
  // so the view can put it back word for word, including anything pii-veil didn't hide.
  let claudeView = false;
  const swapped = new Map(); // text node or text box -> { fake, real }
  let fakeTitle = "";
  function showClaudeView(on) {
    claudeView = on;
    if (on) {
      for (const [node, rec] of swapped) {
        if (!node.isConnected) { swapped.delete(node); continue; }
        if (node.nodeType === Node.TEXT_NODE) { if (node.nodeValue === rec.real) node.nodeValue = rec.fake; }
        else if (node.value === rec.real) setBoxValue(node, rec.fake);
      }
      refakeDrafts();
      if (fakeTitle) document.title = fakeTitle;
    } else {
      // Draft boxes switch back at once: their real text is already known, so there's no
      // need to wait for them to "settle" like a draft Claude is still writing.
      for (const [node, rec] of swapped) {
        if (!node.isConnected) { swapped.delete(node); continue; }
        if (node.nodeType === Node.TEXT_NODE) { if (node.nodeValue === rec.fake) node.nodeValue = rec.real; continue; }
        if (node.value === rec.fake) { setBoxValue(node, rec.real); draftSeen.set(node, { v: rec.real, since: Date.now() }); }
      }
      realDrafts();
      scheduleUnmask(document.body);
    }
    render();
  }
  // Claude's view: turn whatever real text the draft boxes hold back into what Claude wrote.
  // Also run every 800 ms while the view is on, so another draft version (A/B) you switch to shows fakes too.
  function refakeDrafts() {
    for (const el of draftBoxes()) {
      if (el === document.activeElement || el.contains(document.activeElement)) continue;
      if (el.isContentEditable) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) { const t = walker.currentNode, f = shield.refake(t.nodeValue); if (f !== t.nodeValue) { swapped.set(t, { fake: f, real: t.nodeValue }); t.nodeValue = f; } }
        continue;
      }
      const v = el.value, f = shield.refake(v);
      if (f !== v) { swapped.set(el, { fake: f, real: v }); settled.add(f); setBoxValue(el, f); }
    }
  }
  // Leaving Claude's view: every draft box back to real at once (no 2-second wait), unless Claude is still writing one.
  function realDrafts() {
    if (claudeWriting()) return;
    for (const el of draftBoxes()) {
      if (el === document.activeElement || el.contains(document.activeElement) || el.isContentEditable) continue;
      const v = el.value, r = shield.unmask(v);
      if (r !== v) { swapped.set(el, { fake: v, real: r }); settled.add(v); setBoxValue(el, r); draftSeen.set(el, { v: r, since: Date.now() }); }
    }
  }

  function unmaskText(t) {
    if (claudeView) return; // leave Claude's text as it is
    if (!t.nodeValue || t.nodeValue.length < 2 || skip(t.parentElement)) return;
    const link = t.parentElement.closest('a[href*="/chat/"]');
    const id = link && (link.getAttribute("href").match(/\/chat\/([0-9a-f-]{8,})/i) || [])[1];
    const sh = id ? shieldForChat(id) : shield;
    if (!sh) return;
    const real = sh.unmask(t.nodeValue);
    if (real !== t.nodeValue) { swapped.set(t, { fake: t.nodeValue, real }); t.nodeValue = real; }
  }
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") scheduleUnmask(m.target);
      else m.addedNodes.forEach((n) => scheduleUnmask(n));
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  // Claude's email/message draft cards use text boxes labelled "Draft body" / "Draft subject".
  // Put the real values in them, so "Copy" and "Send via Gmail" use real names.
  // (Only these boxes: the chat box and "edit message" boxes stay fake-only.)
  const DRAFT_FIELDS = 'textarea[aria-label^="Draft" i], input[aria-label^="Draft" i]';
  let draftPause = false;
  // Only once Claude has FINISHED writing the draft: changing the box mid-stream makes the
  // card treat it as edited by you, and it stops taking Claude's text (the draft gets cut off).
  const draftSeen = new WeakMap(); // box -> { v, since }
  const settled = new Set(); // draft texts already seen finished: switching back to them needs no wait
  const claudeWriting = () => !!document.querySelector('button[aria-label*="stop" i], [data-is-streaming="true"]');
  // The whole draft card: the nearest box around a "Draft…" field that holds the card's own
  // buttons ("Copy", "Use this version"…). Its subject line may carry another label, or none.
  const CARD_BUTTON = /^(copy|use this version|reset changes|send via)/i;
  function draftCard(el) {
    let box = el.parentElement;
    for (let i = 0; i < 8 && box && box !== document.body; i++, box = box.parentElement)
      if ([...box.querySelectorAll("button")].some((b) => CARD_BUTTON.test((b.innerText || b.getAttribute("aria-label") || "").trim()))) return box;
    return null;
  }
  function draftBoxes() {
    const boxes = new Set(document.querySelectorAll(DRAFT_FIELDS));
    for (const el of [...boxes]) {
      const card = draftCard(el);
      if (card) card.querySelectorAll('textarea, input:not([type]), input[type="text"], input[type="email"], [contenteditable="true"]').forEach((b) => boxes.add(b));
    }
    return [...boxes].filter((b) => !b.closest("#pii-veil-root"));
  }
  const boxValue = (el) => (el.isContentEditable ? el.innerText : el.value);
  function unmaskDraftFields() {
    if (!enabled || draftPause || claudeView || !shield.mapping().length) return;
    const writing = claudeWriting();
    draftBoxes().forEach((el) => {
      if (el === document.activeElement || el.contains(document.activeElement)) return; // don't fight the user while typing
      const v = boxValue(el), seen = draftSeen.get(el);
      const known = settled.has(v) && !writing;
      if (!known && (!seen || seen.v !== v)) { draftSeen.set(el, { v, since: Date.now() }); return; }
      if (!known && (writing || Date.now() - seen.since < 2000)) return; // still being written
      const real = shield.unmask(v);
      if (real === v) return;
      if (el.isContentEditable) {
        // swap word by word in its text, so the box keeps its own structure
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) { const t = walker.currentNode, r = shield.unmask(t.nodeValue); if (r !== t.nodeValue) { swapped.set(t, { fake: t.nodeValue, real: r }); t.nodeValue = r; } }
        draftSeen.set(el, { v: boxValue(el), since: Date.now() });
        return;
      }
      draftSeen.set(el, { v: real, since: Date.now() });
      settled.add(v);
      swapped.set(el, { fake: v, real });
      setBoxValue(el, real);
    });
  }
  function setBoxValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value); // works with React-controlled boxes
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // Picking another draft version (A/B): check the box right away instead of on the next tick
  window.addEventListener("click", (e) => {
    if (!enabled || !claudeView || !e.target.closest || e.target.closest("#pii-veil-root")) return;
    if (draftBoxes().some((el) => { const c = draftCard(el); return c && c.contains(e.target); }))
      [40, 200].forEach((ms) => setTimeout(refakeDrafts, ms));
  }, true);
  setInterval(() => {
    unmaskDraftFields();
    if (enabled && claudeView && shield.mapping().length) refakeDrafts();
    // browser tab title ("Reply to Dorian Kingsley - Claude")
    if (enabled && !claudeView && shield.mapping().length) {
      const t = shield.unmask(document.title);
      if (t !== document.title) { fakeTitle = document.title; document.title = t; }
      const title = t.replace(/\s*[-–]\s*Claude\s*$/, "").trim();
      const fresh = document.title !== titleAtSwitch || Date.now() - switchedAt > 3000;
      if (fresh && currentKey && currentKey !== "new" && title && title !== chatTitle && !/^(new (chat|session)|claude)$/i.test(title)) {
        chatTitle = title; save();
      }
    }
  }, 800);

  // Other boxes that send text to Claude: "Use this version" on a draft card,
  // and "Save" when you edit an earlier message. Before those buttons act,
  // put the fakes back into their boxes (and hide any new real names you typed).
  const SAVE_LABEL = /^(use this version|save|send|submit|update)$/i;
  const isComposerBtn = (btn) => btn === sendButton();
  function fieldsNear(btn) {
    let box = btn.parentElement;
    for (let i = 0; i < 7 && box; i++, box = box.parentElement) {
      const f = [...box.querySelectorAll('textarea, input[type="text"], [contenteditable="true"]')]
        .filter((el) => el !== composer() && !el.closest("#pii-veil-root"));
      if (f.length) return f;
    }
    return [];
  }
  const fieldValue = (el) => (el.isContentEditable ? composerText(el) : el.value);
  async function setField(el, text) {
    if (el.isContentEditable) return replaceComposer(el, text);
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  async function protectFieldsThenClick(btn) {
    // "Use this version" only copies the draft into the message box; nothing is sent yet
    const copiesToBox = /use this version/i.test((btn.innerText || btn.getAttribute("aria-label") || "").trim());
    draftPause = true;
    try {
      let n = 0;
      for (const el of fieldsNear(btn)) {
        const v = fieldValue(el);
        let found = [];
        if (llm.on && v.trim()) {
          toast("🔎 Local AI is checking…", false, 0);
          const res = await askLocalAI(v);
          if (!res.ok) { toast(localAIProblem(res), true); return; }
          found = res.entities;
        }
        const { text: m, entities } = maskText(v, found);
        if (entities.length && m !== v) { await setField(el, m); n += entities.length; if (!copiesToBox) lastSent = m; }
      }
      save(); render();
      if (n && copiesToBox) toast("🛡 The draft is in the message box with fake names. That's what Claude will see; the reply will show the real names.");
      else if (n) toast(`🛡 Hid ${n} item${n > 1 ? "s" : ""} before saving to Claude`);
      await sleep(120);
      bypass = true;
      try { btn.click(); } finally { bypass = false; }
    } finally {
      setTimeout(() => { draftPause = false; }, 1500);
    }
  }
  window.addEventListener("click", (e) => {
    if (bypass || !enabled) return;
    const btn = e.target.closest && e.target.closest("button");
    if (!btn || isComposerBtn(btn) || btn.closest("#pii-veil-root")) return;
    const label = (btn.innerText || btn.getAttribute("aria-label") || "").trim();
    if (!SAVE_LABEL.test(label)) return;
    const risky = fieldsNear(btn).some((el) => llm.on ? fieldValue(el).trim() : maskText(fieldValue(el)).text !== fieldValue(el));
    if (!risky) return;
    stop(e);
    protectFieldsThenClick(btn);
  }, true);
  // Enter inside an edit-message box works like its Save button
  window.addEventListener("keydown", (e) => {
    if (bypass || !enabled || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    const el = e.target;
    if (!el || el === composer() || (composer() && composer().contains(el))) return;
    if (!(el.tagName === "TEXTAREA" || el.isContentEditable) || (el.getAttribute("aria-label") || "").startsWith("Draft")) return;
    if (!llm.on && maskText(fieldValue(el)).text === fieldValue(el)) return;
    let box = el.parentElement, btn = null;
    for (let i = 0; i < 7 && box && !btn; i++, box = box.parentElement)
      btn = [...box.querySelectorAll("button")].find((b) => SAVE_LABEL.test((b.innerText || b.getAttribute("aria-label") || "").trim()));
    if (!btn) return;
    stop(e);
    protectFieldsThenClick(btn);
  }, true);

  // copying Claude's answer: give the user the real values
  document.addEventListener("copy", (e) => {
    if (!enabled || claudeView) return; // Claude's view: copy what's on screen (the fakes)
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || skip(sel.anchorNode && sel.anchorNode.parentElement)) return;
    const txt = sel.toString();
    const real = shield.unmask(txt);
    if (real !== txt) { e.clipboardData.setData("text/plain", real); e.preventDefault(); }
  }, true);

  // Claude's own "Copy" buttons: clipboard-bridge.js (in the page) asks us for the real text
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data.piiVeilAsk !== "string" || !Array.isArray(e.data.texts)) return;
    const texts = e.data.texts.map((t) => { t = String(t); try { return enabled && !claudeView ? shield.unmask(t) : t; } catch (_) { return t; } });
    window.postMessage({ piiVeilReply: e.data.piiVeilAsk, texts }, location.origin);
  });

  // ------------------------------------------------------------ files / images warning
  const warnFiles = () => toast("⚠️ pii-veil can't check files or images yet. Anything inside them goes to Claude unmasked.", true);
  window.addEventListener("change", (e) => { if (enabled && e.target.type === "file" && e.target.files && e.target.files.length) warnFiles(); }, true);
  window.addEventListener("drop", (e) => { if (enabled && e.dataTransfer && e.dataTransfer.files.length) warnFiles(); }, true);
  window.addEventListener("paste", (e) => { if (enabled && e.isTrusted && e.clipboardData && e.clipboardData.files.length) warnFiles(); }, true);

  // ------------------------------------------------------------ UI (shadow DOM, so claude.ai styles don't clash)
  const host = document.createElement("div");
  host.id = "pii-veil-root";
  const ui = host.attachShadow({ mode: "open" });
  ui.innerHTML = `
  <style>
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    .badge { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; display: flex; align-items: center; gap: 6px;
      padding: 7px 12px; border-radius: 999px; border: 1px solid #c7d2fe; background: #eef2ff; color: #3730a3;
      font-size: 13px; font-weight: 600; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.12); }
    .badge.off { background: #f4f4f5; color: #71717a; border-color: #d4d4d8; }
    .badge.view { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
    .levels { display: flex; border: 1px solid #d4d4d8; border-radius: 8px; overflow: hidden; }
    .lvl { flex: 1; border: none; border-radius: 0; padding: 6px 0; background: #fff; color: #52525b; }
    .lvl + .lvl { border-left: 1px solid #d4d4d8; }
    .lvl.on { background: #4f46e5; color: #fff; font-weight: 600; }
    .segs { display: flex; border: 1px solid #d4d4d8; border-radius: 8px; overflow: hidden; }
    .seg { flex: 1; border: none; border-radius: 0; padding: 6px 4px; background: #fff; color: #52525b; }
    .seg + .seg { border-left: 1px solid #d4d4d8; }
    .seg.on { background: #4f46e5; color: #fff; font-weight: 600; }
    #levelText.strict { color: #92400e; }
    .viewrow { margin: 10px 0 4px; padding: 10px; border: 1px solid #e4e4e7; border-radius: 10px; background: #fafafa; }
    .viewrow .sub { margin: 2px 0 0; font-size: 12px; }
    .switch:disabled { opacity: .4; cursor: not-allowed; }
    .banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647; display: flex; align-items: center; gap: 8px;
      background: #fef3c7; color: #78350f; border: 1px solid #fcd34d; border-radius: 10px; padding: 8px 12px; font-size: 13px; box-shadow: 0 4px 14px rgba(0,0,0,.15); }
    .banner[hidden] { display: none; }
    .banner button { border-color: #d97706; color: #92400e; background: #fff; }
    .panel { position: fixed; right: 16px; bottom: 60px; z-index: 2147483646; width: 380px; max-height: 72vh; overflow: auto;
      background: #fff; color: #18181b; border: 1px solid #e4e4e7; border-radius: 12px; padding: 14px;
      box-shadow: 0 8px 30px rgba(0,0,0,.18); font-size: 13px; display: none; }
    .panel.open { display: block; }
    h3 { margin: 0 0 2px; font-size: 15px; } h4 { margin: 14px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #52525b; }
    .sub { color: #71717a; margin: 0 0 8px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    pre { white-space: pre-wrap; word-break: break-word; background: #fafafa; border: 1px solid #e4e4e7; border-radius: 8px;
      padding: 8px; margin: 0; max-height: 160px; overflow: auto; font: 12px/1.45 ui-monospace, Consolas, monospace; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; } td { padding: 3px 4px; border-bottom: 1px solid #f4f4f5; vertical-align: top; word-break: break-all; }
    td.arrow { color: #a1a1aa; width: 16px; } td.fake { color: #3730a3; }
    td.x { width: 24px; text-align: right; } button.forget { border: none; background: none; color: #a1a1aa; padding: 0 4px; font-size: 12px; }
    button.forget:hover { color: #b91c1c; }
    /* header and All-chats tools stay put while the panel scrolls */
    .head { position: sticky; top: -14px; z-index: 3; background: #fff; margin: -14px -14px 0; padding: 14px 14px 0; }
    .tools { position: sticky; top: var(--headH, 80px); z-index: 2; background: #fff; margin: 0 -14px; padding: 4px 14px 6px;
      border-bottom: 1px solid #f4f4f5; }
    .tabs { display: flex; gap: 4px; margin: 10px 0 4px; border-bottom: 1px solid #e4e4e7; }
    .tab { border: none; background: none; border-radius: 0; padding: 6px 10px; font-size: 13px; color: #71717a; border-bottom: 2px solid transparent; margin-bottom: -1px; }
    .tab.active { color: #3730a3; border-bottom-color: #4f46e5; font-weight: 600; }
    .pw { position: relative; } .pw input { padding-right: 34px !important; }
    .eye { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); border: none; background: none; padding: 4px; color: #71717a; line-height: 0; }
    .eye:hover { color: #3730a3; } .eye .slash { display: none; } .eye.on .slash { display: inline; }
    input.search { margin: 2px 0 6px; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    .grp { margin: 8px 0 2px; font-size: 11px; font-weight: 600; color: #52525b; }
    .grp span { font-weight: 400; color: #a1a1aa; }
    details.chat { border: 1px solid #e4e4e7; border-radius: 8px; margin: 6px 0; padding: 4px 8px; }
    details.chat summary { cursor: pointer; font-size: 12px; font-weight: 600; padding: 2px 0; }
    details.chat summary .n { font-weight: 400; color: #71717a; }
    details.chat.here { border-color: #a5b4fc; background: #eef2ff; }
    details.chat.other { border-color: #c4b5fd; background: #faf5ff; }
    .herebadge.other { color: #6b21a8; background: #f3e8ff; }
    button.gotab { border: none; background: none; padding: 0; font-size: 11px; color: #6b21a8; cursor: pointer; }
    .hint { color: #a1a1aa; }
    .herebadge { font-size: 10px; font-weight: 600; color: #3730a3; background: #e0e7ff; border-radius: 999px; padding: 1px 7px; margin-left: 2px; }
    .allbtns { margin: 0 0 2px; } button.mini { font-size: 11px; padding: 2px 8px; }
    details.chat .meta { font-size: 11px; color: #71717a; margin: 0 0 4px; }
    button.forgetchat { border: none; background: none; padding: 0; font-size: 11px; color: #b91c1c; cursor: pointer; }
    button.forgetchat.armed { font-weight: 600; text-decoration: underline; }
    details.chat .open { font-size: 11px; color: #4f46e5; text-decoration: none; }
    mark { background: #fef08a; color: inherit; padding: 0; }
    input.field { width: 100%; border: 1px solid #d4d4d8; border-radius: 8px; padding: 6px 8px; font-size: 12px; font-family: ui-monospace, Consolas, monospace; }
    .fix { margin-top: 8px; padding: 8px 10px; border: 1px solid #fcd34d; background: #fffbeb; border-radius: 8px; font-size: 12px; color: #78350f; }
    .fix pre { margin: 6px 0; padding: 6px; background: #fff; border-radius: 6px; font-size: 11px; white-space: pre-wrap; }
    ol.steps { padding-left: 18px; margin: 4px 0 0; } ol.steps li { margin: 2px 0; }
    code { font: 11px ui-monospace, Consolas, monospace; background: #f4f4f5; padding: 1px 4px; border-radius: 4px; }
    input[type=password], input.shown { width: 100%; border: 1px solid #d4d4d8; border-radius: 8px; padding: 6px 8px; font-size: 12px; }
    textarea { width: 100%; min-height: 60px; border: 1px solid #d4d4d8; border-radius: 8px; padding: 6px; font-size: 12px; resize: vertical; }
    button { border: 1px solid #d4d4d8; background: #fff; border-radius: 8px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
    button.primary { background: #4f46e5; color: #fff; border-color: #4f46e5; }
    button.danger { color: #b91c1c; }
    .switch { position: relative; width: 38px; height: 22px; border-radius: 999px; background: #d4d4d8; cursor: pointer; border: none; padding: 0; }
    .switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: left .15s; }
    .switch.on { background: #4f46e5; } .switch.on::after { left: 19px; }
    .muted { color: #a1a1aa; font-style: italic; }
    .toast { position: fixed; left: 50%; bottom: 90px; transform: translateX(-50%); z-index: 2147483647; max-width: 520px;
      background: #18181b; color: #fff; padding: 9px 14px; border-radius: 10px; font-size: 13px; opacity: 0; transition: opacity .2s; pointer-events: none; }
    .toast.show { opacity: 1; } .toast.warn { background: #b45309; }
  </style>
  <div class="badge" id="badge"></div>
  <div class="panel" id="panel">
    <div class="head" id="head">
    <div class="row"><h3>🛡 pii-veil</h3><button class="switch" id="toggle" title="Turn protection on/off"></button></div>
    <div class="tabs" role="tablist">
      <button class="tab active" role="tab" data-tab="protect">Protection</button>
      <button class="tab" role="tab" data-tab="ai">Local AI</button>
      <button class="tab" role="tab" data-tab="backup">Backup</button>
    </div>
    </div>
    <section id="tab-protect">
      <p class="sub">Claude only receives fake names and details. You see the real ones.</p>
      <h4>Privacy level</h4>
      <div class="levels" role="radiogroup">
        <button class="lvl" data-level="1" role="radio">Basic</button>
        <button class="lvl" data-level="2" role="radio">Standard</button>
        <button class="lvl" data-level="3" role="radio">Strict</button>
      </div>
      <p class="sub" id="levelText" style="margin-top:6px"></p>
      <div class="row viewrow"><div><b>👁 Show the chat as Claude sees it</b><br><span class="sub">Every message, title and draft with the names Claude actually got.</span></div>
        <button class="switch" id="viewToggle" title="Show the chat as Claude sees it"></button></div>
      <h4>What Claude saw (last message)</h4>
      <pre id="last"></pre>
      <h4>Hidden in this chat (real → fake)</h4>
      <input type="search" id="mapSearch" class="field search" placeholder="Search real or fake…" hidden>
      <div id="map"></div>
      <h4>Always hide these names</h4>
      <p class="sub">One per line. For people the built-in list doesn't know.</p>
      <textarea id="names" placeholder="e.g.&#10;Jane Doe&#10;Acme Logistics"></textarea>
      <div class="row" style="margin-top:6px"><button class="primary" id="saveNames">Save list</button>
        <button class="danger" id="clear">Forget all in this chat</button></div>
    </section>
    <section id="tab-ai" hidden>
      <p class="sub">A small AI model on <b>your own computer</b> reads each message before it's sent and finds names, companies, addresses and ID numbers the built-in rules miss. Nothing leaves your computer.</p>
      <div class="row viewrow"><div><b>🤖 Use local AI to find more</b><br><span class="sub" id="aiCost">Each message takes a moment longer.</span></div>
        <button class="switch" id="aiToggle" title="Use the local AI"></button></div>
      <h4>Which local AI</h4>
      <div class="segs" role="radiogroup">
        <button class="seg eng" data-engine="gliner" role="radio">Built-in (no install)</button>
        <button class="seg eng" data-engine="ollama" role="radio">Ollama app</button>
      </div>
      <div id="glinerBox">
        <p class="sub" style="margin-top:6px">A name-finding model (GLiNER) that runs inside pii-veil. It's downloaded once from Hugging Face; after that your messages are checked on this computer only.</p>
        <h4>Model size</h4>
        <div class="segs" role="radiogroup">
          <button class="seg gsize" data-size="small" role="radio">Accurate · 327 MB</button>
          <button class="seg gsize" data-size="edge" role="radio">Fast · 181 MB</button>
        </div>
        <div class="row" style="margin-top:8px"><button id="gDownload" class="primary">Download</button><button id="gCheck">Check</button><button id="gSpeed">Speed test</button><button id="gForget" class="danger">Remove</button></div>
        <p class="sub" id="gStatus" style="margin-top:8px"></p>
      </div>
      <p class="sub" id="aiSpeed"></p>
      <div id="ollamaBox">
      <h4>Model</h4>
      <input type="text" id="aiModel" class="field" spellcheck="false">
      <h4>Address</h4>
      <input type="text" id="aiUrl" class="field" spellcheck="false">
      <div class="row" style="margin-top:8px"><button id="aiTest">Test connection</button><button id="aiSave">Save</button></div>
      <p class="sub" id="aiStatus" style="margin-top:8px"></p>
      <div id="aiFix" class="fix" hidden><b>One-time fix:</b> Ollama only accepts requests from apps it trusts.
        In Command Prompt run:<pre>setx OLLAMA_ORIGINS "chrome-extension://*"</pre>
        then quit Ollama (right-click its icon near the clock → Quit) and open it again.</div>
      <h4>First-time setup</h4>
      <ol class="sub steps"><li>Install Ollama from <b>ollama.com/download</b> and open it.</li>
        <li>In Command Prompt run <code>ollama pull qwen2.5:3b</code> (about 2 GB, once).</li>
        <li>Click <b>Test connection</b>, then turn the switch on.</li></ol>
      </div>
    </section>
    <section id="tab-backup" hidden>
      <h4>All chats</h4>
      <p class="sub" id="allSummary"></p>
      <div class="tools" id="allTools">
        <input type="search" id="allSearch" class="field search" placeholder="Search all chats, e.g. a name or company…">
        <div class="row allbtns"><span></span><span><button id="expandAll" class="mini">▾ Expand all</button> <button id="collapseAll" class="mini">▸ Collapse all</button></span></div>
      </div>
      <div id="allChats"></div>
      <p class="sub">Your real ↔ fake lists live only in this browser. Export an encrypted cheatsheet so you can restore the real names on another computer. <span id="lastBackup"></span></p>
      <h4>Export</h4>
      <p class="sub">Downloads one file. Double-click it any time to see your real names; it asks for this password.</p>
      <div class="pw"><input type="password" id="pw1" placeholder="Password (at least 8 characters)" autocomplete="new-password"><button class="eye" type="button" data-for="pw1" title="Show password" aria-label="Show password"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><line class="slash" x1="3" y1="3" x2="21" y2="21"/></svg></button></div>
      <div class="pw" style="margin-top:6px"><input type="password" id="pw2" placeholder="Repeat password" autocomplete="new-password"><button class="eye" type="button" data-for="pw2" title="Show password" aria-label="Show password"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><line class="slash" x1="3" y1="3" x2="21" y2="21"/></svg></button></div>
      <div class="row" style="margin-top:8px"><button class="primary" id="export">💾 Export cheatsheet</button></div>
      <h4>Import</h4>
      <p class="sub">On a new computer: type the cheatsheet's password, then choose the file.</p>
      <div class="pw"><input type="password" id="pw3" placeholder="Cheatsheet password" autocomplete="current-password"><button class="eye" type="button" data-for="pw3" title="Show password" aria-label="Show password"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><line class="slash" x1="3" y1="3" x2="21" y2="21"/></svg></button></div>
      <div class="row" style="margin-top:8px"><button id="import">📂 Import cheatsheet</button></div>
      <input type="file" id="importFile" accept=".html,.htm,.enc,.json,text/plain,text/html" style="display:none">
    </section>
  </div>
  <div class="banner" id="banner" hidden>👁 <b>Claude's view.</b> This is exactly what Claude received: no real names.
    <button id="bannerBack">Back to real names</button></div>
  <div class="toast" id="toast"></div>`;
  const $ = (id) => ui.getElementById(id);
  (document.body || document.documentElement).appendChild(host);

  ui.querySelectorAll(".tab").forEach((t) => (t.onclick = () => {
    ui.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
    $("tab-protect").hidden = t.dataset.tab !== "protect";
    $("tab-backup").hidden = t.dataset.tab !== "backup";
    $("tab-ai").hidden = t.dataset.tab !== "ai";
    if (t.dataset.tab === "ai" && llm.engine === "gliner") glinerStatus();
    renderAllChats();
    refreshElsewhere();
  }));
  ui.querySelectorAll(".eye").forEach((b) => (b.onclick = () => {
    const input = $(b.dataset.for), show = input.type === "password";
    input.type = show ? "text" : "password";
    input.classList.toggle("shown", show);
    b.classList.toggle("on", show);
    b.title = b.ariaLabel = show ? "Hide password" : "Show password";
  }));
  const hidePasswords = () => ["pw1", "pw2", "pw3"].forEach((id) => {
    $(id).value = ""; $(id).type = "password"; $(id).classList.remove("shown");
  }) || ui.querySelectorAll(".eye").forEach((b) => b.classList.remove("on"));

  $("mapSearch").oninput = () => render();
  $("allSearch").oninput = () => {
    // searching opens the chats that match; clearing goes back to just the open chat
    openChats.clear();
    renderAllChats();
    if ($("allSearch").value.trim()) shownIds.forEach((id) => openChats.add(id));
    else if (currentKey) openChats.add(currentKey);
    renderAllChats();
  };
  $("expandAll").onclick = () => { shownIds.forEach((id) => openChats.add(id)); renderAllChats(); };
  $("collapseAll").onclick = () => { openChats.clear(); renderAllChats(); };

  ui.querySelectorAll(".lvl").forEach((b) => (b.onclick = () => {
    level = +b.dataset.level; save(); render();
    toast(`Privacy level: ${LEVELS[level].name}. Applies to your next messages.`);
  }));
  $("viewToggle").onclick = () => { if (enabled) showClaudeView(!claudeView); };

  // ---- local AI tab
  function aiStatus(msg, fix) { $("aiStatus").textContent = msg; $("aiFix").hidden = !fix; }
  function gStatus(msg) { $("gStatus").textContent = msg; }
  let gPoll = 0;
  async function glinerStatus() {
    const r = await gliner("status");
    if (!r.ok) { gStatus("⚠️ " + (r.error || "the built-in model couldn't start")); return r; }
    const mb = (n) => Math.round(n / 1e6);
    const text = {
      missing: `Not downloaded yet (${SIZES[llm.size].mb} MB, once). Click Download.`,
      downloading: `Downloading… ${mb(r.got)} of ${mb(r.bytes)} MB (${Math.floor((100 * r.got) / r.bytes)}%)`,
      verifying: "Checking the downloaded file…",
      loading: "Starting the model…",
      downloaded: "✅ Downloaded. It starts when you turn Local AI on.",
      ready: "✅ Ready. Messages are checked on this computer.",
      failed: "⚠️ " + (r.error || "it didn't work") + ". Click Download to try again.",
    }[r.phase] || r.phase;
    gStatus(text);
    if (r.phase === "missing" && (warmState || lastCheck)) { warmState = ""; lastCheck = 0; render(); }
    clearTimeout(gPoll);
    if (["downloading", "verifying", "loading"].includes(r.phase)) gPoll = setTimeout(glinerStatus, 500);
    return r;
  }
  async function glinerReady(download) {
    if (download) { setTimeout(glinerStatus, 300); }
    const res = await gliner("load", { download: !!download });
    await glinerStatus();
    if (res.ok) warmState = "ready";
    return res;
  }
  ui.querySelectorAll(".eng").forEach((b) => (b.onclick = () => {
    if (llm.engine === b.dataset.engine) return;
    llm.engine = b.dataset.engine; llm.on = false; warmState = ""; save(); render();
    if (llm.engine === "gliner") glinerStatus();
    toast(llm.engine === "gliner" ? "Built-in model selected. Turn Local AI on to use it." : "Ollama selected. Test the connection, then turn Local AI on.");
  }));
  ui.querySelectorAll(".gsize").forEach((b) => (b.onclick = () => {
    if (llm.size === b.dataset.size) return;
    // Local AI stays on: the new size is used if it's downloaded; if not, messages are held until you download it
    llm.size = b.dataset.size; warmState = ""; lastCheck = 0; save(); render();
    glinerStatus().then((r) => {
      if (!llm.on || llm.engine !== "gliner") return;
      if (r.ok && r.phase === "missing") toast(`${SIZES[llm.size].name} isn't downloaded yet. Local AI is still on, so messages won't be sent until you click Download or turn Local AI off.`, true);
      else { warmUp(); toast(`🤖 Now checking with ${SIZES[llm.size].name}.`); }
    });
  }));
  $("gDownload").onclick = async () => {
    const r = await glinerReady(true);
    if (r.ok) toast(llm.on && llm.engine === "gliner" ? "✅ Built-in model ready. Local AI is on: messages are checked with it again." : "✅ Built-in model ready. Turn Local AI on to use it.");
    else toast("⚠️ Download didn't work: " + (r.error || r.status), true);
  };
  $("gCheck").onclick = glinerStatus;
  // Same 5 messages, 3 rounds each, on the model size that's picked: run it on both sizes to compare.
  const SPEED_TEXTS = [
    "Call john smith 9123 4567 and zephra ondo. Client: Tan & Co, 12 Orchard Road, account AC-77821. Also cc Bernadette Okonkwo.",
    "Summarise: our designer xiaoling from Brightwave Studios met kofi mensah at 88 Robinson Road to discuss invoice INV-2024-0331.",
    "Please draft a reply to John Smith (john.smith@acme-logistics.com, +65 9123 4567). His parcel for order 48213 never arrived and his colleague sarah tan already chased twice.",
    "jessica wong - finance @ Marina Holdings, jess.wong@marinaholdings.com, 91234567\nKevin Ng (BrightPath) kevin.ng@brightpath.com tel 6588 2211\nemily chen, emily.chen@@lumen.sg, mobile: +65 8222 3344\nRobert Tan / Tan & Co / rtan@tanco.sg / 9000 111",
    "Hi team, Aarav Nair from Kestrel Freight will visit the Jurong warehouse on Friday with Siew Ling Ong. Ticket 55120.",
  ];
  $("gSpeed").onclick = async () => {
    const size = llm.size, name = SIZES[size].name;
    const st = await glinerStatus();
    if (st.ok && st.phase === "missing") return toast(`Download ${name} first, then run the speed test.`, true);
    gStatus(`Speed test (${name}): starting the model…`);
    const ready = await gliner("load", { download: false });
    if (!ready.ok) return gStatus("⚠️ Speed test: the model couldn't start (" + (ready.error || ready.status) + ")");
    await gliner("detect", { text: "warm up" });
    const times = []; let found = 0;
    for (let round = 0; round < 3; round++)
      for (const [i, text] of SPEED_TEXTS.entries()) {
        gStatus(`Speed test (${name}): ${round * SPEED_TEXTS.length + i + 1} of ${3 * SPEED_TEXTS.length}…`);
        const t0 = performance.now();
        const res = await gliner("detect", { text });
        if (!res.ok) return gStatus("⚠️ Speed test stopped: " + (res.error || res.status));
        times.push(performance.now() - t0);
        if (round === 0) found += (res.entities || []).length;
      }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    llm.speed = Object.assign({}, llm.speed, { [size]: { avg: Math.round(avg), slowest: Math.round(times[times.length - 1]), found, at: Date.now() } });
    save();
    const line = (k) => llm.speed[k] ? `${SIZES[k].name}: ${(llm.speed[k].avg / 1000).toFixed(2)} s per message (slowest ${(llm.speed[k].slowest / 1000).toFixed(2)} s), ${llm.speed[k].found} items found` : `${SIZES[k].name}: not tested yet`;
    gStatus(`⏱ Speed test, 5 messages × 3 rounds. ${line("small")}. ${line("edge")}.`);
  };
  $("gForget").onclick = async () => {
    await gliner("forget"); aiCache.clear(); warmState = ""; lastCheck = 0; render(); glinerStatus();
    // Local AI stays on: messages are held back (not sent with the rules only) until you download it again or turn Local AI off
    toast(llm.engine === "gliner" && llm.on
      ? "Removed the model from this computer. Local AI is still on, so messages won't be sent until you click Download again or turn Local AI off."
      : "Removed the downloaded model from this computer.", llm.engine === "gliner" && llm.on);
  };
  async function testLocalAI() {
    llm.url = $("aiUrl").value.trim() || llm.url;
    llm.model = $("aiModel").value.trim() || llm.model;
    aiStatus("Checking…");
    const res = await new Promise((resolve) => {
      try { chrome.runtime.sendMessage({ type: "llm-status", url: llm.url }, (r) => resolve(r || { ok: false, status: "offline" })); }
      catch (e) { resolve({ ok: false, status: "offline", error: e.message }); }
    });
    if (!res.ok) {
      if (res.status === 403) aiStatus("⚠️ Ollama is running but blocked pii-veil.", true);
      else if (res.status === "not-local") aiStatus("⚠️ " + res.error);
      else aiStatus("⚠️ Can't reach the local AI. Is the Ollama app open? (see setup below)");
      return false;
    }
    const has = res.models.some((m) => m === llm.model || m === llm.model + ":latest");
    if (!has) {
      aiStatus(`⚠️ Ollama is running, but "${llm.model}" isn't installed. In Command Prompt run: ollama pull ${llm.model}` +
        (res.models.length ? ` (installed: ${res.models.join(", ")})` : ""));
      return false;
    }
    aiStatus(`✅ Connected. "${llm.model}" is ready.`);
    return true;
  }
  $("aiTest").onclick = testLocalAI;
  $("aiSave").onclick = () => {
    llm.url = $("aiUrl").value.trim() || llm.url; llm.model = $("aiModel").value.trim() || llm.model;
    save(); render(); toast("Saved local AI settings");
  };
  $("aiToggle").onclick = async () => {
    if (llm.on) { llm.on = false; warmState = ""; save(); render(); return toast("Local AI is off: built-in rules only"); }
    if (llm.engine === "gliner") {
      const st = await glinerStatus();
      if (st.ok && st.phase === "missing") return toast(`Download the built-in model first (${SIZES[llm.size].mb} MB, once): click Download below.`, true);
      gStatus("Starting the model…");
      const r = await glinerReady(false);
      if (!r.ok) return toast("⚠️ The built-in model couldn't start: " + (r.error || r.status), true);
      llm.on = true; save(); render();
      return toast("🤖 Local AI is on: the built-in model checks each message before it's sent");
    }
    if (await testLocalAI()) { llm.on = true; save(); render(); warmUp(); toast("🤖 Local AI is on: it checks each message before it's sent"); }
    else toast("Local AI couldn't be turned on: see the Local AI tab.", true);
  };
  $("bannerBack").onclick = () => showClaudeView(false);

  // the tools row sits right under the header, whatever height the header has
  new ResizeObserver(() => $("panel").style.setProperty("--headH", ($("head").offsetHeight - 14) + "px")).observe($("head"));

  $("badge").onclick = () => { $("panel").classList.toggle("open"); render(); refreshElsewhere(); };
  $("toggle").onclick = () => { if (enabled && claudeView) showClaudeView(false); enabled = !enabled; save(); render(); toast(enabled ? "🛡 pii-veil is ON" : "pii-veil is OFF: messages go to Claude unmasked", !enabled); };
  // ---- cheatsheet export / import
  const allData = () => {
    save();
    return { exported: new Date().toLocaleString(), chats, known, names, legacy };
  };
  $("export").onclick = async () => {
    const pw = $("pw1").value;
    if (pw.length < 8) return toast("Choose a password of at least 8 characters.", true);
    if (pw !== $("pw2").value) return toast("The two passwords don't match.", true);
    try {
      $("export").disabled = true;
      const { markdown, items } = buildCheatsheet(allData());
      const encrypted = await encryptText(markdown, pw);
      const template = await (await fetch(chrome.runtime.getURL("open-cheatsheet.html"))).text();
      const file = makeSelfOpening(template, encrypted);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([file], { type: "text/html" }));
      a.download = `pii-veil-cheatsheet-${new Date().toISOString().slice(0, 10)}.html`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      lastBackup = new Date().toLocaleString();
      store.set({ veilLastBackup: lastBackup });
      hidePasswords();
      render();
      toast(`💾 Exported ${items} hidden item${items === 1 ? "" : "s"}. Double-click the file to see your real names. Keep it and your password safe: without the password it can't be opened.`);
    } catch (e) {
      toast(`⚠️ Export failed: ${e.message}`, true);
    } finally { $("export").disabled = false; }
  };
  $("import").onclick = () => {
    if ($("pw3").value.length < 1) return toast("Type the cheatsheet's password first, then choose the file.", true);
    $("importFile").value = "";
    $("importFile").click();
  };
  $("importFile").onchange = async () => {
    const file = $("importFile").files[0];
    if (!file) return;
    try {
      const data = parseCheatsheet(await decryptText(await file.text(), $("pw3").value));
      let added = 0, kept = 0;
      for (const [id, c] of Object.entries(data.chats || {})) {
        const mine = chats[id];
        const mineEmpty = !mine || !new Shield(mine.state).mapping().length;
        if (mineEmpty) { chats[id] = c; added++; } else kept++;
      }
      known = Object.assign({}, data.known || {}, known);
      names = [...new Set([...names, ...(data.names || [])])];
      if (!legacy && data.legacy) legacy = data.legacy;
      cache.clear();
      hidePasswords();
      switchChat(true); // load the restored list for the open chat first...
      save();           // ...then save, so the empty list can't overwrite it
      toast(`📂 Restored ${added} chat${added === 1 ? "" : "s"}` + (kept ? ` (kept ${kept} that already had data here)` : "") + ". Real names will show again.");
    } catch (e) {
      const why = e.message === "WRONG_PASSWORD" ? "wrong password" : e.message === "NOT_A_CHEATSHEET" ? "this isn't a pii-veil cheatsheet file" : e.message;
      toast(`⚠️ Import failed: ${why}.`, true);
    }
  };

  $("saveNames").onclick = () => {
    names = $("names").value.split("\n").map((s) => s.trim()).filter(Boolean);
    save(); toast(`Saved ${names.length} name${names.length === 1 ? "" : "s"} to always hide`);
  };
  let armed = false;
  $("clear").onclick = () => {
    if (!armed) { armed = true; $("clear").textContent = "Click again to confirm"; setTimeout(() => { armed = false; $("clear").textContent = "Forget all in this chat"; }, 3000); return; }
    armed = false; $("clear").textContent = "Forget all in this chat";
    shield = new Shield(); lastSent = ""; save(); render();
    toast("Forgot all hidden items in this chat. Its old messages will show fake names now.");
  };

  function render() {
    if ($("levelText")) {
      ui.querySelectorAll(".lvl").forEach((b) => { const on = +b.dataset.level === level; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
      $("levelText").textContent = LEVELS[level].hides;
      $("levelText").className = "sub" + (level === 3 ? " strict" : "");
    }
    if ($("aiSpeed")) {
      const w = { loading: "⏳ Loading the model…", ready: llm.engine === "gliner" ? "✅ Model loaded." : "✅ Model loaded, stays ready for 30 minutes after each use.", failed: "⚠️ Couldn't load the model in advance." }[warmState] || "";
      $("aiSpeed").textContent = llm.on ? [w, lastCheck ? `Last check took ${lastCheck.toFixed(1)} s.` : ""].filter(Boolean).join(" ") : "";
    }
    if ($("aiToggle")) {
      $("aiToggle").className = "switch" + (llm.on ? " on" : "");
      ui.querySelectorAll(".eng").forEach((b) => { const on = b.dataset.engine === llm.engine; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
      ui.querySelectorAll(".gsize").forEach((b) => { const on = b.dataset.size === llm.size; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
      $("glinerBox").hidden = llm.engine !== "gliner";
      $("ollamaBox").hidden = llm.engine === "gliner";
      $("aiCost").textContent = llm.engine === "gliner" ? "Usually under a second per message." : "Each message takes a few seconds longer.";
      if (ui.activeElement !== $("aiModel")) $("aiModel").value = llm.model;
      if (ui.activeElement !== $("aiUrl")) $("aiUrl").value = llm.url;
    }
    if ($("viewToggle")) {
      $("viewToggle").className = "switch" + (claudeView ? " on" : "");
      $("viewToggle").disabled = !enabled;
      $("banner").hidden = !claudeView;
    }
    if ($("lastBackup")) $("lastBackup").textContent = lastBackup ? `Last export: ${lastBackup}.` : "Not exported yet.";
    const rows = shield.mapping();
    $("badge").className = "badge" + (!enabled ? " off" : claudeView ? " view" : "");
    $("badge").textContent = !enabled ? "pii-veil OFF" : claudeView ? "👁 Claude's view"
      : `🛡 pii-veil ON${rows.length ? ` · ${rows.length} hidden` : ""}`;
    $("toggle").className = "switch" + (enabled ? " on" : "");
    $("last").textContent = (lastSent || "").replace(/\n{3,}/g, "\n\n") || "Nothing sent yet.";
    $("last").className = lastSent ? "" : "muted";
    $("mapSearch").hidden = rows.length <= 15 && !$("mapSearch").value;
    $("map").innerHTML = groupedHtml(shield.mappingDetailed(), $("mapSearch").value, true);
    $("map").querySelectorAll("button.forget").forEach((b) => (b.onclick = () => {
      const real = b.dataset.real;
      shield.forget(real);
      const key = real.toLowerCase();
      for (const k of Object.keys(known)) if (k === key || k.split(/\s+/).includes(key)) delete known[k];
      save(); render();
      toast(`Forgot "${real}". Old messages with it will show the fake name now.`);
    }));
    if (ui.activeElement !== $("names")) $("names").value = names.join("\n");
    renderAllChats();
  }
  // Rows grouped by type; matching words highlighted; optional forget buttons.
  function groupedHtml(rows, query, withForget, showAll) {
    const q = (query || "").trim().toLowerCase();
    const hit = (t) => showAll || !q || t.toLowerCase().includes(q);
    const mark = (t) => {
      const h = escHtml(t);
      if (!q) return h;
      // highlight every match, not just the first
      let out = "", from = 0, low = t.toLowerCase(), i;
      while ((i = low.indexOf(q, from)) >= 0) { out += escHtml(t.slice(from, i)) + "<mark>" + escHtml(t.slice(i, i + q.length)) + "</mark>"; from = i + q.length; }
      return out + escHtml(t.slice(from));
    };
    const shown = rows.filter((r) => hit(r.real) || hit(r.fake));
    if (!shown.length) return '<span class="muted">' + (rows.length ? "No matches." : "Nothing hidden yet.") + "</span>";
    return GROUPS.map(([g, label]) => {
      const rs = shown.filter((r) => r.group === g);
      if (!rs.length) return "";
      return `<div class="grp">${label} <span>${rs.length}</span></div><table>` + rs.map((r) =>
        `<tr><td>${mark(r.real)}</td><td class="arrow">→</td><td class="fake">${mark(r.fake)}</td>` +
        (withForget ? `<td class="x"><button class="forget" data-real="${escHtml(r.real)}" title="Forget this item">✕</button></td>` : "") +
        "</tr>").join("") + "</table>";
    }).join("");
  }

  function markText(t, query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return escHtml(t);
    let out = "", from = 0, low = t.toLowerCase(), i;
    while ((i = low.indexOf(q, from)) >= 0) { out += escHtml(t.slice(from, i)) + "<mark>" + escHtml(t.slice(i, i + q.length)) + "</mark>"; from = i + q.length; }
    return out + escHtml(t.slice(from));
  }

  function ago(t) {
    const days = Math.floor((Date.now() - t) / 86400000);
    const date = new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return days < 1 ? "today" : days === 1 ? "yesterday" : days < 30 ? `${days} days ago (${date})` : `${date}, over a month ago`;
  }
  let armedChat = "";
  function wireForgetChat() {
    $("allChats").querySelectorAll("button.gotab").forEach((b) => (b.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      chrome.runtime.sendMessage({ type: "go-to-tab", tabId: +b.dataset.tab }, () => {});
    }));
    $("allChats").querySelectorAll("a.open").forEach((a) => (a.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      location.assign(a.href); // claude.ai loads the chat; pii-veil follows
    }));
    $("allChats").querySelectorAll("button.forgetchat").forEach((b) => (b.onclick = (e) => {
      e.preventDefault();
      const id = b.dataset.id;
      if (armedChat !== id) {
        armedChat = id;
        b.textContent = "Click again: delete its real names for good";
        b.classList.add("armed");
        setTimeout(() => { if (armedChat === id) { armedChat = ""; lastAllHtml = ""; renderAllChats(); } }, 4000);
        return;
      }
      armedChat = "";
      const title = (chats[id] || {}).title || "this chat";
      delete chats[id]; cache.delete(id); openChats.delete(id);
      save(); lastAllHtml = ""; renderAllChats(); render();
      toast(`Forgot "${title}". If you open it again, it will show the fake names.`);
    }));
  }

  function renderAllChats() {
    if (!$("allChats") || $("tab-backup").hidden) return;
    const q = $("allSearch").value;
    const all = Object.assign({}, chats);
    if (currentKey && currentKey !== "new" && !all[currentKey] && shield.mapping().length) all[currentKey] = { title: chatTitle };
    const list = Object.entries(all).map(([id, c]) => ({
      id, title: c.title || "Untitled chat", opened: c.opened || 0,
      rows: (id === currentKey ? shield : new Shield(JSON.parse(JSON.stringify(c.state)))).mappingDetailed(),
    }));
    if (legacy) list.push({ id: "", title: "Older chats (before version 0.2)", rows: new Shield(JSON.parse(JSON.stringify(legacy))).mappingDetailed() });
    const withItems = list.filter((c) => c.rows.length || c.id === currentKey)
      .sort((a, b) => (b.id === currentKey) - (a.id === currentKey)); // the open chat first
    const total = withItems.reduce((n, c) => n + c.rows.length, 0);
    $("allSummary").textContent = withItems.length
      ? `${withItems.length} chat${withItems.length === 1 ? "" : "s"} · ${total} hidden item${total === 1 ? "" : "s"}, stored only in this browser.`
      : "No hidden items yet.";
    const lq = q.trim().toLowerCase();
    const match = (c) => !lq || c.title.toLowerCase().includes(lq) || c.rows.some((r) => (r.real + " " + r.fake).toLowerCase().includes(lq));
    const shown = withItems.filter(match);
    shownIds = shown.map((c) => c.id || "legacy");
    const html = shown.length ? shown.map((c) => {
      const titleHit = !!lq && c.title.toLowerCase().includes(lq); // title matched: show the whole chat, still highlight
      const here = c.id && c.id === currentKey;
      const otherTab = c.id && !here ? elsewhere.get(c.id) : undefined;
      const isOpen = openChats.has(c.id || "legacy");
      return `<details class="chat${here ? " here" : otherTab !== undefined ? " other" : ""}" data-id="${escHtml(c.id || "legacy")}"${isOpen ? " open" : ""}><summary>${markText(c.title, q)} <span class="n">· ${c.rows.length}</span>` +
        (here ? ' <span class="herebadge">● This chat</span>'
          : otherTab !== undefined ? ` <span class="herebadge other">◐ Open in another tab</span> <button class="gotab" data-tab="${otherTab}">Go to tab ↗</button>`
          : c.id ? ` <a class="open" href="https://claude.ai/chat/${encodeURIComponent(c.id)}" target="_self">open ↗</a>` : "") + "</summary>" +
        `<div class="meta">${here ? "Open now" : otherTab !== undefined ? "Open now in another tab" : c.opened ? "Last opened " + ago(c.opened) : "Last opened: not recorded"}` +
        (c.id && !here && otherTab === undefined ? ` · <button class="forgetchat" data-id="${escHtml(c.id)}">🗑 Forget this chat</button>` : "") +
        (otherTab !== undefined ? ' · <span class="hint">close that tab to forget this chat</span>' : "") + "</div>" +
        groupedHtml(c.rows, q, false, titleHit) + "</details>";
    }).join("") : (withItems.length ? '<span class="muted">No matches.</span>' : "");
    if (html === lastAllHtml) return; // nothing changed: leave the list (and your clicks) alone
    lastAllHtml = html;
    $("allChats").innerHTML = html;
    $("allChats").querySelectorAll("details.chat").forEach((d) => d.addEventListener("toggle", () => {
      if (d.open) openChats.add(d.dataset.id); else openChats.delete(d.dataset.id);
    }));
    wireForgetChat();
  }
  let lastAllHtml = "";
  let shownIds = [];
  let elsewhere = new Map(); // chat id -> tab id, for chats open in other claude.ai tabs
  function refreshElsewhere() {
    if (!$("allChats") || $("tab-backup").hidden || $("panel").className.indexOf("open") < 0) return;
    try {
      chrome.runtime.sendMessage({ type: "open-chats" }, (res) => {
        if (!res || !res.ok) return;
        const next = new Map(res.tabs.map((t) => [t.chat, t.tabId]));
        const same = next.size === elsewhere.size && [...next].every(([k, v]) => elsewhere.get(k) === v);
        if (!same) { elsewhere = next; renderAllChats(); }
      });
    } catch (e) { /* extension reloaded: ignore */ }
  }
  setInterval(refreshElsewhere, 2000);

  const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  let toastTimer;
  function toast(msg, warn, ms) {
    const t = $("toast");
    t.textContent = msg;
    t.className = "toast show" + (warn ? " warn" : "");
    clearTimeout(toastTimer);
    if (ms !== 0) toastTimer = setTimeout(() => (t.className = "toast"), ms || (warn ? 6000 : 3000));
  }

  render();
  LOG("loaded");
})();
