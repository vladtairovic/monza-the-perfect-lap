"""SYNTHETIC packet streams for tests only.

Nothing generated here may ever be written to public/data/: the tests write exclusively to
pytest's tmp_path. The stream simulates a car going round a circle at constant speed.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from science.telemetry import packets as P


@dataclass
class SynthTrack:
    radius: float = 100.0
    speed: float = 60.0  # m/s
    rate_hz: float = 20.0
    d0: float = 300.0  # distance into lap 1 when the recording starts
    duration_s: float = 45.0
    invalid_laps: tuple = (3,)
    packet_format: int = 2026
    track_id: int = 11
    session_uid: int = 0x1234_5678_9ABC_DEF0
    front_wing: int = 20
    rear_wing: int = 18

    @property
    def length(self) -> float:
        return 2 * math.pi * self.radius

    @property
    def lap_ms(self) -> int:
        return int(round(self.length / self.speed * 1000))


def _hdr(st: SynthTrack, frame: int, t: float) -> dict:
    return {"gameYear": 25, "gameMajorVersion": 1, "gameMinorVersion": 9, "sessionUID": st.session_uid,
            "sessionTime": t, "frameIdentifier": frame, "overallFrameIdentifier": frame,
            "playerCarIndex": 0}


def stream(st: SynthTrack) -> list[bytes]:
    """Return the datagrams in send order."""
    fmt = P.FORMATS[st.packet_format]
    n = fmt.num_cars
    L, v = st.length, st.speed
    gs = 1.0 / fmt.gforce_scale  # physical g -> raw
    out: list[bytes] = []
    frames = int(st.duration_s * st.rate_hz)
    s1 = int(round(L / 3 / v * 1000))
    s2 = int(round(L / 3 / v * 1000))
    for f in range(frames):
        t = f / st.rate_hz
        d = st.d0 + v * t
        lap = int(d // L) + 1
        ld = d - (lap - 1) * L
        t_start = ((lap - 1) * L - st.d0) / v
        cur_ms = int(round((t - t_start) * 1000))
        h = _hdr(st, f, t)
        theta = d / st.radius
        x, z = st.radius * math.cos(theta), st.radius * math.sin(theta)
        fwd = (-math.sin(theta), 0.0, math.cos(theta))
        yaw = math.atan2(fwd[0], fwd[2])
        car_m = {"worldPositionX": x, "worldPositionY": 5.0, "worldPositionZ": z,
                 "worldVelocityX": v * fwd[0], "worldVelocityZ": v * fwd[2],
                 "worldForwardDirX": int(fwd[0] * 32767), "worldForwardDirZ": int(fwd[2] * 32767),
                 "gForceLateral": (v * v / st.radius / P.G0) * gs, "gForceLongitudinal": 0.0,
                 "gForceVertical": 1.0 * gs, "yaw": yaw}
        if st.packet_format == 2026:
            for k in ("gForceLateral", "gForceLongitudinal", "gForceVertical"):
                car_m[k] = int(round(car_m[k]))
        out.append(P.encode(st.packet_format, 0, h, {"carMotionData": [car_m] + [{}] * (n - 1)}))
        lapc = {"lastLapTimeInMS": st.lap_ms if lap > 1 else 0, "currentLapTimeInMS": cur_ms,
                "sector1TimeMSPart": s1 if ld >= L / 3 else 0,
                "sector2TimeMSPart": s2 if ld >= 2 * L / 3 else 0,
                "lapDistance": ld, "totalDistance": d, "carPosition": 1, "currentLapNum": lap,
                "sector": min(2, int(ld // (L / 3))),
                "currentLapInvalid": 1 if (lap in st.invalid_laps and ld > L / 2) else 0,
                "driverStatus": 1, "resultStatus": 2}
        out.append(P.encode(st.packet_format, 2, h, {"lapData": [lapc] + [{}] * (n - 1),
                                                     "timeTrialPBCarIdx": 255, "timeTrialRivalCarIdx": 255}))
        tele = {"speed": int(round(v * 3.6)), "throttle": 1.0, "steer": -0.1, "brake": 0.0, "gear": 7,
                "engineRPM": 11000, "tyresSurfaceTemperature": [90, 91, 88, 89],
                "tyresInnerTemperature": [100, 101, 98, 99], "tyresPressure": [22.5, 22.5, 24.0, 24.0],
                "brakesTemperature": [500, 500, 600, 600], "engineTemperature": 110}
        out.append(P.encode(st.packet_format, 6, h, {"carTelemetryData": [tele] + [{}] * (n - 1),
                                                     "mfdPanelIndex": 255}))
        stat = {"fuelInTank": 10.0, "ersStoreEnergy": 3.0e6 - 1000 * t, "ersDeployMode": 1,
                "enginePowerICE": 600e3, "enginePowerMGUK": 120e3, "actualTyreCompound": 17,
                "visualTyreCompound": 17, "tyresAgeLaps": 2}
        out.append(P.encode(st.packet_format, 7, h, {"carStatusData": [stat] + [{}] * (n - 1)}))
        if f % 10 == 0:
            sess = {"weather": 0, "trackTemperature": 30, "airTemperature": 24,
                    "trackLength": int(round(L)), "sessionType": 18, "trackId": st.track_id,
                    "formula": 13 if st.packet_format == 2026 else 0, "gameMode": 5, "ruleSet": 2}
            out.append(P.encode(st.packet_format, 1, h, sess))
            setup = {"frontWing": st.front_wing, "rearWing": st.rear_wing, "brakeBias": 56,
                     "frontLeftTyrePressure": 24.0, "frontRightTyrePressure": 24.0,
                     "rearLeftTyrePressure": 22.5, "rearRightTyrePressure": 22.5, "fuelLoad": 10.0}
            out.append(P.encode(st.packet_format, 5, h, {"carSetups": [setup] + [{}] * (n - 1)}))
            part = {"aiControlled": 0, "teamId": 477 if st.packet_format == 2026 else 1,
                    "name": "SYNTHETIC"}
            out.append(P.encode(st.packet_format, 4, h, {"numActiveCars": 1, "participants": [part] + [{}] * (n - 1)}))
    return out
