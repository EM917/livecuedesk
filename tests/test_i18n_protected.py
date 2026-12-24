"""带保护意思的几句英文，别的测试没钉住的那几处。

涉及隐私（手机同看的链接里带着钥匙，谁拿到谁就能看）的几句，英文一字改动都可能把意思改轻。
闪购控制和批准的措辞（持续提示那四句除外，见下面）、4003110 的固定说法、手机页「没有钥匙」那几句，已经由别的测试逐字钉着
（tests/flash-control.en.test.mjs、tests/flash.en.test.mjs、tests/flash-paused-wording.test.mjs、
tests/test_rule8_en.py、tests/test_browser_login.py、tests/viewer.en.test.mjs 等），不在这里重复；
这里只放它们都没碰到的：app/viewer.py 里给「手机同看」卡片发的那段说明的英文。
中文那半由 tests/test_viewer_control.py 钉着（「当作密码保管」）。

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
               "Anyone who has it can see captions, comments and alerts.")
OFF_NOTE_EN = "View only for phones on the same Wi-Fi"
CANNOT_CONTROL = ("手机扫码后可查看字幕、弹幕和报警，并可请求重译单条字幕。不可开始、停止或更改设置。",
                  "Phones can view captions, comments and alerts, and ask to retranslate a caption. "
                  "They can’t start, stop or change settings.")
LINK_NOTE = ("持有链接即可查看，请勿转发", "Anyone with the link can view. Don’t share it.")

_ON = dict(on=True, port=8766, url="http://192.168.1.23:8766/#k=abc", ip="192.168.1.23",
           ips=["192.168.1.23"], viewers=1)


def _lines(**kwargs):
    return i18n.render(viewer_mod.share_note(**kwargs), i18n.EN).split("\n")


def _detail(**kwargs):
    return i18n.render(viewer_mod.share_note_detail(**kwargs), i18n.EN).split("\n")


def test_the_phone_viewing_card_says_in_english_that_the_link_is_a_password():
    # 防空转：开着的说明至少有好几行，钥匙那一句不是唯一一行
    lines = _lines(**_ON)
    assert len(lines) >= 4, lines
    assert KEY_NOTE_EN in lines, lines
    assert i18n.render(viewer_mod.NOTE_KEY, i18n.EN) == KEY_NOTE_EN


def test_the_key_note_stays_on_the_card_whatever_else_the_card_says():
    # 二维码没画出来（要手动输地址）、有好几个地址、地址变了：这几种开着、有链接的状态都不能漏掉钥匙那一句
    assert _lines(**dict(_ON, qr_ok=False)) == [i18n.render(viewer_mod.NOTE_QR_FAILED, i18n.EN)]
    lines = _detail(on=True, port=8766, url=_ON["url"], qr_ok=False)
    assert lines == [i18n.render(viewer_mod.NOTE_TYPE_LINK, i18n.EN), KEY_NOTE_EN], lines
    # 没读到局域网地址：页面上没有链接，只给这一句和它的步骤，不带钥匙那句
    assert _lines(**dict(_ON, url=None, ip=None, ips=[])) == [i18n.render(viewer_mod.NOTE_NO_IP, i18n.EN)]
    lines = _detail(on=True, port=8766, url=None)
    assert lines == i18n.render(viewer_mod.NOTE_NO_IP_DETAIL, i18n.EN).split("\n"), lines
    cases = [dict(_ON, ips=["192.168.1.23", "10.0.0.5"]),
             dict(_ON, ip_changed=("192.168.1.22", "192.168.1.23"))]
    for case in cases:
        lines = _lines(**case)
        assert len(lines) >= 4, (case, lines)
        assert KEY_NOTE_EN in lines, (case, lines)


def test_the_no_qr_line_reads_word_for_word_in_both_languages():
    assert i18n.render(viewer_mod.NOTE_QR_FAILED, i18n.ZH) == "无法生成"
    assert i18n.render(viewer_mod.NOTE_QR_FAILED, i18n.EN) == "Couldn’t create"
    assert i18n.render(viewer_mod.NOTE_TYPE_LINK, i18n.ZH) == "在手机浏览器中输入面板中的链接。"
    assert i18n.render(viewer_mod.NOTE_TYPE_LINK, i18n.EN) == "Type the link shown here into the phone’s browser."


def test_the_off_card_says_in_english_that_phones_can_only_view():
    assert i18n.render(viewer_mod.NOTE_OFF, i18n.EN) == OFF_NOTE_EN
    assert _lines(on=False) == [OFF_NOTE_EN]
    # 主行保「只能看」，「不能开始、停止、改设置」在详情里写全：两处都要在
    assert str(viewer_mod.NOTE_OFF) == "手机仅可查看，需连接同一 Wi-Fi"
    index = P.read("web/index.html")
    assert '<p data-en="{}">{}</p>'.format(CANNOT_CONTROL[1], CANNOT_CONTROL[0]) in index
    assert 'data-en="{}">{}</p>'.format(OFF_NOTE_EN, viewer_mod.NOTE_OFF) in index


# ---- 闪购的四条持续提示（app/pipeline_flash_remind.py 的 _flash_remind_text） -----------------
# 先说对直播的影响：没续开就是少卖，所以「不会再自动续上 / nothing renews …」那半句是保护的重点。
# 原来只有中文子串被测试查过（tests/test_pipeline_flash_remind.py），英文没人渲染过。
# 钟点：st 里没有停止时刻时写 --:--，不受时区影响。
REMIND_ZH = {
    STOPPED_INCIDENT: "闪购在 --:-- 自己停了，不会再自动续上。点顶栏的「闪购」，再点「开始」。",
    GONE_INCIDENT: "闪购没有回应，不会再自动续上。看看专用 Chrome 和闪购还开着没。",
    FAILING_INCIDENT: "闪购连续失败太多次，已暂停，不会再自动续上。去专用 Chrome 里看闪购面板。",
    DIALOG_INCIDENT: "专用 Chrome 里有确认框，处理之前闪购不会续开。核对后点确定或取消。",
}
REMIND_EN = {
    STOPPED_INCIDENT: "Flash Sale stopped by itself at --:--, so nothing renews on its own. "
                      "Open Flash Sale in the top bar and click Start.",
    GONE_INCIDENT: "Flash Sale isn’t responding, so nothing renews on its own. "
                   "Check that the dedicated Chrome and Flash Sale are still open.",
    FAILING_INCIDENT: "Flash Sale paused after too many failures in a row, so nothing renews on its own. "
                      "Check the Flash Sale panel in the dedicated Chrome.",
    DIALOG_INCIDENT: "A confirmation is waiting in the dedicated Chrome, and nothing renews until you "
                     "answer it. Check it, then confirm or cancel.",
}


def test_the_flash_reminders_say_in_both_languages_that_flash_sales_wont_renew():
    assert len(REMIND_EN) == len(REMIND_ZH) == 4                         # 防空转：四条都在表里
    for key in REMIND_EN:
        text = FlashRemindMixin._flash_remind_text(key, {"stop": {"at": None}})
        assert i18n.render(text, i18n.EN) == REMIND_EN[key], key
        assert str(text) == REMIND_ZH[key], key


# ---- 桌面上钥匙那句：web/index.html 详情里那一段和后端 NOTE_KEY 中英两半逐字绑在一起；主行另有一句短的 --------

def test_the_desktop_key_hint_is_the_same_pair_as_the_backend_key_note():
    src = P.read("web/index.html")
    detail = src[src.index('id="share-help"'):src.index('id="switch-panel"')]
    assert detail.count('<p data-en="{}">{}</p>'.format(viewer_mod.NOTE_KEY.en, viewer_mod.NOTE_KEY)) == 1
    assert "当作密码保管" in viewer_mod.NOTE_KEY and "Treat it like a password" in viewer_mod.NOTE_KEY.en


def test_the_link_warning_is_on_the_main_line_not_only_in_the_details():
    src = P.read("web/index.html")
    line = '<p id="share-link-note" class="share-desc hidden" data-en="{}">{}</p>'.format(LINK_NOTE[1], LINK_NOTE[0])
    assert src.count(line) == 1
    assert src.index(line) < src.index('id="share-help"')


# ---- 两处「仅可查看 / View only」（手机只能看、不能操作） --------------------------------------------
# 首页手机同看卡片第二行，和手机页底栏。字样检查，挡不住存心绕的；删掉任何一处或改成 Read-only 都会红。

def test_both_view_only_labels_are_still_there():
    index = P.read("web/index.html")
    viewer = P.read("web/viewer.html")
    assert 'id="share-tile"' in index and 'class="ro-note"' in viewer      # 防空转：两个位置还在
    assert '<span class="tile-line" data-en="View only">仅可查看</span>' in index
    assert '<span class="ro-note" data-en="View only">只看模式 · 不能操作</span>' in viewer
