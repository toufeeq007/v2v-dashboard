"""Optional serial adapter stub for Phase 4 hardware ingestion.

The module is import-safe without ``pyserial`` installed, so the Phase 1
backend and unit tests can exercise the ``$CAM`` parser before hardware is
connected. When pyserial is available, :class:`SerialBridge` reads newline
delimited ASCII frames from the configured port and forwards validated frames
to an async or sync callback.
"""

from __future__ import annotations

import asyncio
import inspect
import logging
import re
from collections.abc import Callable
from typing import Any

try:  # pyserial is optional until Phase 4 hardware is connected.
    import serial  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - exercised when pyserial is absent
    serial = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

CAM_LABELS = ("POT", "BRK", "FLT", "CLR")

# $CAM,<seq>,<label>,<dist_cm>,<conf_pct>,<fps_x10>*<xor_hex>
CAM_FRAME_PATTERN = re.compile(
    r"^\$CAM,"
    r"(?P<seq>[0-9]+),"
    r"(?P<label>POT|BRK|FLT|CLR),"
    r"(?P<dist_cm>[0-9]+(?:\.[0-9]+)?),"
    r"(?P<conf_pct>[0-9]+(?:\.[0-9]+)?),"
    r"(?P<fps_x10>[0-9]+)"
    r"\*(?P<checksum>[0-9A-Fa-f]{2})$",
    re.IGNORECASE,
)

# Friendly alias for callers that prefer "regex" naming.
CAM_FRAME_RE = CAM_FRAME_PATTERN


def xor_checksum(payload: str) -> int:
    """Return the 8-bit XOR checksum of an ASCII frame payload.

    The payload is the text between ``$`` and ``*`` (for example
    ``CAM,42,POT,38,87,45``). Standard NMEA-style XOR is used.
    """

    checksum = 0
    for byte in payload.encode("ascii", errors="strict"):
        checksum ^= byte
    return checksum & 0xFF


def _parse_number(text: str) -> int | float:
    return float(text) if "." in text else int(text)


def parse_cam_frame(
    line: str,
    *,
    require_valid_checksum: bool = True,
) -> dict[str, Any] | None:
    """Parse one ``$CAM`` line and verify its 8-bit XOR checksum.

    Returns ``None`` for malformed lines, and by default also for lines with
    an invalid checksum. Pass ``require_valid_checksum=False`` to decode a
    syntactically valid frame while still reporting ``checksum_ok=False``
    (used by the Hardware Console validator to explain bad checksums).
    """

    if not isinstance(line, str):
        return None

    raw = line.strip()
    match = CAM_FRAME_PATTERN.match(raw)
    if match is None:
        return None

    star_index = raw.rfind("*")
    payload = raw[1:star_index]
    expected = xor_checksum(payload)
    received_hex = match.group("checksum").upper()
    received = int(received_hex, 16)
    checksum_ok = received == expected

    if require_valid_checksum and not checksum_ok:
        return None

    seq = int(match.group("seq"))
    fps_x10 = int(match.group("fps_x10"))
    label = match.group("label").upper()

    return {
        "seq": seq,
        "label": label,
        "dist_cm": _parse_number(match.group("dist_cm")),
        "conf_pct": _parse_number(match.group("conf_pct")),
        "fps_x10": fps_x10,
        "fps": fps_x10 / 10.0,
        "checksum": received_hex,
        "checksum_expected": f"{expected:02X}",
        "checksum_ok": checksum_ok,
        "raw": raw,
    }


def format_cam_frame(
    seq: int,
    label: str,
    dist_cm: int | float,
    conf_pct: int | float,
    fps_x10: int,
) -> str:
    """Build a valid ``$CAM`` frame (handy for tests and simulator previews)."""

    normalized_label = str(label).upper()
    payload = f"CAM,{int(seq)},{normalized_label},{dist_cm},{conf_pct},{int(fps_x10)}"
    return f"${payload}*{xor_checksum(payload):02X}"


class SerialBridge:
    """Line-oriented serial bridge stub for Phase 4 hardware ingestion.

    ``connect()`` returns ``True`` when the port is open and ``False`` when
    pyserial is missing or the port cannot be opened; it never crashes the
    backend while hardware is absent. ``read_loop()`` forwards every valid
    parsed ``$CAM`` frame (as a dict) to ``callback``.
    """

    def __init__(
        self,
        port: str = "COM3",
        baudrate: int = 115200,
        timeout: float = 0.2,
    ) -> None:
        self.port = port
        self.baudrate = baudrate
        self.timeout = timeout
        self._serial: Any | None = None

    @property
    def is_connected(self) -> bool:
        connection = self._serial
        if connection is None:
            return False
        is_open = getattr(connection, "is_open", True)
        return bool(is_open)

    def connect(self) -> bool:
        """Open the configured serial port if possible."""

        if self.is_connected:
            return True

        if serial is None:
            logger.warning(
                "pyserial is not installed; SerialBridge(%s) is running as an "
                "unplugged stub",
                self.port,
            )
            return False

        try:
            self._serial = serial.Serial(
                port=self.port,
                baudrate=self.baudrate,
                timeout=self.timeout,
            )
        except Exception as exc:  # serial.SerialException or OS-specific error
            self._serial = None
            logger.warning(
                "Could not open serial port %s at %s baud: %s",
                self.port,
                self.baudrate,
                exc,
            )
            return False

        return True

    def disconnect(self) -> None:
        """Close the serial port if it is open; safe to call repeatedly."""

        connection = self._serial
        self._serial = None
        if connection is not None:
            try:
                connection.close()
            except Exception:
                logger.debug("Ignoring error while closing serial port", exc_info=True)

    def _readline(self) -> bytes:
        connection = self._serial
        if connection is None:
            return b""
        raw = connection.readline()
        if isinstance(raw, str):
            return raw.encode("utf-8", errors="replace")
        if isinstance(raw, (bytes, bytearray)):
            return bytes(raw)
        return b""

    async def read_loop(
        self,
        callback: Callable[[dict[str, Any]], Any],
    ) -> None:
        """Read serial lines until disconnected and forward valid frames.

        ``callback`` may be a regular function or an async coroutine function;
        it receives the dict returned by :func:`parse_cam_frame`. Blank lines,
        malformed lines, and frames with invalid XOR checksums are ignored.
        """

        if not self.is_connected:
            if not self.connect():
                return

        while self.is_connected:
            try:
                raw = await asyncio.to_thread(self._readline)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Serial read failed on %s: %s", self.port, exc)
                self.disconnect()
                break

            if not raw:
                await asyncio.sleep(0.01)
                continue

            for text_line in raw.decode("utf-8", errors="replace").splitlines():
                frame = parse_cam_frame(text_line)
                if frame is None:
                    continue

                try:
                    result = callback(frame)
                    if inspect.isawaitable(result):
                        await result
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("Serial frame callback failed")


__all__ = [
    "CAM_FRAME_PATTERN",
    "CAM_FRAME_RE",
    "CAM_LABELS",
    "SerialBridge",
    "format_cam_frame",
    "parse_cam_frame",
    "xor_checksum",
]
