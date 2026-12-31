"""Does compare.py place every step? The reference is our own show of the deck with another wait
between presses, so where each step starts in it is known.

  python test_compare.py <ppt-player-probe> <deck.pptx> <folder>
"""

import json
import os
import subprocess
import sys

import compare

probe, deck, out = sys.argv[1:]
ref_dir, our_dir = os.path.join(out, "ref"), os.path.join(out, "ours")
for folder in (ref_dir, our_dir):
    os.makedirs(folder, exist_ok=True)
ref = compare.render(probe, deck, ref_dir, 2.5, None)
ours = compare.render(probe, deck, our_dir, 6, None)
subprocess.run(
    [sys.executable, os.path.join(os.path.dirname(__file__), "compare.py"),
     "--ours", ours, "--ref", ref, "--out", our_dir],
    check=True,
)
with open(os.path.join(ref_dir, "timeline.json")) as f:
    truth = json.load(f)
with open(os.path.join(our_dir, "steps.json")) as f:
    found = json.load(f)
assert len(found) == len(truth) > 3, (len(found), len(truth))
assert [s["frame"] for s in found] != [s["frame"] for s in truth], "the two runs wait alike"
wrong = [
    (step, ours_step, ref_step)
    for step, (ours_step, ref_step) in enumerate(zip(found, truth))
    # A step that shows no change may lie anywhere in its stillness.
    if ours_step["moving"] and abs(ours_step["ref_frame"] - ref_step["frame"]) > 2
]
assert not wrong, wrong
print(f"all {sum(1 for s in found if s['moving'])} moving steps of {len(found)} placed")
