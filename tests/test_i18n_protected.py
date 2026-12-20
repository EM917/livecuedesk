"""带保护意思的几句英文，别的测试没钉住的那几处。

涉及隐私（手机同看的链接里带着钥匙，谁拿到谁就能看）的几句，英文一字改动都可能把意思改轻。
闪购控制和批准的措辞、4003110 的固定说法、手机页「没有钥匙」那几句，已经由别的测试逐字钉着
（tests/flash-control.en.test.mjs、tests/flash.en.test.mjs、tests/flash-paused-wording.test.mjs、
tests/test_rule8_en.py、tests/test_browser_login.py、tests/viewer.en.test.mjs 等），不在这里重复；
这里只放它们都没碰到的：app/viewer.py 里给「手机同看」卡片发的那段说明的英文。
中文那半由 tests/test_viewer_control.py 钉着（「当密码看待」）。

另一件要记住的事（闪购用户脚本 flash/tiktok-flash-sale-autoroll.user.js 自己画的那块面板）：
它的中文写死在脚本里，英文在脚本自己的英文表（EN_TEXT / EN_PAT）里，不走本程序的 L()，
也不在 tools/i18n_pairs.py 抽对的范围里；所以它的英文只靠 tests/flash-panel-look.test.mjs 逐条钉。
改那块面板的英文，要到那个测试里改，不要指望 tests/test_i18n_pairs.py 会拦。"""
from app import i18n
from app import viewer as viewer_mod

KEY_NOTE_EN = ("This link contains an access key. Treat it like a password. "
               "Anyone who has it can see captions and alerts.")
OFF_NOTE_EN = ("Off. When this is on, phones on the same Wi-Fi can scan to view captions and alerts. "
               "They can only view, not control the app.")

_ON = dict(on=True, port=8766, url="http://192.168.1.23:8766/#k=abc", ip="192.168.1.23",
           ips=["192.168.1.23"], viewers=1)


def _lines(**kwargs):
    return i18n.render(viewer_mod.share_note(**kwargs), i18n.EN).split("\n")


def test_the_phone_viewing_card_says_in_english_that_the_link_is_a_password():
    # 防空转：开着的说明至少有好几行，钥匙那一句不是唯一一行
    lines = _lines(**_ON)
    assert len(lines) >= 4, lines
    assert KEY_NOTE_EN in lines, lines
    assert i18n.render(viewer_mod.NOTE_KEY, i18n.EN) == KEY_NOTE_EN


def test_the_key_note_stays_on_the_card_whatever_else_the_card_says():
    # 没读到局域网地址、二维码没画出来、地址变了：这几种开着的状态都不能漏掉钥匙那一句
    cases = [dict(_ON, url=None, ip=None, ips=[]),
             dict(_ON, qr_ok=False),
             dict(_ON, ips=["192.168.1.23", "10.0.0.5"]),
             dict(_ON, ip_changed=("192.168.1.22", "192.168.1.23"))]
    for case in cases:
        lines = _lines(**case)
        assert len(lines) >= 4, (case, lines)
        assert KEY_NOTE_EN in lines, (case, lines)


def test_the_off_card_says_in_english_that_phones_can_only_view():
    assert i18n.render(viewer_mod.NOTE_OFF, i18n.EN) == OFF_NOTE_EN
    assert _lines(on=False) == [OFF_NOTE_EN]
