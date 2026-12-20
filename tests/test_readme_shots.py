"""tools/readme_shots.py 不开 Chrome 的那一半：场景组得起来、数据是 README 要的那种干净数据、
动图时间轴先原文后译文、输出路径对、直播转写进行中拒绝运行、出图前的核对真的会拦。

开 Chrome 出图不在这里跑（要一整个浏览器进程），见工具文件头。"""
import json
import re

import pytest

from app import i18n
from tests.i18n_dom import scenarios as S
from tools import readme_shots as R

CJK = re.compile(r"[㐀-䶿一-鿿]")


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    out = {}
    for lang in R.LANGS:
        tmp = tmp_path_factory.mktemp("readme-" + lang)
        scenes = R.build(lang, tmp)
        scenes[R.GIF] = R.demo(lang, tmp)
        out[lang] = scenes
    return out


def _hello(scene):
    return scene["messages"][0]["config"]


def test_every_scene_builds_in_both_languages(built):
    for lang in R.LANGS:
        assert set(built[lang]) == set(R.SCENES) | {R.GIF}
        for name, sc in built[lang].items():
            assert json.loads(json.dumps(sc)) == sc, name        # scenario.js 里原样可用
            assert sc["lang"] == sc["page_lang"] == lang, name
            want = R.PHONE if name == "phone" else R.HOME_SIZE if name in R.TALL_SCENES else R.DESKTOP
            assert tuple(sc["size"]) == tuple(want), name
            if sc["page"] == "desktop":
                config = _hello(sc)
                assert config["ui_lang"] == lang and config["target_lang"] == R.TARGET[lang]


def test_readme_data_is_fictional_and_the_english_set_has_no_chinese(built):
    real = {S.STREAMER, *S.RECENT, S.BRAND_ZH}              # G10 场景里借用的名字，README 不用
    # 观众名和主播名一样一看就是示例：像真账号的名字配上编的评论，等于替真人说话
    names = [row[0] for row in R.COMMENTS + R.DEMO_COMMENTS] + list(R.RECENT)
    assert all(n.endswith(".demo") for n in names), names
    for lang in R.LANGS:
        for name, sc in built[lang].items():
            users = {m["user"] for m in sc["messages"] if m["type"] == "comment"}
            assert all(u.endswith(".demo") for u in users), (lang, name, users)
    for lang in R.LANGS:
        for name, sc in built[lang].items():
            text = json.dumps(sc, ensure_ascii=False)
            assert not [r for r in real if r in text], (lang, name)
            if lang == "en":
                assert not CJK.search(text), (name, CJK.findall(text)[:20])
    live = built["zh"]["live"]["messages"]
    zh = [m["translated"] for m in live if m["type"] == "caption" and m.get("translated")]
    assert zh == [row[2] for row in R.CAPTIONS]              # 中文那套译成中文
    en = [m["translated"] for m in built["en"]["live"]["messages"]
          if m["type"] == "caption" and m.get("translated")]
    assert en == [row[1] for row in R.CAPTIONS]
    assert all(m["src_lang"] == "es" for m in live if m["type"] == "caption")


def test_the_home_scene_has_the_flash_card_in_a_calm_state(built):
    """首页五张卡片里有「闪购」：只有头两个商品（一个在闪购、一个在两轮之间）、没有记录、没有卡住的，
    所以不是「要处理」；别的场景不带闪购状态（直播那几张的顶栏不多一格）。"""
    for lang in R.LANGS:
        flash = _hello(built[lang]["home"])["flash_sale"]
        assert [p["state"] for p in flash["products"]] == ["live", "between_rounds"], flash["products"]
        assert not flash["alerts"] and flash["attention"] == [], flash
        for name, sc in built[lang].items():
            if name != "home" and sc["page"] == "desktop":
                assert "flash_sale" not in _hello(sc), (lang, name)
    for row in R._flash_state()["products"]:
        assert row["title"].endswith("(Fictional)")                 # 样例商品的名字一看就是虚构的


