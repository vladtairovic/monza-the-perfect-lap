"""Reproducible raw packet log.

File ``packets.f1log``::

    magic   8 bytes  b"F1UDPLOG"
    version uint16   1
    reserved 6 bytes (zero)
    records          repeated: float64 receive_time_unix_s, uint32 length, <length> bytes

Every UDP datagram is stored byte-for-byte with its receive timestamp, so a session can be
re-processed at any time with newer decoders. Little endian throughout.
"""
from __future__ import annotations

import hashlib
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Iterator

MAGIC = b"F1UDPLOG"
VERSION = 1
FILE_HEADER = struct.Struct("<8sH6x")
RECORD_HEADER = struct.Struct("<dI")
LOG_NAME = "packets.f1log"
META_NAME = "session.json"


@dataclass
class Record:
    t: float  # receive time, unix seconds (host clock)
    payload: bytes


class LogWriter:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._f: BinaryIO = open(self.path, "wb")
        self._f.write(FILE_HEADER.pack(MAGIC, VERSION))
        self.count = 0
        self.bytes = 0

    def write(self, t: float, payload: bytes) -> None:
        self._f.write(RECORD_HEADER.pack(t, len(payload)))
        self._f.write(payload)
        self.count += 1
        self.bytes += len(payload)

    def flush(self) -> None:
        self._f.flush()

    def close(self) -> None:
        if not self._f.closed:
            self._f.flush()
            self._f.close()

    def __enter__(self) -> "LogWriter":
        return self

    def __exit__(self, *exc) -> None:
        self.close()


def read_log(path: Path) -> Iterator[Record]:
    """Yield records; a truncated final record (e.g. power loss) is dropped with a warning."""
    with open(path, "rb") as f:
        head = f.read(FILE_HEADER.size)
        if len(head) < FILE_HEADER.size:
            raise ValueError(f"{path}: not a packet log (file too short)")
        magic, version = FILE_HEADER.unpack(head)
        if magic != MAGIC:
            raise ValueError(f"{path}: bad magic {magic!r}; not a packets.f1log file")
        if version != VERSION:
            raise ValueError(f"{path}: unsupported log version {version}")
        while True:
            rh = f.read(RECORD_HEADER.size)
            if not rh:
                return
            if len(rh) < RECORD_HEADER.size:
                import logging

                logging.getLogger("telemetry.rawlog").warning("%s: truncated record header at end", path)
                return
            t, n = RECORD_HEADER.unpack(rh)
            payload = f.read(n)
            if len(payload) < n:
                import logging

                logging.getLogger("telemetry.rawlog").warning("%s: truncated record payload at end", path)
                return
            yield Record(t, payload)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()
