"""Does anonymizing make Claude worse? A blind A/B test, run through the API.

For each task in eval/tasks.json:
  1. ask the AI with the real data            -> answer OFF
  2. ask it with pii-veil masking, then unmask -> answer ON
  3. a separate "judge" call scores both answers without knowing which is which
     (A/B order is random), from 1 to 5, and picks the better one.
Writes a Markdown report with every answer and the verdict.

    python -m veil eval --backend anthropic --out eval/report.md
"""
from __future__ import annotations

import json
import random
import re
from datetime import datetime
from pathlib import Path

from .detect import RuleDetector
from .shield import Shield

TASKS = Path(__file__).resolve().parent.parent / "eval" / "tasks.json"

JUDGE_PROMPT = """You are judging two answers to the same task. Judge only correctness, completeness and usefulness for the person who asked.
Score each answer from 1 (poor) to 5 (excellent) and pick the better one, or "Same" if they are equally good.
Reply ONLY with JSON: {{"score_a": <1-5>, "score_b": <1-5>, "better": "A" | "B" | "Same", "why": "<one sentence>"}}

TASK:
{task}

ANSWER A:
{a}

ANSWER B:
{b}
"""


def judge(backend, task: str, a: str, b: str) -> dict:
    reply = backend.chat([{"role": "user", "content": JUDGE_PROMPT.format(task=task, a=a, b=b)}])
    m = re.search(r"\{.*\}", reply, re.S)
    try:
        v = json.loads(m.group(0)) if m else {}
        return {"score_a": int(v["score_a"]), "score_b": int(v["score_b"]),
                "better": str(v["better"]).strip().title() if str(v["better"]).strip().lower() == "same" else str(v["better"]).strip().upper(),
                "why": str(v.get("why", ""))}
    except (KeyError, ValueError, TypeError):
        return {"score_a": None, "score_b": None, "better": "?", "why": "judge reply was not valid JSON: " + reply[:120]}


def run(backend, judge_backend=None, tasks_path: Path = TASKS, seed: int | None = None, log=print) -> dict:
    judge_backend = judge_backend or backend
    rng = random.Random(seed)
    tasks = json.loads(Path(tasks_path).read_text(encoding="utf-8"))["tasks"]
    results = []
    for t in tasks:
        log(f"Task {t['id']}: {t['name']} ...")
        prompt = t["prompt"]
        off = backend.chat([{"role": "user", "content": prompt}])

        shield = Shield(detector=RuleDetector())
        masked = shield.mask(prompt)
        expected = {x.lower() for x in t.get("expected_leaks", [])}
        found = [r for r, _ in shield.mapping()
                 if len(r) > 2 and re.search(rf"(?<!\w){re.escape(r)}(?!\w)", masked, re.I)]
        leaked = [r for r in found if r.lower() not in expected]
        known_leaks = [r for r in found if r.lower() in expected]
        on_fake = backend.chat([{"role": "user", "content": masked}])
        on = shield.unmask(on_fake)
        fakes_left = [f for _, f in shield.mapping() if re.search(rf"(?<!\w){re.escape(f)}(?!\w)", on)]

        on_is_a = rng.random() < 0.5
        a, b = (on, off) if on_is_a else (off, on)
        v = judge(judge_backend, prompt, a, b)
        score_on, score_off = (v["score_a"], v["score_b"]) if on_is_a else (v["score_b"], v["score_a"])
        winner = {"A": "ON" if on_is_a else "OFF", "B": "OFF" if on_is_a else "ON"}.get(v["better"], v["better"])
        results.append({**t, "masked": masked, "off": off, "on": on, "on_is_a": on_is_a, "verdict": v,
                        "score_on": score_on, "score_off": score_off, "winner": winner,
                        "leaked": leaked, "known_leaks": known_leaks, "fakes_left": fakes_left})

    main = [r for r in results if not r.get("control")]
    ok = [r for r in main if r["winner"] in ("ON", "Same")]
    passed = (len(ok) >= len(main) - 1 and not any(r["leaked"] for r in results)
              and not any(r["fakes_left"] for r in main))
    return {"results": results, "passed": passed, "ok": len(ok), "of": len(main)}


def report(summary: dict, model: str = "") -> str:
    rs = summary["results"]
    avg = lambda key: (lambda xs: f"{sum(xs) / len(xs):.1f}" if xs else "–")([r[key] for r in rs if not r.get("control") and r[key]])
    lines = ["# pii-veil quality test", "",
             f"Run {datetime.now():%Y-%m-%d %H:%M}" + (f" · model {model}" if model else ""), "",
             f"**Result: {'PASS' if summary['passed'] else 'NOT PASSED'}.** With pii-veil on, the answer was judged "
             f"the same or better in {summary['ok']} of {summary['of']} tasks (control task excluded). "
             f"Average score: on {avg('score_on')}, off {avg('score_off')} (1–5).", "",
             "| Task | Score OFF | Score ON | Judged better | Real data sent to AI | Fake names left in answer |",
             "| --- | --- | --- | --- | --- | --- |"]
    for r in rs:
        lines.append(f"| {r['id']}. {r['name']} | {r['score_off'] or '–'} | {r['score_on'] or '–'} | {r['winner']} | "
                     f"{', '.join(r['leaked'] + [x + ' (known limit)' for x in r['known_leaks']]) or 'none'} | "
                     f"{', '.join(r['fakes_left']) or 'none'} |")
    lines += ["", "Pass rule: ON judged same or better in all but at most one task (control excluded), "
              "no real data sent to the AI, no fake names left in the restored answers.", ""]
    for r in rs:
        lines += [f"## Task {r['id']}: {r['name']}", "", f"Judge: {r['verdict']['why']}", "",
                  "**What the AI saw with pii-veil on:**", "", "```text", r["masked"], "```", "",
                  "**Answer OFF (real data sent):**", "", r["off"], "",
                  "**Answer ON (anonymized, then restored):**", "", r["on"], ""]
    return "\n".join(lines)
