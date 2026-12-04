"""End-to-end on SYNTHETIC packets: UDP capture -> raw log -> laps -> experiments.

Everything is written under pytest's tmp_path; nothing touches public/data/.
"""
import json
import socket
import threading
import time

import pytest

from science.telemetry import experiments as E
from science.telemetry import process_laps as PL
from science.telemetry.rawlog import LogWriter, read_log
from science.telemetry.udp_listener import Recorder
from telemetry_synth import SynthTrack, stream

CONTRACT_SAMPLE_KEYS = {"t", "lapDistance", "speedKmh", "throttle", "brake", "steer", "gear", "rpm",
                        "x", "y", "z", "yaw", "pitch", "roll", "gLat", "gLon"}


def write_session(root, name, st: SynthTrack, setup="default", purpose="validation"):
    d = root / name
    d.mkdir(parents=True)
    with LogWriter(d / "packets.f1log") as w:
        for i, b in enumerate(stream(st)):
            w.write(1.0e9 + i * 1e-3, b)
    (d / "session.json").write_text(json.dumps({"name": name, "setup": setup, "purpose": purpose,
                                                "startedAt": "2026-12-01T10:00:00-03:00"}))
    return d


def test_udp_recorder_captures_datagrams(tmp_path):
    rec = Recorder(tmp_path / "s", "default", "validation", host="127.0.0.1", port=0)
    port = rec.bind()
    stop = threading.Event()
    th = threading.Thread(target=rec.run, kwargs={"stop": stop, "echo": None})
    th.start()
    payloads = stream(SynthTrack(duration_s=2.0))[:120]
    tx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    for i, b in enumerate(payloads):
        tx.sendto(b, ("127.0.0.1", port))
        if i % 20 == 0:
            time.sleep(0.005)
    tx.close()
    deadline = time.time() + 5
    while rec.n < len(payloads) and time.time() < deadline:
        time.sleep(0.02)
    stop.set()
    th.join(5)
    recs = list(read_log(tmp_path / "s" / "packets.f1log"))
    assert [r.payload for r in recs] == payloads
    meta = json.loads((tmp_path / "s" / "session.json").read_text())
    assert meta["state"] == "closed" and meta["packets"] == len(payloads)
    assert meta["formatsSeen"] == {"2026": len(payloads)}
    with pytest.raises(FileExistsError):
        Recorder(tmp_path / "s", "default", "validation")


