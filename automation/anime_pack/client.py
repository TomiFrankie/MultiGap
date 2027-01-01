"""One Roblox window: see it, read its text, press keys and click.

Standard library only. Text is read by the recognizer that ships with Windows,
through a small PowerShell helper (ocr.ps1) that stays open between reads.
Input goes only to the window this object owns, and only while it is in front:
if the person clicks another window, every call raises `Interrupted`.
"""
import contextlib
import ctypes
import json
import os
import struct
import subprocess
import tempfile
import threading
import time
import zlib
from ctypes import wintypes as w
from pathlib import Path

user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
try:
    ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)
except OSError:
    pass

HANDLES = {
    user32: ["GetForegroundWindow", "GetDC", "GetAncestor", "WindowFromPoint"],
    gdi32: ["CreateCompatibleDC", "CreateCompatibleBitmap", "SelectObject"],
}
for library, names in HANDLES.items():
    for name in names:
        getattr(library, name).restype = ctypes.c_void_p
user32.GetAncestor.argtypes = [ctypes.c_void_p, w.UINT]
user32.WindowFromPoint.argtypes = [w.POINT]
user32.ReleaseDC.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
user32.PrintWindow.argtypes = [ctypes.c_void_p, ctypes.c_void_p, w.UINT]
gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
gdi32.CreateCompatibleBitmap.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
gdi32.BitBlt.argtypes = [ctypes.c_void_p] + [ctypes.c_int] * 4 + [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, w.DWORD]
gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
gdi32.GetDIBits.argtypes = [ctypes.c_void_p, ctypes.c_void_p, w.UINT, w.UINT, ctypes.c_void_p, ctypes.c_void_p, w.UINT]

KEYS = {"escape": 0x01, "1": 0x02, "2": 0x03, "3": 0x04, "w": 0x11, "e": 0x12, "r": 0x13, "i": 0x17, "o": 0x18,
        "enter": 0x1C, "a": 0x1E, "s": 0x1F, "d": 0x20, "f": 0x21, "l": 0x26, "shift": 0x2A, "space": 0x39,
        "left": 0x14B, "right": 0x14D}


class Interrupted(Exception):
    """The person took over the PC, or the window closed."""


STOP = threading.Event()  # set by whoever started the script; the next look or input ends it


def _check_stop():
    if STOP.is_set():
        raise Interrupted("asked to stop")


class _Mouse(ctypes.Structure):
    _fields_ = [("dx", w.LONG), ("dy", w.LONG), ("data", w.DWORD), ("flags", w.DWORD), ("time", w.DWORD), ("extra", ctypes.c_size_t)]


class _Key(ctypes.Structure):
    _fields_ = [("vk", w.WORD), ("scan", w.WORD), ("flags", w.DWORD), ("time", w.DWORD), ("extra", ctypes.c_size_t)]


class _Event(ctypes.Union):
    _fields_ = [("mouse", _Mouse), ("key", _Key)]


class _Input(ctypes.Structure):
    _fields_ = [("type", w.DWORD), ("event", _Event)]


def _send(event):
    user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(_Input))


def _key(name, up):
    code = KEYS[name]
    event = _Input(type=1)
    event.event.key = _Key(0, code & 0xFF, 8 | (1 if code > 0xFF else 0) | (2 if up else 0), 0, 0)
    _send(event)


def _mouse(flags, dx=0, dy=0, data=0):
    event = _Input(type=0)
    event.event.mouse = _Mouse(dx, dy, data & 0xFFFFFFFF, flags, 0, 0)
    _send(event)


def _started(hwnd):
    """When the window's program was started; 0 if Windows does not say."""
    pid = w.DWORD()
    user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid))
    kernel = ctypes.WinDLL("kernel32")
    kernel.OpenProcess.restype = ctypes.c_void_p
    process = ctypes.c_void_p(kernel.OpenProcess(0x1000, False, pid))
    times = [ctypes.c_ulonglong() for _ in range(4)]
    known = process and kernel.GetProcessTimes(process, *[ctypes.byref(t) for t in times])
    if process:
        kernel.CloseHandle(process)
    return times[0].value if known else 0


