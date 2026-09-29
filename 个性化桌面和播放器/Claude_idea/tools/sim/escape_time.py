"""Time to escape the thermal after a sudden jump of c from a settled torus (model seconds)."""
import numpy as np
from couzin import Flock, Params
P = Params()
for c in (4.5, 5.0, 6.0, 8.0, 10.0):
    f = Flock(P, 40, seed=int(c * 10), init='torus')
    for _ in range(300): f.step(1.5)
    t_esc = np.full(40, np.nan)
    for k in range(1200):                      # up to 120 model s
        f.step(c); esc = f.order()[3]
        newly = np.isnan(t_esc) & (esc > 18); t_esc[newly] = (k + 1) * P.tau
    got = ~np.isnan(t_esc)
    print(f"c={c}: escaped {got.mean():.2f} within 120 s; median {np.nanmedian(t_esc) if got.any() else float('nan'):.1f} s, p90 {np.nanpercentile(t_esc, 90) if got.any() else float('nan'):.1f} s")
