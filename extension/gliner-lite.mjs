/* gliner-lite: runs a GLiNER token-level model (e.g. knowledgator/gliner-pii-*-v1.0) with
 * onnxruntime-web and @huggingface/tokenizers. Mirrors the official Python package (gliner 0.2.x):
 * the same word split, prompt ("<<ENT>> label ... <<SEP>> words"), first-subtoken word mask,
 * and start/end/inside decoding with a greedy non-overlapping pick. */

const WORD_RE = /\w+(?:[-_]\w+)*|\S/g;
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

export class GlinerLite {
  /** ort: the onnxruntime-web module; session: an ort.InferenceSession;
   *  tokenizer: a @huggingface/tokenizers Tokenizer; tokenizerJson: its JSON (for special-token ids) */
  constructor({ ort, session, tokenizer, tokenizerJson, config = {} }) {
    this.ort = ort;
    this.session = session;
    this.tok = tokenizer;
    const special = Object.fromEntries((tokenizerJson.added_tokens || []).map((t) => [t.content, t.id]));
    const id = (name) => { if (!(name in special)) throw new Error(`token ${name} missing from tokenizer`); return special[name]; };
    this.entId = id(config.ent_token || "<<ENT>>");
    this.sepId = id(config.sep_token || "<<SEP>>");
    this.clsId = id(config.cls_token || "[CLS]");
    this.endId = id(config.eos_token || "[SEP]");
    this.maxTokens = config.max_tokens || 2048;
    this.cache = new Map(); // word -> sub-token ids (each word is encoded the same way every time)
  }

  pieces(word) {
    let ids = this.cache.get(word);
    if (!ids) {
      ids = this.tok.encode(" " + word, { add_special_tokens: false }).ids; // like is_split_into_words + add_prefix_space
      if (this.cache.size > 20000) this.cache.clear();
      this.cache.set(word, ids);
    }
    return ids;
  }

  static words(text) {
    const out = [];
    WORD_RE.lastIndex = 0;
    let m;
    while ((m = WORD_RE.exec(text))) out.push({ w: m[0], start: m.index, end: m.index + m[0].length });
    return out;
  }

  /** Returns [{ text, start, end, label, score }] (character offsets into `text`). */
  async predict(text, labels, { threshold = 0.3, multiLabel = false } = {}) {
    const words = GlinerLite.words(text);
    if (!words.length || !labels.length) return [];
    const ids = [this.clsId], mask = [0];
    for (const label of labels) {
      ids.push(this.entId); mask.push(0);
      for (const t of this.pieces(label)) { ids.push(t); mask.push(0); }
    }
    ids.push(this.sepId); mask.push(0);
    let used = 0;
    for (let i = 0; i < words.length; i++) {
      const p = this.pieces(words[i].w);
      if (ids.length + p.length + 1 > this.maxTokens) break; // too long: caller should send smaller parts
      p.forEach((t, j) => { ids.push(t); mask.push(j === 0 ? i + 1 : 0); });
      used = i + 1;
    }
    ids.push(this.endId); mask.push(0);
    const n = ids.length, L = used, C = labels.length;
    const T = (arr, dims) => new this.ort.Tensor("int64", BigInt64Array.from(arr, (x) => BigInt(x)), dims);
    const out = await this.session.run({
      input_ids: T(ids, [1, n]),
      attention_mask: T(new Array(n).fill(1), [1, n]),
      words_mask: T(mask, [1, n]),
      text_lengths: T([L], [1, 1]),
    });
    const logits = out.logits.data; // [1, L, C, 3] -> start, end, inside
    const at = (w, c, k) => sigmoid(logits[(w * C + c) * 3 + k]);
    const starts = [], ends = [];
    for (let w = 0; w < L; w++) for (let c = 0; c < C; c++) {
      if (at(w, c, 0) > threshold) starts.push([w, c]);
      if (at(w, c, 1) > threshold) ends.push([w, c]);
    }
    const spans = [];
    for (const [st, c] of starts) for (const [ed, c2] of ends) {
      if (ed < st || c2 !== c) continue;
      let score = Math.min(at(st, c, 0), at(ed, c, 1)), ok = true;
      for (let w = st; w <= ed; w++) { const s = at(w, c, 2); if (s < threshold) { ok = false; break; } score = Math.min(score, s); }
      if (ok) spans.push({ st, ed, c, score });
    }
    // greedy: highest score first, no overlaps (the same span with another label counts as overlap unless multiLabel)
    spans.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const s of spans) {
      const clash = picked.some((p) => (p.st === s.st && p.ed === s.ed) ? !multiLabel : !(s.st > p.ed || p.st > s.ed));
      if (!clash) picked.push(s);
    }
    picked.sort((a, b) => a.st - b.st);
    return picked.map((s) => ({ text: text.slice(words[s.st].start, words[s.ed].end), start: words[s.st].start, end: words[s.ed].end, label: labels[s.c], score: s.score }));
  }
}
