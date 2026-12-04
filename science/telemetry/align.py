"""Align a recorded lap (game world) with the model racing line (Three.js world).

Usage::

    python -m science.telemetry.align public/data/telemetry/<id>.json [...]
    python -m science.telemetry.align --all [--similarity] [--reflection auto|never|always]

Method: 2D ICP in the horizontal plane (x, z) -- the vertical axis is Y in both frames.

* initial guesses: (a) arc-length correspondence (lapDistance / L_game <-> s / L_model,
  both start at the start/finish line) solved in closed form, and (b) a sweep of 24
  rotations about the centroids; each guess is tried as a proper rotation and, with
  ``--reflection auto`` (default), as a reflection, because the game's world frame is not
  documented to share the model's handedness;
* iterations: nearest neighbour on the densified model line (0.5 m), trimmed (best 90 %
  of pairs) closed-form Umeyama/Kabsch update; rigid by default, similarity with
  ``--similarity``;
* vertical: y_model = s * y_game + t_y with t_y = median offset at the matched points.

Output (written into the lap JSON ``alignment``): the 4x4 matrix *game -> model world*
in column-major order (Three.js ``Matrix4.fromArray`` convention), Y up, plus the RMS of
the horizontal residuals in metres over all samples.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
LINE = ROOT / "public" / "data" / "track" / "monza-line.json"
TELEMETRY = ROOT / "public" / "data" / "telemetry"


class AlignmentError(RuntimeError):
    pass


@dataclass
class ModelLine:
    x: np.ndarray
    z: np.ndarray
    y: np.ndarray
    s: np.ndarray
    length: float
    closed: bool


def load_model_line(path: Path = LINE) -> ModelLine:
    if not Path(path).exists():
        raise AlignmentError(
            f"linha do modelo não encontrada: {path}. O Lead precisa gerá-la "
            "(tools/assets/extract-racing-line.mjs, contrato AGENTS.md 4.1) antes do alinhamento."
        )
    d = json.loads(Path(path).read_text(encoding="utf-8"))
    for k in ("x", "z"):
        if not isinstance(d.get(k), list) or len(d[k]) < 10:
            raise AlignmentError(f"{path}: campo '{k}' ausente ou curto (contrato 4.1)")
    x = np.asarray(d["x"], float)
    z = np.asarray(d["z"], float)
    y = np.asarray(d.get("y") or np.zeros_like(x), float)
    closed = bool(d.get("closed", True))
    if d.get("s") and len(d["s"]) == len(x):
        s = np.asarray(d["s"], float)
    else:
        s = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(x), np.diff(z)))])
    length = float(d.get("length") or (s[-1] + (math.hypot(x[0] - x[-1], z[0] - z[-1]) if closed else 0)))
    return ModelLine(x, z, y, s, length, closed)


def densify(line: ModelLine, step: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    """Return (points (n,2) in x,z, elevation (n,)) resampled every `step` metres."""
    x, z, y, s = line.x, line.z, line.y, line.s
    if line.closed:
        x, z, y = np.append(x, x[0]), np.append(z, z[0]), np.append(y, y[0])
        s = np.append(s, line.length)
    grid = np.arange(0.0, s[-1], step)
    return np.column_stack([np.interp(grid, s, x), np.interp(grid, s, z)]), np.interp(grid, s, y)


def nearest(dst: np.ndarray, q: np.ndarray, chunk: int = 512) -> tuple[np.ndarray, np.ndarray]:
    """Brute-force nearest neighbour (chunked). Returns (index into dst, distance)."""
    idx = np.empty(len(q), dtype=np.int64)
    dist = np.empty(len(q))
    dn = np.einsum("ij,ij->i", dst, dst)
    for i in range(0, len(q), chunk):
        qq = q[i:i + chunk]
        d2 = dn[None, :] - 2.0 * qq @ dst.T + np.einsum("ij,ij->i", qq, qq)[:, None]
        j = np.argmin(d2, axis=1)
        idx[i:i + chunk] = j
        dist[i:i + chunk] = np.sqrt(np.maximum(d2[np.arange(len(qq)), j], 0.0))
    return idx, dist


class GridIndex:
    """Exact nearest neighbour on a static 2D point set via a uniform hash grid.

    A hit found in the 3x3 cell block around the query is exact when its distance is <= the
    cell size (anything outside the block is farther); otherwise that query falls back to
    brute force.
    """

    def __init__(self, pts: np.ndarray, cell: float):
        self.pts = np.asarray(pts, float)
        self.cell = float(cell)
        self.origin = self.pts.min(0) - cell
        ij = np.floor((self.pts - self.origin) / cell).astype(np.int64)
        self.shape = ij.max(0) + 2
        key = ij[:, 0] * self.shape[1] + ij[:, 1]
        order = np.argsort(key, kind="stable")
        ks = key[order]
        _, start, counts = np.unique(ks, return_index=True, return_counts=True)
        table = -np.ones((int(self.shape[0] * self.shape[1]), int(counts.max())), np.int32)
        table[ks, np.arange(len(ks)) - np.repeat(start, counts)] = order
        self.table = table
        offs = np.array([(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1)])
        self.offs = offs

    def query(self, q: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        q = np.asarray(q, float)
        ij = np.floor((q - self.origin) / self.cell).astype(np.int64)
        nb = ij[:, None, :] + self.offs[None, :, :]  # (n, 9, 2)
        ok = (nb[..., 0] >= 0) & (nb[..., 0] < self.shape[0]) & (nb[..., 1] >= 0) & (nb[..., 1] < self.shape[1])
        cells = np.where(ok, nb[..., 0] * self.shape[1] + nb[..., 1], 0)
        cand = np.where(ok[..., None], self.table[cells], -1).reshape(len(q), -1)
        valid = cand >= 0
        p = self.pts[np.where(valid, cand, 0)]
        d2 = ((p - q[:, None, :]) ** 2).sum(-1)
        d2[~valid] = np.inf
        k = np.argmin(d2, axis=1)
        rows = np.arange(len(q))
        idx = cand[rows, k].astype(np.int64)
        dist = np.sqrt(d2[rows, k])
        bad = ~(dist <= self.cell)
        if bad.any():
            j, d = nearest(self.pts, q[bad])
            idx[bad], dist[bad] = j, d
        return idx, dist


def umeyama(p: np.ndarray, q: np.ndarray, reflect: bool, scale: bool) -> tuple[np.ndarray, np.ndarray]:
    """Least-squares A (= c R) and t with q ~ A p + t; det(R) = -1 if reflect else +1."""
    mp, mq = p.mean(0), q.mean(0)
    pc, qc = p - mp, q - mq
    cov = qc.T @ pc / len(p)
    U, D, Vt = np.linalg.svd(cov)
    S = np.eye(2)
    want = -1.0 if reflect else 1.0
    if np.linalg.det(U) * np.linalg.det(Vt) * want < 0:
        S[1, 1] = -1.0
    R = U @ S @ Vt
    c = float(np.trace(np.diag(D) @ S) / (pc ** 2).sum(1).mean()) if scale else 1.0
    A = c * R
    return A, mq - A @ mp


def icp(src: np.ndarray, dst: "GridIndex", A: np.ndarray, t: np.ndarray, reflect: bool,
        scale: bool, iters: int = 40, trim: float = 0.9, tol: float = 1e-6) -> tuple[np.ndarray, np.ndarray, float]:
    prev = math.inf
    rms = math.inf
    for _ in range(iters):
        cur = src @ A.T + t
        j, d = dst.query(cur)
        keep = d <= np.quantile(d, trim) if trim < 1.0 else np.ones(len(d), bool)
        A, t = umeyama(src[keep], dst.pts[j[keep]], reflect, scale)
        rms = float(np.sqrt(np.mean(d[keep] ** 2)))
        if abs(prev - rms) < tol * max(1.0, rms):
            break
        prev = rms
    return A, t, rms


def _rot(theta: float) -> np.ndarray:
    c, s = math.cos(theta), math.sin(theta)
    return np.array([[c, -s], [s, c]])


def estimate(src: np.ndarray, line: ModelLine, *, src_s: np.ndarray | None = None,
             game_length: float | None = None, similarity: bool = False,
             reflection: str = "auto", y_src: np.ndarray | None = None) -> dict:
    """Estimate the game->model transform for horizontal points `src` (n,2) = (x, z)."""
    dst_pts, dst_y = densify(line, 0.5)
    dst = GridIndex(dst_pts, 5.0)
    coarse = GridIndex(densify(line, 4.0)[0], 20.0)
    step = max(1, len(src) // 400)
    coarse_src = src[::step]
    refl_opts = {"auto": (False, True), "never": (False,), "always": (True,)}[reflection]

    def run(inits: list) -> list:
        scored = []
        for A, t, r, name in inits:
            A2, t2, rms = icp(coarse_src, coarse, A, t, r, similarity, iters=25)
            scored.append((rms, A2, t2, r, name))
        return scored

    scored: list = []
    if src_s is not None:
        L = game_length or float(np.nanmax(src_s))
        u = np.clip(src_s / L, 0.0, 1.0) * line.length
        corr = np.column_stack([np.interp(u, line.s, line.x), np.interp(u, line.s, line.z)])
        ok = np.isfinite(u)
        scored = run([(*umeyama(src[ok], corr[ok], r, similarity), r, "arc-length") for r in refl_opts])
    if not scored or min(s[0] for s in scored) > 5.0:
        # no usable lap-distance correspondence: global sweep of initial rotations
        cs, cd = src.mean(0), dst_pts.mean(0)
        sweep = []
        for r in refl_opts:
            F = np.diag([1.0, -1.0]) if r else np.eye(2)
            for k in range(24):
                A = _rot(2 * math.pi * k / 24) @ F
                sweep.append((A, cd - A @ cs, r, f"sweep{k}"))
        scored += run(sweep)
    scored.sort(key=lambda x: x[0])
    best = None
    for rms0, A, t, r, name in scored[:3]:
        A2, t2, rms = icp(src, dst, A, t, r, similarity, iters=60)
        if best is None or rms < best[0]:
            best = (rms, A2, t2, r, name)
    assert best is not None
    _, A, t, r, name = best
    cur = src @ A.T + t
    j, d = dst.query(cur)
    scale = math.sqrt(abs(np.linalg.det(A))) if similarity else 1.0
    if y_src is not None:
        ty = float(np.median(dst_y[j] - scale * y_src))
        y_res = dst_y[j] - (scale * y_src + ty)
    else:
        ty, y_res = 0.0, None
    M = to_matrix4(A, t, scale, ty)
    return {
        "toModel": [round(v, 9) for v in M],
        "rmsError": float(np.sqrt(np.mean(d ** 2))),
        "rmsTrimmed90": float(np.sqrt(np.mean(np.sort(d)[: max(1, int(0.9 * len(d)))] ** 2))),
        "p95Error": float(np.quantile(d, 0.95)),
        "maxError": float(d.max()),
        "verticalRms": None if y_res is None else float(np.sqrt(np.mean(y_res ** 2))),
        "method": "similarity" if similarity else "rigid",
        "reflected": bool(r),
        "scale": scale,
        # angle of the first column of A (for a reflection: rotation applied after z -> -z)
        "rotationDeg": math.degrees(math.atan2(A[1, 0], A[0, 0])),
        "init": name,
        "nPoints": int(len(src)),
        "modelLine": "track/monza-line.json",
        "convention": "column-major 4x4, game world (x,y,z,1) -> model world, Y up",
    }


def to_matrix4(A: np.ndarray, t: np.ndarray, sy: float, ty: float) -> list[float]:
    """Column-major 4x4 for x' = A00 x + A01 z + tx, y' = sy y + ty, z' = A10 x + A11 z + tz."""
    return [float(A[0, 0]), 0.0, float(A[1, 0]), 0.0,
            0.0, float(sy), 0.0, 0.0,
            float(A[0, 1]), 0.0, float(A[1, 1]), 0.0,
            float(t[0]), float(ty), float(t[1]), 1.0]


