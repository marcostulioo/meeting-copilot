"""PROTOTYPE (ticket 30). Merge callwatch events with manual marks into a readable timeline.
usage: python3 -I timeline.py WATCH.jsonl MARKS.jsonl
"""
import json
import sys


def load(path):
    try:
        with open(path) as f:
            return [json.loads(line) for line in f if line.startswith("{")]
    except FileNotFoundError:
        return []


watch = load(sys.argv[1])
marks = load(sys.argv[2])
events = sorted(watch + marks, key=lambda e: e["t"])
ready = next((e for e in watch if e["event"] == "ready"), None)
if ready:
    print("already using input at start:", ready.get("active"))
last_mark = None
for e in events:
    if e["event"] == "mark":
        last_mark = e
        print(f"\n[{e['step']}] YOU: {e['what']}")
    elif e["event"] in ("input-start", "input-stop", "device-running"):
        dt = f"+{(e['t'] - last_mark['t']) / 1000:.2f}s" if last_mark else ""
        if e["event"] == "device-running":
            print(f"    {dt:>9} default mic running={e['running']}")
        else:
            who = e.get("appBundleId") or e.get("bundleId") or "?"
            print(f"    {dt:>9} {e['event']:<11} {who} (process {e.get('bundleId') or '-'} pid {e['pid']}) active={e['active']}")
