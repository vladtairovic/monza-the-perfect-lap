"""Decoders for the EA SPORTS F1 UDP telemetry protocol ("F1 26").

"F1 26" is EA SPORTS F1 25 with the "2026 Season Pack" (a DLC/update of F1 25, not a
standalone game). With the in-game option *UDP Format = 2026* it emits
``m_packetFormat = 2026`` and ``m_gameYear = 25``.

Sources (see docs/TELEMETRY_SPEC.md for the full verification record):

* format 2026 -- official EA document "Data Output from F1(R) 25: 2026 Season Pack,
  Version 1.2" (PDF attached to the EA Game Info Hub post "EA SPORTS F1 25: 2026 Season
  Pack UDP Specification"). Every layout below was transcribed from that PDF and the
  computed packed size of every packet equals the size documented in the PDF (checked at
  import time by ``_self_check``).
* format 2025 -- original F1 25 format. The official EA page refused automated access
  (HTTP 403); layouts come from a community mirror of the official F1 25 spec
  (github.com/MacManley/f1-25-udp README) and agree with (a) its documented sizes, and
  (b) the official 2026 changelog ("What has changed since last year?"). Status:
  secondary source.

Everything is little endian and packed (no padding), so Python ``struct`` with ``"<"`` is
exact. A packet whose length differs from the documented size is *logged and rejected*,
never guessed.
"""
from __future__ import annotations

import logging
import struct
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

log = logging.getLogger("telemetry.packets")

# --------------------------------------------------------------------------------------
# Tiny layout DSL on top of `struct`
# --------------------------------------------------------------------------------------
U8, I8, U16, I16, U32, U64, F32, F64 = "B", "b", "H", "h", "I", "Q", "f", "d"


class Bytes:
    """Fixed-length byte string (``char m_name[32]`` -> ``Bytes(32)``)."""

    def __init__(self, n: int):
        self.n = n


FieldType = Any  # str code | Bytes | Struct


class Struct:
    """A packed C struct: ordered list of ``(name, type)`` or ``(name, type, count)``."""

    def __init__(self, name: str, fields: Iterable[tuple]):
        self.name = name
        self.fields: list[tuple[str, FieldType, int | None]] = []
        for f in fields:
            fname, ftype = f[0], f[1]
            count = f[2] if len(f) > 2 else None
            self.fields.append((fname, ftype, count))
        self.fmt = "".join(self._field_fmt(t, c) for _, t, c in self.fields)
        self.struct = struct.Struct("<" + self.fmt)
        self.size = self.struct.size
        # byte offset of every top-level field
        self.offsets: dict[str, int] = {}
        acc = ""
        for fname, ftype, count in self.fields:
            self.offsets[fname] = struct.calcsize("<" + acc)
            acc += self._field_fmt(ftype, count)
        # build plan: 0 scalar, 1 struct, 2 array of structs, 3 array of scalars
        self._plan = [(fname, (2 if count else 1) if isinstance(ftype, Struct) else (3 if count else 0),
                       count, ftype) for fname, ftype, count in self.fields]
        self._flat = all(k == 0 for _, k, _, _ in self._plan)
        self._names = tuple(p[0] for p in self._plan)

    @staticmethod
    def _one_fmt(t: FieldType) -> str:
        if isinstance(t, str):
            return t
        if isinstance(t, Bytes):
            return f"{t.n}s"
        if isinstance(t, Struct):
            return t.fmt
        raise TypeError(t)

    def _field_fmt(self, t: FieldType, count: int | None) -> str:
        one = self._one_fmt(t)
        return one * (count or 1)

    # ---- decode -------------------------------------------------------------------
    def build(self, values: tuple, pos: int = 0) -> tuple[dict, int]:
        if self._flat:
            n = len(self._names)
            return dict(zip(self._names, values[pos:pos + n])), pos + n
        out: dict[str, Any] = {}
        for fname, kind, count, sub in self._plan:
            if kind == 0:
                out[fname] = values[pos]
                pos += 1
            elif kind == 3:
                out[fname] = list(values[pos:pos + count])
                pos += count
            elif kind == 1:
                out[fname], pos = sub.build(values, pos)
            else:
                items = []
                for _ in range(count):
                    v, pos = sub.build(values, pos)
                    items.append(v)
                out[fname] = items
        return out, pos

    def unpack_from(self, buf: bytes, offset: int = 0) -> dict:
        values = self.struct.unpack_from(buf, offset)
        d, _ = self.build(values)
        return d

    # ---- encode (used by tests / synthetic fixtures only) -----------------------------
    def flatten(self, d: dict | None, out: list) -> None:
        d = d or {}
        for fname, ftype, count in self.fields:
            v = d.get(fname)
            if count is None:
                _flatten_one(ftype, v, out)
            else:
                seq = list(v) if v is not None else []
                for i in range(count):
                    _flatten_one(ftype, seq[i] if i < len(seq) else None, out)

    def pack(self, d: dict | None) -> bytes:
        out: list = []
        self.flatten(d, out)
        return self.struct.pack(*out)