def roblox_windows():
    """{account name: window} of the open clients (MultiGap titles them "<name> — Roblox").

    A join can leave an account's old window behind on the home screen: the newest one counts.
    """
    found = {}

    @ctypes.WINFUNCTYPE(w.BOOL, ctypes.c_void_p, ctypes.c_void_p)
    def each(hwnd, _):
        hwnd = ctypes.c_void_p(hwnd)
        title = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, title, 256)
        if title.value.endswith(" — Roblox") and user32.IsWindowVisible(hwnd):
            name = title.value[: -len(" — Roblox")]
            if name not in found or _started(hwnd.value) > _started(found[name]):
                found[name] = hwnd.value
        return True

    user32.EnumWindows(each, None)
    return found


def monitors():
    """(left, top, right, bottom) of each monitor without its taskbar, from left to right."""
    found = []

    class Info(ctypes.Structure):
        _fields_ = [("size", w.DWORD), ("whole", w.RECT), ("work", w.RECT), ("flags", w.DWORD)]

    @ctypes.WINFUNCTYPE(w.BOOL, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)
    def each(monitor, _dc, _rect, _data):
        info = Info(size=ctypes.sizeof(Info))
        if user32.GetMonitorInfoW(ctypes.c_void_p(monitor), ctypes.byref(info)):
            found.append((info.work.left, info.work.top, info.work.right, info.work.bottom))
        return True

    user32.EnumDisplayMonitors(None, None, each, None)
    return sorted(found)


def grid(area, count, width=336, height=279, gap=20):
    """Top-left corners for `count` windows, row by row, inside `area`."""
    left, top, right, _ = area
    columns = max(1, (right - left - gap) // (width + gap))
    return [(left + gap + i % columns * (width + gap), top + gap + i // columns * (height + gap)) for i in range(count)]


def arrange_windows(monitor=1, width=336, height=279):
    """Puts every open account in a grid of small windows, like MultiGap's button.

    Needs no other window: the focus and the mouse stay where they are.
    Returns how many windows ended up in place.
    """
    windows = [ctypes.c_void_p(hwnd) for _, hwnd in sorted(roblox_windows().items())]
    areas = monitors()
    places = grid(areas[min(monitor, len(areas)) - 1], len(windows), width, height)
    for _ in range(3):
        placed = 0
        for hwnd, (x, y) in zip(windows, places):
            if user32.IsZoomed(hwnd) or user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, 4)  # restore without activating
            # On top, not activated, and without Roblox's own minimum size.
            user32.SetWindowPos(hwnd, None, x, y, width, height, 0x0410)
        time.sleep(0.4)
        for hwnd, place in zip(windows, places):
            now = w.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(now))
            placed += (now.left, now.top, now.right - now.left, now.bottom - now.top) == place + (width, height)
        if placed == len(windows):
            break
    return placed


def minimized_windows():
    """Handles of the open accounts whose window is minimized."""
    return [hwnd for hwnd in roblox_windows().values() if user32.IsIconic(ctypes.c_void_p(hwnd))]


def minimize_windows(hwnds):
    """Minimizes the windows without bringing another one forward. Returns how many are minimized."""
    windows = [ctypes.c_void_p(hwnd) for hwnd in dict.fromkeys(hwnds)]
    for hwnd in windows:
        user32.ShowWindow(hwnd, 7)
    time.sleep(0.3)
    return sum(1 for hwnd in windows if user32.IsIconic(hwnd))


class Image:
    """BGRA pixels, top to bottom."""

    def __init__(self, width, height, data):
        self.width, self.height, self.data = width, height, data

    def pixel(self, x, y):
        at = (int(y) * self.width + int(x)) * 4
        b, g, r = self.data[at: at + 3]
        return r, g, b

    def blank(self):
        """One flat color: the window gave no picture."""
        spots = {self.pixel(self.width * x / 12, self.height * y / 12) for x in range(1, 12) for y in range(1, 12)}
        return len(spots) < 3

    def save(self, path):
        data = bytearray(self.data)
        data[0::4], data[2::4] = self.data[2::4], self.data[0::4]
        data[3::4] = b"\xff" * (self.width * self.height)
        row = self.width * 4
        raw = b"".join(b"\0" + data[y * row: (y + 1) * row] for y in range(self.height))

        def chunk(kind, body):
            return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

        header = struct.pack(">IIBBBBB", self.width, self.height, 8, 6, 0, 0, 0)
        Path(path).write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 1)) + chunk(b"IEND", b""))


