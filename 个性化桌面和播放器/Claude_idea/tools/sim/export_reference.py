"""Reference distributions for the TS port consistency test (execution plan §8.4)."""
import json, numpy as np
from pathlib import Path
from couzin import Flock, Params
P = Params()
def run(c, seconds, seed):
    f = Flock(P, 60, seed=seed, init='torus')
    for _ in range(int(20 / P.tau)): f.step(0.5)
    for _ in range(int(seconds / P.tau)): f.step(c)
    op, orr, ax, esc = f.order(); return ax.tolist(), (esc > 18).tolist()
ax15, _ = run(1.5, 60, 1)
_, esc5 = run(5.0, 80, 2)
out = Path(__file__).resolve().parents[2] / 'wallpaper' / 'test' / 'unit' / 'flock-reference.json'
out.write_text(json.dumps({'params': P.to_dict(), 'axis_rot_c1_5': ax15, 'escape_frac_c5': float(np.mean(esc5))}))
print('median axis_rot c=1.5', np.median(ax15), 'escape frac c=5', np.mean(esc5))
