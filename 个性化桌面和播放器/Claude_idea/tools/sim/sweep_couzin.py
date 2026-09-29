"""P1 sweep: hysteresis of the milling (torus) state under a slow up/down ramp of c = delta r_o,
for several thermal strengths kappa. Writes JSON + a figure into Claude_idea/docs/p1/.

Criteria (execution plan §8.2):
  1. hysteresis in >= 90% of runs; 2. loop width >= 20% of the c range; 3. holds for kappa ±30%;
  4. with c > c+ the flock leaves the thermal on its own (no migration field).
"""
from __future__ import annotations
import json, sys, time
from pathlib import Path
import numpy as np
from couzin import Flock, Params

OUT = Path(__file__).resolve().parents[2] / 'docs' / 'p1'
OUT.mkdir(parents=True, exist_ok=True)

C_VALUES = np.round(np.arange(0.0, 12.01, 0.5), 2)
HOLD_S, MEASURE_S = 40.0, 20.0
MILL_AXIS = 0.6       # rotation about the thermal axis above this counts as milling
R_ESC = 18.0          # centroid farther than the thermal radius = left the thermal


def ramp(params: Params, batch: int, seed: int):
    f = Flock(params, batch, seed, init='torus')
    steps_hold, steps_meas = int(HOLD_S / params.tau), int(MEASURE_S / params.tau)
    rows = []
    for direction, cs in (('up', C_VALUES), ('down', C_VALUES[::-1])):
        for c in cs:
            acc = np.zeros((4, batch)); k = 0
            for i in range(steps_hold):
                f.step(c)
                if i >= steps_hold - steps_meas and i % 5 == 0:
                    acc += np.array(f.order()); k += 1
            op, orr, axr, esc = acc / k
            rows.append({'dir': direction, 'c': float(c), 'op': op.tolist(), 'or': orr.tolist(), 'axis_rot': axr.tolist(), 'escape': esc.tolist()})
    return rows


def analyse(rows, batch):
    """Per run: c_mill_up = largest c still milling on the up ramp (axis rotation > MILL_AXIS);
    c_plus = first c where the flock has left the thermal; c_minus = c on the down ramp where the
    polarisation memory is lost (O_p < 0.5). Hysteresis width = c_plus - c_minus."""
    up = {r['c']: r for r in rows if r['dir'] == 'up'}
    dn = {r['c']: r for r in rows if r['dir'] == 'down'}
    res = []
    for b in range(batch):
        mill = [c for c in C_VALUES if up[c]['axis_rot'][b] > MILL_AXIS and up[c]['escape'][b] < R_ESC]
        esc = [c for c in C_VALUES if up[c]['escape'][b] > R_ESC]
        c_plus = float(min(esc)) if esc else None
        lost = [c for c in C_VALUES[::-1] if dn[c]['op'][b] < 0.5]
        c_minus = float(max(lost)) if lost else float(C_VALUES[0])
        res.append({'c_mill_up': float(max(mill)) if mill else None, 'c_plus': c_plus, 'c_minus': c_minus,
                    'width': (c_plus - c_minus) if c_plus is not None else None})
    crange = float(C_VALUES[-1] - C_VALUES[0])
    widths = [r['width'] for r in res if r['width'] is not None]
    med = lambda xs: float(np.median(xs)) if xs else None
    return {
        'runs': batch,
        'mill_fraction': float(np.mean([r['c_mill_up'] is not None for r in res])),
        'median_c_mill_up': med([r['c_mill_up'] for r in res if r['c_mill_up'] is not None]),
        'escape_fraction': float(np.mean([r['c_plus'] is not None for r in res])),
        'median_c_plus': med([r['c_plus'] for r in res if r['c_plus'] is not None]),
        'median_c_minus': med([r['c_minus'] for r in res]),
        'hysteresis_fraction': float(np.mean([(w is not None and w >= 0.2 * crange) for w in [r['width'] for r in res]])),
        'median_width_frac_of_range': (med(widths) / crange) if widths else None,
        'per_run': res,
    }


def main():
    batch = int(sys.argv[1]) if len(sys.argv) > 1 else 50
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 20
    kappas = [float(k) for k in sys.argv[3].split(',')] if len(sys.argv) > 3 else [0.22, 0.32, 0.42]
    report = {'N': n, 'batch': batch, 'c_values': C_VALUES.tolist(), 'hold_s': HOLD_S, 'measure_s': MEASURE_S, 'results': {}}
    for kappa in kappas:
        p = Params(n=n, kappa=kappa, sigma=0.02)
        t0 = time.time()
        rows = ramp(p, batch, seed=int(kappa * 1000) + n)
        a = analyse(rows, batch)
        report['params'] = p.to_dict()
        report['results'][str(kappa)] = {'summary': {k: v for k, v in a.items() if k != 'per_run'}, 'per_run': a['per_run'], 'rows': rows}
        s = a
        print(f"N={n} kappa={kappa}: mill {s['mill_fraction']:.2f} (to c={s['median_c_mill_up']}), escape {s['escape_fraction']:.2f} at c+={s['median_c_plus']}, c-={s['median_c_minus']}, hysteresis>=20% {s['hysteresis_fraction']:.2f}, width {s['median_width_frac_of_range']} ({time.time()-t0:.0f}s)", flush=True)
    (OUT / f'sweep_N{n}.json').write_text(json.dumps(report))
    plot(report, OUT / f'sweep_N{n}.png')


def plot(report, path):
    import matplotlib; matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    ks = list(report['results'])
    fig, axes = plt.subplots(2, len(ks), figsize=(4.2 * len(ks), 6.4), sharex=True, squeeze=False)
    for j, k in enumerate(ks):
        rows = report['results'][k]['rows']
        for d, col in (('up', '#2F6682'), ('down', '#C9432E')):
            cs = [r['c'] for r in rows if r['dir'] == d]
            orr = np.array([r['axis_rot'] for r in rows if r['dir'] == d]); op = np.array([r['op'] for r in rows if r['dir'] == d])
            for ax, y, lab in ((axes[0, j], orr, 'rotation about tether axis'), (axes[1, j], op, 'O_p')):
                ax.plot(cs, np.median(y, 1), color=col, lw=2, label=f'{d}')
                ax.fill_between(cs, np.percentile(y, 25, 1), np.percentile(y, 75, 1), color=col, alpha=.15)
                ax.set_ylabel(lab); ax.set_ylim(0, 1)
        axes[0, j].set_title(f"N={report['N']}  kappa={k}")
        axes[1, j].set_xlabel('c = Δr_o'); axes[0, j].legend(frameon=False)
    fig.tight_layout(); fig.savefig(path, dpi=110)


if __name__ == '__main__':
    main()