def _flatten_one(t: FieldType, v: Any, out: list) -> None:
    if isinstance(t, Struct):
        t.flatten(v, out)
    elif isinstance(t, Bytes):
        out.append(v if isinstance(v, (bytes, bytearray)) else (v or "").encode("utf-8"))
    elif t in (F32, F64):
        out.append(float(v or 0.0))
    else:
        out.append(int(v or 0))


# --------------------------------------------------------------------------------------
# Header (identical layout in formats 2024, 2025 and 2026; 29 bytes)
# --------------------------------------------------------------------------------------
HEADER = Struct(
    "PacketHeader",
    [
        ("packetFormat", U16),  # 2026 / 2025
        ("gameYear", U8),  # last two digits, e.g. 25
        ("gameMajorVersion", U8),
        ("gameMinorVersion", U8),
        ("packetVersion", U8),
        ("packetId", U8),
        ("sessionUID", U64),
        ("sessionTime", F32),
        ("frameIdentifier", U32),
        ("overallFrameIdentifier", U32),  # does not go back after flashbacks
        ("playerCarIndex", U8),
        ("secondaryPlayerCarIndex", U8),  # 255 if none
    ],
)
assert HEADER.size == 29

PACKET_NAMES = {
    0: "Motion",
    1: "Session",
    2: "LapData",
    3: "Event",
    4: "Participants",
    5: "CarSetups",
    6: "CarTelemetry",
    7: "CarStatus",
    8: "FinalClassification",
    9: "LobbyInfo",
    10: "CarDamage",
    11: "SessionHistory",
    12: "TyreSets",
    13: "MotionEx",
    14: "TimeTrial",
    15: "LapPositions",
    16: "CarTelemetry2",
}


@dataclass
class PacketDef:
    packet_id: int
    name: str
    body: Struct  # everything after the header
    documented_size: int  # total size incl. header, as printed in the spec
    car_array: str | None = None  # name of the per-car array field, if any
    car_struct: Struct | None = None

    @property
    def size(self) -> int:
        return HEADER.size + self.body.size

    def car_offset(self, idx: int) -> int:
        assert self.car_array is not None and self.car_struct is not None
        return HEADER.size + self.body.offsets[self.car_array] + idx * self.car_struct.size

    def non_car_fields(self) -> list[tuple[Struct, int]]:
        """(sub-struct, absolute offset) for every top-level field except the car array."""
        cached = getattr(self, "_non_car", None)
        if cached is None:
            cached = []
            for fname, ftype, count in self.body.fields:
                if fname == self.car_array:
                    continue
                sub = Struct(fname, [(fname, ftype, count)] if count else [(fname, ftype)])
                cached.append((sub, HEADER.size + self.body.offsets[fname]))
            self._non_car = cached
        return cached


@dataclass
class FormatDef:
    packet_format: int
    num_cars: int
    status: str  # "official-document" | "secondary-source"
    source: str
    packets: dict[int, PacketDef] = field(default_factory=dict)
    gforce_scale: float = 1.0  # raw -> g (2026: int16 / 1000)


# --------------------------------------------------------------------------------------
# Layout definitions
# --------------------------------------------------------------------------------------
SOURCE_2026 = (
    "EA, 'Data Output from F1(R) 25: 2026 Season Pack', Version 1.2 (PDF, EA Game Info "
    "Hub post 'EA SPORTS F1 25: 2026 Season Pack UDP Specification', "
    "https://forums.ea.com/blog/f1-games-game-info-hub-en/ea-sports%E2%84%A2-f1%C2%AE25-2026-season-pack-udp-specification/12187347)"
)
SOURCE_2025 = (
    "F1 25 UDP specification (official post "
    "https://forums.ea.com/blog/f1-games-game-info-hub-en/ea-sports%E2%84%A2-f1%C2%AE25-udp-specification/12187347 "
    "returned HTTP 403 to automated fetch); transcribed from community mirror "
    "https://github.com/MacManley/f1-25-udp (README) and cross-checked against the "
    "official 2026 changelog and the documented packet sizes"
)