class Text:
    """A piece of text on the window and its center."""

    def __init__(self, text, x, y, width, height):
        self.text, self.x, self.y, self.width, self.height = text, x + width / 2, y + height / 2, width, height
        self.plain = "".join(c for c in text.lower() if c.isalnum())

    def __repr__(self):
        return "%s @%d,%d" % (self.text, self.x, self.y)


class Reader:
    def __init__(self):
        self.process = subprocess.Popen(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(Path(__file__).with_name("ocr.ps1"))],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8", creationflags=0x08000000)

    def read(self, image, region=None, zoom=1):
        """The texts on `image`, or only in `region` (left, top, width, height), enlarged `zoom` times."""
        left, top, width, height = region or (0, 0, 0, 0)
        handle, path = tempfile.mkstemp(suffix=".png")
        os.close(handle)
        try:
            image.save(path)
            self.process.stdin.write("|".join(map(str, (path, left, top, width, height, zoom))) + "\n")
            self.process.stdin.flush()
            answer = json.loads(self.process.stdout.readline().lstrip("\ufeff"))
        finally:
            os.unlink(path)
        if isinstance(answer, dict) and "error" in answer:
            raise RuntimeError("Windows could not read the screen: " + answer["error"])
        return [Text(t, left + x / zoom, top + y / zoom, w_ / zoom, h / zoom) for t, x, y, w_, h in answer["lines"]]

    def close(self):
        self.process.stdin.close()


