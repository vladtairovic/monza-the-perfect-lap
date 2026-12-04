"""Capture F1 26 UDP telemetry to a reproducible raw log, with a live decoded view.

Usage (from the project root)::

    python -m science.telemetry.udp_listener --port 20777 \
        --out science/telemetry/sessions/2026-12-01_default_val1 --setup default

Writes ``<out>/packets.f1log`` (every datagram + receive time, see rawlog.py) and
``<out>/session.json`` (metadata). Stop with Ctrl+C; the files are closed cleanly.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import logging
import socket
import sys
import threading
import time
from pathlib import Path

from . import packets as P
from .rawlog import LOG_NAME, META_NAME, LogWriter

log = logging.getLogger("telemetry.listener")
SCHEMA = 1


class LiveView:
    """Keeps the latest decoded state of the player's car for the console line."""

    def __init__(self) -> None:
        self.decoder = P.Decoder()
        self.state: dict = {}
        self.formats: dict[int, int] = {}
        self.versions: set[tuple[int, int, int]] = set()
        self.session_uids: set[str] = set()

    def feed(self, payload: bytes) -> None:
        pkt = self.decoder.decode_car(payload)
        if pkt is None:
            return
        h = pkt.header
        self.formats[pkt.packet_format] = self.formats.get(pkt.packet_format, 0) + 1
        self.versions.add((h["gameYear"], h["gameMajorVersion"], h["gameMinorVersion"]))
        self.session_uids.add(str(h["sessionUID"]))
        s = self.state
        s["format"] = pkt.packet_format
        if pkt.packet_id == 2:
            c = pkt.data["car"]
            s.update(lap=c["currentLapNum"], dist=c["lapDistance"], inv=c["currentLapInvalid"],
                     last=c["lastLapTimeInMS"], cur=c["currentLapTimeInMS"])
        elif pkt.packet_id == 6:
            c = pkt.data["car"]
            s.update(kmh=c["speed"], gear=c["gear"], thr=c["throttle"], brk=c["brake"])
        elif pkt.packet_id == 7:
            s.update(ers=pkt.data["car"]["ersStoreEnergy"])
        elif pkt.packet_id == 1:
            s.update(track=pkt.data["trackId"], mode=pkt.data["gameMode"])
        elif pkt.packet_id == 0:
            c = pkt.data["car"]
            s.update(x=c["worldPositionX"], z=c["worldPositionZ"])

    def line(self, n_packets: int) -> str:
        s = self.state
        if "format" not in s:
            return f"pkts={n_packets}  (no decodable packet yet; check UDP Format = 2026)"
        last = s.get("last") or 0
        last_txt = f"{last // 60000}:{(last % 60000) / 1000:06.3f}" if last else "-"
        rej = self.decoder.stats
        rejected = rej.too_short + sum(rej.unknown_format.values()) + sum(rej.size_mismatch.values())
        track = P.TRACK_IDS.get(s.get("track"), s.get("track"))
        return (
            f"fmt={s['format']} pkts={n_packets} rej={rejected} track={track} "
            f"lap={s.get('lap', '-')} s={s.get('dist', 0):7.1f}m v={s.get('kmh', 0):3d}km/h "
            f"G{s.get('gear', 0)} thr={s.get('thr', 0):.2f} brk={s.get('brk', 0):.2f} "
            f"ERS={s.get('ers', 0) / 1e6:.2f}MJ inv={s.get('inv', '-')} last={last_txt}"
        )


