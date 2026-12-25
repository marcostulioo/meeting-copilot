"""PROTOTYPE (ticket 30). Match callwatch events against ground-truth mic open/close events.

usage: python3 -I analyze.py WATCHER.jsonl TRUTH.jsonl [TRUTH.jsonl ...]
Ground truth lines: {"event": "mic-opening"|"mic-closing", "t": ms, "src": "..."} (from michold or the web page).
Latency start = first input-start (or device-running true) after mic-opening minus mic-opening (just before
engine.start() / getUserMedia() is called); latency stop = first input-stop after mic-closing minus mic-closing.
"""
import json
import statistics
import sys


def load(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.startswith("{")]


watch = load(sys.argv[1])
truth = sorted((e for p in sys.argv[2:] for e in load(p)), key=lambda e: e["t"])
opens = [e for e in truth if e["event"] in ("mic-opening", "mic-resuming")]
closes = [e for e in truth if e["event"] in ("mic-closing", "mic-pausing")]


def first_after(t, pred, window_ms=3000):
    for e in watch:
        if t - 50 <= e["t"] <= t + window_ms and pred(e):
            return e
    return None


def stats(xs):
    if not xs:
        return "n=0"
    return f"n={len(xs)} median={statistics.median(xs):.0f} ms min={min(xs)} max={max(xs)}"


res = {"start": [], "stop": [], "dev_start": [], "dev_stop": [], "missed_start": 0, "missed_stop": 0}
used = set()
for o in opens:
    e = first_after(o["t"], lambda e: e["event"] == "input-start")
    if e:
        res["start"].append(e["t"] - o["t"]); used.add(id(e))
    else:
        res["missed_start"] += 1
    d = first_after(o["t"], lambda e: e["event"] == "device-running" and e["running"])
    if d:
        res["dev_start"].append(d["t"] - o["t"])
for c in closes:
    e = first_after(c["t"], lambda e: e["event"] == "input-stop")
    if e:
        res["stop"].append(e["t"] - c["t"]); used.add(id(e))
    else:
        res["missed_stop"] += 1
    d = first_after(c["t"], lambda e: e["event"] == "device-running" and not e["running"])
    if d:
        res["dev_stop"].append(d["t"] - c["t"])

extra = [e for e in watch if e["event"] in ("input-start", "input-stop") and id(e) not in used]
apps = sorted({e.get("appBundleId") or e.get("bundleId") or "?" for e in watch if e["event"] == "input-start"})
print(f"opens={len(opens)} closes={len(closes)}")
print("per-process input-start latency:", stats(res["start"]), "missed:", res["missed_start"])
print("per-process input-stop  latency:", stats(res["stop"]), "missed:", res["missed_stop"])
print("device-running true  latency:   ", stats(res["dev_start"]))
print("device-running false latency:   ", stats(res["dev_stop"]))
print("apps seen in input-start:", apps)
print("unmatched input events (possible false positives):", len(extra))
for e in extra:
    print("  ", json.dumps({k: e.get(k) for k in ("event", "t", "pid", "bundleId", "app", "appBundleId", "reason")}))
