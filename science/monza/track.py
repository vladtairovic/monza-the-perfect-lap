"""Racing-line loading and preprocessing.

The line (AGENTS.md section 4.1) is a closed curve sampled at a uniform arc-length step. We treat it as a
periodic grid of N nodes with spacing h = L / N (node N coincides with node 0).

Preprocessing (documented in docs/PHYSICS_MODEL.md):
* curvature: an additional periodic Gaussian filter of standard deviation ``sigma_kappa`` (m). The groove
  geometry of the 3D model contains polygonisation noise with 20-30 m wavelength that no real car path
  follows. A periodic convolution with a unit-mass kernel preserves the total turning angle
  (integral of kappa ds = -2*pi) exactly.
* grade: sin(theta) = dy/ds by periodic central differences of the (already smoothed) elevation y.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_LINE = ROOT / "public" / "data" / "track" / "monza-line.json"


def gaussian_kernel(sigma: float, h: float) -> np.ndarray:
    """Discrete Gaussian kernel (unit sum) truncated at +-ceil(4 sigma / h) nodes."""
    if sigma <= 0.0:
        return np.ones(1)
    m = int(np.ceil(4.0 * sigma / h))
    j = np.arange(-m, m + 1, dtype=float)
    w = np.exp(-0.5 * (j * h / sigma) ** 2)
    return w / w.sum()


def periodic_smooth(x: np.ndarray, sigma: float, h: float) -> np.ndarray:
    """Periodic convolution y_i = sum_j w_j x_{i+j} (same arithmetic order as the TS mirror)."""
    w = gaussian_kernel(sigma, h)
    if w.size == 1:
        return np.asarray(x, dtype=float).copy()
    m = (w.size - 1) // 2
    out = np.zeros_like(x, dtype=float)
    for t in range(w.size):
        out += w[t] * np.roll(x, -(t - m))
    return out


def periodic_gradient(y: np.ndarray, h: float) -> np.ndarray:
    """Central difference dy/ds on a periodic grid."""
    return (np.roll(y, -1) - np.roll(y, 1)) / (2.0 * h)


@dataclass
class Track:
    """Periodic track representation used by the lap simulator."""

    s: np.ndarray            # node arc length (m), s_i = i h
    h: float                 # uniform step (m)
    length: float            # closed-loop length L (m)
    kappa_raw: np.ndarray    # signed curvature from the line file (1/m)
    kappa: np.ndarray        # signed curvature after the model filter (1/m)
    y: np.ndarray            # elevation (m)
    sin_theta: np.ndarray    # grade sin(theta) = dy/ds
    cos_theta: np.ndarray
    sigma_kappa: float
    corners: list = field(default_factory=list)
    sectors: list = field(default_factory=list)
    meta: dict = field(default_factory=dict)

    @property
    def n(self) -> int:
        return int(self.s.size)

    @property
    def abs_kappa(self) -> np.ndarray:
        return np.abs(self.kappa)


def build_track(kappa_raw, y, length, sigma_kappa, corners=None, sectors=None, meta=None) -> Track:
    kappa_raw = np.asarray(kappa_raw, dtype=float)
    y = np.asarray(y, dtype=float)
    n = kappa_raw.size
    h = float(length) / n
    kappa = periodic_smooth(kappa_raw, sigma_kappa, h)
    sin_t = periodic_gradient(y, h)
    cos_t = np.sqrt(1.0 - sin_t ** 2)
    s = np.arange(n, dtype=float) * h
    return Track(s=s, h=h, length=float(length), kappa_raw=kappa_raw, kappa=kappa, y=y,
                 sin_theta=sin_t, cos_theta=cos_t, sigma_kappa=float(sigma_kappa),
                 corners=list(corners or []), sectors=list(sectors or []), meta=dict(meta or {}))


def load_line(path: Path | str = DEFAULT_LINE) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_track(sigma_kappa: float, path: Path | str = DEFAULT_LINE) -> Track:
    d = load_line(path)
    meta = {k: d.get(k) for k in ("status", "source", "generatedAt", "ds", "length", "officialLength",
                                    "lengthDifferencePct", "direction", "smoothing")}
    return build_track(d["kappa"], d["y"], d["length"], sigma_kappa, d.get("corners"), d.get("sectors"), meta)


def resample(track: Track, n_new: int) -> Track:
    """Periodic linear interpolation of the *filtered* curvature and the elevation onto n_new nodes.

    Used only for the s-discretisation convergence study (the filter is not re-applied).
    """
    s_new = np.arange(n_new, dtype=float) * (track.length / n_new)
    s_ext = np.concatenate([track.s, [track.length]])
    k_ext = np.concatenate([track.kappa, track.kappa[:1]])
    y_ext = np.concatenate([track.y, track.y[:1]])
    k_new = np.interp(s_new, s_ext, k_ext)
    y_new = np.interp(s_new, s_ext, y_ext)
    t = build_track(k_new, y_new, track.length, 0.0, track.corners, track.sectors, track.meta)
    t.kappa_raw = k_new
    t.sigma_kappa = track.sigma_kappa
    return t


def synthetic_track(length: float, n: int, kappa: float = 0.0, grade: float = 0.0) -> Track:
    """Constant-curvature, constant-grade periodic track (used by the tests)."""
    k = np.full(n, float(kappa))
    h = length / n
    t = build_track(k, np.zeros(n), length, 0.0)
    t.sin_theta = np.full(n, float(grade))
    t.cos_theta = np.sqrt(1.0 - t.sin_theta ** 2)
    _ = h
    return t
