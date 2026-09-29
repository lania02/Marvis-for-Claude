import numpy as np, itertools
from couzin import Params
from sweep_couzin import ramp
cs_show = (0,1,2,3,4,5,6,8)
for kappa, sigma, th in itertools.product((0.25,0.32),(0.05,0.02),(40,70)):
    p = Params(n=20, kappa=kappa, sigma=sigma, theta=np.deg2rad(th))
    rows = ramp(p, 8, seed=11)
    up = [r for r in rows if r['dir']=='up' and r['c'] in cs_show]
    ax = ' '.join(f"{np.median(r['axis_rot']):.2f}" for r in up)
    esc = next((r['c'] for r in up if np.median(r['escape'])>18), None)
    dn = [r for r in rows if r['dir']=='down']
    relock = next((r['c'] for r in dn if np.median(r['op'])<0.5), None)
    print(f"k={kappa} sig={sigma} th={th}: axis_rot(c=0..8) {ax} | escape c+={esc} | down O_p<0.5 at c={relock}")
