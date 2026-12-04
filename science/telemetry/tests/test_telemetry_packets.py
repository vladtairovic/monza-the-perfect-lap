"""Pack/unpack round trips and size validation for every packet of every implemented format."""
import random
import struct

import numpy as np
import pytest

from science.telemetry import packets as P
from science.telemetry.rawlog import LogWriter, read_log

RANGES = {P.U8: (0, 255), P.I8: (-128, 127), P.U16: (0, 65535), P.I16: (-32768, 32767),
          P.U32: (0, 2**32 - 1), P.U64: (0, 2**64 - 1)}


def rand_value(t, rng):
    if isinstance(t, P.Struct):
        return rand_struct(t, rng)
    if isinstance(t, P.Bytes):
        return bytes(rng.randrange(256) for _ in range(t.n))
    if t == P.F32:
        return float(np.float32(rng.uniform(-1e4, 1e4)))
    if t == P.F64:
        return rng.uniform(-1e6, 1e6)
    lo, hi = RANGES[t]
    return rng.randint(lo, hi)


def rand_struct(s: P.Struct, rng) -> dict:
    out = {}
    for name, t, count in s.fields:
        out[name] = [rand_value(t, rng) for _ in range(count)] if count else rand_value(t, rng)
    return out


def test_header_is_29_bytes():
    assert P.HEADER.size == 29


@pytest.mark.parametrize("year", sorted(P.FORMATS))
def test_layout_sizes_match_documented_sizes(year):
    fmt = P.FORMATS[year]
    assert set(fmt.packets) == set(P.DOC_SIZES[year])
    for pid, p in fmt.packets.items():
        assert p.size == P.DOC_SIZES[year][pid], (year, pid, p.name)


def test_known_2026_differences():
    f26, f25 = P.FORMATS[2026], P.FORMATS[2025]
    assert f26.num_cars == 24 and f25.num_cars == 22
    assert 16 in f26.packets and 16 not in f25.packets  # Car Telemetry 2 is new in 2026
    names26 = [n for n, *_ in f26.packets[7].car_struct.fields]
    names25 = [n for n, *_ in f25.packets[7].car_struct.fields]
    assert "ersHarvestedLimitPerLap" in names26 and "ersHarvestedLimitPerLap" not in names25
    assert f26.packets[0].car_struct.size == 54 and f25.packets[0].car_struct.size == 60


@pytest.mark.parametrize("year,pid", [(y, p) for y in sorted(P.FORMATS) for p in sorted(P.FORMATS[y].packets)])
def test_round_trip_every_packet(year, pid):
    rng = random.Random(1000 * year + pid)
    pdef = P.FORMATS[year].packets[pid]
    body = rand_struct(pdef.body, rng)
    header = rand_struct(P.HEADER, rng)
    header["playerCarIndex"] = rng.randrange(P.FORMATS[year].num_cars)
    data = P.encode(year, pid, header, body)
    assert len(data) == pdef.documented_size
    dec = P.Decoder()
    pkt = dec.decode(data)
    assert pkt is not None and pkt.packet_id == pid and pkt.packet_format == year
    assert pkt.data == body
    assert pkt.header["sessionUID"] == header["sessionUID"]
    if pdef.car_array:
        one = dec.decode_car(data)
        assert one.data["car"] == body[pdef.car_array][header["playerCarIndex"]]
        assert one.data["carIndex"] == header["playerCarIndex"]


def test_size_mismatch_is_rejected_and_counted():
    data = P.encode(2026, 6, {}, {})
    dec = P.Decoder()
    assert dec.decode(data[:-1]) is None
    assert dec.decode(data + b"\x00") is None
    assert sum(dec.stats.size_mismatch.values()) == 2
    assert dec.stats.ok == 0


def test_unknown_format_and_short_datagram():
    dec = P.Decoder()
    data = bytearray(P.encode(2026, 2, {}, {}))
    struct.pack_into("<H", data, 0, 2024)
    assert dec.decode(bytes(data)) is None
    assert dec.stats.unknown_format == {2024: 1}
    assert dec.decode(b"\x00" * 10) is None
    assert dec.stats.too_short == 1


def test_unknown_packet_id():
    dec = P.Decoder()
    data = bytearray(P.encode(2025, 2, {}, {}))
    data[6] = 16  # Car Telemetry 2 does not exist in format 2025
    assert dec.decode(bytes(data)) is None
    assert dec.stats.unknown_id == {(2025, 16): 1}


def test_motion_quantisation_2026():
    raw = {"carMotionData": [{"gForceLateral": 2500, "gForceLongitudinal": -1000,
                              "worldForwardDirX": 32767, "worldPositionX": 12.5}]}
    pkt = P.Decoder().decode_car(P.encode(2026, 0, {"playerCarIndex": 0}, raw))
    m = P.motion_physical(pkt.data["car"], P.FORMATS[2026])
    assert m["gLat"] == pytest.approx(2.5) and m["gLon"] == pytest.approx(-1.0)
    assert m["fwdX"] == pytest.approx(1.0) and m["x"] == 12.5


def test_event_flashback_details():
    raw = struct.pack("<If", 4321, 12.5) + b"\x00" * 4
    pkt = P.Decoder().decode(P.encode(2026, 3, {}, {"eventStringCode": b"FLBK", "eventDetails": raw}))
    code = pkt.data["eventStringCode"].decode()
    det = P.decode_event_details(code, pkt.data["eventDetails"], 2026)
    assert code == "FLBK" and det == {"flashbackFrameIdentifier": 4321, "flashbackSessionTime": 12.5}


def test_rawlog_round_trip_and_truncation(tmp_path):
    p = tmp_path / "packets.f1log"
    payloads = [P.encode(2026, 2, {"frameIdentifier": i}, {}) for i in range(5)]
    with LogWriter(p) as w:
        for i, b in enumerate(payloads):
            w.write(1000.0 + i, b)
    recs = list(read_log(p))
    assert [r.payload for r in recs] == payloads and recs[3].t == 1003.0
    with open(p, "r+b") as f:  # simulate a crash in the middle of the last record
        f.truncate(p.stat().st_size - 10)
    assert len(list(read_log(p))) == 4