DOC_SIZES = {
    2026: {0: 1325, 1: 926, 2: 1399, 3: 45, 4: 1470, 5: 1233, 6: 1448, 7: 1445, 8: 1134,
           9: 1062, 10: 1133, 11: 1460, 12: 231, 13: 273, 14: 104, 15: 1231, 16: 269},
    2025: {0: 1349, 1: 753, 2: 1285, 3: 45, 4: 1284, 5: 1133, 6: 1352, 7: 1239, 8: 1042,
           9: 954, 10: 1041, 11: 1460, 12: 231, 13: 273, 14: 101, 15: 1131},
}


def _build_format(year: int) -> FormatDef:
    is26 = year == 2026
    n = 24 if is26 else 22
    id_t = U16 if is26 else U8  # driver/network/team ids widened in 2026
    g_t = I16 if is26 else F32  # g-forces quantised in 2026

    car_motion = Struct("CarMotionData", [
        ("worldPositionX", F32), ("worldPositionY", F32), ("worldPositionZ", F32),
        ("worldVelocityX", F32), ("worldVelocityY", F32), ("worldVelocityZ", F32),
        ("worldForwardDirX", I16), ("worldForwardDirY", I16), ("worldForwardDirZ", I16),
        ("worldRightDirX", I16), ("worldRightDirY", I16), ("worldRightDirZ", I16),
        ("gForceLateral", g_t), ("gForceLongitudinal", g_t), ("gForceVertical", g_t),
        ("yaw", F32), ("pitch", F32), ("roll", F32),
    ])
    motion = Struct("PacketMotionData", [("carMotionData", car_motion, n)])

    marshal = Struct("MarshalZone", [("zoneStart", F32), ("zoneFlag", I8)])
    zone = Struct("Zone", [("zoneStart", F32), ("zoneEnd", F32)])
    forecast = Struct("WeatherForecastSample", [
        ("sessionType", U8), ("timeOffset", U8), ("weather", U8), ("trackTemperature", I8),
        ("trackTemperatureChange", I8), ("airTemperature", I8), ("airTemperatureChange", I8),
        ("rainPercentage", U8),
    ])
    u8s = lambda *names: [(nm, U8) for nm in names]  # noqa: E731
    session_fields = [
        ("weather", U8), ("trackTemperature", I8), ("airTemperature", I8), ("totalLaps", U8),
        ("trackLength", U16), ("sessionType", U8), ("trackId", I8), ("formula", U8),
        ("sessionTimeLeft", U16), ("sessionDuration", U16),
        *u8s("pitSpeedLimit", "gamePaused", "isSpectating", "spectatorCarIndex",
             "sliProNativeSupport", "numMarshalZones"),
        ("marshalZones", marshal, 21),
        *u8s("safetyCarStatus", "networkGame", "numWeatherForecastSamples"),
        ("weatherForecastSamples", forecast, 64),
        *u8s("forecastAccuracy", "aiDifficulty"),
        ("seasonLinkIdentifier", U32), ("weekendLinkIdentifier", U32),
        ("sessionLinkIdentifier", U32),
        *u8s("pitStopWindowIdealLap", "pitStopWindowLatestLap", "pitStopRejoinPosition",
             "steeringAssist", "brakingAssist", "gearboxAssist", "pitAssist",
             "pitReleaseAssist", "ERSAssist", "DRSAssist", "dynamicRacingLine",
             "dynamicRacingLineType", "gameMode", "ruleSet"),
        ("timeOfDay", U32),
        *u8s("sessionLength", "speedUnitsLeadPlayer", "temperatureUnitsLeadPlayer",
             "speedUnitsSecondaryPlayer", "temperatureUnitsSecondaryPlayer",
             "numSafetyCarPeriods", "numVirtualSafetyCarPeriods", "numRedFlagPeriods",
             "equalCarPerformance", "recoveryMode", "flashbackLimit", "surfaceType",
             "lowFuelMode", "raceStarts", "tyreTemperature", "pitLaneTyreSim", "carDamage",
             "carDamageRate", "collisions", "collisionsOffForFirstLapOnly",
             "mpUnsafePitRelease", "mpOffForGriefing", "cornerCuttingStringency",
             "parcFermeRules", "pitStopExperience", "safetyCar", "safetyCarExperience",
             "formationLap", "formationLapExperience", "redFlags",
             "affectsLicenceLevelSolo", "affectsLicenceLevelMP", "numSessionsInWeekend"),
        ("weekendStructure", U8, 12),
        ("sector2LapDistanceStart", F32), ("sector3LapDistanceStart", F32),
    ]
    if is26:
        session_fields += [
            ("activeAeroTrackStatus", U8),
            ("numActiveAeroZonesFull", U8), ("activeAeroZonesFull", zone, 8),
            ("numActiveAeroZonesPartial", U8), ("activeAeroZonesPartial", zone, 8),
            ("numDRSZones", U8), ("drsZones", zone, 4),
            ("startReactionTime", F32),
            *u8s("antiLockBrakesAssist", "tractionControlAssist", "dynamicRacingLineHiVis",
                 "dynamicRacingLineColourBlind", "recurringRewindPrompt"),
        ]
    session = Struct("PacketSessionData", session_fields)

    lap = Struct("LapData", [
        ("lastLapTimeInMS", U32), ("currentLapTimeInMS", U32),
        ("sector1TimeMSPart", U16), ("sector1TimeMinutesPart", U8),
        ("sector2TimeMSPart", U16), ("sector2TimeMinutesPart", U8),
        ("deltaToCarInFrontMSPart", U16), ("deltaToCarInFrontMinutesPart", U8),
        ("deltaToRaceLeaderMSPart", U16), ("deltaToRaceLeaderMinutesPart", U8),
        ("lapDistance", F32), ("totalDistance", F32), ("safetyCarDelta", F32),
        *u8s("carPosition", "currentLapNum", "pitStatus", "numPitStops", "sector",
             "currentLapInvalid", "penalties", "totalWarnings", "cornerCuttingWarnings",
             "numUnservedDriveThroughPens", "numUnservedStopGoPens", "gridPosition",
             "driverStatus", "resultStatus", "pitLaneTimerActive"),
        ("pitLaneTimeInLaneInMS", U16), ("pitStopTimerInMS", U16),
        ("pitStopShouldServePen", U8), ("speedTrapFastestSpeed", F32),
        ("speedTrapFastestLap", U8),
    ])
    lapdata = Struct("PacketLapData", [
        ("lapData", lap, n), ("timeTrialPBCarIdx", U8), ("timeTrialRivalCarIdx", U8),
    ])

    event = Struct("PacketEventData", [("eventStringCode", Bytes(4)), ("eventDetails", Bytes(12))])

    livery = Struct("LiveryColour", [("red", U8), ("green", U8), ("blue", U8)])
    participant = Struct("ParticipantData", [
        ("aiControlled", U8), ("driverId", id_t), ("networkId", id_t), ("teamId", id_t),
        ("myTeam", U8), ("raceNumber", U8), ("nationality", U8), ("name", Bytes(32)),
        ("yourTelemetry", U8), ("showOnlineNames", U8), ("techLevel", U16),
        ("platform", U8), ("numColours", U8), ("liveryColours", livery, 4),
    ])
    participants = Struct("PacketParticipantsData", [
        ("numActiveCars", U8), ("participants", participant, n),
    ])

    setup = Struct("CarSetupData", [
        *u8s("frontWing", "rearWing", "onThrottle", "offThrottle"),
        ("frontCamber", F32), ("rearCamber", F32), ("frontToe", F32), ("rearToe", F32),
        *u8s("frontSuspension", "rearSuspension", "frontAntiRollBar", "rearAntiRollBar",
             "frontSuspensionHeight", "rearSuspensionHeight", "brakePressure", "brakeBias",
             "engineBraking"),
        ("rearLeftTyrePressure", F32), ("rearRightTyrePressure", F32),
        ("frontLeftTyrePressure", F32), ("frontRightTyrePressure", F32),
        ("ballast", U8), ("fuelLoad", F32),
    ])
    setups = Struct("PacketCarSetupData", [("carSetups", setup, n), ("nextFrontWingValue", F32)])

    tele = Struct("CarTelemetryData", [
        ("speed", U16), ("throttle", F32), ("steer", F32), ("brake", F32), ("clutch", U8),
        ("gear", I8), ("engineRPM", U16), ("drs", U8), ("revLightsPercent", U8),
        ("revLightsBitValue", U16), ("brakesTemperature", U16, 4),
        ("tyresSurfaceTemperature", U8, 4), ("tyresInnerTemperature", U8, 4),
        ("engineTemperature", U8 if is26 else U16), ("tyresPressure", F32, 4),
        ("surfaceType", U8, 4),
    ])
    telemetry = Struct("PacketCarTelemetryData", [
        ("carTelemetryData", tele, n), ("mfdPanelIndex", U8),
        ("mfdPanelIndexSecondaryPlayer", U8), ("suggestedGear", I8),
    ])

    status_fields = [
        *u8s("tractionControl", "antiLockBrakes", "fuelMix", "frontBrakeBias", "pitLimiterStatus"),
        ("fuelInTank", F32), ("fuelCapacity", F32), ("fuelRemainingLaps", F32),
        ("maxRPM", U16), ("idleRPM", U16), ("maxGears", U8), ("drsAllowed", U8),
        ("drsActivationDistance", U16), ("actualTyreCompound", U8), ("visualTyreCompound", U8),
        ("tyresAgeLaps", U8), ("vehicleFiaFlags", I8), ("enginePowerICE", F32),
        ("enginePowerMGUK", F32), ("ersStoreEnergy", F32), ("ersDeployMode", U8),
        ("ersHarvestedThisLapMGUK", F32), ("ersHarvestedThisLapMGUH", F32),
    ]
    if is26:
        status_fields.append(("ersHarvestedLimitPerLap", F32))
    status_fields += [("ersDeployedThisLap", F32), ("networkPaused", U8)]
    status = Struct("CarStatusData", status_fields)
    statuses = Struct("PacketCarStatusData", [("carStatusData", status, n)])

    final = Struct("FinalClassificationData", [
        *u8s("position", "numLaps", "gridPosition", "points", "numPitStops", "resultStatus",
             "resultReason"),
        ("bestLapTimeInMS", U32), ("totalRaceTime", F64),
        *u8s("penaltiesTime", "numPenalties", "numTyreStints"),
        ("tyreStintsActual", U8, 8), ("tyreStintsVisual", U8, 8), ("tyreStintsEndLaps", U8, 8),
    ])
    finals = Struct("PacketFinalClassificationData", [("numCars", U8), ("classificationData", final, n)])

    lobby = Struct("LobbyInfoData", [
        ("aiControlled", U8), ("teamId", id_t), ("nationality", U8), ("platform", U8),
        ("name", Bytes(32)), ("carNumber", U8), ("yourTelemetry", U8),
        ("showOnlineNames", U8), ("techLevel", U16), ("readyStatus", U8),
    ])
    lobbies = Struct("PacketLobbyInfoData", [("numPlayers", U8), ("lobbyPlayers", lobby, n)])

    damage = Struct("CarDamageData", [
        ("tyresWear", F32, 4), ("tyresDamage", U8, 4), ("brakesDamage", U8, 4),
        ("tyreBlisters", U8, 4),
        *u8s("frontLeftWingDamage", "frontRightWingDamage", "rearWingDamage", "floorDamage",
             "diffuserDamage", "sidepodDamage", "drsFault", "ersFault", "gearBoxDamage",
             "engineDamage", "engineMGUHWear", "engineESWear", "engineCEWear",
             "engineICEWear", "engineMGUKWear", "engineTCWear", "engineBlown",
             "engineSeized"),
    ])
    damages = Struct("PacketCarDamageData", [("carDamageData", damage, n)])

    lap_hist = Struct("LapHistoryData", [
        ("lapTimeInMS", U32), ("sector1TimeMSPart", U16), ("sector1TimeMinutesPart", U8),
        ("sector2TimeMSPart", U16), ("sector2TimeMinutesPart", U8),
        ("sector3TimeMSPart", U16), ("sector3TimeMinutesPart", U8), ("lapValidBitFlags", U8),
    ])
    stint = Struct("TyreStintHistoryData", [
        ("endLap", U8), ("tyreActualCompound", U8), ("tyreVisualCompound", U8),
    ])
    history = Struct("PacketSessionHistoryData", [
        *u8s("carIdx", "numLaps", "numTyreStints", "bestLapTimeLapNum", "bestSector1LapNum",
             "bestSector2LapNum", "bestSector3LapNum"),
        ("lapHistoryData", lap_hist, 100), ("tyreStintsHistoryData", stint, 8),
    ])

    tyre_set = Struct("TyreSetData", [
        *u8s("actualTyreCompound", "visualTyreCompound", "wear", "available",
             "recommendedSession", "lifeSpan", "usableLife"),
        ("lapDeltaTime", I16), ("fitted", U8),
    ])
    tyre_sets = Struct("PacketTyreSetsData", [("carIdx", U8), ("tyreSetData", tyre_set, 20), ("fittedIdx", U8)])

    motion_ex = Struct("PacketMotionExData", [
        ("suspensionPosition", F32, 4), ("suspensionVelocity", F32, 4),
        ("suspensionAcceleration", F32, 4), ("wheelSpeed", F32, 4),
        ("wheelSlipRatio", F32, 4), ("wheelSlipAngle", F32, 4), ("wheelLatForce", F32, 4),
        ("wheelLongForce", F32, 4), ("heightOfCOGAboveGround", F32),
        ("localVelocityX", F32), ("localVelocityY", F32), ("localVelocityZ", F32),
        ("angularVelocityX", F32), ("angularVelocityY", F32), ("angularVelocityZ", F32),
        ("angularAccelerationX", F32), ("angularAccelerationY", F32),
        ("angularAccelerationZ", F32), ("frontWheelsAngle", F32), ("wheelVertForce", F32, 4),
        ("frontAeroHeight", F32), ("rearAeroHeight", F32), ("frontRollAngle", F32),
        ("rearRollAngle", F32), ("chassisYaw", F32), ("chassisPitch", F32),
        ("wheelCamber", F32, 4), ("wheelCamberGain", F32, 4),
    ])

    tt_set = Struct("TimeTrialDataSet", [
        ("carIdx", U8), ("teamId", id_t), ("lapTimeInMS", U32), ("sector1TimeInMS", U32),
        ("sector2TimeInMS", U32), ("sector3TimeInMS", U32),
        *u8s("tractionControl", "gearboxAssist", "antiLockBrakes", "equalCarPerformance",
             "customSetup", "valid"),
    ])
    time_trial = Struct("PacketTimeTrialData", [
        ("playerSessionBestDataSet", tt_set), ("personalBestDataSet", tt_set),
        ("rivalDataSet", tt_set),
    ])

    lap_pos = Struct("PacketLapPositionsData", [
        ("numLaps", U8), ("lapStart", U8), ("positionForVehicleIdx", U8, 50 * n),
    ])

    bodies: dict[int, tuple[Struct, str | None, Struct | None]] = {
        0: (motion, "carMotionData", car_motion),
        1: (session, None, None),
        2: (lapdata, "lapData", lap),
        3: (event, None, None),
        4: (participants, "participants", participant),
        5: (setups, "carSetups", setup),
        6: (telemetry, "carTelemetryData", tele),
        7: (statuses, "carStatusData", status),
        8: (finals, "classificationData", final),
        9: (lobbies, "lobbyPlayers", lobby),
        10: (damages, "carDamageData", damage),
        11: (history, None, None),
        12: (tyre_sets, None, None),
        13: (motion_ex, None, None),
        14: (time_trial, None, None),
        15: (lap_pos, None, None),
    }
    if is26:
        tele2 = Struct("CarTelemetry2Data", [
            ("activeAeroMode", U8), ("activeAeroAvailable", U8),
            ("activeAeroActivationDistance", U16), ("overtakeAvailable", U8),
            ("overtakeActive", U8), ("overtakeActivationDistance", U16),
            ("regulations2026", U8),  # spec name: m_2026Regulations
            ("drivingWrongWay", U8),
        ])
        bodies[16] = (Struct("PacketCarTelemetry2Data", [("carTelemetry2Data", tele2, n)]),
                      "carTelemetry2Data", tele2)

    fmt = FormatDef(
        packet_format=year,
        num_cars=n,
        status="official-document" if is26 else "secondary-source",
        source=SOURCE_2026 if is26 else SOURCE_2025,
        gforce_scale=1.0 / 1000.0 if is26 else 1.0,
    )
    for pid, (body, arr, car) in bodies.items():
        fmt.packets[pid] = PacketDef(pid, PACKET_NAMES[pid], body, DOC_SIZES[year][pid], arr, car)
    return fmt


