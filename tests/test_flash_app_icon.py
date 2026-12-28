"""闪购程序（Flash Sale Helper.app）的图标：打包时要带上图标，Info.plist 要指给它。

只在 macOS 上跑。打包只写到 pytest 的临时目录（FSA_BUILD_DIR），不碰「应用程序」，也不打开打出来的程序。
"""

import os
import plistlib
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
BUILD_SCRIPT = ROOT / "tools" / "flash" / "build-app.sh"
ICON_SRC = ROOT / "tools" / "flash" / "FlashSaleHelper.icns"
PAGE_SCRIPT = ROOT / "flash" / "tiktok-flash-sale-autoroll.user.js"

pytestmark = pytest.mark.skipif(sys.platform != "darwin", reason="打包脚本只在 macOS 上跑")


def _page_version() -> str:
    text = PAGE_SCRIPT.read_text(encoding="utf-8")
    m = re.search(r"const VERSION = '([^']*)'", text)
    assert m, "页面脚本里找不到 const VERSION"
    return m.group(1)


@pytest.fixture
def built_app(tmp_path):
    out = tmp_path / "out"
    env = dict(os.environ)
    env["FSA_BUILD_DIR"] = str(out)
    subprocess.run(["bash", str(BUILD_SCRIPT)], env=env, check=True, capture_output=True)
    app = out / "Flash Sale Helper.app"
    assert app.is_dir(), "打包后没有 Flash Sale Helper.app"
    return app


def test_app_bundle_carries_icon_file(built_app):
    icon_in_app = built_app / "Contents" / "Resources" / "FlashSaleHelper.icns"
    assert icon_in_app.is_file(), "包里缺 FlashSaleHelper.icns"
    assert icon_in_app.read_bytes() == ICON_SRC.read_bytes(), "包里的图标和 tools/flash/FlashSaleHelper.icns 不一样"


def test_info_plist_points_at_icon_and_version(built_app):
    with open(built_app / "Contents" / "Info.plist", "rb") as fh:
        info = plistlib.load(fh)
    assert info.get("CFBundleIconFile") == "FlashSaleHelper"
    assert info.get("CFBundleShortVersionString") == _page_version()
