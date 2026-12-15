# pii-veil for Claude (Chrome extension)

Use claude.ai as normal. Before your message is sent, pii-veil swaps real
names, emails, phone numbers and IDs for realistic fakes. Claude only ever
receives the fakes. When Claude answers, you see the real names again.

## Install (about 1 minute)

1. Download this repo: on GitHub, click **Code → Download ZIP**, then unzip it.
   (Or `git pull` if you already cloned it.)
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and choose the **`extension`** folder inside `pii-veil`.
5. Open or refresh https://claude.ai. A **🛡 pii-veil ON** badge appears at the bottom right.

After an update (`git pull` or a new ZIP), click the ↻ reload icon on the
pii-veil card in `chrome://extensions`, then **refresh every open claude.ai tab** (F5).
If you forget, pii-veil blocks sending and asks you to refresh.

## Use it

- Type or paste your message and press **Enter** or **Send** as usual.
  A short note says how many items were hidden.
- Click the **🛡 badge**. The **Protection** tab shows:
  - **What Claude saw**: the exact masked text that was sent
  - **Hidden in this chat**: each real value → its fake, grouped (people, contact details,
    companies & addresses, IDs, places & money). A search box appears for long lists.
    Click **✕** to forget one item
  - **Always hide**: names the built-in list doesn't know (one per line)
  - an **on/off switch**