FORMATS: dict[int, FormatDef] = {2026: _build_format(2026), 2025: _build_format(2025)}
# Formats the game can emit but that are deliberately NOT decoded here.
KNOWN_UNSUPPORTED_FORMATS = {2024: "F1 24 format (selectable in F1 26 as 'UDP Format 2024'); not implemented"}
IMPLEMENTED_FORMATS = tuple(sorted(FORMATS))


def _self_check() -> None:
    """Computed packed sizes must equal the sizes printed in the specification."""
    for year, fmt in FORMATS.items():
        for pid, p in fmt.packets.items():
            if p.size != p.documented_size:
                raise AssertionError(
                    f"format {year} packet {pid} ({p.name}): layout gives {p.size} bytes, "
                    f"spec says {p.documented_size}"
                )


_self_check()


# --------------------------------------------------------------------------------------
# Decoding
# --------------------------------------------------------------------------------------
@dataclass
class Packet:
    header: dict
    packet_id: int
    name: str
    packet_format: int
    data: dict  # decoded body (full) or, for `decode_car`, the non-array fields + "car"


@dataclass
class DecodeStats:
    ok: int = 0
    too_short: int = 0
    unknown_format: dict = field(default_factory=dict)  # format -> count
    unknown_id: dict = field(default_factory=dict)  # (format, id) -> count
    size_mismatch: dict = field(default_factory=dict)  # (format, id, len) -> count

    def as_dict(self) -> dict:
        return {
            "ok": self.ok,
            "tooShort": self.too_short,
            "unknownFormat": {str(k): v for k, v in self.unknown_format.items()},
            "unknownPacketId": {f"{k[0]}:{k[1]}": v for k, v in self.unknown_id.items()},
            "sizeMismatch": {f"{k[0]}:{k[1]}:{k[2]}B": v for k, v in self.size_mismatch.items()},
        }


