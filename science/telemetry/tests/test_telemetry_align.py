"""ICP must recover a known game -> model transform (synthetic data, tmp only)."""
import json
import math

import numpy as np
import pytest

from science.telemetry import align as A


def synthetic_line(step=2.0):
    th = np.linspace(0, 2 * np.pi, 4000, endpoint=False)
    r = 900 + 250 * np.cos(2 * th) + 120 * np.sin(3 * th) + 60 * np.cos(5 * th + 0.4)
    x, z = r * np.cos(th), 0.6 * r * np.sin(th)
    seg = np.hypot(np.diff(np.append(x, x[0])), np.diff(np.append(z, z[0])))
    s = np.concatenate([[0], np.cumsum(seg)[:-1]])
    L = float(seg.sum())
    grid = np.arange(0, L, step)
    xs = np.interp(grid, s, x, period=L)
    zs = np.interp(grid, s, z, period=L)
    ys = 10 + 3 * np.sin(grid / L * 2 * np.pi)
    return A.ModelLine(xs, zs, ys, grid, L, True)


def make_game_lap(line, theta_deg, t, reflect, scale=1.0, noise=0.3, start_offset=137, seed=0):
    """Game coordinates = inverse of (model = scale R F game + t)."""
    rng = np.random.default_rng(seed)
    th = math.radians(theta_deg)
    R = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
    F = np.diag([1.0, -1.0]) if reflect else np.eye(2)
    Atrue = scale * R @ F
    model = np.column_stack([line.x, line.z])
    idx = (np.arange(len(model)) + start_offset) % len(model)
    m = model[idx][::2] + rng.normal(0, noise, (len(idx[::2]), 2))
    game = (m - t) @ np.linalg.inv(Atrue).T
    s_game = (line.s[idx][::2] - line.s[start_offset]) % line.length
    y_game = (line.y[idx][::2] - 4.0) / scale
    return game, s_game, y_game, Atrue, m


def test_grid_index_is_exact():
    rng = np.random.default_rng(5)
    line = synthetic_line()
    pts, _ = A.densify(line, 0.5)
    q = np.vstack([pts[rng.integers(0, len(pts), 500)] + rng.normal(0, 3, (500, 2)),
                   rng.uniform(-1500, 1500, (200, 2))])  # near and far queries
    gi, gd = A.GridIndex(pts, 5.0).query(q)
    bi, bd = A.nearest(pts, q)
    assert np.allclose(gd, bd, atol=1e-6)


@pytest.mark.parametrize("reflect", [False, True])
def test_icp_recovers_rigid_transform(reflect):
    line = synthetic_line()
    t = np.array([-412.5, 1230.7])
    game, s, y, Atrue, model_pts = make_game_lap(line, 37.0, t, reflect)
    res = A.estimate(game, line, src_s=s, game_length=line.length, reflection="auto", y_src=y)
    M = res["toModel"]
    assert res["reflected"] is reflect
    Aest = np.array([[M[0], M[8]], [M[2], M[10]]])
    assert np.allclose(Aest, Atrue, atol=2e-3)
    assert np.allclose([M[12], M[14]], t, atol=1.0)
    assert M[13] == pytest.approx(4.0, abs=0.2)  # vertical offset
    x2, _, z2 = A.apply_matrix4(M, game[:, 0], y, game[:, 1])
    err = np.hypot(x2 - model_pts[:, 0], z2 - model_pts[:, 1])
    assert np.sqrt(np.mean(err ** 2)) < 0.6
    assert res["rmsError"] < 0.6


def test_icp_without_arc_length_init_and_similarity():
    line = synthetic_line()
    t = np.array([250.0, -80.0])
    game, s, y, Atrue, _ = make_game_lap(line, -121.0, t, False, scale=1.012, seed=3)
    res = A.estimate(game, line, similarity=True, reflection="never")
    M = res["toModel"]
    assert res["scale"] == pytest.approx(1.012, abs=1e-3)
    assert np.allclose(np.array([[M[0], M[8]], [M[2], M[10]]]), Atrue, atol=3e-3)
    assert res["rmsError"] < 0.6


def test_missing_line_fails_clearly(tmp_path):
    with pytest.raises(A.AlignmentError, match="linha do modelo"):
        A.load_model_line(tmp_path / "monza-line.json")
    rc = A.main(["--line", str(tmp_path / "nope.json"), "--all"])
    assert rc == 2


def test_align_lap_file_writes_alignment(tmp_path):
    line = synthetic_line()
    lp = tmp_path / "monza-line.json"
    lp.write_text(json.dumps({"x": line.x.tolist(), "z": line.z.tolist(), "y": line.y.tolist(),
                              "s": line.s.tolist(), "length": line.length, "closed": True}))
    game, s, y, _, _ = make_game_lap(line, 75.0, np.array([10.0, 20.0]), True)
    lap = {"source": "udp-recording", "samples": {"x": game[:, 0].tolist(), "z": game[:, 1].tolist(),
                                                  "y": y.tolist(), "lapDistance": s.tolist()},
           "alignment": None, "extra": {"conditions": {"trackLengthM": line.length}}}
    f = tmp_path / "lap.json"
    f.write_text(json.dumps(lap))
    res = A.align_lap_file(f, A.load_model_line(lp), similarity=False, reflection="auto")
    out = json.loads(f.read_text())
    assert out["alignment"]["toModel"] == res["toModel"] and len(res["toModel"]) == 16
    assert out["alignment"]["rmsError"] < 0.6 and out["alignment"]["reflected"] is True
    lap["source"] = "synthetic"
    f.write_text(json.dumps(lap))
    with pytest.raises(A.AlignmentError):
        A.align_lap_file(f, A.load_model_line(lp), False, "auto")
