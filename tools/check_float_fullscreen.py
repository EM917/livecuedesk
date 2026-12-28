#!/usr/bin/env python3
"""手动的真机检查（只在 macOS）：别的程序全屏时，浮窗还在不在屏幕上。不进自动测试。

    python3 -B tools/check_float_fullscreen.py        # 在仓库根目录，用装了 pywebview 的那个 python

会占用屏幕十几秒：开一个最小的 pywebview 程序（主窗口 + 走 FloatWindowHost 建的浮窗，装的是
app/float_window.py 里真的那个钩子），再开一扇假装「别的程序在全屏」的黑窗口进系统全屏，数这时浮窗
在不在屏幕上。页面是本机临时端口上的两张静态页；不读也不写 settings.json，不出声。

点击这一条自动验不了，要人在真机上点。

打印「在」或「不在」，以及浮窗里的网页「第一下点击」收不收。退出码：0 全对；1 有一项不对；2 这次没测成（直播闸不空、浮窗没开出来、
全屏窗口没出现、浮窗和全屏窗口不在同一块屏上、脚本自己出错）。
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))           # python -I 下仓库根不在 sys.path 里

from app.stdio import harden_stdio     # noqa: E402

harden_stdio()

AVOID_PORTS = (range(8765, 8775), range(8790, 8800), range(9333, 9339))
FULLSCREEN_HOLD = 7.0
APP_LIFETIME = 45.0


class Pages(BaseHTTPRequestHandler):
    def do_GET(self):
        name = "float" if self.path.split("?")[0] == "/float" else "main"
        body = ("<!doctype html><meta charset=utf-8><body style='background:#101218;color:#fff;"
                "font:24px sans-serif'>{}</body>".format(name)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def serve():
    while True:
        server = ThreadingHTTPServer(("127.0.0.1", 0), Pages)
        if not any(server.server_port in ports for ports in AVOID_PORTS):
            break
        server.server_close()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def run_app(base_url, out):
    """子进程：最小的 pywebview 程序。浮窗显示出来后把它的窗口号写进 out。"""
    threading.Timer(APP_LIFETIME, lambda: os._exit(0)).start()
    import AppKit
    import webview

    from app import float_window as fw

    installed = fw.install_mac_float_panel()
    host = fw.FloatWindowHost(fw.keep_website_data(webview), base_url,
                              screens=fw.screens_from_webview(webview),
                              load=lambda: {}, save=lambda key, value: None)

    def worker():
        time.sleep(1.0)
        host.request_open()
        deadline = time.time() + 15
        while not host.is_open() and time.time() < deadline:
            time.sleep(0.2)
        if not host.is_open():
            return
        time.sleep(0.5)
        native = host._window.native
        state = {"installed": installed, "number": int(native.windowNumber()),
                 "class": str(native.className()), "panel": bool(native.isKindOfClass_(AppKit.NSPanel))}
        state.update(first_click(host._window, main_window, native))
        with open(out + ".tmp", "w") as fh:
            json.dump(state, fh)
        os.replace(out + ".tmp", out)

    def first_click(float_window, main, native):
        """在主线程上直接问：浮窗里的网页控件「第一下点击收不收」（应答收）；主窗口的不该被这条规则管到。
        问浮窗的那一下走的是程序里真的那个方法；主窗口只走判断那一步，不去惊动 WebKit 自己的答法。"""
        from PyObjCTools import AppHelper
        from webview.platforms import cocoa
        got, done = {}, threading.Event()

        def ask():
            try:
                views = cocoa.BrowserView.instances
                panel = fw.mac_float_panel_class()
                event = AppKit.NSEvent.mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure_(
                    1, AppKit.NSMakePoint(20, 20), 0, 0, native.windowNumber(), None, 0, 1, 1.0)
                got["first_click_marked"] = bool(getattr(cocoa.BrowserView.WebKitHost, fw._FIRST_CLICK_MARK, False))
                got["first_click_float"] = bool(views[float_window.uid].webview.acceptsFirstMouse_(event))
                got["first_click_main_untouched"] = fw.mac_first_click_answer(
                    views[main.uid].webview, panel, lambda: "asked-super") == "asked-super"
            except Exception as exc:
                got["first_click_error"] = repr(exc)
            done.set()

        AppHelper.callAfter(ask)
        done.wait(5)
        return got

    main_window = webview.create_window("float-check", base_url, width=700, height=420)
    webview.start(worker)


def run_fullscreen_host():
    """子进程：一扇黑窗口进系统全屏，停几秒再退出全屏、退出。"""
    threading.Timer(FULLSCREEN_HOLD + 12, lambda: os._exit(0)).start()
    import AppKit
    from PyObjCTools import AppHelper

    app = AppKit.NSApplication.sharedApplication()
    app.setActivationPolicy_(0)
    win = AppKit.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(
        AppKit.NSMakeRect(200, 200, 700, 420), 1 | 2 | 4 | 8, 2, False)
    win.setTitle_("fullscreen-check")
    win.setReleasedWhenClosed_(False)
    win.setBackgroundColor_(AppKit.NSColor.blackColor())
    win.setCollectionBehavior_(1 << 7)      # 可以自己进全屏
    win.makeKeyAndOrderFront_(None)
    app.activateIgnoringOtherApps_(True)
    AppHelper.callLater(0.8, lambda: win.toggleFullScreen_(None))
    AppHelper.callLater(0.8 + FULLSCREEN_HOLD, lambda: win.toggleFullScreen_(None))
    AppHelper.callLater(0.8 + FULLSCREEN_HOLD + 2.5, lambda: os._exit(0))
    AppHelper.runEventLoop()


def onscreen():
    import Quartz
    return Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly,
                                             Quartz.kCGNullWindowID) or []


def screen_of(bounds, frames):
    """CGWindowList 给的窗口位置在第几块屏上（按窗口中心）；frames 是各块 NSScreen 的 frame。认不出是 None。
    CGWindowList 的 y 从主屏上沿往下数，NSScreen 的从主屏下沿往上数。只有一块屏时就是它。"""
    if len(frames) == 1:
        return 0
    x = bounds["X"] + bounds["Width"] / 2
    y = frames[0].size.height - (bounds["Y"] + bounds["Height"] / 2)
    for index, f in enumerate(frames):
        if f.origin.x <= x < f.origin.x + f.size.width and f.origin.y <= y < f.origin.y + f.size.height:
            return index
    return None


def check(folder):
    import AppKit

    out = os.path.join(folder, "float.json")
    frames = [s.frame() for s in AppKit.NSScreen.screens()]
    screen = frames[0].size
    server = serve()
    base_url = "http://127.0.0.1:{}".format(server.server_port)
    me = [sys.executable, "-B", os.path.abspath(__file__)]
    children = []
    try:
        app = subprocess.Popen(me + ["--app", base_url, out], stdout=subprocess.DEVNULL)
        children.append(app)
        deadline = time.time() + 25
        while not os.path.exists(out) and app.poll() is None and time.time() < deadline:
            time.sleep(0.3)
        if not os.path.exists(out):
            print("没测成：浮窗没开出来")
            return 2
        with open(out) as fh:
            state = json.load(fh)
        print("钩子装上 {installed}，浮窗的窗口类 {class}，是面板 {panel}".format(**state))
        first_ok = (state.get("first_click_float") is True and state.get("first_click_main_untouched") is True
                    and state.get("first_click_marked") is True)
        print("第一下点击：浮窗里的网页答「{}」，主窗口{}，方法{}{}".format(
            "收" if state.get("first_click_float") else "不收",
            "不受影响" if state.get("first_click_main_untouched") else "也被管到了",
            "加上了" if state.get("first_click_marked") else "没加上",
            "（出错：{}）".format(state["first_click_error"]) if state.get("first_click_error") else ""))

        def float_bounds():
            return next((w["kCGWindowBounds"] for w in onscreen()
                         if w.get("kCGWindowNumber") == state["number"]), None)

        time.sleep(1.5)
        before = float_bounds()
        if before is None:
            print("没测成：全屏之前浮窗就不在屏幕上")
            return 2
        host = subprocess.Popen(me + ["--fullscreen-host"], stdout=subprocess.DEVNULL)
        children.append(host)

        def full_bounds():
            # 带刘海的屏幕上全屏窗口比屏幕矮一条，高度留 80 的余量
            return next((w["kCGWindowBounds"] for w in onscreen()
                         if w.get("kCGWindowOwnerPID") == host.pid
                         and w["kCGWindowBounds"]["Width"] >= screen.width
                         and w["kCGWindowBounds"]["Height"] >= screen.height - 80), None)

        deadline = time.time() + 8
        while full_bounds() is None and time.time() < deadline:
            time.sleep(0.2)
        time.sleep(2.5)
        full = full_bounds()
        if full is None:
            print("没测成：全屏窗口没出现")
            return 2
        float_screen = screen_of(before, frames)
        if float_screen is None or float_screen != screen_of(full, frames):
            print("没测成：浮窗和全屏窗口不在同一块屏上")
            return 2
        visible = float_bounds() is not None
        print("全屏时浮窗：{}".format("在" if visible else "不在"))
        try:
            host.wait(timeout=20)
        except subprocess.TimeoutExpired:
            pass
        return 0 if visible and first_ok else 1
    finally:
        for child in children:       # 只停自己起的这两个
            if child.poll() is None:
                child.terminate()
        server.shutdown()
        server.server_close()


def main(argv):
    if sys.platform != "darwin":
        print("没测成：只在 macOS 上做这个检查")
        return 2
    if argv[:1] == ["--app"]:
        run_app(argv[1], argv[2])
        return 0
    if argv[:1] == ["--fullscreen-host"]:
        run_fullscreen_host()
        return 0
    gate = subprocess.run([sys.executable, "-I", "-B", str(ROOT / "tools" / "livecheck.py")],
                          capture_output=True, text=True)
    if gate.stdout.strip() != "idle":
        print("没测成：直播闸不空")
        return 2
    with tempfile.TemporaryDirectory() as folder:
        return check(folder)


def run(argv):
    """意外的异常是「没测成」（2），不能和「有一项不对」（1）混在一起。"""
    try:
        return main(argv)
    except Exception as exc:
        print("没测成：{!r}".format(exc))
        return 2


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
