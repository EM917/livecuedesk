"""主窗口一打开有多大（设计 R1 第 6 条：默认 1200×800，不超过屏幕可用的范围）。

今天 main.py 里两处建窗都写死 width=1000, height=760；现在收成 main_window_size()：拿得到屏幕可用的大小（去掉菜单栏、
程序坞的那一块）就取 1200×800 和它的较小者，拿不到退回今天的 1000×760。最小尺寸 420×480 不变（MIN_SIZE），
可用范围比最小尺寸还小时照最小尺寸开（窗口管理器自己会摆）。
"""
import sys

DEFAULT_SIZE = (1200, 800)
FALLBACK_SIZE = (1000, 760)
MIN_SIZE = (420, 480)


def main_window_size(available):
    """available 是屏幕可用的 (宽, 高)（点），拿不到是 None。返回 (宽, 高)。"""
    try:
        aw, ah = (int(v) for v in available)
    except (TypeError, ValueError):
        return FALLBACK_SIZE
    if aw <= 0 or ah <= 0:
        return FALLBACK_SIZE
    return (max(MIN_SIZE[0], min(DEFAULT_SIZE[0], aw)), max(MIN_SIZE[1], min(DEFAULT_SIZE[1], ah)))


def available_screen_size(webview=None, platform=None):
    """主屏幕可用的 (宽, 高)，拿不到返回 None（任何异常都当拿不到）。macOS 读 NSScreen.mainScreen().visibleFrame()
    （去掉菜单栏和程序坞）；别的平台（或 macOS 上读不到）退到 pywebview 的 webview.screens 第一块的整屏大小"""
    platform = platform or sys.platform
    if platform == "darwin":
        try:
            from AppKit import NSScreen
            frame = NSScreen.mainScreen().visibleFrame()
            return (int(frame.size.width), int(frame.size.height))
        except Exception:
            pass
    try:
        screens = list(webview.screens) if webview is not None else []
        if screens:
            return (int(screens[0].width), int(screens[0].height))
    except Exception:
        pass
    return None