@pytest.mark.parametrize("fmt", [2026, 2025])
def test_lap_segmentation_and_export(tmp_path, fmt):
    st = SynthTrack(packet_format=fmt)
    sd = write_session(tmp_path / "sessions", "synthA", st)
    out = tmp_path / "telemetry"
    idx = PL.process_session(sd, out, PL.Options(rate_hz=20.0))
    by_lap = {l["lapNumber"]: l for l in idx["laps"]}
    assert "lap start not covered" in " ".join(by_lap[1]["reasons"])
    assert by_lap[2]["valid"] and by_lap[2]["complete"] and by_lap[2]["telemetry"]
    assert by_lap[3]["complete"] and not by_lap[3]["valid"] and by_lap[3]["telemetry"] is None
    assert by_lap[4]["valid"] and by_lap[4]["telemetry"]
    assert by_lap[2]["lapTimeMs"] == st.lap_ms
    assert sum(by_lap[2]["sectorsMs"]) == st.lap_ms
    assert idx["decodeStats"]["sizeMismatch"] == {}
    assert idx["conditions"]["track"] == "Monza" and idx["conditions"]["gameMode"] == "Time Trial"
    lap = json.loads((out / f"{by_lap[2]['id']}.json").read_text())
    assert CONTRACT_SAMPLE_KEYS <= set(lap["samples"])
    assert lap["status"] == "measured" and lap["alignment"] is None
    assert lap["lapTimeMs"] == st.lap_ms and lap["sampleRateHz"] == 20.0
    n = len(lap["samples"]["t"])
    assert all(len(v) == n for v in lap["samples"].values())
    assert lap["samples"]["speedKmh"][n // 2] == pytest.approx(round(st.speed * 3.6))
    assert lap["samples"]["gLat"][n // 2] == pytest.approx(st.speed ** 2 / st.radius / 9.80665, abs=2e-3)
    assert lap["samples"]["lapDistance"][0] < 10 and lap["samples"]["lapDistance"][-1] > st.length - 10
    assert lap["extra"]["setup"]["frontWing"] == st.front_wing
    assert set(lap["extra"]["wheels"]["tyrePressureKPa"]) == {"RL", "RR", "FL", "FR"}
    assert lap["provenance"]["packetFormat"] == fmt and len(lap["provenance"]["rawLogSha256"]) == 64
    dg = lap["extra"]["distanceGrid"]
    assert dg["s"][1] - dg["s"][0] == pytest.approx(5.0)
    # invalid lap is exported when explicitly requested
    idx2 = PL.process_session(sd, tmp_path / "t2", PL.Options(rate_hz=20.0, include_invalid=True))
    assert {l["lapNumber"]: l for l in idx2["laps"]}[3]["telemetry"]


def test_wrong_track_rejected(tmp_path):
    sd = write_session(tmp_path / "sessions", "spa", SynthTrack(track_id=10, duration_s=25))
    idx = PL.process_session(sd, tmp_path / "telemetry")
    assert not any(l.get("telemetry") for l in idx["laps"])
    assert any("Monza" in r for l in idx["laps"] for r in l["reasons"])


def test_experiments_aggregation(tmp_path):
    root = tmp_path / "sessions"
    out = tmp_path / "telemetry"
    for name, v, setup, fw in (("d1", 60.0, "default", 20), ("o1", 61.0, "optimized", 14),
                               ("o2", 61.5, "optimized", 14)):
        sd = write_session(root, name, SynthTrack(speed=v, front_wing=fw, duration_s=60), setup)
        PL.process_session(sd, out, PL.Options(rate_hz=10.0))
    theory = tmp_path / "triple-integral.json"
    theory.write_text(json.dumps({"status": "model", "optimal": {"Tbar": 10.5}, "reference": {"Tbar": 10.6}}))
    doc = E.build(root, "validation", theory)
    assert doc["status"] == "measured"
    sd_, so = doc["setups"]["default"]["stats"], doc["setups"]["optimized"]["stats"]
    assert sd_["nValid"] >= 2 and so["nValid"] >= 4
    assert doc["setups"]["optimized"]["params"]["frontWing"] == 14
    td, to = sd_["meanMs"] / 1000, so["meanMs"] / 1000
    assert doc["results"]["improvementPct"] == pytest.approx((td - to) / td * 100)
    assert doc["results"]["errorPct"]["optimized"] == pytest.approx(abs(to - 10.5) / to * 100)
    assert doc["conditions"]["mode"] == "Time Trial" and doc["conditions"]["packetFormat"] == 2026
    assert so["ersStartJ"]["n"] == so["nValid"] and so["ersStartJ"]["max"] <= 3.0e6
    # synthetic ERS drains 1 kJ/s from 3 MJ: start-of-lap energies differ < 0.25 MJ -> no warning
    assert not any("ERS" in w for w in doc["warnings"])
    for lap in doc["setups"]["default"]["laps"]:
        assert set(lap) >= {"lapTimeMs", "sectorsMs", "valid", "telemetry"}
    no_theory = E.build(root, "validation", tmp_path / "missing.json")
    assert no_theory["results"]["errorPct"]["optimized"] is None
    assert "ausente" in no_theory["results"]["theory"]["note"]


def test_pending_contract_when_no_sessions(tmp_path):
    doc = E.build(tmp_path / "nothing", "validation", tmp_path / "x.json")
    assert doc == {
        "status": "pending",
        "conditions": {"game": "F1 26", "packetFormat": None, "mode": None, "weather": None,
                       "assists": None, "driver": None, "date": None},
        "setups": {"default": {"label": "Setup padrão", "params": {}, "laps": []},
                   "optimized": {"label": "Setup calculado", "params": {}, "laps": []}},
    }


def test_welch_p_value():
    assert E.student_t_two_sided_p(2.0, 10) == pytest.approx(0.07339, abs=2e-4)
    assert E.student_t_two_sided_p(0.0, 5) == pytest.approx(1.0)
