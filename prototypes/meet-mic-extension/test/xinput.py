"""Real X11 input for a headed browser under Xvfb: `click X Y` | `key NAME...` (XTEST, no packages)."""
import ctypes, sys, time

x11 = ctypes.CDLL("libX11.so.6")
xtst = ctypes.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XStringToKeysym.restype = ctypes.c_ulong
display = ctypes.c_void_p(x11.XOpenDisplay(None))
command, *rest = sys.argv[1:]
if command == "click":
    xtst.XTestFakeMotionEvent(display, -1, int(rest[0]), int(rest[1]), 0)
    x11.XFlush(display)
    time.sleep(0.3)
    for down in (1, 0):
        xtst.XTestFakeButtonEvent(display, 1, down, 0)
        x11.XFlush(display)
        time.sleep(0.05)
else:
    codes = [
        x11.XKeysymToKeycode(display, ctypes.c_ulong(x11.XStringToKeysym(k.encode()))) for k in rest
    ]
    for code, down in [(c, 1) for c in codes] + [(c, 0) for c in reversed(codes)]:
        xtst.XTestFakeKeyEvent(display, code, down, 0)
        x11.XFlush(display)
        time.sleep(0.05)
time.sleep(0.1)
