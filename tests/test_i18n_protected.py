"""带保护意思的几句英文，别的测试没钉住的那几处。

涉及隐私（手机同看的链接里带着钥匙，谁拿到谁就能看）的几句，英文一字改动都可能把意思改轻。
闪购控制和批准的措辞（持续提示那四句除外，见下面）、4003110 的固定说法、手机页「没有钥匙」那几句，已经由别的测试逐字钉着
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
from app.pipeline_flash_remind import (DIALOG_INCIDENT, FAILING_INCIDENT, GONE_INCIDENT, STOPPED_INCIDENT,
                                       FlashRemindMixin)
from tools import i18n_pairs as P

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
    # 二维码没画出来（要手动输地址）、有好几个地址、地址变了：这几种开着、有链接的状态都不能漏掉钥匙那一句
    lines = _lines(**dict(_ON, qr_ok=False))
    assert lines == [i18n.render(viewer_mod.NOTE_QR_FAILED, i18n.EN), KEY_NOTE_EN], lines
    # 没读到局域网地址：页面上没有链接，只给这一句，不带钥匙那句
    assert _lines(**dict(_ON, url=None, ip=None, ips=[])) == [i18n.render(viewer_mod.NOTE_NO_IP, i18n.EN)]
    cases = [dict(_ON, ips=["192.168.1.23", "10.0.0.5"]),
             dict(_ON, ip_changed=("192.168.1.22", "192.168.1.23"))]
    for case in cases:
        lines = _lines(**case)
        assert len(lines) >= 4, (case, lines)
        assert KEY_NOTE_EN in lines, (case, lines)


def test_the_no_qr_line_reads_word_for_word_in_both_languages():
    assert i18n.render(viewer_mod.NOTE_QR_FAILED, i18n.ZH) == "二维码没出来，在手机浏览器里输入上面的地址。"
    assert i18n.render(viewer_mod.NOTE_QR_FAILED, i18n.EN) == (
        "Couldn’t create the QR code. Type the address above into the phone’s browser.")


def test_the_off_card_says_in_english_that_phones_can_only_view():
    assert i18n.render(viewer_mod.NOTE_OFF, i18n.EN) == OFF_NOTE_EN
    assert _lines(on=False) == [OFF_NOTE_EN]
    # 保护的是句尾这半句（手机只能看、不能操作）；开头的「Off. / 关闭。」和桌面页的写法不一致
    # （桌面状态字旁边已经写了「关着」），要不要改交用户定，这里不为它钉死
    assert i18n.render(viewer_mod.NOTE_OFF, i18n.EN).endswith("They can only view, not control the app.")
    assert str(viewer_mod.NOTE_OFF).endswith("只能看，不能操作本程序。")


# ---- 闪购的四条持续提示（app/pipeline_flash_remind.py 的 _flash_remind_text） -----------------
# 续开停着就是少卖，所以「不再续开 / 已暂停续开 / No automatic renewals / paused」那半句是保护的重点。
# 几点停的、怎么恢复在闪购那一格里（tests/flash.test.mjs），这四句不换行、不带钟点。
REMIND_ZH = {
    STOPPED_INCIDENT: "闪购已停止，不再自动续开",
    GONE_INCIDENT: "闪购助手已断开，不再续开",
    FAILING_INCIDENT: "闪购连续失败，已暂停续开",
    DIALOG_INCIDENT: "闪购待确认，已暂停续开",
}
REMIND_EN = {
    STOPPED_INCIDENT: "Flash Sale stopped. No automatic renewals.",
    GONE_INCIDENT: "Flash Sale Helper disconnected. No automatic renewals.",
    FAILING_INCIDENT: "Repeated failures. Automatic renewals paused.",
    DIALOG_INCIDENT: "Confirmation needed. Automatic renewals paused.",
}


def test_the_flash_reminders_say_in_both_languages_that_flash_sales_wont_renew():
    assert len(REMIND_EN) == len(REMIND_ZH) == 4                         # 防空转：四条都在表里
    for key in REMIND_EN:
        text = FlashRemindMixin._flash_remind_text(key, {"stop": {"at": None}})
        assert i18n.render(text, i18n.EN) == REMIND_EN[key], key
        assert str(text) == REMIND_ZH[key], key


# ---- 桌面上钥匙那句：web/app.js 里那一对和后端 NOTE_KEY 中英两半逐字绑在一起 ----------------------
# 桌面平时只在 #share-url 的悬停提示里看到它（英文还由 tests/app.en.test.mjs 钉着，中文原来没人钉）。

def test_the_desktop_key_hint_is_the_same_pair_as_the_backend_key_note():
    src = P.read("web/app.js")
    pairs = P.pairs_of("web/app.js", src)
    assert len(pairs) >= 100, len(pairs)                                  # 防空转：抽到了 app.js 的对
    lines = src.splitlines()
    hint = [p for p in pairs if "shareUrl.title = L(" in lines[p.line - 1]]
    assert len(hint) == 1, hint
    assert hint[0].zh == str(viewer_mod.NOTE_KEY)
    assert hint[0].ens == [viewer_mod.NOTE_KEY.en]
    assert "当密码看待" in hint[0].zh and "Treat it like a password" in hint[0].ens[0]


# ---- 两处「只能看 / View only」（手机只能看、不能操作） --------------------------------------------
# 首页手机同看卡片第二行，和手机页底栏。字样检查，挡不住存心绕的；删掉任何一处或改成 Read-only 都会红。

def test_both_view_only_labels_are_still_there():
    index = P.read("web/index.html")
    viewer = P.read("web/viewer.html")
    assert 'id="share-tile"' in index and 'class="ro-note"' in viewer      # 防空转：两个位置还在
    assert '<span class="tile-line" data-en="View only">只能看</span>' in index
    assert '<span class="ro-note" data-en="View only">只看模式 · 不能操作</span>' in viewer