- **👁 Show the chat as Claude sees it** (Protection tab): flips the whole page (your
  messages, Claude's answers, the title, the sidebar and draft cards) to exactly what Claude
  received. A yellow banner shows while it's on; click **Back to real names** to return.
  It changes only what you see on your screen.
- Copying text from Claude's answer gives you the real names. With "Show the chat as Claude
  sees it" on, copying gives what you see: the fakes.

## Privacy levels

Choose how much to hide in the **Protection** tab. Higher levels hide more but Claude has
less to work with; the panel says what each level costs.

| Level | Hides | What Claude may get wrong |
| --- | --- | --- |
| **Basic** | People and contact details: names, emails, phone numbers, IDs, card numbers, links | Almost nothing |
| **Standard** (default) | + companies ("Tan & Co", "Goh Motors Pte Ltd"), street addresses, account / invoice / order numbers | Answers that need to know the real company |
| **Strict** | + places (cities, countries) and money amounts with a currency | Time zones, distances and sums, because Claude works with fake places and numbers |

Names on your **Always hide** list are hidden at every level. A level applies to the
messages you send after choosing it.

## Local AI: find more names (optional)

The built-in rules catch emails, phone numbers, IDs and common first names. A small AI
model **on your own computer** can also find unusual names, company names, addresses and
account numbers. Your message never leaves your computer for this check. There are two
choices in the panel's **Local AI** tab:

### Built-in (no install), recommended

A name-finding model (GLiNER, by Knowledgator, Apache-2.0) that runs inside pii-veil.

1. pii-veil panel → **Local AI** → **Built-in (no install)**.
2. Pick a size: **Accurate** (327 MB) or **Fast** (181 MB), then click **Download** (once).
3. Turn the switch on.

Each message is checked in well under a second (0.1–0.4 s in testing, on a 2-core machine), and
usually it's already done while you type. The model is downloaded once from Hugging Face,
at a fixed version, and pii-veil checks its SHA-256 fingerprint before using it; a changed
or damaged file is refused. Hugging Face only sees that the model file was downloaded,
never your messages. **Speed test** times the picked size on 5 sample messages (3 rounds) and shows both sizes' results
side by side. **Remove** deletes it from your computer again. If Local AI is still on, messages are held
back (not sent with the rules only) until you download it again or turn Local AI off.

Tested on the local-AI test messages (`tests/gliner/`): Accurate found 25 of 25 names,
companies, addresses and IDs, Fast 24 of 25, and both leave words like "cc", "met",
"designer" and "client" alone.

### Ollama app

1. Install **Ollama** from ollama.com/download and open it.
2. In Command Prompt: `ollama pull qwen2.5:3b` (about 2 GB, once).
3. pii-veil panel → **Local AI** → **Ollama app** → **Test connection** → turn the switch on.

Each message takes a few seconds longer without a graphics card. pii-veil loads the
model when claude.ai opens and keeps it loaded for 30 minutes after each use. If
**Test connection** says Ollama blocked pii-veil, run
`setx OLLAMA_ORIGINS "chrome-extension://*"`, quit Ollama from its tray icon and open it
again. (Normally not needed: pii-veil handles this itself.)

### Either way

The toast shows how long each check took ("checked in 0.2 s", or "already checked while
you typed"). If the local AI is on but can't run, **the message is not sent** (it stays in
the box) and pii-veil tells you why; turn the switch off to use the built-in rules only.
Names it finds are remembered for the rest of that chat, also with the local AI off.

## All chats

The **Backup** tab lists every chat's hidden items in one place, with a search box: type a
name or company to see which chats it appears in and what Claude saw instead.
The chat you're in is marked **This chat**; chats open in another claude.ai tab are marked
**Open in another tab**, with **Go to tab** to switch to it (pii-veil reads the addresses of
your claude.ai tabs for this, nothing else). Each chat shows when it was last opened; deleted a
chat on claude.ai? Click **🗑 Forget this chat** to delete its real names from this browser too
(pii-veil can't tell on its own that a chat was deleted).

## Back up your real names (cheatsheet)

The list of real names and their fakes lives **only in this browser**. If you clear
Chrome's data or move to another computer, old chats would show only fake names.
So export a backup now and then:

1. Click the 🛡 badge → **Backup** tab.
2. Type a password twice (at least 8 characters; click 👁 to see what you typed)
   → **💾 Export cheatsheet**. You get **one file**, like `pii-veil-cheatsheet-2026-11-30.html`.
3. Keep it somewhere safe (USB stick, your own Drive). **Without the password it can't be
   opened**, by anyone, including us. If you forget it, the backup is lost.

**See your real names any time:** double-click the file, type the password. It opens in your
browser, works offline and uploads nothing.

**Restore on another computer:** Backup tab → type the password → **📂 Import cheatsheet**
→ choose the file. Chats that already have data on that computer are kept as they are.

Also possible: `python -m veil cheatsheet pii-veil-cheatsheet-2026-11-30.html`
writes the readable `.md` next to it. (Backups from version 0.3.0, `.md.enc`, still work:
open them with `extension/open-cheatsheet.html` or the Python command.)

The data is encrypted with AES-256-GCM; the key comes from your password (PBKDF2-SHA256,
600,000 rounds). Everything happens on your computer.

## Try this

```
Please draft a reply to John Smith (john.smith@acme-logistics.com, +65 9123 4567).
His parcel for order 48213 never arrived and his colleague sarah tan already chased twice.
```

Claude answers about the fake people; you see John Smith and Sarah Tan.
Click the badge and "What Claude saw" to prove the real names never left.

## Limits (prototype)

- **Plain text only.** Images and files are sent as they are; pii-veil shows a warning.
- Without the local AI, unusual names (e.g. "zephra ondo") need to be added to **Always hide**.
  Company names are found by their ending (Ltd, Holdings, & Co, …) at Standard level and up.
- Claude's **draft cards** (e.g. email drafts with *Send via Gmail*) show real names.
  Claude's **Artifacts** panel may still show fake names.
- If you **edit an earlier message**, its edit box shows the fake names (on purpose).
  Any real names you type there are hidden when you click Save or press Enter.
- Real values are restored **on your screen only**. Claude's servers keep the fake version.
- Each chat has its own fakes, so chats can't be linked by fake names. Names you
  found once are still recognised in every chat.
- *Use this version* on a draft card copies the draft into the message box **with the fake
  names** (that's what Claude will see). Send it as usual; the reply shows the real names.
- The draft card may show *Reset changes* / *Use this version* even if you didn't edit it
  (pii-veil swapped the real names in). Both are safe to click.
- The real ↔ fake list is stored only in this browser. Export a cheatsheet to back it up. "Forget all hidden items" deletes it,
  after which old chats show fake names.
- If claude.ai changes its page design, the extension may need an update.
