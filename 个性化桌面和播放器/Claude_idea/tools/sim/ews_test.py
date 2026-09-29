"""P1 tests 4-6 of execution plan §8.2 with the chosen parameters (N=20, kappa=0.25, sigma=0.02):

  A. recall: reseed a torus inside the thermal at fixed c — does it stay (milling, captured) for 120 s?
  B. relaxation time tau_rel of the milling state and the VAR(1) sampling interval dt ≈ tau_rel/3;
  C. early-warning signal: under a slow ramp toward c+, does max|lambda| of a VAR(1) on (O_p, O_r)
     trend upward before escape, beyond a phase-randomised surrogate null (p < 0.05) in >= 70% of runs?
  D. click calibration: perturb the k agents nearest a point; find a strength giving a >= 3 sigma
     deviation of O_r and report the recovery-time coefficient of variation at fixed c.
"""
from __future__ import annotations
import json, sys
from pathlib import Path
import numpy as np
from scipy.stats import kendalltau
from couzin import Flock, Params, _unit

OUT = Path(__file__).resolve().parents[2] / 'docs' / 'p1'
P = Params()
STEP = P.tau


def axis_rot(f):
    return f.order()[2]


def test_recall(batch=50):
    out = {}
    for c in (0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0):
        f = Flock(P, batch, seed=int(c * 100) + 1, init='torus')
        for _ in range(int(20 / STEP)): f.step(0.5)          # settle into a torus first
        for _ in range(int(120 / STEP)): f.step(c)
        op, orr, ax, esc = f.order()
        out[c] = {'stays_milling': float(np.mean((ax > 0.6) & (esc < 18))), 'escaped': float(np.mean(esc > 18))}
    return out


def series(f, c, seconds, every=1):
    rows = []
    for i in range(int(seconds / STEP)):
        f.step(c if not callable(c) else c(i * STEP))
        if i % every == 0:
            op, orr, ax, esc = f.order(); rows.append(np.stack([op, ax, esc], -1))
    return np.stack(rows, 1)            # (B, T, 3)


def acf_time(x):
    x = x - x.mean(); n = len(x)
    ac = np.correlate(x, x, 'full')[n - 1:] / (x.var() * np.arange(n, 0, -1))
    below = np.where(ac < np.exp(-1))[0]
    return below[0] if len(below) else n


def test_relaxation(c=1.0, batch=20):
    f = Flock(P, batch, seed=5, init='torus')
    for _ in range(int(30 / STEP)): f.step(c)
    s = series(f, c, 300)
    taus = [acf_time(s[b, :, 1]) * STEP for b in range(batch)]
    return {'c': c, 'tau_rel_s_model': float(np.median(taus)), 'tau_rel_iqr': [float(np.percentile(taus, 25)), float(np.percentile(taus, 75))]}


def var1_maxeig(X):
    """OLS VAR(1) on a (T, 2) block, returns max |eigenvalue| of A in x_t = A x_{t-1} + e."""
    X = X - X.mean(0)
    Y, Z = X[1:], X[:-1]
    A, *_ = np.linalg.lstsq(Z, Y, rcond=None)
    return float(np.max(np.abs(np.linalg.eigvals(A.T))))


def phase_randomise(x, rng):
    F = np.fft.rfft(x - x.mean()); ph = rng.uniform(0, 2 * np.pi, len(F)); ph[0] = 0
    return np.fft.irfft(np.abs(F) * np.exp(1j * ph), len(x)) + x.mean()


def ews_one(s, esc_idx, dt_steps, win_s=60, pre_s=120, rng=None, n_sur=200):
    """s: (T, 3) series sampled every STEP. Returns Kendall tau of max|lambda| over the pre-escape window and a surrogate p-value."""
    win = int(win_s / STEP); pre = int(pre_s / STEP)
    lo = esc_idx - pre - win
    if lo < 0: return None
    def trend(x2):
        vals = []
        for end in range(lo + win, esc_idx, dt_steps * 5):
            block = x2[end - win:end:dt_steps]
            vals.append(var1_maxeig(block))
        return kendalltau(np.arange(len(vals)), vals).statistic, vals
    x2 = s[:, :2]
    tau_obs, vals = trend(x2)
    sur = []
    for _ in range(n_sur):
        xs = np.stack([phase_randomise(x2[lo:esc_idx, k], rng) for k in range(2)], -1)
        full = x2.copy(); full[lo:esc_idx] = xs
        sur.append(trend(full)[0])
    p = float(np.mean(np.array(sur) >= tau_obs))
    return {'tau': float(tau_obs), 'p': p, 'baseline_lambda': float(np.median(vals[:3])), 'final_lambda': float(np.median(vals[-3:]))}


