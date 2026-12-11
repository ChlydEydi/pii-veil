"""Reference check for the built-in model: runs the official GLiNER Python package on cases.json.
Usage: pip install gliner; python tests/gliner/python_reference.py small 0.3,0.5 [show]
"""
import json, os, sys, time, warnings
warnings.filterwarnings("ignore")
from gliner import GLiNER
name = sys.argv[1]; thrs = [float(x) for x in sys.argv[2].split(",")]
repo = {"edge":"knowledgator/gliner-pii-edge-v1.0","small":"knowledgator/gliner-pii-small-v1.0","base":"knowledgator/gliner-pii-base-v1.0","multi":"urchade/gliner_multi_pii-v1"}[name]
cases = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "cases.json")))
LABELS = ["person", "organization", "address", "account number"]
t0 = time.time(); m = GLiNER.from_pretrained(repo); load = time.time() - t0
for thr in thrs:
    hit = tot = 0; wrong = []; times = []
    for c in cases:
        t0 = time.time(); ents = m.predict_entities(c["text"], LABELS, threshold=thr); times.append(time.time() - t0)
        low = [e["text"].lower() for e in ents]
        missed = [x for x in c["must"] if not any(x.lower() in f for f in low)]
        hit += len(c["must"]) - len(missed); tot += len(c["must"])
        bad = [e["text"] for e in ents if any(n.lower() in e["text"].lower().replace(",", " ").split() for n in c["never"])]
        wrong += bad
        if len(sys.argv) > 3: print(f"  {c['id']:16} missed: {' | '.join(missed) or '-'}{'  WRONG: ' + ' | '.join(bad) if bad else ''}")
    times.sort()
    print(f"== PY {name} @{thr}: caught {hit}/{tot}, wrongly flagged {len(wrong)}, load {load:.1f} s, median {times[len(times)//2]*1000:.0f} ms", flush=True)