def test_scenes_are_the_clean_state(built):
    """README 的图不带提示条：自检全绿、没有持续提示、没有识别积压、没有报警。"""
    for lang in R.LANGS:
        for name, sc in built[lang].items():
            types = {m["type"] for m in sc["messages"]}
            assert not types & {"health", "incident", "alert", "alert_update"}, (lang, name)
            if sc["page"] == "desktop":
                config = _hello(sc)
                summary = config["selfcheck"]["summary"]
                assert summary["fail"] == 0 and summary["warn"] == 0, summary
                assert not config.get("incidents")
                assert not config["alerts_enabled"]                # 报警默认关着
                # 弹幕留意默认开：首页要有这张卡片（页面靠 guard_state 才画它），但干净——没有待看的、
                # 没有关注的人、没有规则警告，顶部条不会弹出来
                guard = config["guard_state"]
                assert guard["enabled"] and guard["status"] == "rules", guard
                assert guard["unreviewed"] == 0 and guard["n_marked"] == 0 and not guard["trip"], guard
                assert guard["rules"]["warnings"] == 0, guard
        phone = built[lang]["phone"]["messages"]
        # 手机页：报警开着、没有命中，顶上不会常驻「违禁词警示已关闭」
        assert {"type": "alert_mode", "on": True} in phone
        assert phone[-1]["type"] != "status" or phone[-1]["state"] == "live"


def test_panel_scenes_open_the_right_hand_column_panel_with_the_full_caption_set(built):
    """换主播、手机同看：直播画面右边整列换成面板（不再是盖在弹幕列上的浮层，所以不用先收起弹幕列、
    也不用少放字幕）。两张都和直播那一张一样五句字幕、五条弹幕，点的是各自那颗按钮。"""
    assert set(R.POPOVER_SCENES) == {"switch-streamer", "share-panel"}
    for lang in R.LANGS:
        for name in R.POPOVER_SCENES:
            msgs = built[lang][name]["messages"]
            assert len([m for m in msgs if m["type"] == "caption"]) == len(R.CAPTIONS), (lang, name)
            assert len([m for m in msgs if m["type"] == "comment"]) == len(R.COMMENTS), (lang, name)
        assert built[lang]["share-panel"]["clicks"] == ["#share-btn"]
        assert built[lang]["switch-streamer"]["clicks"][0] == "#switch-btn"
        assert len(built[lang]["switch-streamer"]["clicks"]) == 2      # 再点一个最近直播间才算武装
    assert not hasattr(R, "FOLD_COMMENTS") and not hasattr(R, "SHARE_CAPTIONS")   # 旧的收起弹幕列那套没了
    for name in set(R.SCENES) - set(R.POPOVER_SCENES):
        assert "#toggle-comments" not in built["en"][name]["clicks"], name


def test_live_scenes_fit_one_screen(built):
    for lang in R.LANGS:
        live = [m for m in built[lang]["live"]["messages"] if m["type"] == "caption"]
        assert len(live) == len(R.CAPTIONS) and live[-1].get("restore")   # 底部大字幕恢复成最后一句
        demo = [m for m in built[lang][R.GIF]["messages"] if m["type"] == "caption"]
        assert len(demo) == R.DEMO_HISTORY
        assert R.DEMO_HISTORY + len(R.DEMO_CAPTIONS) <= len(R.CAPTIONS)


@pytest.mark.parametrize("lang", R.LANGS)
def test_demo_timeline_sends_the_original_first_then_the_translation(lang):
    steps = R.timeline(lang)
    assert steps[0] == (0.0, [])                            # 开场帧
    times = [t for t, _ in steps]
    assert times == sorted(times) and len(set(times)) == len(times)
    assert 10 <= R.DEMO_END_SEC <= 15 and times[-1] < R.DEMO_END_SEC
    seen = {}
    for t, msgs in steps:
        for m in msgs:
            key = (m["type"].split("_")[0], m["id"])
            if m["type"] in ("caption", "comment"):
                assert key not in seen
                seen[key] = t
                assert m.get("translated") is None           # 原文先到，还没有译文
            else:
                assert m["type"] in ("caption_update", "comment_update"), m
                gap = t - seen[key]
                assert 0.5 <= gap <= 1.5, (key, gap)          # 译文后补，与 pipeline 同一量级
                assert m["translated"] and bool(CJK.search(m["translated"])) == (lang == "zh")
    caps = [k for k in seen if k[0] == "caption"]
    assert len(caps) == len(R.DEMO_CAPTIONS)
    assert [k[1] for k in caps] == list(range(R.DEMO_HISTORY + 1,
                                              R.DEMO_HISTORY + 1 + len(R.DEMO_CAPTIONS)))


