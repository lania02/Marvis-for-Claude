import sys, numpy as np
from couzin import Flock, Params
from sweep_couzin import C_VALUES, ramp
def show(n, kappa, r_th=18.0, batch=8):
    p = Params(n=n, kappa=kappa, r_th=r_th)
    rows = ramp(p, batch, seed=7)
    line = lambda d, key: ' '.join(f"{np.median(r[key]):.2f}" for r in rows if r['dir']==d and r['c'] in (0,1,2,3,4,5,6,8,10,12))
    print(f"N={n} k={kappa} rth={r_th}")
    for key in ('axis_rot','op','escape'):
        print(f"  {key:8s} up  {line('up',key)}\n  {'':8s} dn  {line('down',key)}")
for n in (20, 40):
    for k in (0.25, 0.45):
        show(n, k)