class Decoder:
    """Validating decoder. Bad packets are counted and logged once per kind, never guessed."""

    def __init__(self, formats: dict[int, FormatDef] | None = None):
        self.formats = formats or FORMATS
        self.stats = DecodeStats()

    # -- helpers ---------------------------------------------------------------------
    def _bump(self, table: dict, key, msg: str) -> None:
        if key not in table:
            log.warning(msg)
            table[key] = 0
        table[key] += 1

    def resolve(self, data: bytes) -> tuple[dict, FormatDef, PacketDef] | None:
        if len(data) < HEADER.size:
            self.stats.too_short += 1
            if self.stats.too_short == 1:
                log.warning("datagram shorter than the 29-byte header (%d bytes) ignored", len(data))
            return None
        header = HEADER.unpack_from(data, 0)
        pf = header["packetFormat"]
        fmt = self.formats.get(pf)
        if fmt is None:
            hint = KNOWN_UNSUPPORTED_FORMATS.get(pf, "unknown format")
            self._bump(self.stats.unknown_format, pf,
                       f"packetFormat {pf} not supported ({hint}); implemented: {IMPLEMENTED_FORMATS}")
            return None
        pid = header["packetId"]
        pdef = fmt.packets.get(pid)
        if pdef is None:
            self._bump(self.stats.unknown_id, (pf, pid), f"format {pf}: unknown packetId {pid} ignored")
            return None
        if len(data) != pdef.size:
            self._bump(
                self.stats.size_mismatch, (pf, pid, len(data)),
                f"format {pf} packet {pid} ({pdef.name}): got {len(data)} bytes, spec says "
                f"{pdef.size}; packet rejected (layout not guessed)",
            )
            return None
        return header, fmt, pdef

    def decode(self, data: bytes) -> Packet | None:
        r = self.resolve(data)
        if r is None:
            return None
        header, fmt, pdef = r
        body = pdef.body.unpack_from(data, HEADER.size)
        self.stats.ok += 1
        return Packet(header, pdef.packet_id, pdef.name, fmt.packet_format, body)

    def decode_car(self, data: bytes, car_index: int | None = None) -> Packet | None:
        """Decode only one car of a per-car packet (default: the player's car).

        For packets without a per-car array the full body is returned.
        """
        r = self.resolve(data)
        if r is None:
            return None
        header, fmt, pdef = r
        if pdef.car_array is None:
            body = pdef.body.unpack_from(data, HEADER.size)
            self.stats.ok += 1
            return Packet(header, pdef.packet_id, pdef.name, fmt.packet_format, body)
        idx = header["playerCarIndex"] if car_index is None else car_index
        if not 0 <= idx < fmt.num_cars:
            self._bump(self.stats.unknown_id, (fmt.packet_format, f"carIndex{idx}"),
                       f"car index {idx} out of range for format {fmt.packet_format}")
            return None
        car = pdef.car_struct.unpack_from(data, pdef.car_offset(idx))  # type: ignore[union-attr]
        extra: dict[str, Any] = {}
        for sub, off in pdef.non_car_fields():
            extra.update(sub.unpack_from(data, off))
        extra["car"] = car
        extra["carIndex"] = idx
        self.stats.ok += 1
        return Packet(header, pdef.packet_id, pdef.name, fmt.packet_format, extra)