class Recorder:
    def __init__(self, out_dir: Path, setup: str, purpose: str, *, driver: str | None = None,
                 notes: str | None = None, host: str = "0.0.0.0", port: int = 20777,
                 overwrite: bool = False, live: bool = True):
        self.out_dir = Path(out_dir)
        self.log_path = self.out_dir / LOG_NAME
        self.meta_path = self.out_dir / META_NAME
        if self.log_path.exists() and not overwrite:
            raise FileExistsError(
                f"{self.log_path} already exists; refusing to overwrite a recorded session "
                "(use a new --out directory, or --overwrite if you really mean it)"
            )
        self.setup, self.purpose = setup, purpose
        self.driver, self.notes = driver, notes
        self.host, self.port = host, port
        self.live = LiveView() if live else None
        self.sock: socket.socket | None = None
        self.writer: LogWriter | None = None
        self.started = None
        self.n = 0

    def bind(self) -> int:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 * 1024 * 1024)
        except OSError:  # pragma: no cover
            pass
        s.bind((self.host, self.port))
        s.settimeout(0.25)  # lets Ctrl+C / stop events be honoured on Windows
        self.sock = s
        self.port = s.getsockname()[1]
        return self.port

    def _meta(self, state: str) -> dict:
        lv = self.live
        return {
            "schema": SCHEMA,
            "name": self.out_dir.name,
            "state": state,
            "setup": self.setup,
            "purpose": self.purpose,
            "driver": self.driver,
            "notes": self.notes,
            "startedAt": self.started,
            "updatedAt": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            "listen": {"host": self.host, "port": self.port},
            "packets": self.n,
            "bytes": self.writer.bytes if self.writer else 0,
            "rawLog": LOG_NAME,
            "formatsSeen": {str(k): v for k, v in (lv.formats.items() if lv else [])},
            "gameVersions": sorted(f"{y}:{a}.{b:02d}" for y, a, b in (lv.versions if lv else [])),
            "sessionUIDs": sorted(lv.session_uids) if lv else [],
            "liveDecodeStats": lv.decoder.stats.as_dict() if lv else None,
            "implementedFormats": list(P.IMPLEMENTED_FORMATS),
        }

    def _write_meta(self, state: str) -> None:
        self.out_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.meta_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._meta(state), indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.meta_path)

    def run(self, stop: threading.Event | None = None, duration: float | None = None,
            status_every: float = 1.0, echo=print) -> int:
        if self.sock is None:
            self.bind()
        assert self.sock is not None
        self.started = _dt.datetime.now().astimezone().isoformat(timespec="seconds")
        self.writer = LogWriter(self.log_path)
        self._write_meta("recording")
        t0 = time.monotonic()
        next_status = t0 + status_every
        next_flush = t0 + 2.0
        try:
            while True:
                if stop is not None and stop.is_set():
                    break
                now = time.monotonic()
                if duration is not None and now - t0 >= duration:
                    break
                try:
                    payload, _addr = self.sock.recvfrom(65535)
                except socket.timeout:
                    payload = None
                except ConnectionResetError:  # pragma: no cover - Windows ICMP quirk
                    payload = None
                if payload is not None:
                    self.writer.write(time.time(), payload)
                    self.n += 1
                    if self.live:
                        self.live.feed(payload)
                now = time.monotonic()
                if now >= next_flush:
                    self.writer.flush()
                    self._write_meta("recording")
                    next_flush = now + 2.0
                if self.live and echo and now >= next_status:
                    echo(self.live.line(self.n))
                    next_status = now + status_every
        except KeyboardInterrupt:
            if echo:
                echo("\nCtrl+C received - closing log ...")
        finally:
            self.close()
        return self.n

    def close(self) -> None:
        if self.writer:
            self.writer.close()
        if self.sock:
            self.sock.close()
            self.sock = None
        if self.writer:
            self._write_meta("closed")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Record F1 26 UDP telemetry (raw log + live view)")
    ap.add_argument("--port", type=int, default=20777)
    ap.add_argument("--host", default="0.0.0.0", help="bind address (0.0.0.0 = all interfaces)")
    ap.add_argument("--out", required=True, type=Path,
                    help="session directory, e.g. science/telemetry/sessions/<name>")
    ap.add_argument("--setup", required=True, choices=["default", "optimized"],
                    help="which car setup is being driven in this session")
    ap.add_argument("--purpose", default="validation", choices=["validation", "calibration"],
                    help="validation laps feed experiments.json; calibration laps feed calibrate.py")
    ap.add_argument("--driver", default=None, help="driver label stored in metadata (optional)")
    ap.add_argument("--notes", default=None)
    ap.add_argument("--duration", type=float, default=None, help="stop after N seconds")
    ap.add_argument("--quiet", action="store_true")
    ap.add_argument("--overwrite", action="store_true")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    rec = Recorder(args.out, args.setup, args.purpose, driver=args.driver, notes=args.notes,
                   host=args.host, port=args.port, overwrite=args.overwrite, live=True)
    port = rec.bind()
    print(f"Listening on {args.host}:{port} -> {rec.log_path}  (Ctrl+C to stop)")
    n = rec.run(duration=args.duration, echo=None if args.quiet else print)
    print(f"Saved {n} packets to {rec.log_path}")
    if rec.live:
        print("decode stats:", json.dumps(rec.live.decoder.stats.as_dict()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