def test_output_paths(tmp_path, capsys):
    assert R.shot_path(tmp_path, "en", "live") == tmp_path / "assets/screenshots/en/live.png"
    assert R.gif_path(tmp_path, "zh") == tmp_path / "assets/demo.zh.gif"
    assert R.main(["--list", "--out", str(tmp_path)]) == 0
    listed = capsys.readouterr().out
    for lang in R.LANGS:
        for name in R.SCENES:
            assert str(R.shot_path(tmp_path, lang, name)) in listed
        assert str(R.gif_path(tmp_path, lang)) in listed
    assert not list(tmp_path.iterdir())                     # --list 不写任何文件
    R.main(["--list", "--lang", "en", "--only", "phone", "--out", str(tmp_path)])
    assert capsys.readouterr().out.split() == ["en", "phone", str(R.shot_path(tmp_path, "en", "phone"))]
    R.main(["--list", "--lang", "zh", "--only", "demo", "--out", str(tmp_path)])   # 只要动图
    assert capsys.readouterr().out.split() == ["zh", "demo", str(R.gif_path(tmp_path, "zh"))]
    assert R.build("en", tmp_path / "none", []) == {}          # 一张截图都不要时不组场景


def test_refuses_while_live_transcription_runs(monkeypatch):
    calls = []

    class Hit:
        returncode = 0

    def fake_run(argv, **kwargs):
        calls.append(argv)
        return Hit()

    monkeypatch.setattr(R.subprocess, "run", fake_run)
    monkeypatch.setattr(R.G10, "find_chrome", lambda *a: pytest.fail("直播中不该去找 Chrome"))
    with pytest.raises(SystemExit, match="直播转写仍在进行"):
        R.run(["en"], ["home"], False, "/nonexistent")
    assert calls == [["pgrep", "-f", "tiktokcdn"]]


def _facts(**over):
    facts = {"page": "desktop", "status": "Live @luna.demo", "conn": None, "stream": None,
             "caps": len(R.CAPTIONS), "comments": 5, "liveBar": True,
             "startPanel": False, "commentPanel": True, "switchPanel": False,
             "switchArmed": False, "sharePanel": False, "qr": 0, "langBody": False,
             "brandTag": True, "bars": [], "expanded": {}, "cut": [], "clipped": [],
             "visible": [{"at": "div", "text": "Today we have free shipping", "data": True}],
             "viewport": {"width": R.HOME_SIZE[0], "height": R.HOME_SIZE[1]}}   # 直播那一张和首页一样高
    facts.update(over)
    return facts


