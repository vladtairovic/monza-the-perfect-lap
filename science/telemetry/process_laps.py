"""Segment recorded laps and export per-lap replay JSON (AGENTS.md contract 4.3).

Usage::

    python -m science.telemetry.process_laps science/telemetry/sessions/<name> [more ...]
        [--out public/data/telemetry] [--rate 30] [--ds 5] [--include-invalid]

Pipeline for each raw log:

1. decode every datagram (player car only) with size validation;
2. group packets by ``overallFrameIdentifier`` (all "rate as specified" packets of one
   game frame are sent together) and build one sample per frame that has Lap Data +
   Motion + Car Telemetry (Car Status / Motion Ex / Car Telemetry 2 are forward-filled);
3. split by ``m_currentLapNum``; a lap N is closed when lap N+1 starts and its official
   time is ``m_lastLapTimeInMS`` of the first lap-(N+1) frame;
4. reject laps that are incomplete (coverage gaps, missing start/end, flashback/rewind,
   lap-time mismatch), out/in laps or pit laps, laps on another track, and -- unless
   ``--include-invalid`` -- laps the game flagged invalid;
5. resample onto a uniform time grid (``samples``) and a uniform distance grid
   (``extra.distanceGrid``) and write ``<out>/<id>.json``; write ``<session>/laps.json``
   listing every candidate lap with the reasons it was kept or rejected.

No value is invented: every exported number is decoded from the recorded packets or is
an interpolation between two recorded samples.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import logging
import math
import sys
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from . import packets as P
from .rawlog import LOG_NAME, META_NAME, read_log, sha256_file

log = logging.getLogger("telemetry.process")

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "public" / "data" / "telemetry"
MONZA_TRACK_ID = 11


@dataclass
class Options:
    rate_hz: float = 30.0
    ds_m: float = 5.0
    include_invalid: bool = False
    max_gap_m: float = 30.0  # largest allowed hole in lapDistance coverage
    edge_m: float = 30.0  # first sample must be <= edge, last >= trackLength - edge
    lap_time_tol_ms: int = 250  # |lastLapTime - last sample currentLapTime|
    track_id: int | None = MONZA_TRACK_ID  # None = accept any track
    allow_flashback: bool = False


# ------------------------------------------------------------------------------------------
# Sample construction
# ------------------------------------------------------------------------------------------
def _sample_from_frame(frame: dict[int, P.Packet], st: "SessionState") -> dict | None:
    lapp, mot, tel = frame.get(2), frame.get(0), frame.get(6)
    if lapp is None or mot is None or tel is None:
        st.incomplete_frames += 1
        return None
    fmt = P.FORMATS[lapp.packet_format]
    lc, tc = lapp.data["car"], tel.data["car"]
    m = P.motion_physical(mot.data["car"], fmt)
    s: dict[str, Any] = {
        "sessionTime": lapp.header["sessionTime"],
        "frame": lapp.header["overallFrameIdentifier"],
        "lapNum": lc["currentLapNum"],
        "lapDistance": lc["lapDistance"],
        "totalDistance": lc["totalDistance"],
        "curLapMs": lc["currentLapTimeInMS"],
        "lastLapMs": lc["lastLapTimeInMS"],
        "s1Ms": P.ms_from_parts(lc["sector1TimeMSPart"], lc["sector1TimeMinutesPart"]),
        "s2Ms": P.ms_from_parts(lc["sector2TimeMSPart"], lc["sector2TimeMinutesPart"]),
        "sector": lc["sector"],
        "invalid": lc["currentLapInvalid"],
        "driverStatus": lc["driverStatus"],
        "pitStatus": lc["pitStatus"],
        "resultStatus": lc["resultStatus"],
        "speedKmh": float(tc["speed"]),
        "throttle": tc["throttle"],
        "brake": tc["brake"],
        "steer": tc["steer"],
        "clutch": tc["clutch"],
        "gear": tc["gear"],
        "rpm": float(tc["engineRPM"]),
        "drs": tc["drs"],
        "engineTempC": float(tc["engineTemperature"]),
        "tyreSurfaceTempC": list(map(float, tc["tyresSurfaceTemperature"])),
        "tyreInnerTempC": list(map(float, tc["tyresInnerTemperature"])),
        "tyrePressureKPa": [p * P.PSI_TO_KPA for p in tc["tyresPressure"]],
        "brakeTempC": list(map(float, tc["brakesTemperature"])),
        **m,
    }
    s["vWorld"] = math.sqrt(m["vx"] ** 2 + m["vy"] ** 2 + m["vz"] ** 2)

    stat = frame.get(7)
    if stat is not None:
        st.last_status = stat.data["car"]
    if st.last_status is not None:
        c = st.last_status
        s.update(
            ersStoreJ=c["ersStoreEnergy"], ersDeployMode=c["ersDeployMode"],
            ersDeployedThisLapJ=c["ersDeployedThisLap"],
            ersHarvestedMGUKJ=c["ersHarvestedThisLapMGUK"],
            ersHarvestedMGUHJ=c["ersHarvestedThisLapMGUH"],
            ersHarvestLimitJ=c.get("ersHarvestedLimitPerLap"),
            powerICEW=c["enginePowerICE"], powerMGUKW=c["enginePowerMGUK"],
            fuelInTankKg=c["fuelInTank"], tyreActual=c["actualTyreCompound"],
            tyreVisual=c["visualTyreCompound"], tyreAgeLaps=c["tyresAgeLaps"],
            tractionControl=c["tractionControl"], antiLockBrakes=c["antiLockBrakes"],
            fuelMix=c["fuelMix"],
        )
    mex = frame.get(13)
    if mex is not None:
        st.last_motion_ex = mex.data
    if st.last_motion_ex is not None:
        e = st.last_motion_ex
        s.update(yawRate=e["angularVelocityY"], localVelX=e["localVelocityX"],
                 localVelZ=e["localVelocityZ"], frontWheelsAngle=e["frontWheelsAngle"])
    t2 = frame.get(16)
    if t2 is not None:
        st.last_tele2 = t2.data["car"]
    if st.last_tele2 is not None:
        s.update(activeAeroMode=st.last_tele2["activeAeroMode"],
                 overtakeActive=st.last_tele2["overtakeActive"])
    return s


# ------------------------------------------------------------------------------------------
# Session / lap state
# ------------------------------------------------------------------------------------------
@dataclass
class LapBuffer:
    lap_num: int
    samples: list = field(default_factory=list)
    rewound: bool = False

    def add(self, s: dict) -> None:
        if self.samples and s["curLapMs"] + 50 < self.samples[-1]["curLapMs"]:
            # time inside the lap went backwards: flashback / restart -> drop the rewound part
            self.samples = [x for x in self.samples if x["curLapMs"] < s["curLapMs"]]
            self.rewound = True
        self.samples.append(s)


@dataclass
class CompletedLap:
    session_uid: str
    lap_number: int
    lap_time_ms: int
    samples: list
    reasons: list
    game_invalid: bool
    sectors_ms: list | None
    sector_source: str
    setup: dict | None
    setup_changed: bool
    conditions: dict
    packet_format: int
    game_version: str
    track_length: float | None
    energy: dict | None = None
    history_valid: bool | None = None
    exported_path: str | None = None
    lap_id: str | None = None


class SessionState:
    def __init__(self, uid: str):
        self.uid = uid
        self.session: dict | None = None
        self.participant: dict | None = None
        self.setup: dict | None = None
        self.setup_history: list = []
        self.history: dict | None = None
        self.last_status: dict | None = None
        self.last_motion_ex: dict | None = None
        self.last_tele2: dict | None = None
        self.packet_format: int | None = None
        self.game_version: str | None = None
        self.buf: LapBuffer | None = None
        self.completed: list[CompletedLap] = []
        self.discarded: list[dict] = []
        self.incomplete_frames = 0
        self.flashbacks: list[float] = []


def _conditions(st: SessionState) -> dict:
    s = st.session or {}
    c: dict[str, Any] = {
        "packetFormat": st.packet_format,
        "gameVersion": st.game_version,
        "trackId": s.get("trackId"),
        "track": P.TRACK_IDS.get(s.get("trackId"), s.get("trackId")),
        "trackLengthM": s.get("trackLength"),
        "sessionType": P.SESSION_TYPES.get(s.get("sessionType"), s.get("sessionType")),
        "gameMode": P.GAME_MODES.get(s.get("gameMode"), s.get("gameMode")),
        "formula": P.FORMULA.get(s.get("formula"), s.get("formula")),
        "weather": P.WEATHER.get(s.get("weather"), s.get("weather")),
        "trackTempC": s.get("trackTemperature"),
        "airTempC": s.get("airTemperature"),
        "equalCarPerformance": s.get("equalCarPerformance"),
        "assists": {k: s.get(k) for k in (
            "steeringAssist", "brakingAssist", "gearboxAssist", "pitAssist", "pitReleaseAssist",
            "ERSAssist", "DRSAssist", "dynamicRacingLine", "antiLockBrakesAssist",
            "tractionControlAssist") if k in s},
        "sector2StartM": s.get("sector2LapDistanceStart"),
        "sector3StartM": s.get("sector3LapDistanceStart"),
    }
    if st.last_status is not None:
        c["assists"]["carTractionControl"] = st.last_status.get("tractionControl")
        c["assists"]["carAntiLockBrakes"] = st.last_status.get("antiLockBrakes")
    if st.participant is not None:
        tid = st.participant.get("teamId")
        c["teamId"] = tid
        c["team"] = P.TEAM_IDS_2026.get(tid, tid)
        # The participant name is deliberately NOT stored (it may be a Steam/PSN id).
    return c


def _setup_params(raw: dict | None) -> dict | None:
    if raw is None:
        return None
    out = dict(raw)
    for k in ("rearLeftTyrePressure", "rearRightTyrePressure", "frontLeftTyrePressure",
              "frontRightTyrePressure"):
        out[k + "Psi"] = round(float(out.pop(k)), 3)
    for k in ("frontCamber", "rearCamber", "frontToe", "rearToe", "fuelLoad"):
        out[k] = round(float(out[k]), 4)
    return out


class Processor:
    def __init__(self, opts: Options):
        self.opts = opts
        self.decoder = P.Decoder()
        self.sessions: "OrderedDict[str, SessionState]" = OrderedDict()
        self.pending: "OrderedDict[tuple, dict]" = OrderedDict()

    def _state(self, uid: str) -> SessionState:
        if uid not in self.sessions:
            self.sessions[uid] = SessionState(uid)
        return self.sessions[uid]

    # -- packet intake ------------------------------------------------------------------
    UNUSED_IDS = frozenset({8, 9, 10, 12, 14, 15})

    def feed(self, payload: bytes) -> None:
        if len(payload) > 29 and (payload[6] in self.UNUSED_IDS or (payload[6] == 11 and payload[29] != payload[27])):
            self.decoder.resolve(payload)  # still size-validated and counted, body not needed
            return
        pkt = self.decoder.decode_car(payload)
        if pkt is None:
            return
        h = pkt.header
        uid = str(h["sessionUID"])
        st = self._state(uid)
        st.packet_format = pkt.packet_format
        st.game_version = f"{h['gameYear']}:{h['gameMajorVersion']}.{h['gameMinorVersion']:02d}"
        pid = pkt.packet_id
        if pid == 1:
            st.session = pkt.data
        elif pid == 4:
            st.participant = pkt.data["car"]
        elif pid == 5:
            sp = _setup_params(pkt.data["car"])
            if st.setup is not None and sp != st.setup:
                st.setup_history.append((h["sessionTime"], sp))
            st.setup = sp
        elif pid == 11:
            if pkt.data["carIdx"] == h["playerCarIndex"]:
                st.history = pkt.data
        elif pid == 3:
            code = pkt.data["eventStringCode"].decode("ascii", "replace")
            if code == "FLBK":
                det = P.decode_event_details(code, pkt.data["eventDetails"], pkt.packet_format)
                st.flashbacks.append(det.get("flashbackSessionTime", h["sessionTime"]))
                if st.buf is not None:
                    st.buf.rewound = True
        if pid in (0, 2, 6, 7, 13, 16):
            key = (uid, h["overallFrameIdentifier"])
            self.pending.setdefault(key, {})[pid] = pkt
            while len(self.pending) > 6:
                self._flush_one()

    def _flush_one(self) -> None:
        (uid, _frame), frame = self.pending.popitem(last=False)
        st = self.sessions[uid]
        s = _sample_from_frame(frame, st)
        if s is not None:
            self._on_sample(st, s)

    def _on_sample(self, st: SessionState, s: dict) -> None:
        b = st.buf
        if b is None:
            st.buf = LapBuffer(s["lapNum"])
            st.buf.add(s)
            return
        if s["lapNum"] == b.lap_num:
            b.add(s)
        elif s["lapNum"] == b.lap_num + 1:
            self._close_lap(st, b, s)
            st.buf = LapBuffer(s["lapNum"])
            st.buf.add(s)
        else:
            st.discarded.append({"lapNumber": b.lap_num, "reason": f"lap number jumped to {s['lapNum']}"})
            st.buf = LapBuffer(s["lapNum"])
            st.buf.add(s)

    def finish(self) -> None:
        while self.pending:
            self._flush_one()
        for st in self.sessions.values():
            if st.buf is not None and st.buf.samples:
                st.discarded.append({"lapNumber": st.buf.lap_num, "reason": "recording ended inside the lap"})
            st.buf = None
            for lap in st.completed:
                self._apply_history(st, lap)
                # a flashback whose target time falls inside a closed lap undid (part of) it
                if lap.samples and not self.opts.allow_flashback:
                    t0, t1 = lap.samples[0]["sessionTime"], lap.samples[-1]["sessionTime"]
                    if any(t0 <= f <= t1 for f in st.flashbacks) and \
                            "flashback/rewind inside the lap" not in lap.reasons:
                        lap.reasons.append("flashback/rewind inside the lap")

    # -- lap closing ----------------------------------------------------------------------
    def _close_lap(self, st: SessionState, b: LapBuffer, first_next: dict) -> None:
        o = self.opts
        sam = sorted(b.samples, key=lambda x: x["curLapMs"])
        L = float((st.session or {}).get("trackLength") or 0) or None
        reasons: list[str] = []
        if L:
            # drop wrap-around artefacts: lap-number/lapDistance transitions are not atomic
            while sam and sam[0]["lapDistance"] > 0.5 * L:
                sam.pop(0)
            while sam and sam[-1]["lapDistance"] < 0.5 * L:
                sam.pop()
        lap_ms = int(first_next["lastLapMs"])
        if len(sam) < 10:
            reasons.append("too few samples")
        if lap_ms <= 0:
            reasons.append("no official lap time (lastLapTimeInMS = 0)")
        if b.rewound and not o.allow_flashback:
            reasons.append("flashback/rewind inside the lap")
        if sam:
            d = np.array([x["lapDistance"] for x in sam])
            if L:
                if d[0] > o.edge_m:
                    reasons.append(f"lap start not covered (first sample at {d[0]:.1f} m)")
                if d[-1] < L - o.edge_m:
                    reasons.append(f"lap end not covered (last sample at {d[-1]:.1f} m of {L:.0f} m)")
            if len(d) > 1:
                gap = float(np.max(np.diff(d)))
                if gap > o.max_gap_m:
                    reasons.append(f"coverage gap of {gap:.1f} m (packet loss?)")
            if lap_ms > 0 and abs(lap_ms - sam[-1]["curLapMs"]) > o.lap_time_tol_ms:
                reasons.append(f"official lap time {lap_ms} ms vs last sample {sam[-1]['curLapMs']} ms")
            # ignore the first/last 0.5 s: status flags flip around the line crossing
            core = [x for x in sam if 500 < x["curLapMs"] < lap_ms - 500] or sam
            statuses = {x["driverStatus"] for x in core}
            if statuses & {0, 2, 3}:
                reasons.append(f"not a flying lap (driverStatus {sorted(statuses)})")
            if any(x["pitStatus"] != 0 for x in sam):
                reasons.append("pit lane used")
        tid = (st.session or {}).get("trackId")
        if o.track_id is not None and tid != o.track_id:
            reasons.append(f"track id {tid} != {o.track_id} (Monza)")
        game_invalid = any(x["invalid"] for x in b.samples)
        s1 = max((x["s1Ms"] for x in sam), default=0)
        s2 = max((x["s2Ms"] for x in sam), default=0)
        sectors = [s1, s2, lap_ms - s1 - s2] if s1 > 0 and s2 > 0 and lap_ms > s1 + s2 else None
        setup_changed = any(sam and sam[0]["sessionTime"] <= t <= sam[-1]["sessionTime"] for t, _ in st.setup_history)
        energy = None
        if sam and sam[0].get("ersStoreJ") is not None:
            energy = {"ersStartJ": sam[0]["ersStoreJ"], "ersEndJ": sam[-1]["ersStoreJ"],
                      "ersDeployedJ": sam[-1].get("ersDeployedThisLapJ"),
                      "ersHarvestedJ": (sam[-1].get("ersHarvestedMGUKJ") or 0) + (sam[-1].get("ersHarvestedMGUHJ") or 0),
                      "ersDeployModes": sorted({x.get("ersDeployMode") for x in sam if x.get("ersDeployMode") is not None}),
                      "fuelStartKg": sam[0].get("fuelInTankKg"), "fuelEndKg": sam[-1].get("fuelInTankKg")}
        st.completed.append(CompletedLap(
            session_uid=st.uid, lap_number=b.lap_num, lap_time_ms=lap_ms, samples=sam,
            reasons=reasons, game_invalid=game_invalid, sectors_ms=sectors,
            sector_source="LapData" if sectors else "none", setup=st.setup,
            setup_changed=setup_changed, conditions=_conditions(st),
            packet_format=st.packet_format or 0, game_version=st.game_version or "",
            track_length=L, energy=energy,
        ))

    def _apply_history(self, st: SessionState, lap: CompletedLap) -> None:
        h = st.history
        if not h or lap.lap_number < 1 or lap.lap_number > min(100, h["numLaps"]):
            return
        e = h["lapHistoryData"][lap.lap_number - 1]
        if e["lapTimeInMS"] != lap.lap_time_ms:
            lap.reasons.append(
                f"SessionHistory lap time {e['lapTimeInMS']} ms differs from LapData {lap.lap_time_ms} ms")
            return
        secs = [P.ms_from_parts(e["sector1TimeMSPart"], e["sector1TimeMinutesPart"]),
                P.ms_from_parts(e["sector2TimeMSPart"], e["sector2TimeMinutesPart"]),
                P.ms_from_parts(e["sector3TimeMSPart"], e["sector3TimeMinutesPart"])]
        if all(x > 0 for x in secs):
            lap.sectors_ms = secs
            lap.sector_source = "SessionHistory"
        lap.history_valid = bool(e["lapValidBitFlags"] & 0x01)


# ------------------------------------------------------------------------------------------
# Resampling + export
# ------------------------------------------------------------------------------------------
CONTRACT_CHANNELS = ("t", "lapDistance", "speedKmh", "throttle", "brake", "steer", "gear", "rpm",
                     "x", "y", "z", "yaw", "pitch", "roll", "gLat", "gLon")
ANGLE = {"yaw", "pitch", "roll"}
DISCRETE = {"gear", "drs", "ersDeployMode", "activeAeroMode", "overtakeActive"}
EXTRA_CHANNELS = ("vWorld", "gVert", "fwdX", "fwdY", "fwdZ", "drs", "clutch", "engineTempC",
                  "ersStoreJ", "ersDeployMode", "ersDeployedThisLapJ", "ersHarvestedMGUKJ",
                  "ersHarvestedMGUHJ", "powerICEW", "powerMGUKW", "fuelInTankKg", "yawRate",
                  "localVelX", "localVelZ", "frontWheelsAngle", "activeAeroMode", "overtakeActive")
WHEEL_CHANNELS = ("tyreSurfaceTempC", "tyreInnerTempC", "tyrePressureKPa", "brakeTempC")
DIGITS = {"t": 3, "lapDistance": 2, "speedKmh": 2, "throttle": 4, "brake": 4, "steer": 4,
          "rpm": 0, "x": 3, "y": 3, "z": 3, "yaw": 5, "pitch": 5, "roll": 5, "gLat": 4,
          "gLon": 4, "gVert": 4, "vWorld": 3, "fwdX": 5, "fwdY": 5, "fwdZ": 5, "yawRate": 5,
          "ersStoreJ": 0, "ersDeployedThisLapJ": 0, "ersHarvestedMGUKJ": 0,
          "ersHarvestedMGUHJ": 0, "powerICEW": 0, "powerMGUKW": 0, "fuelInTankKg": 4,
          "localVelX": 3, "localVelZ": 3, "frontWheelsAngle": 5, "engineTempC": 1,
          "tyreSurfaceTempC": 1, "tyreInnerTempC": 1, "tyrePressureKPa": 2, "brakeTempC": 1}


def _wrap(a: np.ndarray) -> np.ndarray:
    return (a + np.pi) % (2 * np.pi) - np.pi


def _resample(key: np.ndarray, grid: np.ndarray, values: np.ndarray, kind: str) -> np.ndarray:
    if kind == "discrete":
        idx = np.clip(np.searchsorted(key, grid, side="right") - 1, 0, len(key) - 1)
        return values[idx]
    if kind == "angle":
        return _wrap(np.interp(grid, key, np.unwrap(values)))
    return np.interp(grid, key, values)


def _out(name: str, arr: np.ndarray) -> list:
    if name in DISCRETE:
        return [int(v) for v in arr]
    nd = DIGITS.get(name, 4)
    return [round(float(v), nd) if nd > 0 else float(round(float(v))) for v in arr]


def _channel(sam: list, name: str) -> np.ndarray | None:
    vals = [x.get(name) for x in sam]
    if any(v is None for v in vals):
        return None
    return np.asarray(vals, dtype=float)


def resample_lap(sam: list, rate_hz: float, ds_m: float) -> tuple[dict, dict, dict]:
    """Return (samples on time grid, wheel channels, distance grid)."""
    t = np.array([x["curLapMs"] for x in sam], dtype=float) / 1000.0
    t, uniq = np.unique(t, return_index=True)  # keep strictly increasing time
    sam = [sam[i] for i in uniq]
    grid = t[0] + np.arange(0, int(math.floor((t[-1] - t[0]) * rate_hz)) + 1) / rate_hz
    samples: dict[str, list] = {"t": _out("t", grid)}
    for name in CONTRACT_CHANNELS[1:] + EXTRA_CHANNELS:
        v = _channel(sam, name)
        if v is None:
            continue
        kind = "discrete" if name in DISCRETE else "angle" if name in ANGLE else "linear"
        samples[name] = _out(name, _resample(t, grid, v, kind))
    wheels: dict[str, dict] = {}
    for name in WHEEL_CHANNELS:
        arr = np.asarray([x[name] for x in sam], dtype=float)  # (n, 4)
        wheels[name] = {w: _out(name, np.interp(grid, t, arr[:, i])) for i, w in enumerate(P.WHEELS)}

    d = np.maximum.accumulate(np.array([x["lapDistance"] for x in sam], dtype=float))
    d, ui = np.unique(d, return_index=True)
    td = t[ui]
    s0 = math.ceil(d[0] / ds_m) * ds_m
    sgrid = np.arange(s0, d[-1] + 1e-9, ds_m)
    dist: dict[str, Any] = {"ds": ds_m, "s": _out("lapDistance", sgrid),
                            "t": _out("t", np.interp(sgrid, d, td))}
    for name in ("speedKmh", "throttle", "brake", "gear", "vWorld"):
        v = _channel(sam, name)
        if v is not None:
            v = v[ui]
            kind = "discrete" if name in DISCRETE else "linear"
            dist[name] = _out(name, _resample(d, sgrid, v, kind))
    return samples, wheels, dist


def lap_id(session_name: str, lap: CompletedLap) -> str:
    safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in session_name)
    return f"{safe}-L{lap.lap_number:02d}"


def export_lap(lap: CompletedLap, meta: dict, session_name: str, out_dir: Path,
               provenance: dict, opts: Options) -> dict:
    lid = lap_id(session_name, lap)
    samples, wheels, dist = resample_lap(lap.samples, opts.rate_hz, opts.ds_m)
    valid = (not lap.game_invalid) and (lap.history_valid is not False)
    doc = {
        "id": lid,
        "status": "measured",
        "source": "udp-recording",
        "setup": meta.get("setup"),
        "purpose": meta.get("purpose"),
        "lapNumber": lap.lap_number,
        "lapTimeMs": lap.lap_time_ms,
        "sectorsMs": lap.sectors_ms,
        "valid": valid,
        "sampleRateHz": opts.rate_hz,
        "frame": "game world (x, y, z) in metres, Y up; apply alignment.toModel for the model frame",
        "samples": samples,
        "alignment": None,
        "extra": {
            "units": {"t": "s", "lapDistance": "m", "speedKmh": "km/h", "throttle": "0..1",
                      "brake": "0..1", "steer": "-1 (left) .. 1 (right)", "rpm": "1/min",
                      "x": "m", "y": "m", "z": "m", "yaw": "rad", "pitch": "rad", "roll": "rad",
                      "gLat": "g", "gLon": "g", "gVert": "g", "vWorld": "m/s",
                      "ersStoreJ": "J", "powerICEW": "W", "powerMGUKW": "W",
                      "yawRate": "rad/s (Motion Ex angularVelocityY)",
                      "tyreSurfaceTempC": "degC", "tyreInnerTempC": "degC",
                      "tyrePressureKPa": "kPa", "brakeTempC": "degC", "fuelInTankKg": "kg"},
            "wheelOrder": list(P.WHEELS),
            "wheels": wheels,
            "distanceGrid": dist,
            "setup": lap.setup,
            "setupChangedDuringLap": lap.setup_changed,
            "tyres": {k: lap.samples[-1].get(k) for k in ("tyreActual", "tyreVisual", "tyreAgeLaps")},
            "sectorSource": lap.sector_source,
            "energy": lap.energy,
            "gameInvalidFlag": lap.game_invalid,
            "sessionHistoryValid": lap.history_valid,
            "conditions": lap.conditions,
            "rawSamples": len(lap.samples),
        },
        "provenance": {**provenance, "sessionUID": lap.session_uid,
                       "packetFormat": lap.packet_format, "gameVersion": lap.game_version},
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{lid}.json"
    path.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    lap.exported_path = f"telemetry/{lid}.json"
    lap.lap_id = lid
    return doc


def process_session(session_dir: Path, out_dir: Path = DEFAULT_OUT, opts: Options | None = None,
                    write: bool = True) -> dict:
    opts = opts or Options()
    session_dir = Path(session_dir)
    log_path = session_dir / LOG_NAME
    if not log_path.exists():
        raise FileNotFoundError(f"{log_path} not found (record a session with udp_listener first)")
    meta_path = session_dir / META_NAME
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    proc = Processor(opts)
    n = 0
    for rec in read_log(log_path):
        proc.feed(rec.payload)
        n += 1
    proc.finish()
    try:
        rel_log = log_path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        rel_log = log_path.as_posix()
    provenance = {"rawLog": rel_log, "rawLogSha256": sha256_file(log_path),
                  "processedAt": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
                  "processor": "science/telemetry/process_laps.py"}
    name = meta.get("name") or session_dir.name
    index_laps = []
    conditions = None
    for st in proc.sessions.values():
        for lap in st.completed:
            complete = not lap.reasons
            valid = complete and not lap.game_invalid and lap.history_valid is not False
            keep = complete and (valid or opts.include_invalid)
            entry = {"lapNumber": lap.lap_number, "sessionUID": lap.session_uid,
                     "lapTimeMs": lap.lap_time_ms, "sectorsMs": lap.sectors_ms,
                     "sectorSource": lap.sector_source, "valid": valid, "complete": complete,
                     "gameInvalidFlag": lap.game_invalid, "reasons": lap.reasons,
                     "setupParams": lap.setup, "setupChangedDuringLap": lap.setup_changed,
                     "energy": lap.energy, "conditions": lap.conditions, "telemetry": None}
            if keep and write:
                export_lap(lap, meta, name, Path(out_dir), provenance, opts)
                entry["telemetry"] = lap.exported_path
                entry["id"] = lap.lap_id
            index_laps.append(entry)
            conditions = conditions or lap.conditions
        for d in st.discarded:
            index_laps.append({"lapNumber": d["lapNumber"], "sessionUID": st.uid, "complete": False,
                               "valid": False, "reasons": [d["reason"]], "telemetry": None})
    index = {
        "session": name,
        "setup": meta.get("setup"),
        "purpose": meta.get("purpose", "validation"),
        "driver": meta.get("driver"),
        "recordedAt": meta.get("startedAt"),
        "packetsRead": n,
        "decodeStats": proc.decoder.stats.as_dict(),
        "incompleteFrames": sum(s.incomplete_frames for s in proc.sessions.values()),
        "options": opts.__dict__,
        "provenance": provenance,
        "conditions": conditions,
        "laps": sorted(index_laps, key=lambda e: (e["sessionUID"], e["lapNumber"])),
    }
    if write:
        (session_dir / "laps.json").write_text(json.dumps(index, indent=2, ensure_ascii=False),
                                               encoding="utf-8")
    return index


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Segment laps of recorded F1 26 sessions")
    ap.add_argument("sessions", nargs="+", type=Path, help="session directories")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--rate", type=float, default=30.0, help="output time-grid rate (Hz)")
    ap.add_argument("--ds", type=float, default=5.0, help="distance-grid step (m)")
    ap.add_argument("--include-invalid", action="store_true",
                    help="also export complete laps the game marked invalid (valid=false)")
    ap.add_argument("--max-gap", type=float, default=30.0)
    ap.add_argument("--edge", type=float, default=30.0)
    ap.add_argument("--any-track", action="store_true", help="do not require Monza (trackId 11)")
    ap.add_argument("--allow-flashback", action="store_true")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    opts = Options(rate_hz=args.rate, ds_m=args.ds, include_invalid=args.include_invalid,
                   max_gap_m=args.max_gap, edge_m=args.edge,
                   track_id=None if args.any_track else MONZA_TRACK_ID,
                   allow_flashback=args.allow_flashback)
    for sd in args.sessions:
        idx = process_session(sd, args.out, opts)
        kept = [l for l in idx["laps"] if l.get("telemetry")]
        print(f"{sd}: {idx['packetsRead']} packets, {len(idx['laps'])} candidate laps, "
              f"{len(kept)} exported")
        for l in idx["laps"]:
            t = l.get("lapTimeMs")
            tt = f"{t // 60000}:{(t % 60000) / 1000:06.3f}" if t else "-"
            print(f"  lap {l['lapNumber']:>2} {tt} valid={l['valid']} "
                  f"{'-> ' + l['telemetry'] if l.get('telemetry') else '; '.join(l['reasons'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
