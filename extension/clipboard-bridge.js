/* pii-veil: runs inside claude.ai's own page (world MAIN) so that Claude's "Copy" buttons
 * copy the real names, not the fakes Claude wrote. It asks content.js (which holds the
 * chat's real ↔ fake table) to swap the text back before it reaches the clipboard.
 * If pii-veil doesn't answer within 400 ms (off, updating), the text is copied unchanged. */
(() => {
  const C = window.Clipboard && Clipboard.prototype;
  if (!C || C.__piiVeil) return;
  Object.defineProperty(C, "__piiVeil", { value: true });
  let n = 0;
  const ask = (texts) => new Promise((resolve) => {
    const id = `pv-${++n}-${Math.random().toString(36).slice(2)}`;
    const done = (e) => {
      if (e.source !== window || !e.data || e.data.piiVeilReply !== id) return;
      window.removeEventListener("message", done); clearTimeout(timer);
      resolve(Array.isArray(e.data.texts) && e.data.texts.length === texts.length ? e.data.texts : texts);
    };
    const timer = setTimeout(() => { window.removeEventListener("message", done); resolve(texts); }, 400);
    window.addEventListener("message", done);
    window.postMessage({ piiVeilAsk: id, texts }, location.origin);
  });

  const writeText = C.writeText;
  if (writeText) C.writeText = async function (text) {
    const [real] = await ask([String(text)]);
    return writeText.call(this, real);
  };

  const write = C.write;
  if (write && window.ClipboardItem) C.write = async function (items) {
    try {
      const out = [];
      for (const item of items) {
        const parts = {}, textTypes = [], texts = [];
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type === "text/plain" || type === "text/html") { textTypes.push(type); texts.push(await blob.text()); }
          else parts[type] = blob;
        }
        const real = texts.length ? await ask(texts) : [];
        textTypes.forEach((type, i) => { parts[type] = new Blob([real[i]], { type }); });
        out.push(new ClipboardItem(parts));
      }
      return write.call(this, out);
    } catch (err) {
      return write.call(this, items);
    }
  };
})();
