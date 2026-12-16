/* pii-veil core: detect sensitive values, swap them for realistic fakes, swap back.
 * JavaScript port of veil/detect.py + veil/shield.py (rule detector, no LLM).
 * Works in the browser extension and in Node (for tests).
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- word lists
  const W = (s) => s.trim().split(/\s+/);
  const MALE = new Set(W(`john james robert michael william david richard joseph thomas charles chris
    christopher daniel matthew anthony mark donald steven paul andrew joshua kevin brian george edward
    ronald timothy jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott
    brandon benjamin samuel frank gregory raymond alexander patrick jack dennis jerry tyler aaron jose
    adam henry nathan peter zachary kyle walter ethan jeremy harold keith christian roger noah gerald
    carl terry sean austin arthur lawrence jesse dylan bryan joe jordan billy bruce albert willie
    gabriel logan alan juan wayne roy ralph randy eugene vincent russell elijah louis bobby philip
    johnny ken kenneth adrian ha hieu minh tuan wei jun ming hao kumar raj arjun ahmad muhammad ali
    omar chen lee kim`));
  const FEMALE = new Set(W(`mary patricia jennifer linda elizabeth barbara susan jessica sarah karen
    lisa nancy betty margaret sandra ashley kimberly emily donna michelle carol amanda dorothy melissa
    deborah stephanie rebecca sharon laura cynthia kathleen amy angela shirley anna brenda pamela emma
    nicole helen samantha katherine christine debra rachel carolyn janet catherine maria heather diane
    ruth julie olivia joyce virginia victoria kelly lauren christina joan evelyn judith megan andrea
    cheryl hannah jacqueline martha gloria teresa ann sara madison frances kathryn janice jean abigail
    alice judy sophia isabella denise amber doris marilyn danielle beverly charlotte natalie theresa
    diana brittany lily mei ling hui yan priya anjali fatimah aisha nur siti`));
  const KNOWN_FIRST = new Set([...MALE, ...FEMALE]);

  const FAKE_MALE = W(`Arlen Bastian Caspar Dorian Emeric Fabian Garrick Hollis Idris Jasper Kellan
    Lucian Magnus Nolan Orson Percival Quentin Rowan Silas Tobias Ulric Valen Wystan Yorick Zane
    Anselm Bram Cormac Desmond Evander Fenwick Gideon Hadrian Jarvis Leander Mortimer Niall Osric
    Phineas Rafferty Soren Thaddeus Upton Vaughn Wolfe Ambrose Barnaby Cillian`);
  const FAKE_FEMALE = W(`Adeline Briony Celeste Delphine Elowen Fenella Giselle Honora Imogen Juniper
    Kestrel Liesel Marisol Noemi Ottilie Perpetua Quilla Rosalind Saoirse Tamsin Ursula Verity
    Wilhelmina Xanthe Yvaine Zinnia Annika Beatrix Clementine Damaris Esme Florentine Genevieve
    Henrietta Isolde Jessamy Leocadia Marguerite Nerys Oriane Philippa Romilly Seraphina Thomasina
    Vivienne Winifred`);
  const FAKE_LAST = W(`Ashworth Blackwood Cresswell Dunmore Ellerby Fairbrook Galloway Hartwell
    Ingleby Jessop Kingsley Lockwood Merriweather Northcott Oakhurst Pemberton Quarrington Ravenscroft
    Sutherland Thistlewood Underhill Vandermeer Whitlock Yardley Abernathy Bellingham Carrington
    Drummond Eastwood Fennimore Grantham Holloway Iverson Kensington Langford Montague Nettleton
    Ormsby Prescott Radcliffe Sterling Templeton Upshaw Wainwright Winterbourne Aldridge Brockhurst`);
  const FAKE_COMPANIES = W(`Brightmoor Calderwood Duskline Emberfield Foxglove Glenhaven Hollowpine
    Ironbark Juniperhill Kestrelwood Larkspur Marlowe Nightingale Oakridge Pinecrest Quillfeather
    Riverstone Silverbirch Thornbury Umberleigh`);
  const FAKE_DOMAINS = FAKE_COMPANIES.map((c) => c.toLowerCase() + ".example");
  const FAKE_PLACES = W(`Northvale Eastmoor Kingsport Westbrook Silverton Ravenmoor Brightwater Ashford
    Oakbridge Fernhill Stonehaven Mirefield Larkhaven Duncaster Elmsworth Greywater Highmoor Lowell`);
  // Level 3 hides these (capitalised, as written). Fictional fakes keep it obvious they're not real.
  const PLACES = [
    "Singapore", "Malaysia", "Kuala Lumpur", "Penang", "Johor Bahru", "Johor", "Hong Kong", "China", "Shanghai",
    "Beijing", "Shenzhen", "Guangzhou", "Taiwan", "Taipei", "Japan", "Tokyo", "Osaka", "Korea", "South Korea", "Seoul",
    "Vietnam", "Hanoi", "Ho Chi Minh City", "Thailand", "Bangkok", "Indonesia", "Jakarta", "Bali", "Philippines",
    "Manila", "Cebu", "Davao", "India", "Mumbai", "Delhi", "New Delhi", "Bangalore", "Australia", "Sydney", "Melbourne",
    "Perth", "New Zealand", "Auckland", "London", "Manchester", "United Kingdom", "England", "Scotland", "Ireland",
    "Dublin", "France", "Paris", "Germany", "Berlin", "Munich", "Frankfurt", "Netherlands", "Amsterdam", "Spain",
    "Madrid", "Barcelona", "Italy", "Rome", "Milan", "Switzerland", "Zurich", "Geneva", "Dubai", "Abu Dhabi", "UAE",
    "Saudi Arabia", "Qatar", "Doha", "United States", "USA", "New York", "San Francisco", "Los Angeles", "Seattle",
    "Chicago", "Boston", "Canada", "Toronto", "Vancouver", "Brazil", "Mexico", "Orchard", "Jurong", "Tampines",
    "Woodlands", "Changi", "Sentosa", "Punggol", "Bedok", "Ang Mo Kio", "Raffles Place", "Petaling Jaya", "Cyberjaya",
  ].sort((a, b) => b.length - a.length);
  const COMPANY_SUFFIX = "(?:Pte\\.? Ltd\\.?|Sdn\\.? Bhd\\.?|Ltd\\.?|Inc\\.?|LLC|LLP|PLC|Corp(?:oration)?\\.?|Co\\.|Company|Holdings|Group|" +
    "Logistics|Trading|Studios?|Foods?|Motors|Design|Designs|Consulting|Bank|Capital|Ventures|Partners|Technologies|" +
    "Tech|Systems|Solutions|Industries|Enterprises?|Labs?|Media|Digital|Global|International|Associates|Clinic|Hospital|Academy)";
  const NOT_COMPANY_START = new Set(W(`The A An Our Your Their This That These Those My His Her Its We They I In On At For From To With And Of`));

  const AMBIGUOUS_LOWER = new Set(W(`mark jack frank amber lily carol heather roger christian ha joy
    will may grace rose`));
  const COMMON_WORDS = new Set(W(`a an the and or but so if then than to of in on at by for from with
    about as into onto over under up down out off again also too just still already only even ever
    never not no yes ok okay pls please thanks thank thx hi hey hello bye is am are was were be been
    being do does did done doing have has had having will would shall should can could may might must
    need needs wants want wanted said says say told tells asked asks ask called calls call emailed
    emails email sent sends send replied replies reply wrote writes write went goes go came comes come
    got gets get made makes make took takes take gave gives give saw sees see knows know think thinks
    thought feels feel felt likes like liked here there now today tonight tomorrow yesterday later
    soon morning afternoon evening night week month year monday tuesday wednesday thursday friday
    saturday sunday jan feb mar apr jun jul aug sep sept oct nov dec i me my mine you your yours he him
    his she her hers it its we us our they them their this that these those who whom whose what which
    when where why how all any both each every few many more most other some such own same lol haha
    hahaha lmao omg btw fyi asap eta np ty cc bcc fw fwd re attn pic eod cob tbc tbd ps nb pii-veil piiveil claude anthropic office offices team teams company department finance accounts accounting payroll hr sales marketing legal operations ops admin procurement logistics compliance warehouse hotline courier supplier suppliers vendor vendors store shop branch headquarters hq firm agency met meet meets meeting joined join visited visit spoke speak talked talk discussed discuss designer manager boss colleague client customer friend partner wife husband mum mom dad brother sister son daughter uncle aunt cousin intern engineer developer director staff mr mrs ms dr sir madam team guys everyone green white brown
    black gray grey red blue young long king hill wood bell price cook ward well good bad new old big
    small first last next summarise summarize draft reply write`));
  // Words that are never a name. Only used to decide that a line has NOTHING for the local AI
  // to look at ("make it shorter", "thanks, looks good"). Names that are also words
  // (rose, hunter, grace, summer...) are deliberately left out.
  const ORDINARY = new Set(W(`make made shorter longer short more less formal casual polite friendly professional
    rewrite redo fix change changes add remove delete explain summary shorten expand simplify improve
    version versions draft drafts email emails message messages answer text table tables list lists
    point points bullet bullets paragraph paragraphs sentence sentences word words great nice perfect
    sure continue try another better worse instead keep tone same different second third one two three
    four five six seven eight nine ten use using used show shows tell tells give gives check checks
    looks look looking fine correct wrong right left mistake typo typos format formatting bold
    italic heading headings title titles subject line lines option options choice pick choose
    prefer instead also again only just very really quite bit lot lots much many few thing things
    something anything everything nothing way ways part parts section sections example examples
    question questions idea ideas help can't don't won't isn't it's that's what's let's i'm you're
    we're they're yes no ok okay cool awesome thank thanks please could would should translate
    english chinese japanese spanish french german malay tagalog code script bug error errors issue
    issues done finish finished start started stop end ending opening closing intro conclusion
    clearer clear simpler simple detail details detailed brief briefly concise summarise summarize
    reply replies write wrote written send sent attach attached file files doc document report
    slide slides sheet spreadsheet chart graph number numbers total totals sum average percent
    percentage date dates time times today tomorrow yesterday now later morning afternoon evening
    order orders invoice invoices account accounts ticket tickets case ref reference booking parcel`));
  const NOT_SURNAMES = new Set(W(`The And But For From To In On At Is Was Will Can Has Had Said Says
    Thanks Thank Hi Hello Dear Regards Best Team Monday Tuesday Wednesday Thursday Friday Saturday
    Sunday Please We I He She They Our Your His Her`));
  const ROLE_MAILBOXES = new Set(W(`support info admin sales hello contact help noreply no-reply
    billing hr careers team office`));

  // ---------------------------------------------------------------- patterns
  const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@{1,2}[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g; // "@@" too: a typo is still an address
  const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/gi;
  const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
  const NRIC_RE = /\b[STFGM]\d{7}[A-Z]\b/g;
  const CARD_RE = /\b(?:\d[ -]?){12,18}\d\b/g;
  const PHONE_RE = /(?<![\w+])(?:\+\d{1,3}[\s-]?)?(?:\(\d{1,4}\)[\s-]?)?\d{3,4}[\s-]?\d{3,4}(?:[\s-]?\d{2,4})?(?!\w)/g;
  const HONORIFIC_RE = /\b(?:Mr|Mrs|Ms|Miss|Mdm|Dr|Prof|Sir|Madam)\.?\s+([A-Z][a-z]+(?:-[A-Z][a-z]+)?(?:\s+[A-Z][a-z]+(?:-[A-Z][a-z]+)?)?)/g;
  const WORD_RE = /\b[A-Za-z][A-Za-z'-]*\b/g;
  // Level 2: companies, street addresses, account / invoice / order numbers
  const ORG_RE = new RegExp(`\\b(?:[A-Z][A-Za-z0-9'-]+\\s+){0,3}(?:[A-Z][A-Za-z0-9'-]+\\s*&\\s*Co\\.?|[A-Z][A-Za-z0-9'-]+\\s+${COMPANY_SUFFIX})(?![A-Za-z])`, "g");
  const ADDRESS_RE = /\b\d{1,5}[A-Z]?\s+(?:[A-Z][a-z]+\s+){1,3}(?:(?:Road|Street|Avenue|Lane|Drive|Boulevard|Way|Crescent|Close|Place|Walk|Terrace|Jalan|Lorong)\b|(?:Rd|St|Ave|Ln|Dr|Blvd|Cres)\b\.?)(?:,?\s*#\d{1,3}-\d{1,4})?(?:,?\s*(?:Singapore|S)\s*\(?\d{6}\)?)?/g;
  const ID_RE = /\b[A-Z]{2,5}-\d[\d-]{2,}\b|#\d{4,}\b/g;
  // A plain number after a word that says what it is: "order 48213", "invoice no. 2024031", "ticket #5521"
  const LABELLED_ID_RE = /\b(?:order|invoice|inv|account|acct|a\/c|ticket|case|ref|reference|booking|tracking|shipment|parcel|policy|claim|member|membership|customer|cust|receipt|transaction|txn|po|quote|quotation|contract|loan|application|ref)(?:\s*(?:no\.?|number|num|id|#))?[\s:#.-]*(\d[\d-]{2,}\d)\b/gi;
  // Level 3: money with a currency, and places
  const MONEY_RE = /(?:\b(?:SGD|USD|HKD|MYR|RM|EUR|GBP|JPY|RMB|CNY|PHP|AUD)\s?|(?:S\$|US\$|HK\$|A\$|\$|€|£|¥|₱))\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s?(?:k|K|m|M|million|bn|billion)\b)?|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\s?(?:SGD|USD|HKD|MYR|EUR|GBP|dollars)\b/g;
  const PLACE_RE = new RegExp(`(?<![\\w@.])(?:${PLACES.map((p) => p.replace(/ /g, "\\s+")).join("|")})(?![\\w])`, "g");
  // Which kinds each privacy level hides (higher levels include lower ones)
  const LEVEL_KINDS = {
    1: ["PERSON", "EMAIL", "PHONE", "NRIC", "CARD", "IP", "URL", "CUSTOM_LIST"],
    2: ["ORG", "ADDRESS", "ID", "CUSTOM"],
    3: ["PLACE", "MONEY"],
  };
  const kindsFor = (level) => new Set([].concat(...[1, 2, 3].filter((l) => l <= level).map((l) => LEVEL_KINDS[l])));
  const PRIORITY = { EMAIL: 0, URL: 1, NRIC: 2, CARD: 3, IP: 4, PHONE: 5, ID: 6, ADDRESS: 7, MONEY: 8, PERSON: 9, ORG: 10, PLACE: 11, CUSTOM: 12 };

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const onlySpaces = (s) => /^ *$/.test(s);

  function luhnOk(digits) {
    let total = 0, alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = +digits[i];
      if (alt) { d *= 2; if (d > 9) d -= 9; }
      total += d; alt = !alt;
    }
    return total % 10 === 0;
  }

  // ---------------------------------------------------------------- detection
  function detect(text, opts) {
    const found = [];
    const push = (start, end, kind) => found.push({ start, end, kind, text: text.slice(start, end) });
    const all = (re, fn) => { re.lastIndex = 0; let m; while ((m = re.exec(text))) fn(m); };

    const level = opts.level || 2;
    const allowed = kindsFor(level);
    for (const name of opts.names || []) {
      if (name.trim()) all(new RegExp(`(?<!\\w)${esc(name.trim())}(?!\\w)`, "gi"), (m) => push(m.index, m.index + m[0].length, "PERSON"));
    }
    if (level >= 2) {
      all(ORG_RE, (m) => {
        let start = m.index, t = m[0];
        const first = t.split(/\s+/)[0];
        if (NOT_COMPANY_START.has(first)) { const cut = t.indexOf(first) + first.length; start += cut; t = t.slice(cut).replace(/^\s+/, (w) => { start += w.length; return ""; }); }
        if (t.split(/\s+/).length >= 2) push(start, start + t.length, "ORG");
      });
      all(ADDRESS_RE, (m) => push(m.index, m.index + m[0].length, "ADDRESS"));
      all(ID_RE, (m) => push(m.index, m.index + m[0].length, "ID"));
      all(LABELLED_ID_RE, (m) => { const e = m.index + m[0].length; push(e - m[1].length, e, "ID"); });
    }
    if (level >= 3) {
      all(MONEY_RE, (m) => push(m.index, m.index + m[0].length, "MONEY"));
      all(PLACE_RE, (m) => push(m.index, m.index + m[0].length, "PLACE"));
    }
    // Found by the local AI: people (grown to the full name if it only gave half) and other items.
    for (const it of opts.found || []) {
      let t = String(it.text || "").trim();
      // The local AI sometimes keeps a word next to the name ("cc Bernadette Okonkwo"): drop it
      if (it.kind === "PERSON" || !it.kind) t = trimCommon(t);
      if (it.kind === "ID") t = stripIdLabel(t);
      if (t.length < 2 || (!t.includes(" ") && COMMON_WORDS.has(t.toLowerCase()))) continue;
      let kind = it.kind === "ORG" ? "ORG" : it.kind === "ADDRESS" ? "ADDRESS" : it.kind === "ID" ? "ID" : "PERSON";
      // An "address" with no number (e.g. "London") is a place: hidden only at Strict, like the rules do
      if (kind === "ADDRESS" && !/\d/.test(t)) kind = "PLACE";
      if (!allowed.has(kind)) continue; // e.g. Basic level: the local AI's companies stay visible
      all(new RegExp(`(?<!\\w)${esc(t)}(?!\\w)`, "gi"), (m) => {
        if (it.kind === "PERSON") { const [a, b] = extendName(text, m.index, m.index + m[0].length); push(a, b, "PERSON"); }
        else push(m.index, m.index + m[0].length, kind);
      });
    }
    for (let [known, kind] of Object.entries(opts.known || {})) {
      known = trimCommon(known); // e.g. "cc bernadette okonkwo" saved before 0.7.8 -> "bernadette okonkwo"
      if (!known || (!/\s/.test(known) && COMMON_WORDS.has(known.toLowerCase()))) continue; // e.g. "cc" on its own
      const k2 = kind === "ADDRESS" && !/\d/.test(known) ? "PLACE" : kind; // "london" saved as an address by 0.6
      if (!allowed.has(k2) && !["PERSON", "EMAIL", "PHONE"].includes(k2)) continue;
      all(new RegExp(`(?<![\\w@.])${esc(known)}(?![\\w@])`, "gi"), (m) => push(m.index, m.index + m[0].length, k2));
    }
    all(EMAIL_RE, (m) => push(m.index, m.index + m[0].length, "EMAIL"));
    all(URL_RE, (m) => push(m.index, m.index + m[0].replace(/[.,;:!?]+$/, "").length, "URL"));
    all(NRIC_RE, (m) => push(m.index, m.index + m[0].length, "NRIC"));
    all(IPV4_RE, (m) => push(m.index, m.index + m[0].length, "IP"));
    all(CARD_RE, (m) => { const d = m[0].replace(/\D/g, ""); if (d.length >= 13 && d.length <= 19 && luhnOk(d)) push(m.index, m.index + m[0].length, "CARD"); });
    all(PHONE_RE, (m) => { const d = m[0].replace(/\D/g, ""); if (d.length >= 7 && d.length <= 15) push(m.index, m.index + m[0].length, "PHONE"); });
    all(HONORIFIC_RE, (m) => { const s = m.index + m[0].length - m[1].length; push(s, s + m[1].length, "PERSON"); });

    const words = []; all(WORD_RE, (m) => words.push(m));
    words.forEach((m, i) => {
      const w = m[0], low = w.toLowerCase();
      if (!KNOWN_FIRST.has(low)) return;
      const cap = w[0] === w[0].toUpperCase();
      if (!cap && AMBIGUOUS_LOWER.has(low)) return;
      let end = m.index + w.length;
      const nxt = words[i + 1];
      if (nxt && onlySpaces(text.slice(end, nxt.index))) {
        const n = nxt[0], nl = n.toLowerCase();
        const isSurname = cap
          ? n[0] === n[0].toUpperCase() && !NOT_SURNAMES.has(n) && !COMMON_WORDS.has(nl)
          : !COMMON_WORDS.has(nl) && !KNOWN_FIRST.has(nl) && /^[A-Za-z]{2,}$/.test(n);
        if (isSurname) end = nxt.index + n.length;
      }
      push(m.index, end, "PERSON");
    });
    return resolveOverlaps(found);
  }

  // Small models often return half a name ("zephra" of "zephra ondo"): take the next word too,
  // or the word before (same capitalisation, e.g. "zephra" of "ondo"). Never grow a
  // name that already has two words, and never swallow an ordinary word ("met", "designer").
  function extendName(text, start, end) {
    if (/\s/.test(text.slice(start, end).trim())) return [start, end];
    const words = []; WORD_RE.lastIndex = 0; let m;
    while ((m = WORD_RE.exec(text))) words.push(m);
    const cap = (w) => w[0] !== w[0].toLowerCase();
    const nameLike = (w) => /^[A-Za-z]{2,}$/.test(w) && !COMMON_WORDS.has(w.toLowerCase());
    const self = text.slice(start, end);
    const after = words.find((w) => w.index >= end);
    if (after && onlySpaces(text.slice(end, after.index)) && nameLike(after[0]) && cap(after[0]) === cap(self)) end = after.index + after[0].length;
    const before = [...words].reverse().find((w) => w.index + w[0].length <= start);
    if (before && onlySpaces(text.slice(before.index + before[0].length, start)) && nameLike(before[0]) &&
        cap(before[0]) === cap(self)) start = before.index;
    return [start, end];
  }

  // "Kevin Ng (BrightPath) kevin.ng@brightpath.com": the email shows "BrightPath" is a company name,
  // so hide it too (one or two words that spell the domain's name), even if nothing else caught it.
  function withDomainCompanies(text, entities) {
    const labels = new Set();
    for (const e of entities) {
      const m = e.kind === "EMAIL" ? /@+([^.@]+)\./.exec(e.text) : e.kind === "URL" ? /^https?:\/\/(?:www\.)?([^./:]+)\./i.exec(e.text) : null;
      if (m && m[1].length >= 4) labels.add(m[1].toLowerCase().replace(/[^a-z0-9]/g, ""));
    }
    if (!labels.size) return entities;
    const extra = [], words = []; WORD_RE.lastIndex = 0; let m;
    while ((m = WORD_RE.exec(text))) words.push(m);
    for (let i = 0; i < words.length; i++) for (let n = 1; n <= 3 && i + n <= words.length; n++) {
      const start = words[i].index, last = words[i + n - 1], end = last.index + last[0].length;
      const span = text.slice(start, end);
      if (n > 1 && !/^[\w&]+(?:\s+(?:&\s+)?[\w&]+)*$/.test(span)) break;
      if (!labels.has(span.toLowerCase().replace(/[^a-z0-9]/g, ""))) continue;
      if (entities.some((e) => start < e.end && end > e.start)) continue;
      extra.push({ start, end, kind: "ORG", text: span });
    }
    return extra.length ? resolveOverlaps(entities.concat(extra)) : entities;
  }

  // Drop ordinary words at either end of a name ("cc Bernadette Okonkwo" -> "Bernadette Okonkwo")
  // "account AC-77821" -> "AC-77821": Claude often repeats the number without its label
  const ID_LABEL = /^(?:order|invoice|inv|account|acct|a\/c|ticket|case|ref|reference|booking|tracking|shipment|parcel|policy|claim|member|membership|customer|cust|receipt|transaction|txn|po|quote|quotation|contract|loan|application)\b(?:\s*(?:no\.?|number|num|id|#))?[\s:#.-]*/i;
  function stripIdLabel(t) { const s = String(t).replace(ID_LABEL, ""); return /\d/.test(s) && s.length >= 3 ? s : t; }

  function trimCommon(t) {
    const ws = String(t).trim().split(/\s+/);
    while (ws.length > 1 && COMMON_WORDS.has(ws[0].toLowerCase())) ws.shift();
    while (ws.length > 1 && COMMON_WORDS.has(ws[ws.length - 1].toLowerCase())) ws.pop();
    return ws.join(" ");
  }

  function resolveOverlaps(list) {
    const sorted = [...list].sort((a, b) => (b.end - b.start) - (a.end - a.start) || (PRIORITY[a.kind] ?? 9) - (PRIORITY[b.kind] ?? 9) || a.start - b.start);
    const taken = [];
    for (const e of sorted) if (taken.every((t) => e.end <= t.start || e.start >= t.end)) taken.push(e);
    return taken.sort((a, b) => a.start - b.start);
  }

  // ---------------------------------------------------------------- seeded RNG
  function hash32(str) { // xmur3
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  }
  function rng(seed) { // mulberry32
    let a = seed;
    const next = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { next, pick: (arr) => arr[Math.floor(next() * arr.length)], digit: () => String(Math.floor(next() * 10)), int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)) };
  }

  // ---------------------------------------------------------------- Shield
  class Shield {
    /** state: {secret, tables:{first,last,domain,value}, originals, known} (JSON-safe) */
    constructor(state) {
      const s = state || {};
      this.secret = s.secret || Math.random().toString(36).slice(2) + Date.now().toString(36);
      this.tables = s.tables || { first: {}, last: {}, domain: {}, value: {} };
      this.originals = s.originals || {};
      this.known = s.known || {};
      this.kinds = s.kinds || {}; // "value:<real>" -> kind, so the panel can group items
      this.used = new Set(Object.values(this.tables).flatMap((t) => Object.values(t).map((v) => v.toLowerCase())));
      this.forbid = "";
    }
    toJSON() { return { secret: this.secret, tables: this.tables, originals: this.originals, known: this.known, kinds: this.kinds }; }

    /** Mask text. names = user's "Always hide" list; found = items the local AI found
     *  ([{text, kind: PERSON|ORG|ADDRESS|ID}]). Returns {text, entities}. */
    mask(text, names, found, level) {
      // Never mask our own fakes again (e.g. when you edit a message that already holds them)
      const fakes = new Set(Object.values(this.tables).flatMap((t) => Object.values(t).map((v) => v.toLowerCase())));
      const isFake = (e) => {
        const low = e.text.toLowerCase();
        if (fakes.has(low)) return true;
        return e.kind === "PERSON" && low.split(/\s+/).every((w) => fakes.has(w));
      };
      let entities = detect(text, { names: names || [], known: this.known, found: found || [], level: level || 2 }).filter((e) => !isFake(e));
      if ((level || 2) >= 2) entities = withDomainCompanies(text, entities);
      for (const e of entities) if (worthRemembering(e)) this.known[e.text.toLowerCase()] = e.kind;
      this.forbid = text.toLowerCase();
      let out = "", pos = 0;
      for (const e of entities) { out += text.slice(pos, e.start) + this.fakeFor(e); pos = e.end; }
      return { text: out + text.slice(pos), entities };
    }

    unmask(text) {
      // Up to 3 passes: also repairs fakes-of-fakes created by version 0.2.0
      let out = text;
      for (let i = 0; i < 3; i++) { const next = this.unmaskOnce(out); if (next === out) break; out = next; }
      return out;
    }

    unmaskOnce(text) {
      const pairs = this.reversePairs();
      if (!pairs.length || !text) return text;
      text = this.unmaskPhones(text);
      const lookup = new Map(pairs.map(([f, r]) => [f.toLowerCase(), r]));
      // A fake can sit next to "." or "@" (e.g. inside a broken email), so only letters/digits bound it.
      const re = new RegExp(`(?<![\\w])(${pairs.map(([f]) => esc(f)).join("|")})(?![\\w])`, "gi");
      return text.replace(re, (got) => {
        const real = lookup.get(got.toLowerCase());
        if (got.length > 1 && got === got.toUpperCase() && got !== got.toLowerCase()) return real.toUpperCase();
        if (got === got.toLowerCase() && real !== real.toLowerCase() && !real.includes("@")) return real.toLowerCase();
        // Claude wrote "Noemi" for a name you typed as "sarah" -> show "Sarah"
        if (/^[A-Z][a-z]/.test(got) && real === real.toLowerCase() && !real.includes("@"))
          return real.replace(/(^|\s)([a-z])/g, (m, sp, c) => sp + c.toUpperCase());
        return real;
      });
    }

    /** Phone fakes in any spacing: Claude often re-formats "97135072" as "+65 9713 5072".
     *  The digits are matched with or without spaces/dashes and the real digits go into Claude's format. */
    unmaskPhones(text) {
      for (const [k, f] of Object.entries(this.tables.value)) {
        if (this.kinds[`value:${k}`] !== "PHONE") continue;
        const fd = localDigits(f), rd = localDigits(this.originals[`value:${k}`] || k);
        if (fd.length < 7 || rd.length !== fd.length) continue;
        const re = new RegExp(`(?<![\\d])${fd.split("").join("[\\s-]?")}(?![\\d])`, "g");
        text = text.replace(re, (got) => fillDigits(got, rd));
      }
      return text;
    }

    /** The other way round from unmask: put the fakes back into text that shows real values
     *  (used by "Show the chat as Claude sees it" for drafts that were already made real). */
    refake(text) {
      const pairs = this.reversePairs().filter(([f, r]) => r && r.length > 1);
      if (!pairs.length || !text) return text;
      pairs.sort((a, b) => b[1].length - a[1].length);
      const lookup = new Map(pairs.map(([f, r]) => [r.toLowerCase(), f]));
      const re = new RegExp(`(?<![\\w])(${pairs.map(([, r]) => esc(r)).join("|")})(?![\\w])`, "gi");
      return text.replace(re, (got) => {
        const fake = lookup.get(got.toLowerCase());
        if (fake === undefined) return got;
        if (got === got.toLowerCase() && !fake.includes("@")) return fake.toLowerCase();
        if (/^[A-Z][a-z]/.test(got) && fake === fake.toLowerCase()) return fake.replace(/(^|\s)([a-z])/g, (m, sp, c) => sp + c.toUpperCase());
        return fake;
      });
    }

    /** [real, fake] rows for the "What Claude saw" panel. */
    /** [{real, fake, group}] for the panel. group: people | contact | org | id | place */
    mappingDetailed() {
      return this.mapping().map(([real, fake]) => ({ real, fake, group: this.groupOf(real) }));
    }
    groupOf(real) {
      const low = real.toLowerCase();
      if (low in this.tables.first || low in this.tables.last) return "people";
      const kind = this.kinds[`value:${low}`] || guessKind(real);
      return { EMAIL: "contact", PHONE: "contact", URL: "contact", IP: "contact",
        ORG: "org", ADDRESS: "org", CUSTOM: "org", ID: "id", NRIC: "id", CARD: "id",
        PLACE: "place", MONEY: "place" }[kind] || "org";
    }

    mapping() {
      const rows = [];
      for (const t of ["first", "last", "value"]) for (const [k, f] of Object.entries(this.tables[t])) rows.push([this.originals[`${t}:${k}`] || k, f]);
      return rows;
    }

    /** Forget one real value (and anything remembered from it). */
    forget(real) {
      const key = real.toLowerCase();
      for (const t of ["first", "last", "value"]) {
        if (this.tables[t][key] !== undefined) {
          this.used.delete(this.tables[t][key].toLowerCase());
          delete this.tables[t][key];
          delete this.originals[`${t}:${key}`];
        }
      }
      for (const k of Object.keys(this.known)) {
        if (k === key || k.split(/\s+/).includes(key)) delete this.known[k];
      }
    }

    /** Real values that would still leak in `text` (safety check before sending). */
    leaks(text) {
      return this.mapping().map(([r]) => r).filter((r) => r.length > 1 && new RegExp(`(?<![\\w@.])${esc(r)}(?![\\w@])`, "i").test(text));
    }

    reversePairs() {
      const pairs = [];
      for (const [t, m] of Object.entries(this.tables)) for (const [k, f] of Object.entries(m)) pairs.push([f, this.originals[`${t}:${k}`] || k]);
      const have = new Set(pairs.map(([f]) => f.toLowerCase()));
      for (const [k, f] of Object.entries(this.tables.value)) {
        const real = this.originals[`value:${k}`] || k, f2 = stripIdLabel(f), r2 = stripIdLabel(real);
        if (f2 !== f && r2 !== real && !have.has(f2.toLowerCase())) { pairs.push([f2, r2]); have.add(f2.toLowerCase()); }
      }
      for (const [k, f] of Object.entries(this.tables.domain)) {
        const fb = f.split(".")[0], label = k.split(".")[0];
        if (have.has(fb)) continue;
        let real = null;
        for (const [ok, of] of Object.entries(this.tables.value))
          if (this.kinds[`value:${ok}`] === "ORG" && of.split(/\s+/)[0].toLowerCase() === fb) { real = stripSuffix(this.originals[`value:${ok}`] || ok); break; }
        if (!real) real = label.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
        pairs.push([fb[0].toUpperCase() + fb.slice(1), real]); have.add(fb);
      }
      return pairs.sort((a, b) => b[0].length - a[0].length);
    }

    // --- internals
    r(...parts) { return rng(hash32(this.secret + "|" + parts.join("|"))); }
    remember(table, real) { const k = real.toLowerCase(); if (!this.originals[`${table}:${k}`]) this.originals[`${table}:${k}`] = real; return k; }
    unique(table, key, make) {
      if (this.tables[table][key]) return this.tables[table][key];
      let fake;
      for (let i = 0; i < 200; i++) {
        this.tries = i;
        fake = make(this.r(table, key, i));
        const low = fake.toLowerCase();
        if (!this.used.has(low) && low !== key && !this.forbid.includes(low)) break;
      }
      this.used.add(fake.toLowerCase());
      this.tables[table][key] = fake;
      return fake;
    }
    value(real, make) { return this.unique("value", this.remember("value", real), make); }

    fakeFor(e) {
      if (e.kind !== "PERSON") this.kinds[`value:${e.text.toLowerCase()}`] = e.kind;
      const t = e.text;
      switch (e.kind) {
        case "PERSON": return this.fakePerson(t);
        case "EMAIL": return this.fakeEmail(t);
        case "PHONE": {
          // "9123 4567" and "+65 9123 4567" are one number: give them the same fake digits,
          // each in its own format, or Claude thinks there are two numbers.
          const loc = localDigits(t);
          for (const [k, f] of Object.entries(this.tables.value))
            if (this.kinds[`value:${k}`] === "PHONE" && k !== t.toLowerCase() && loc.length >= 7 && localDigits(k) === loc)
              return this.value(t, (r) => (this.tries === 0 ? fillDigits(t, localDigits(f)) : reshapeDigits(t, r, true)));
          return this.value(t, (r) => reshapeDigits(t, r, true));
        }
        case "NRIC": return this.value(t, (r) => t[0] + Array.from({ length: 7 }, r.digit).join("") + String.fromCharCode(65 + r.int(0, 25)));
        case "CARD": return this.value(t, (r) => fakeCard(t, r));
        case "IP": return this.value(t, (r) => `203.0.113.${r.int(1, 254)}`);
        case "PLACE": return this.value(t, (r) => r.pick(FAKE_PLACES));
        case "MONEY": return this.value(t, (r) => fakeMoney(t, r));
        case "ORG": { const b = this.brandFor(t) || this.brandFor(stripSuffix(t)); return this.value(t, (r) => fakeOrg(t, r, this.tries === 0 && b ? b[0].toUpperCase() + b.slice(1) : r.pick(this.freeBrands()))); }
        case "ADDRESS": return this.value(t, (r) => `${r.int(2, 240)} ${r.pick(FAKE_LAST)} ${r.pick(["Road", "Street", "Avenue", "Lane", "Drive"])}`);
        case "ID": return this.value(t, (r) => t.replace(/[0-9]/g, () => r.digit())); // keep "INV-", "AC-": they tell Claude what it is
        case "URL": return this.value(t, (r) => `https://${this.fakeDomain(host(t))}/p/` + Array.from({ length: 8 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[r.int(0, 35)]).join(""));
        default: return this.value(t, (r) => r.pick(FAKE_COMPANIES) + (r.next() < 0.3 ? ` ${r.int(2, 99)}` : ""));
      }
    }
    fakePerson(name) {
      const words = name.split(/\s+/), seps = name.match(/\s+/g) || [];
      return words.map((w, i) => {
        const low = w.toLowerCase();
        const first = i === 0 && (words.length > 1 || KNOWN_FIRST.has(low) || low in this.tables.first);
        const fake = first ? this.fakeFirst(w) : this.fakeLast(w);
        return (w === low ? fake.toLowerCase() : fake) + (seps[i] || "");
      }).join("");
    }
    fakeFirst(real) {
      const low = real.toLowerCase();
      const pool = FEMALE.has(low) && !MALE.has(low) ? FAKE_FEMALE : MALE.has(low) && !FEMALE.has(low) ? FAKE_MALE : FAKE_MALE.concat(FAKE_FEMALE);
      return this.unique("first", this.remember("first", real), (r) => r.pick(pool));
    }
    fakeLast(real) { return this.unique("last", this.remember("last", real), (r) => r.pick(FAKE_LAST)); }
    // "acme.com.sg" -> "<fake brand>.com.sg": a real-looking ending, so Claude doesn't flag the
    // address as fake; and the same brand as the company's fake when it is that company's domain.
    fakeDomain(real) {
      const key = this.remember("domain", real);
      const labels = key.split("."), n = labels.length;
      const ending = n > 2 && labels[n - 2].length <= 3 ? labels.slice(-2).join(".") : labels[n - 1];
      const brand = this.brandFor(labels[0]);
      return this.unique("domain", key, (r) => (brand && this.tries === 0 ? brand : r.pick(this.freeBrands()).toLowerCase()) + "." + ending);
    }
    freeBrands() {
      const taken = new Set([...Object.values(this.tables.domain).map((f) => f.split(".")[0]),
        ...Object.entries(this.tables.value).filter(([k]) => this.kinds[`value:${k}`] === "ORG").map(([, f]) => f.split(/\s+/)[0].toLowerCase())]);
      const free = FAKE_COMPANIES.filter((c) => !taken.has(c.toLowerCase()));
      return free.length ? free : FAKE_COMPANIES;
    }
    // The fake brand already used for this company (by its name or its domain), if any
    brandFor(label) {
      const sq = squash(label);
      for (const [k, f] of Object.entries(this.tables.value)) if (this.kinds[`value:${k}`] === "ORG" && (squash(k) === sq || squash(stripSuffix(k)) === sq)) return f.split(/\s+/)[0].toLowerCase();
      for (const [k, f] of Object.entries(this.tables.domain)) if (squash(k.split(".")[0]) === sq) return f.split(".")[0];
      return null;
    }
    fakeEmail(email) {
      const key = this.remember("value", email);
      if (this.tables.value[key]) return this.tables.value[key];
      const at = email.indexOf("@"), local = email.slice(0, at), ats = /^@+/.exec(email.slice(at))[0], domain = email.slice(at + ats.length);
      const fd = this.fakeDomain(domain);
      return this.unique("value", key, (r) => {
        if (ROLE_MAILBOXES.has(local.toLowerCase())) return `${local}${ats}${fd}`;
        const l = local.split(/([._+-])/).map((p) => {
          if (!p || /^[._+-]$/.test(p)) return p;
          if (/^[A-Za-z]+$/.test(p)) {
            const lp = p.toLowerCase();
            // reuse the fake this name already has, as a surname or a first name, before guessing
            if (lp in this.tables.last) return this.fakeLast(p).toLowerCase();
            if (lp in this.tables.first || KNOWN_FIRST.has(lp)) return this.fakeFirst(p).toLowerCase();
            if (p.length > 2) return this.fakeLast(p).toLowerCase();
            return Array.from(p, () => "abcdefghijklmnopqrstuvwxyz"[r.int(0, 25)]).join("");
          }
          return reshapeDigits(p, r, false);
        }).join("");
        return `${l}${ats}${fd}`;
      });
    }
  }

  // For lists saved before kinds were remembered (version < 0.7)
  function guessKind(v) {
    if (/@/.test(v)) return "EMAIL";
    if (/^https?:\/\//i.test(v)) return "URL";
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return "IP";
    if (/^[STFGM]\d{7}[A-Z]$/.test(v)) return "NRIC";
    if (MONEY_RE.source && new RegExp(`^(?:${MONEY_RE.source})$`).test(v)) return "MONEY";
    if (/^(?:\+?[\d\s()-]{7,})$/.test(v)) return v.replace(/\D/g, "").length >= 13 ? "CARD" : "PHONE";
    if (/^#?\d{4,}$|^[A-Z]{2,5}-\d/.test(v)) return "ID";
    if (/\b(Road|Street|Avenue|Lane|Drive)\b/.test(v)) return "ADDRESS";
    if (PLACES.includes(v)) return "PLACE";
    return "ORG";
  }

  function worthRemembering(e) {
    if (e.kind === "MONEY" || e.kind === "PLACE" || e.kind === "ID") return false; // only hidden at the level that finds them
    const words = e.text.toLowerCase().split(/\s+/);
    if (e.kind !== "PERSON" || words.length > 1) return e.text.length >= 3;
    const w = words[0];
    return w.length >= 3 && !COMMON_WORDS.has(w) && !AMBIGUOUS_LOWER.has(w);
  }
  // The digits after a "+65"-style country code
  const localDigits = (phone) => String(phone).replace(/^\s*\+\d{1,3}[\s-]?/, "").replace(/\D/g, "");
  // Write `digits` into the shape of `text`, keeping its "+65 " and its spaces and dashes
  function fillDigits(text, digits) {
    const m = /^\s*\+\d{1,3}[\s-]?/.exec(text), head = m ? m[0] : "";
    let i = 0;
    return head + text.slice(head.length).replace(/\d/g, () => digits[i++] ?? "0");
  }
  function reshapeDigits(text, r, keepPrefix) {
    let out = "", i = 0, firstLocal = true;
    if (keepPrefix) { const m = /^\+\d{1,3}/.exec(text); if (m) { out = m[0]; i = m[0].length; } }
    for (const ch of text.slice(i)) {
      if (/\d/.test(ch)) { if (firstLocal && keepPrefix) { out += ch; firstLocal = false; } else out += r.digit(); }
      else out += ch;
    }
    return out;
  }
  // Same currency and size, different number: "$40,000" -> "$63,000"-ish; restored only where Claude repeats it exactly
  function fakeMoney(text, r) {
    return text.replace(/\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+/, (num) => {
      const lead = String(r.int(1, 9));
      let first = true;
      return num.replace(/\d/g, () => (first ? ((first = false), lead) : r.digit()));
    });
  }
  // Keep the company's ending so the AI still knows what kind of organisation it is
  function fakeOrg(text, r, brand) {
    const suffix = (text.match(new RegExp(`(?:&\\s*Co\\.?|${COMPANY_SUFFIX})$`)) || [""])[0];
    return (brand || r.pick(FAKE_COMPANIES)) + (suffix ? " " + suffix.replace(/^&\s*/, "& ") : "");
  }
  function fakeCard(text, r) {
    const n = text.replace(/\D/g, "").length;
    let body = "4000" + Array.from({ length: n - 5 }, r.digit).join("");
    let total = 0;
    [...body].reverse().forEach((ch, i) => { let d = +ch; if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } total += d; });
    const digits = (body + ((10 - (total % 10)) % 10))[Symbol.iterator]();
    return text.replace(/\d/g, () => digits.next().value);
  }
  const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  function stripSuffix(name) { return String(name).replace(new RegExp(`\\s*(?:&\\s*Co\\.?|${COMPANY_SUFFIX})$`, "i"), ""); }
  function host(url) { const m = /^https?:\/\/([^/:?#]+)/i.exec(url); return m ? m[1] : url; }

  // ---------------------------------------------------------------- cheatsheet (backup)
  // The cheatsheet is a readable Markdown file: one table per chat (real -> what Claude saw),
  // plus the same data as JSON at the end so it can be imported again.
  // On disk it is always encrypted: AES-256-GCM, key from the password via PBKDF2-SHA256.
  const KDF_ITER = 600000;
  const b64 = (buf) => { let s = ""; new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
  const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
  async function deriveKey(password, salt, iter) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function encryptText(plain, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, KDF_ITER);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
    return JSON.stringify({ format: "pii-veil-cheatsheet", version: 1, created: new Date().toLocaleString(), cipher: "AES-256-GCM",
      kdf: "PBKDF2-SHA256", iterations: KDF_ITER, salt: b64(salt), iv: b64(iv), data: b64(data) }, null, 1);
  }
  // A self-opening cheatsheet is open-cheatsheet.html with the encrypted JSON inside.
  const SLOT = '<script type="application/json" id="cheatsheet"></script>';
  function extractEncrypted(text) {
    const t = String(text).trim();
    if (!t.startsWith("<")) return t;
    const m = /<script type="application\/json" id="cheatsheet">([\s\S]*?)<\/script>/.exec(t);
    return m ? m[1].trim() : "";
  }
  /** Put the encrypted JSON into the opener page, so one .html file is the whole backup. */
  function makeSelfOpening(templateHtml, encryptedJson) {
    if (!templateHtml.includes(SLOT)) throw new Error("TEMPLATE_BROKEN");
    const safe = encryptedJson.replace(/</g, "\\u003c"); // can't end the <script> early
    return templateHtml.replace(SLOT, () => SLOT.replace("></script>", ">" + safe + "</script>"));
  }
  /** Throws Error("WRONG_PASSWORD") or Error("NOT_A_CHEATSHEET"). */
  async function decryptText(fileText, password) {
    let f;
    try { f = JSON.parse(extractEncrypted(fileText)); } catch { throw new Error("NOT_A_CHEATSHEET"); }
    if (!f || f.format !== "pii-veil-cheatsheet") throw new Error("NOT_A_CHEATSHEET");
    const key = await deriveKey(password, unb64(f.salt), f.iterations);
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(f.iv) }, key, unb64(f.data));
      return new TextDecoder().decode(plain);
    } catch { throw new Error("WRONG_PASSWORD"); }
  }

  const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
  /** data = {exported, chats:{id:{state,last,title}}, known, names, legacy} */
  function buildCheatsheet(data) {
    const lines = ["# pii-veil cheatsheet", "",
      `Exported: ${data.exported}`, "",
      "Keep this file private: it contains your real data. Each table shows what Claude saw instead of the real value.", ""];
    let items = 0;
    const section = (title, link, state) => {
      const rows = new Shield(JSON.parse(JSON.stringify(state))).mapping();
      if (!rows.length) return;
      items += rows.length;
      lines.push(`## ${title}`, "");
      if (link) lines.push(link, "");
      lines.push("| Real | Shown to Claude |", "| --- | --- |");
      rows.forEach(([r, f]) => lines.push(`| ${cell(r)} | ${cell(f)} |`));
      lines.push("");
    };
    Object.entries(data.chats || {}).forEach(([id, c]) =>
      section(c.title || "Untitled chat", `https://claude.ai/chat/${id}`, c.state));
    if (data.legacy) section("Older chats (before version 0.2)", "", data.legacy);
    if ((data.names || []).length) lines.push("## Always hide list", "", ...data.names.map((n) => `- ${n}`), "");
    lines.push("<!-- pii-veil data: used by Import. Do not edit. -->", "```json", JSON.stringify(data), "```", "");
    return { markdown: lines.join("\n"), items };
  }
  function parseCheatsheet(markdown) {
    const m = /```json\n([\s\S]*?)\n```\s*$/.exec(markdown);
    if (!m) throw new Error("NOT_A_CHEATSHEET");
    return JSON.parse(m[1]);
  }

  const GROUPS = [
    ["people", "👤 People"], ["contact", "✉️ Contact details"], ["org", "🏢 Companies & addresses"],
    ["id", "🔢 IDs & numbers"], ["place", "📍 Places & money"],
  ];
  const LEVELS = {
    1: { name: "Basic", hides: "People and contact details: names, emails, phone numbers, IDs, card numbers, links." },
    2: { name: "Standard", hides: "Also companies, street addresses and account, invoice or order numbers." },
    3: { name: "Strict", hides: "Also places (cities, countries) and money amounts. Claude's time zones, distances and sums may be wrong." },
  };
  /** True when a line has nothing a local AI could find: only ordinary words, numbers,
   *  emails/links (the rules handle those) and names already remembered (knownNames). */
  function isOrdinary(text, knownNames) {
    let t = " " + String(text).toLowerCase() + " ";
    for (const k of [...(knownNames || [])].sort((a, b) => b.length - a.length))
      if (k && k.length > 1) t = t.replace(new RegExp(`(?<![\\w@.])${esc(k.toLowerCase())}(?![\\w@])`, "g"), " ");
    t = t.replace(EMAIL_RE, " ").replace(URL_RE, " ");
    const words = t.match(/[a-z][a-z'\u2019]*/g) || [];
    return words.every((w) => { w = w.replace(/\u2019/g, "'"); return w.length < 2 || COMMON_WORDS.has(w) || ORDINARY.has(w); });
  }
  const api = { Shield, detect, isOrdinary, luhnOk, LEVELS, GROUPS, encryptText, decryptText, buildCheatsheet, parseCheatsheet, makeSelfOpening };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PiiVeil = api;
})(typeof self !== "undefined" ? self : this);