def apply_matrix4(m: list[float], x: np.ndarray, y: np.ndarray, z: np.ndarray) -> tuple[np.ndarray, ...]:
    return (m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14])


def align_lap_file(path: Path, line: ModelLine, similarity: bool, reflection: str,
                   dry_run: bool = False) -> dict:
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if doc.get("source") != "udp-recording":
        raise AlignmentError(f"{path}: not a recorded lap (source={doc.get('source')!r})")
    s = doc["samples"]
    src = np.column_stack([np.asarray(s["x"], float), np.asarray(s["z"], float)])
    L = ((doc.get("extra") or {}).get("conditions") or {}).get("trackLengthM")
    res = estimate(src, line, src_s=np.asarray(s["lapDistance"], float), game_length=L,
                   similarity=similarity, reflection=reflection,
                   y_src=np.asarray(s["y"], float) if "y" in s else None)
    if not dry_run:
        doc["alignment"] = res
        Path(path).write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return res


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="ICP alignment of recorded laps to the model racing line")
    ap.add_argument("laps", nargs="*", type=Path)
    ap.add_argument("--all", action="store_true", help=f"every recorded lap in {TELEMETRY}")
    ap.add_argument("--line", type=Path, default=LINE)
    ap.add_argument("--similarity", action="store_true", help="also estimate a uniform scale")
    ap.add_argument("--reflection", default="auto", choices=["auto", "never", "always"])
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    try:
        line = load_model_line(args.line)
    except AlignmentError as e:
        print(f"ERRO: {e}", file=sys.stderr)
        return 2
    paths = list(args.laps)
    if args.all:
        paths += sorted(p for p in TELEMETRY.glob("*.json"))
    if not paths:
        print("nenhuma volta para alinhar (grave e processe voltas primeiro)", file=sys.stderr)
        return 1
    rc = 0
    for p in paths:
        try:
            r = align_lap_file(p, line, args.similarity, args.reflection, args.dry_run)
            print(f"{p.name}: rms={r['rmsError']:.3f} m p95={r['p95Error']:.3f} m "
                  f"reflected={r['reflected']} scale={r['scale']:.5f} init={r['init']}")
        except (AlignmentError, KeyError, ValueError) as e:
            print(f"{p}: {e}", file=sys.stderr)
            rc = 1
    return rc


if __name__ == "__main__":
    sys.exit(main())
