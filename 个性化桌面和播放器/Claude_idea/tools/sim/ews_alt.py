import json, numpy as np
from scipy.stats import kendalltau
from couzin import Flock, Params
from ews_test import series, phase_randomise, STEP
P = Params(); rng = np.random.default_rng(8)
# torus period at c=1 (angle of centroid-relative position about the axis)
f = Flock(P, 20, seed=3, init='torus')
for _ in range(300): f.step(1.0)
ang0 = np.arctan2(f.p[:, :, 2], f.p[:, :, 0]); tot = np.zeros(20)
for _ in range(600):
    f.step(1.0); a = np.arctan2(f.p[:, :, 2], f.p[:, :, 0]); d = (a - ang0 + np.pi) % (2*np.pi) - np.pi; tot += np.abs(d.mean(1)); ang0 = a
period = 60.0 / (tot / (2*np.pi))
print('torus period (model s) median', float(np.median(period)))
# alternative EWS: slower ramp, univariate AR(1) and variance of O_r (axis rotation)
f = Flock(P, 50, seed=21, init='torus')
for _ in range(300): f.step(1.0)
rate = 0.004
s = series(f, lambda t: min(5.0, 1.0 + rate * t), 1000)
def ar1(x): x = x - x.mean(); return float(np.dot(x[1:], x[:-1]) / np.dot(x[:-1], x[:-1]))
res = {'ar1': [], 'var': []}
for b in range(50):
    ax = s[b, :, 1]; esc = np.where(s[b, :, 2] > 18)[0]
    if not len(esc): continue
    brk = next((i for i in range(esc[0], 0, -1) if ax[i] > 0.6), None)
    win, pre, dt = int(60/STEP), int(200/STEP), 15
    if brk is None or brk - pre - win < 0: continue
    lo = brk - pre - win
    def ind(x, fn): return [fn(x[e-win:e:dt]) for e in range(lo+win, brk, 50)]
    for name, fn in (('ar1', ar1), ('var', lambda z: float(np.var(z)))):
        obs = kendalltau(range(len(ind(ax, fn))), ind(ax, fn)).statistic
        sur = []
        for _ in range(200):
            x = ax.copy(); x[lo:brk] = phase_randomise(ax[lo:brk], rng)
            v = ind(x, fn); sur.append(kendalltau(range(len(v)), v).statistic)
        res[name].append((obs, float(np.mean(np.array(sur) >= obs))))
for k, v in res.items():
    v = np.array(v); print(k, 'usable', len(v), 'frac significant', float(np.mean((v[:,1] < 0.05) & (v[:,0] > 0))), 'median tau', float(np.median(v[:,0])))
