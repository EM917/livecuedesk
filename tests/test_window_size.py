"""主窗口一打开的大小（app/window_size.py，设计 R1 第 6 条）：默认 1200×800，不超过屏幕可用的范围，
拿不到屏幕大小时退回以前写死的 1000×760；最小尺寸 420×480 不变。main.py 两处建窗都用它。"""
from pathlib import Path
from types import SimpleNamespace

from app.window_size import (DEFAULT_SIZE, FALLBACK_SIZE, MIN_SIZE, available_screen_size,
                             main_window_size)

ROOT = Path(__file__).resolve().parents[1]


def test_big_screen_gets_the_default_1200_by_800():
    assert main_window_size((2560, 1415)) == (1200, 800)
    assert main_window_size((1440, 875)) == (1200, 800)
    assert DEFAULT_SIZE == (1200, 800)


def test_small_screen_is_never_exceeded():
    # 13 寸默认分辨率去掉菜单栏和程序坞：1280×~720
    assert main_window_size((1280, 719)) == (1200, 719)
    assert main_window_size((1024, 600)) == (1024, 600)
    assert main_window_size((1100, 900)) == (1100, 800)


def test_screen_smaller_than_the_minimum_opens_at_the_minimum():
    assert MIN_SIZE == (420, 480)
    assert main_window_size((400, 300)) == (420, 480)


def test_unknown_screen_falls_back_to_the_old_size():
    assert FALLBACK_SIZE == (1000, 760)
    for bad in (None, (), (0, 0), (-5, 800), ("x", 800), 1200):
        assert main_window_size(bad) == (1000, 760), bad


def test_available_size_reads_webview_screens_off_mac_and_survives_errors():
    webview = SimpleNamespace(screens=[SimpleNamespace(width=1920, height=1040)])
    assert available_screen_size(webview, platform="win32") == (1920, 1040)
    assert available_screen_size(SimpleNamespace(screens=[]), platform="win32") is None

    class Broken:
        @property
        def screens(self):
            raise RuntimeError("not ready")

    assert available_screen_size(Broken(), platform="linux") is None
    assert available_screen_size(None, platform="linux") is None


def test_main_py_no_longer_hardcodes_the_window_size():
    src = (ROOT / "main.py").read_text(encoding="utf-8")
    assert "width=1000, height=760" not in src
    assert src.count("main_window_size(available_screen_size(webview))") == 2
    assert src.count("min_size=MIN_SIZE") == 2