# --------------------------------------------------------------------------------------
# Encoding (synthetic fixtures for tests ONLY -- never used to produce public data)
# --------------------------------------------------------------------------------------
def encode(packet_format: int, packet_id: int, header: dict | None, body: dict | None) -> bytes:
    fmt = FORMATS[packet_format]
    pdef = fmt.packets[packet_id]
    h = {"packetFormat": packet_format, "gameYear": 25, "packetVersion": 1,
         "packetId": packet_id, "secondaryPlayerCarIndex": 255}
    h.update(header or {})
    h["packetFormat"], h["packetId"] = packet_format, packet_id
    return HEADER.pack(h) + pdef.body.pack(body)


# --------------------------------------------------------------------------------------
# Unit helpers
# --------------------------------------------------------------------------------------
PSI_TO_KPA = 6.894757293168361
G0 = 9.80665
WHEELS = ("RL", "RR", "FL", "FR")  # order of every wheel array in the spec


def ms_from_parts(ms_part: int, minutes_part: int) -> int:
    return int(minutes_part) * 60000 + int(ms_part)


def motion_physical(car: dict, fmt: FormatDef) -> dict:
    """Convert quantised motion fields to physical values (unit vectors, g)."""
    q = 1.0 / 32767.0
    return {
        "x": car["worldPositionX"], "y": car["worldPositionY"], "z": car["worldPositionZ"],
        "vx": car["worldVelocityX"], "vy": car["worldVelocityY"], "vz": car["worldVelocityZ"],
        "fwdX": car["worldForwardDirX"] * q, "fwdY": car["worldForwardDirY"] * q,
        "fwdZ": car["worldForwardDirZ"] * q,
        "rightX": car["worldRightDirX"] * q, "rightY": car["worldRightDirY"] * q,
        "rightZ": car["worldRightDirZ"] * q,
        "gLat": car["gForceLateral"] * fmt.gforce_scale,
        "gLon": car["gForceLongitudinal"] * fmt.gforce_scale,
        "gVert": car["gForceVertical"] * fmt.gforce_scale,
        "yaw": car["yaw"], "pitch": car["pitch"], "roll": car["roll"],
    }


