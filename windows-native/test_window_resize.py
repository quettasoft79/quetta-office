"""Run in an isolated Windows session. Requires pywin32 and a disposable test profile."""
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import subprocess
import sys
import time

import win32con as con
import win32gui as gui
import win32process

sid = ctypes.c_ulong()
if not ctypes.windll.kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(sid)) or sid.value:
    raise SystemExit("Requires isolated session 0")
ctypes.windll.user32.SetProcessDPIAware()
app = Path(sys.argv[1]).resolve()
proc = subprocess.Popen([app, *sys.argv[2:]], cwd=app.parent)
frame = None
failures = []


def find_frame(hwnd, found):
    if (win32process.GetWindowThreadProcessId(hwnd)[1] == proc.pid
            and gui.GetClassName(hwnd) == "QuettaNativeOffice"):
        found.append(hwnd)


def check(label):
    for _ in range(40):
        child = gui.FindWindowEx(frame, 0, "CefBrowserWindow", None)
        if child:
            rect = gui.GetClientRect(frame)
            bounds = gui.GetWindowRect(child)
            pos = gui.ScreenToClient(frame, bounds[:2])
            size = (bounds[2] - bounds[0], bounds[3] - bounds[1])
            if pos == (0, 0) and size == rect[2:]:
                break
        time.sleep(0.025)
    else:
        failures.append(label)
    assert child
    print(label, rect[2:], pos, size, flush=True)


try:
    for _ in range(160):
        found = []
        gui.EnumWindows(find_frame, found)
        if found and gui.FindWindowEx(found[0], 0, "CefBrowserWindow", None):
            frame = found[0]
            break
        assert proc.poll() is None
        time.sleep(0.1)
    assert frame
    check("initial")
    time.sleep(6)
    for width, height in [(1744, 1566), (700, 480), (1350, 860)]:
        gui.SetWindowPos(frame, 0, 0, 0, width, height, con.SWP_NOACTIVATE | con.SWP_NOZORDER)
        check("resize")
    gui.ShowWindow(frame, con.SW_MAXIMIZE)
    check("maximize")
    gui.ShowWindow(frame, con.SW_MINIMIZE)
    gui.ShowWindow(frame, con.SW_RESTORE)
    check("restore")
    gui.ShowWindow(frame, con.SW_RESTORE)
    # Exercise the Win32 suggested rectangle without changing desktop settings.
    rect = wintypes.RECT(8, 8, 828, 608)
    dpi = 144
    gui.SendMessage(frame, 0x02E0, dpi | (dpi << 16), ctypes.addressof(rect))
    assert gui.GetWindowRect(frame) == (8, 8, 828, 608)
    check("dpi-suggested-rect")
    for i in range(25):
        gui.SetWindowPos(frame, 0, 0, 0, 900+i*12, 600+i*7, con.SWP_NOACTIVATE | con.SWP_NOZORDER)
    check("burst")
finally:
    found = []
    gui.EnumWindows(find_frame, found)
    for hwnd in found:
        gui.PostMessage(hwnd, con.WM_CLOSE, 0, 0)
    code = proc.wait(20)
    print("exit", code, flush=True)
    assert code == 0
assert not failures, failures
