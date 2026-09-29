"""Couzin et al. (2002) 3D zonal model + a finite thermal column, batched over seeds with numpy.

Units follow the paper: body length = 1, speed s = 3 /s, step tau = 0.1 s, max turn 40 deg/s,
noise sigma = 0.05 rad, field of perception 270 deg, r_r = 1, delta r_a = 14. The control parameter
is c = delta r_o = r_o - r_r.

Additions for the wallpaper (all included in every sweep, per the design review):
  * thermal column: horizontal pull toward the vertical axis with strength kappa, tapering to zero at
    radius R_th, so a polarised group can fly out of it;
  * altitude band: weak vertical restoring term keeping the flock inside the visible band.
"""
from __future__ import annotations
import numpy as np
from dataclasses import dataclass, asdict


@dataclass
class Params:
    n: int = 20
    s: float = 3.0
    tau: float = 0.1
    theta: float = np.deg2rad(40.0)      # rad per second
    sigma: float = 0.02
    alpha: float = np.deg2rad(270.0)
    r_r: float = 1.0
    dr_a: float = 14.0
    kappa: float = 0.25                  # thermal strength relative to the unit social direction
    r_th: float = 18.0                   # thermal column radius
    k_v: float = 0.4                     # altitude restoring strength
    h_band: float = 6.0                  # altitude half-band

    def to_dict(self):
        d = asdict(self)
        d['theta_deg_per_s'] = float(np.rad2deg(self.theta)); d['alpha_deg'] = float(np.rad2deg(self.alpha))
        return d


def _unit(v, eps=1e-12):
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, eps)


class Flock:
    """B independent flocks of N agents. Positions p and unit headings v have shape (B, N, 3); y is up."""

    def __init__(self, p: Params, batch: int, seed: int, init: str = 'torus'):
        self.P, self.B, self.rng = p, batch, np.random.default_rng(seed)
        B, N = batch, p.n
        ang = self.rng.uniform(0, 2 * np.pi, (B, N))
        rad = self.rng.uniform(2.0, 6.0, (B, N))
        self.p = np.stack([rad * np.cos(ang), self.rng.uniform(-2, 2, (B, N)), rad * np.sin(ang)], -1)
        if init == 'torus':
            tang = np.stack([-np.sin(ang), np.zeros_like(ang), np.cos(ang)], -1)
            self.v = _unit(tang + 0.2 * self.rng.normal(size=(B, N, 3)))
        else:
            self.v = _unit(self.rng.normal(size=(B, N, 3)))
        self.c = np.full(B, 2.0)   # per-flock control parameter (delta r_o)

    def step(self, c=None):
        P = self.P
        if c is not None:
            self.c = np.broadcast_to(np.asarray(c, float), (self.B,)).copy()
        p, v = self.p, self.v
        rij = p[:, None, :, :] - p[:, :, None, :]                 # (B,N,N,3): j - i
        dist = np.linalg.norm(rij, axis=-1)
        N = P.n
        eye = np.eye(N, dtype=bool)[None]
        dist = np.where(eye, np.inf, dist)
        rhat = rij / np.maximum(dist, 1e-12)[..., None]
        cosang = np.einsum('bik,bijk->bij', v, rhat)
        visible = cosang > np.cos(P.alpha / 2)
        r_o = (P.r_r + self.c)[:, None, None]
        r_a = r_o + P.dr_a
        zor = (dist < P.r_r) & visible
        zoo = (dist >= P.r_r) & (dist < r_o) & visible
        zoa = (dist >= r_o) & (dist < r_a) & visible
        d_r = -np.einsum('bij,bijk->bik', zor.astype(float), rhat)
        d_o = v + np.einsum('bij,bjk->bik', zoo.astype(float), v)
        d_a = np.einsum('bij,bijk->bik', zoa.astype(float), rhat)
        has_r, n_o, n_a = zor.any(-1), zoo.sum(-1), zoa.sum(-1)
        both = (n_o > 0) & (n_a > 0)
        social = np.where(both[..., None], 0.5 * (_unit(d_o) + _unit(d_a)),
                  np.where((n_o > 0)[..., None], _unit(d_o),
                  np.where((n_a > 0)[..., None], _unit(d_a), v)))
        social = np.where(has_r[..., None], _unit(d_r), social)
        # thermal column + altitude band
        rho_vec = p * np.array([1.0, 0.0, 1.0])
        rho = np.linalg.norm(rho_vec, axis=-1, keepdims=True)
        taper = np.clip(1 - (rho / P.r_th) ** 2, 0, 1)
        thermal = -P.kappa * taper * rho_vec / np.maximum(rho, 1e-9)
        vert = np.zeros_like(p); vert[..., 1] = -P.k_v * np.clip(p[..., 1] / P.h_band, -1.5, 1.5)
        desired = _unit(social + thermal + vert)
        # turn toward desired by at most theta*tau, then add angular noise
        dot = np.clip(np.einsum('bik,bik->bi', v, desired), -1, 1)
        ang = np.arccos(dot)
        w = _unit(desired - dot[..., None] * v)
        phi = np.minimum(ang, P.theta * P.tau)[..., None]
        v_new = np.cos(phi) * v + np.sin(phi) * w
        noise = self.rng.normal(size=v_new.shape) * P.sigma
        noise -= np.einsum('bik,bik->bi', noise, v_new)[..., None] * v_new
        self.v = _unit(v_new + noise)
        self.p = p + P.s * P.tau * self.v

    # --- order parameters ---
    def order(self):
        v, p = self.v, self.p
        op = np.linalg.norm(v.mean(1), axis=-1)
        cen = p.mean(1, keepdims=True)
        rc = _unit(p - cen)
        orr = np.linalg.norm(np.cross(rc, v).mean(1), axis=-1)
        rho_vec = p * np.array([1.0, 0.0, 1.0])
        axis_rot = np.abs((np.cross(_unit(rho_vec), v)[..., 1]).mean(1))   # rotation about the thermal axis
        escape = np.linalg.norm(cen[:, 0, [0, 2]], axis=-1)                # centroid distance from axis
        return op, orr, axis_rot, escape