def test_ews(dt_s, batch=50, ramp_rate=0.01):
    """Slow ramp c: 1.0 -> 6.0 at ramp_rate per model second; escape = centroid leaves thermal."""
    f = Flock(P, batch, seed=99, init='torus')
    for _ in range(int(30 / STEP)): f.step(1.0)
    c_of_t = lambda t: min(6.0, 1.0 + ramp_rate * t)
    s = series(f, c_of_t, 600)
    rng = np.random.default_rng(3); dt_steps = max(1, int(round(dt_s / STEP)))
    res = []
    for b in range(batch):
        esc = np.where(s[b, :, 2] > 18)[0]
        if not len(esc): res.append(None); continue
        # use the moment the torus breaks (axis rotation drops below 0.3 for good) as the transition
        ax = s[b, :, 1]; brk = esc[0]
        for i in range(esc[0], 0, -1):
            if ax[i] > 0.6: brk = i; break
        r = ews_one(s[b], brk, dt_steps, rng=rng)
        if r: r['c_at_transition'] = float(c_of_t(brk * STEP))
        res.append(r)
    ok = [r for r in res if r]
    return {'dt_s': dt_s, 'runs': batch, 'usable': len(ok),
            'frac_significant': float(np.mean([r['p'] < 0.05 and r['tau'] > 0 for r in ok])) if ok else None,
            'median_tau': float(np.median([r['tau'] for r in ok])) if ok else None,
            'median_baseline_lambda': float(np.median([r['baseline_lambda'] for r in ok])) if ok else None,
            'median_final_lambda': float(np.median([r['final_lambda'] for r in ok])) if ok else None,
            'median_c_at_transition': float(np.median([r['c_at_transition'] for r in ok])) if ok else None}


def test_click(c=1.0, batch=40, k=6, angles=(0.4, 0.8, 1.2), reps=6):
    out = {}
    for ang in angles:
        devs, recov = [], []
        f = Flock(P, batch, seed=42, init='torus')
        for _ in range(int(30 / STEP)): f.step(c)
        base = series(f, c, 60)[:, :, 1]
        mu, sd = base.mean(1), base.std(1)
        for rep in range(reps):
            # click at a random agent: rotate the k nearest agents' headings by `ang` about the vertical
            idx0 = f.rng.integers(0, P.n, batch)
            d = np.linalg.norm(f.p - f.p[np.arange(batch), idx0][:, None], axis=-1)
            near = np.argsort(d, 1)[:, :k]
            for b in range(batch):
                v = f.v[b, near[b]]; ca, sa = np.cos(ang), np.sin(ang)
                f.v[b, near[b]] = _unit(np.stack([ca * v[:, 0] - sa * v[:, 2], v[:, 1], sa * v[:, 0] + ca * v[:, 2]], -1))
            s = series(f, c, 40)[:, :, 1]
            sm = np.apply_along_axis(lambda x: np.convolve(x, np.ones(5) / 5, 'same'), 1, s)
            dev = np.max(np.abs(sm[:, :30] - mu[:, None]), 1) / np.maximum(sd, 1e-6)
            devs += dev.tolist()
            for b in range(batch):
                inband = np.abs(sm[b] - mu[b]) < sd[b]
                run = 0; t_rec = None
                for i, ok in enumerate(inband):
                    run = run + 1 if ok else 0
                    if run >= int(2 / STEP) and i > 3: t_rec = (i - run + 1) * STEP; break
                if t_rec is not None and dev[b] >= 3: recov.append(t_rec)
        recov = np.array(recov)
        out[ang] = {'median_dev_sigma': float(np.median(devs)), 'frac_ge_3sigma': float(np.mean(np.array(devs) >= 3)),
                    'recovery_s_median': float(np.median(recov)) if len(recov) else None,
                    'recovery_cv': float(recov.std() / recov.mean()) if len(recov) > 3 else None, 'n_recov': int(len(recov))}
    return {'c': c, 'k': k, 'by_angle_rad': out}


if __name__ == '__main__':
    report = {'params': P.to_dict()}
    print('A recall ...', flush=True); report['recall'] = test_recall(); print(report['recall'], flush=True)
    print('B relaxation ...', flush=True); report['relaxation'] = rel = test_relaxation(); print(rel, flush=True)
    dt = max(STEP, round(rel['tau_rel_s_model'] / 3, 1)); report['dt_s_model'] = dt
    print('C ews ...', flush=True); report['ews'] = test_ews(dt); print(report['ews'], flush=True)
    print('D click ...', flush=True); report['click'] = test_click(); print(report['click'], flush=True)
    (OUT / 'ews_click.json').write_text(json.dumps(report, indent=1))