def test_the_pre_shot_check_catches_what_the_readme_must_not_show():
    assert R.problems("live", "en", _facts()) == []
    assert R.problems("live", "en", _facts(status="Starting…"))              # 数据没到
    assert R.problems("live", "en", _facts(caps=3))
    assert R.problems("live", "en", _facts(bars=["health-bar"]))
    assert R.problems("live", "en", _facts(bars=["guard-bar"]))              # 弹幕留意的顶部条弹出来了
    home = _facts(status="Ready", caps=0, startPanel=True, commentPanel=False, liveBar=False,
                  brandTag=False, expanded={"lang-head": False, "guard-head": False,
                                            "transcript-head": False},
                  tiles=list(R.HOME_TILES), tilesSel=[], stripChips=[], wordmark=True,
                  summaryCard=False, verdict=R.VERDICT_OK["en"],
                  viewport={"width": R.HOME_SIZE[0], "height": R.HOME_SIZE[1]})   # 首页这一张视口更高
    assert R.problems("home", "en", home) == []
    assert R.problems("home", "en", dict(home, expanded=dict(home["expanded"], **{"guard-head": True})))
    assert R.problems("home", "en", dict(home, expanded=dict(home["expanded"], **{"transcript-head": True})))
    # 首页新结构（取景框、五张模块卡片、记录与系统）：卡片一张都不能展开 / 选中，数目和次序对，状态条上没有
    # 手机同看和闪购的小格，有 LiveCueDesk 字标，取景框右上角是全绿的自检结论，没有上一场的小结卡片
    assert R.HOME_TILES == ["engine-head", "guard-head", "watch-head", "flash-tile", "share-tile"]
    assert R.problems("home", "en", dict(home, expanded=dict(home["expanded"], **{"share-tile": True})))
    assert R.problems("home", "en", dict(home, expanded=dict(home["expanded"], **{"flash-tile": True})))
    assert R.problems("home", "en", dict(home, expanded=dict(home["expanded"], **{"recap-head": True})))
    assert R.problems("home", "en", dict(home, tilesSel=["engine-head"]))
    assert R.problems("home", "en", dict(home, tiles=R.HOME_TILES[:4]))                # 少了「手机同看」
    assert R.problems("home", "en", dict(home, tiles=R.HOME_TILES[:3] + R.HOME_TILES[4:]))   # 少了「闪购」
    assert R.problems("home", "en", dict(home, tiles=R.HOME_TILES[::-1]))              # 次序不对
    assert R.problems("home", "en", dict(home, stripChips=["share-btn"]))
    assert R.problems("home", "en", dict(home, stripChips=["flash-btn"]))
    assert R.problems("home", "en", dict(home, wordmark=False))
    assert R.problems("home", "en", dict(home, summaryCard=True))
    assert R.problems("home", "en", dict(home, verdict="2 warnings"))
    assert R.problems("home", "en", dict(home, verdict="Checking…"))
    assert R.problems("home", "zh", dict(home, status="待机", verdict=R.VERDICT_OK["zh"])) == []
    assert R.problems("home", "zh", dict(home, status="待机", verdict=R.VERDICT_OK["en"]))
    # 记录与系统五行一屏放不下时：最后一行被底部版权行盖住的图不能进 README，滚得太多（放不下）也不行
    assert R.problems("home", "zh", dict(home, status="待机", verdict=R.VERDICT_OK["zh"],
                                         recordsCovered=0, scrolled=14)) == []
    assert R.problems("home", "zh", dict(home, status="待机", verdict=R.VERDICT_OK["zh"], recordsCovered=11.5))
    assert R.problems("home", "zh", dict(home, status="待机", verdict=R.VERDICT_OK["zh"],
                                         scrolled=R.HOME_MAX_SCROLL + 1))
    lang_open = dict(home, status="待机", langBody=True, scrolled=113,        # 界面语言那一张本来就滚得远
                     expanded=dict(home["expanded"], **{"lang-head": True}),
                     viewport={"width": R.DESKTOP[0], "height": R.DESKTOP[1]})   # 这一张仍是 1000×760
    assert R.problems("home", "zh", dict(home, status="待机", verdict=R.VERDICT_OK["zh"],
                                         viewport=lang_open["viewport"]))   # 首页视口不对要报
    assert R.problems("settings-language", "zh", lang_open) == []
    assert R.problems("settings-language", "zh", dict(lang_open, recordsCovered=9))
    assert R.problems("settings-language", "zh", dict(lang_open, tilesSel=["guard-head"]))
    assert R.problems("settings-language", "zh", dict(lang_open, stripChips=["flash-btn"]))
    assert R.problems("live", "en", _facts(cut=["span#status-text：Live @luna.de…"]))
    assert R.problems("live", "en", _facts(clipped=["19:57:30 ES Hoy les…"]))
    # 直播中状态词：「Live @主播」（没有已播时长）；还写着旧的「Live · 」前缀、或者不是直播中，都要报
    assert R.problems("live", "en", _facts(status="Live · luna.demo"))
    assert R.problems("live", "en", _facts(status="Ready"))
    # 品牌：窗口 1200 起写在状态条，更窄时写在字幕区标题行（1000 宽的图是后者）；两处都没有就是没带品牌
    assert R.problems("live", "en", _facts(brandTag=False, stageBrand=True)) == []
    assert R.problems("live", "en", _facts(brandTag=False, stageBrand=False))
    # 直播画面右边的「违禁词报警」那一格一直在（空着写「还没有报警」），不算提示条；真有提示条仍要报
    assert R.problems("live", "en", _facts(bars=["incident-bar"]))
    assert "alert-panel" not in R.FACTS_JS.split("var bars = [")[1].split("]")[0]
    # 换主播、手机同看：右边整列换成面板，面板要打开、弹幕已经到了；面板边上不许切开文字行
    def share(facts):
        return R.problems("share-panel", "en", facts)

    desk = {"width": R.DESKTOP[0], "height": R.DESKTOP[1]}                     # 面板那两张仍是 1000×760
    opened = _facts(sharePanel=True, qr=580, commentPanel=False, viewport=desk)
    assert share(opened) == []
    assert share(dict(opened, commentPanel=True)) == []                         # 弹幕栏露不露不管
    assert share(dict(opened, comments=0))                                      # 弹幕没到
    assert share(dict(opened, caps=3))                                          # 字幕条数和直播那张一样
    assert share(dict(opened, sharePanel=False))                                # 面板没打开
    assert share(dict(opened, qr=0))                                            # 二维码没画
    assert R.problems("switch-streamer", "zh", _facts(
        status="直播中 @luna.demo", switchPanel=True, switchArmed=True,
        commentPanel=False, viewport=desk)) == []
    assert R.problems("switch-streamer", "zh", _facts(
        status="直播中 @luna.demo", switchPanel=True, switchArmed=False, viewport=desk))   # 没武装
    assert R.problems("live", "en", _facts(commentPanel=False))                 # 直播那张弹幕栏必须开着
    assert share(dict(opened, straddle=["share-panel下沿：Today we have free shipping"]))
    assert share(dict(opened, straddle=["share-panel右沿：¿Cuánto cuesta el set completo?"]))
    assert R.problems("live", "en", _facts(viewport={"width": 1280, "height": 760}))
    assert R.problems("live", "en", _facts(viewport=desk))                      # 直播那一张用回 760 高也要报
    assert R.problems("share-panel", "en", dict(opened, viewport={"width": R.HOME_SIZE[0], "height": R.HOME_SIZE[1]}))   # 面板那张用了加高的也要报
    leak = [{"at": "span.set-name", "text": "违禁词报警", "data": False}]
    hint = "button#lang-head.set-row > span.set-name > span#lang-head-zh.en-page-only"
    assert R.problems("live", "en", _facts(visible=[{"at": hint, "text": "界面语言", "data": True}])) == []
    assert R.problems("live", "en", _facts(visible=[{"at": hint.replace("lang-head-zh", "other-zh"),
                                                       "text": "界面语言", "data": True}]))   # 只认这一个 id
    assert R.problems("live", "en", _facts(visible=[{"at": hint, "text": "违禁词报警", "data": True}]))
    assert R.problems("live", "en", _facts(visible=leak))                    # 英文图里有汉字
    assert R.problems("live", "zh", _facts(visible=leak, status="直播中 @luna.demo")) == []
    autonym = [{"at": "button#lang-toggle", "text": "中文", "data": True}]
    phone = _facts(page="phone", status=None, conn="Connected", caps=len(R.PHONE_CAPTIONS),
                   visible=autonym, viewport={"width": R.PHONE[0], "height": R.PHONE[1]})
    assert R.problems("phone", "en", phone) == []                            # 语言自称不算
    assert R.problems("phone", "en", dict(phone, conn="Connecting…"))


def test_the_page_gets_a_push_hook_after_the_fake_websocket():
    site = R.ReadmeSite(R.G10.WEB_DIR)
    try:
        site.scenario = {"page": "desktop", "page_lang": "en"}
        body, ctype = site.resolve("/static/fake_ws.js")
        original = (R.G10.FIXTURE_DIR / "fake_ws.js").read_bytes()
        assert body == original + R.PUSH_JS.encode("utf-8") and ctype.startswith("application/javascript")
        assert site.resolve("/static/scan.js")[0] == (R.G10.FIXTURE_DIR / "scan.js").read_bytes()
        assert site.resolve("/static/app.js")[0] == (R.G10.WEB_DIR / "app.js").read_bytes()
    finally:
        site.server_close()


def test_the_english_set_is_rendered_in_english():
    """后端文字由生产代码按界面语言生成：英文那套里自检行是英文的。"""
    with i18n.use("en"):
        rows = R._clean_checks()
    names = [i18n.render(r["name"], "en") for r in rows]
    assert "Speech Recognition" in names and not any(CJK.search(n) for n in names)