def decode_event_details(code: str, raw: bytes, packet_format: int) -> dict:
    """Interpret the 12-byte event union for the codes the pipeline uses."""
    try:
        if code == "FLBK":
            f, t = struct.unpack_from("<If", raw)
            return {"flashbackFrameIdentifier": f, "flashbackSessionTime": t}
        if code == "FTLP":
            i, t = struct.unpack_from("<Bf", raw)
            return {"vehicleIdx": i, "lapTime": t}
        if code == "BUTN":
            return {"buttonStatus": struct.unpack_from("<I", raw)[0]}
        if code == "PENA":
            keys = ("penaltyType", "infringementType", "vehicleIdx", "otherVehicleIdx", "time",
                    "lapNum", "placesGained")
            return dict(zip(keys, struct.unpack_from("<7B", raw)))
        if code == "SPTP":
            v = struct.unpack_from("<BfBBBf", raw)
            return dict(zip(("vehicleIdx", "speed", "isOverallFastestInSession",
                             "isDriverFastestInSession", "fastestVehicleIdxInSession",
                             "fastestSpeedInSession"), v))
        if code == "COLL":
            if packet_format == 2026:
                return dict(zip(("vehicle1Idx", "vehicle2Idx", "severity"), struct.unpack_from("<3B", raw)))
            return dict(zip(("vehicle1Idx", "vehicle2Idx"), struct.unpack_from("<2B", raw)))
    except struct.error:  # pragma: no cover - raw is always 12 bytes
        pass
    return {}