class Client:
    last = None  # (client, its latest picture), to show what went wrong

    def __init__(self, name, hwnd, reader):
        self.name, self.hwnd, self.reader = name, ctypes.c_void_p(hwnd), reader
        self.names = [name]  # what the game may call it: also the display name

    # ── window ──────────────────────────────────────────────────────────────
    def size(self):
        rect = w.RECT()
        user32.GetClientRect(self.hwnd, ctypes.byref(rect))
        return rect.right, rect.bottom

    def is_front(self):
        return user32.GetForegroundWindow() == self.hwnd.value

    def check(self):
        _check_stop()
        if not user32.IsWindow(self.hwnd):
            raise Interrupted("%s closed" % self.name)
        if not self.is_front():
            title = ctypes.create_unicode_buffer(200)
            user32.GetWindowTextW(ctypes.c_void_p(user32.GetForegroundWindow()), title, 200)
            raise Interrupted('"%s" came in front of %s' % (title.value, self.name))

    def front(self, maximize=True):
        """Brings the window forward, maximized (not full screen)."""
        for _ in range(6):
            _check_stop()
            # A key no keyboard has: Windows lets the last program that sent input change the front window.
            event = _Input(type=1)
            event.event.key = _Key(0x87, 0, 2, 0, 0)
            _send(event)
            if maximize and not user32.IsZoomed(self.hwnd):
                user32.ShowWindow(self.hwnd, 3)
            elif user32.IsIconic(self.hwnd):
                user32.ShowWindow(self.hwnd, 9)
            user32.SetForegroundWindow(self.hwnd)
            time.sleep(0.3)
            if self.is_front():
                return
        raise Interrupted("Windows did not bring %s to the front" % self.name)

    # ── seeing ──────────────────────────────────────────────────────────────
    def shot(self):
        """A picture of the window.

        In front it is copied from the screen. Asking the window to draw itself
        makes it flash white on some PCs and can answer with an empty picture.
        """
        _check_stop()
        image = self._copy(self.is_front())
        for _ in range(3):
            if not image.blank():
                break
            time.sleep(0.2)
            image = self._copy(self.is_front())
        Client.last = (self, image)
        return image

    def _copy(self, from_screen):
        width, height = self.size()
        corner = w.POINT(0, 0)
        user32.ClientToScreen(self.hwnd, ctypes.byref(corner))
        screen = user32.GetDC(None)
        memory = gdi32.CreateCompatibleDC(screen)
        bitmap = gdi32.CreateCompatibleBitmap(screen, width, height)
        old = gdi32.SelectObject(memory, bitmap)
        try:
            if not from_screen or not gdi32.BitBlt(memory, 0, 0, width, height, screen, corner.x, corner.y, 0x00CC0020):
                user32.PrintWindow(self.hwnd, memory, 3)
            gdi32.SelectObject(memory, old)
            header = ctypes.create_string_buffer(struct.pack("<IiiHHIIiiII", 40, width, -height, 1, 32, 0, 0, 0, 0, 0, 0), 64)
            data = ctypes.create_string_buffer(width * height * 4)
            gdi32.GetDIBits(memory, bitmap, 0, height, data, header, 0)
            return Image(width, height, data.raw)
        finally:
            gdi32.DeleteObject(bitmap)
            gdi32.DeleteDC(memory)
            user32.ReleaseDC(None, screen)

    def texts(self, image=None, region=None, zoom=1):
        return self.reader.read(image or self.shot(), region, zoom)

    # ── acting ──────────────────────────────────────────────────────────────
    def hold(self, keys, seconds):
        """Holds the keys together, letting go early if the window loses the front."""
        keys = [keys] if isinstance(keys, str) else keys
        self.check()
        end = time.monotonic() + seconds
        try:
            for key in keys:
                _key(key, False)
            while time.monotonic() < end:
                time.sleep(min(0.03, max(0.0, end - time.monotonic())))
                self.check()
        finally:
            for key in reversed(keys):
                _key(key, True)

    @contextlib.contextmanager
    def holding(self, key):
        """Keeps a key down for the whole `with` block, whatever happens in it."""
        self.check()
        _key(key, False)
        try:
            yield
        finally:
            _key(key, True)

    def press(self, key):
        self.hold(key, 0.12)  # longer than one picture of a game that runs at 10 FPS

    def click(self, x, y):
        self.check()
        point = w.POINT(int(x), int(y))
        user32.ClientToScreen(self.hwnd, ctypes.byref(point))
        if user32.GetAncestor(user32.WindowFromPoint(point), 2) != self.hwnd.value:
            raise Interrupted("another window covers %s" % self.name)
        user32.SetCursorPos(point.x - 3, point.y)
        time.sleep(0.05)
        for _ in range(3):
            _mouse(1, 1, 0)
            time.sleep(0.03)
        user32.SetCursorPos(point.x, point.y)
        time.sleep(0.1)
        self.check()
        _mouse(2)
        time.sleep(0.12)
        _mouse(4)

    def glide_click(self, x, y):
        """A click for buttons that miss a plain one: the cursor travels onto the button, as a hand would move it.

        The game notices the cursor only when it moves. Coming from outside each
        time makes the button see it arrive, also when it was already on top.
        """
        self.check()
        point = w.POINT(int(x), int(y))
        user32.ClientToScreen(self.hwnd, ctypes.byref(point))
        if user32.GetAncestor(user32.WindowFromPoint(point), 2) != self.hwnd.value:
            raise Interrupted("another window covers %s" % self.name)
        for away in range(150, -1, -15):
            self.check()
            user32.SetCursorPos(point.x - away, point.y - away // 2)
            # SetCursorPos alone is not always seen by the game; a real movement is.
            _mouse(1, 1, 0)
            time.sleep(0.02)
            _mouse(1, -1, 0)
            time.sleep(0.02)
        time.sleep(0.15)
        self.check()
        _mouse(2)
        time.sleep(0.12)
        _mouse(4)

    def scroll(self, x, y, notches):
        """Turns the mouse wheel over (x, y); negative = down."""
        self.check()
        point = w.POINT(int(x), int(y))
        user32.ClientToScreen(self.hwnd, ctypes.byref(point))
        user32.SetCursorPos(point.x - 3, point.y)
        time.sleep(0.05)
        _mouse(1, 3, 0)
        for _ in range(abs(notches)):
            self.check()
            _mouse(0x0800, data=120 if notches > 0 else -120)
            time.sleep(0.05)

    def drag_camera(self, dx, dy=0):
        """Turns the camera: right button held while the mouse moves."""
        self.check()
        width, height = self.size()
        point = w.POINT(width // 2, height // 2)
        user32.ClientToScreen(self.hwnd, ctypes.byref(point))
        user32.SetCursorPos(point.x, point.y)
        time.sleep(0.05)
        _mouse(8)
        try:
            time.sleep(0.05)
            steps = max(1, int(max(abs(dx), abs(dy)) // 10))
            for i in range(steps):
                _mouse(1, dx * (i + 1) // steps - dx * i // steps, dy * (i + 1) // steps - dy * i // steps)
                time.sleep(0.008)
        finally:
            _mouse(16)