TRACK_IDS = {11: "Monza"}
SESSION_TYPES = {0: "Unknown", 1: "Practice 1", 2: "Practice 2", 3: "Practice 3",
                 4: "Short Practice", 5: "Qualifying 1", 6: "Qualifying 2", 7: "Qualifying 3",
                 8: "Short Qualifying", 9: "One-Shot Qualifying", 15: "Race", 16: "Race 2",
                 17: "Race 3", 18: "Time Trial"}
GAME_MODES = {4: "Grand Prix '23", 5: "Time Trial", 6: "Splitscreen", 7: "Online Custom",
              15: "Online Weekly Event", 17: "Story Mode (Braking Point)",
              27: "My Team Career '25", 28: "Driver Career '25", 29: "Career '25 Online",
              30: "Challenge Career '25", 75: "Story Mode (APXGP)", 127: "Benchmark"}
WEATHER = {0: "clear", 1: "light cloud", 2: "overcast", 3: "light rain", 4: "heavy rain", 5: "storm"}
FORMULA = {0: "F1 Modern", 1: "F1 Classic", 2: "F2", 3: "F1 Generic", 4: "Beta", 6: "Esports",
           8: "F1 World", 9: "F1 Elimination", 13: "F1 26"}
TEAM_IDS_2026 = {476: "Mercedes '26", 477: "Ferrari '26", 478: "Red Bull Racing '26",
                 479: "Williams '26", 480: "Aston Martin '26", 481: "Alpine '26", 482: "RB '26",
                 483: "Haas '26", 484: "McLaren '26", 485: "Audi '26", 486: "Cadillac '26",
                 0: "Mercedes", 1: "Ferrari", 2: "Red Bull Racing", 3: "Williams",
                 4: "Aston Martin", 5: "Alpine", 6: "RB", 7: "Haas", 8: "McLaren", 9: "Sauber"}


def describe_formats() -> list[dict]:
    """Machine-readable verification record (used by docs and session metadata)."""
    out = []
    for year, fmt in sorted(FORMATS.items(), reverse=True):
        out.append({
            "packetFormat": year,
            "numCars": fmt.num_cars,
            "status": fmt.status,
            "source": fmt.source,
            "packets": {p.name: {"id": pid, "size": p.size} for pid, p in sorted(fmt.packets.items())},
        })
    return out


Callback = Callable[[Packet], None]
