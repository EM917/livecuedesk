# i18n: done
"""本地翻译引擎的启动/备货（healing + pull）：从 app/pipeline.py 纯搬移出来，
方法名/签名/方法体逐字未改动。Pipeline 通过 EngineProvisionMixin 继承这些方法，
self.* 语义不变。

搬出来的原因：这 9 个方法（加 3 个只在这里用到的类常量 OLLAMA_HEAL_COOLDOWN_SEC /
LOCAL_ENGINES / _NOT_NOTED）从头到尾只读写 self._engine_pending /
self._pull_deferred / self._pull_deferred_session / self._pulling /
self._heal_at / self._provision_task 这一组状态，是一段前后连续、不跟别的
方法交叉的 259 行；与文件其余部分只通过既有的 self.* 通道打交道（self.args、
self.translator、self.server、self._spawn、self._provision_note、
self._provision_then_check、self._publish_engine、self._stream_active、
self._update_in_progress、self.run_selfcheck、self._selfcheck_task），继承
成 mixin 后这些调用原样成立，不用改一个字。

注意 3796 行前后另有一段「引擎切换/配额兜底」的状态（set_engine /
_keep_engine_until_model / _quota_fallback / _rejection_fallback 等），和这
里同属「本地引擎」这个大概念、但离得很远、还跟每段强模型重译的方法交叉夹在
一起，不能整块搬——那是另一步要做的事，这次不碰。

create_translator 是 app/pipeline.py 模块级导入的名字（`from .translator import
create_translator`），除了本文件的 ensure_local_translator/_apply_pending_engine
两处，set_engine/_quota_fallback/_rejection_fallback（仍留在 pipeline.py）也
在用同一个名字，而且好几个测试用 monkeypatch.setattr("app.pipeline.
create_translator", ...) / monkeypatch.setattr(pipeline_mod, "create_translator",
...) 打这个桩，指望所有调用点（不管搬没搬）都认。如果这里在文件顶部
`from .translator import create_translator` 一次性导入，会绑定一份独立的
引用，测试打桩 app.pipeline.create_translator 就再也影响不到这两个方法——
两个测试会以 NameError 之外的方式悄悄读到真引擎而不是桩（tests/test_ollama_
autostart.py::test_auto_engine_switches_off_google_once_ollama_is_up、
tests/test_resilience_translation.py::test_picking_a_missing_local_model_
while_idle_downloads_then_switches）。所以这两个方法改成运行时从 app.pipeline
现取（惰性 import），跟 pipeline.py 自己那三处调用共用同一个可打桩的名字。
"""
import asyncio
import time

from .i18n import L, bimap

# 「自动」在直播中途从本地模型改走 Google 时说的话（ensure_local_translator）：字幕开始发给 Google，
# 数据去向变了，不能只悄悄换。只改字请只改这里；写法照 _quota_fallback 的 Google 那一支（不写原因）。
# 两句分工：AUTO_GOOGLE_NOTICE 是短句（页脚 notice 和顶部持续提示 incident 用），AUTO_GOOGLE_NOTE 是全文
# （只写进 translator_note，字幕卡片里引擎那一行显示）。
# 路径那半句写「字幕 > 翻译引擎 / Captions > Translation Engine」，和界面上其它写路径的句子同一个写法
# （术语见 `tests/i18n_terms.tsv`：翻译引擎）。
AUTO_GOOGLE_NOTICE = L(
    "本地翻译模型现在用不了，「自动」已改用 Google 免费接口继续翻译——注意：字幕文本会发送给 Google。"
    "要换回本地模型，点「停止」后到「字幕 > 翻译引擎」。",
    "The local translation model isn’t available right now, so Automatic switched to Google (free) "
    "to keep translating. Captions are now sent to Google. To switch back, click Stop, then go to "
    "Captions > Translation Engine.")
AUTO_GOOGLE_NOTE = L(
    "本地翻译模型现在用不了，「自动」已改用 Google 免费接口继续翻译——注意：字幕文本会发送给 Google。"
    "等本地模型恢复了，点「停止」后在「字幕 > 翻译引擎」里重新保存一次「自动」，就会换回本地模型；"
    "想让字幕一直留在本机，请在那里选「本地 Hy-MT2 1.8B」或「本地 Hy-MT2 7B」。",
    "The local translation model isn’t available right now, so Automatic switched to Google (free) "
    "to keep translating. Captions are now sent to Google. Once the local model is back, click Stop, "
    "then save Automatic again in Captions > Translation Engine to switch back. To keep captions on "
    "this computer at all times, choose Local Hy-MT2 1.8B or Local Hy-MT2 7B there.")


class EngineProvisionMixin:
    def _init_engine_provision(self):
        """Pipeline.__init__ 在同一个位置调用：唯一一个有专属 __init__ 赋值的
        字段，原样从 __init__ 搬出来，初始化顺序不变。其余 5 个字段
        （_engine_pending/_pull_deferred/_pull_deferred_session/_pulling/
        _heal_at）本来就没有 __init__ 赋值——按 getattr(self, name, 默认值)
        惰性创建，搬移前后都一样，不需要在这里补。"""
        self._provision_task = None

    OLLAMA_HEAL_COOLDOWN_SEC = 60.0

    async def _heal_local_engine(self):
        """本地引擎在用、Ollama 却不通：后台把它拉起来，不阻塞调用方。

        开播那一刻和每次翻译失败都会来问一次。实录：Ollama 没跑时一场直播
        每句翻译 0.8 毫秒失败，界面只在第四条之后才提示「翻译服务可能连不上」，
        程序自己明明能启动它。节流一分钟一次；备模型任务在跑就不重复起。"""
        from . import localmodel

        if getattr(self.args, "translator", "auto") not in self.LOCAL_ENGINES:
            return
        if getattr(self.translator, "name", None) not in ("hymt2", "hymt2-7b", "gemma"):
            return
        now = time.monotonic()
        if now - getattr(self, "_heal_at", -1e9) < self.OLLAMA_HEAL_COOLDOWN_SEC:
            return
        task = getattr(self, "_provision_task", None)
        if task is not None and not task.done():
            return
        self._heal_at = now
        if await localmodel.is_running():
            return
        # is_installed 可能跑 Spotlight 查询（最坏 8 秒）：直播中在事件循环上跑，
        # 音频读取和报警广播会一起停住
        loop = asyncio.get_running_loop()
        if not await loop.run_in_executor(None, localmodel.is_installed):
            return
        await self.server.broadcast({
            "type": "notice", "text": L("翻译引擎用的 Ollama 没在运行，正在自动启动…",
                                        "Ollama, which the translation engine uses, isn’t "
                                        "running. Starting it…")})
        self._provision_task = asyncio.ensure_future(self._provision_then_check())

    # 需要 Ollama 的引擎 → 它要的模型、以及「本机有没有这个模型」的探测
    LOCAL_ENGINES = ("auto", "hymt2", "hymt2-7b", "gemma")

    async def ensure_local_translator(self):
        """开工前把本地翻译准备好，让用户不必为此开终端。

        没装 Ollama 的机器会退回 Google 免费接口——按 IP 限流，长时间监听经常
        整段翻译失败。以前的提示是「自己去装 Ollama，再敲一行 ollama pull」，
        对不会用终端的人等于永远用不上本地翻译。

        Ollama 装了没启动就帮他启动；启动了但没有模型就用 HTTP 接口拉下来
        （3GB 的 Whisper 模型我们本来就自动下，这个 1.1GB 是同一件事）。
        压根没装的只能引导——那一步需要管理员权限，代劳不了。

        用户显式选了 hymt2 / hymt2-7b / gemma 时**同样**要做这些：以前这里
        「用户指定了引擎就不自作主张」直接返回，于是选了本地 Hy-MT2 的机器
        Ollama 永远不会被启动，自检一直红着「Ollama 没在运行」、每句翻译
        0.8 毫秒失败——用户明明就是要这个引擎，把它跑起来才是不自作主张。

        **直播中不下载。** 下载和拉流抢同一条网络（7B 有 4.6 GB），而会话日志里以前
        不留下载的痕迹，事后一段音频中断对不上号。直播中发现缺模型只记下来、说一句，
        停止后由 _end_session 再来一遍；已经在跑的下载（比如启动时起的那个）不去动它。
        """
        from . import localmodel
        from . import translator as T

        engine = getattr(self.args, "translator", "auto")
        if engine not in self.LOCAL_ENGINES:
            return                      # deepl/google/claude/openai/none：不碰 Ollama
        loop = asyncio.get_running_loop()
        started = False
        if await localmodel.is_running():
            pass
        # is_installed 可能跑 Spotlight 查询（最坏 8 秒）：放线程池
        elif await loop.run_in_executor(None, localmodel.is_installed):
            print("[信息] Ollama 已安装但没在运行，正在启动…")
            if not await localmodel.start():
                print("[警告] Ollama 没能启动，本地翻译暂不可用")
                return
            started = True
        else:
            return                      # 没装：交给自检那一行去引导

        # 探测是同步 urllib，放线程池（直播中也可能走到这里）
        if engine == "auto":
            active = getattr(self.translator, "name", None)
            if active in ("hymt2", "gemma"):
                # 正在用的那个本地模型本身得在。以前只要本机还有随便哪个本地模型就算
                # 「有」：1.8B 被 ollama rm 掉而 7B 还在时，既不重新下载也不重建引擎，
                # 每句 404 到本场结束
                has = self._local_wanted(active)[1]
            else:
                def has():
                    # 和 _local_wanted 同一个判据：按生成时真正用的名字精确比
                    return T._ollama_has_model(*(T.local_engine_model(e)
                                                 for e in ("hymt2", "hymt2-7b", "gemma")))
            need = None if await loop.run_in_executor(None, has) \
                else T.local_engine_model("hymt2")
        else:
            model, has = self._local_wanted(engine)
            need = None if await loop.run_in_executor(None, has) else model

        pulled = False
        if need is not None:
            if need in self._pulls_running():
                # 已经有一个下载在跑（比如启动时起的那个）：不再起第二个，也不推迟它；
                # 只在本场日志里留个记号，事后能把这段时间的网络占用对上号
                self._audit_pull("in_progress", need)
            elif self._stream_active() or self._update_in_progress():
                await self._defer_pull(need)
            else:
                pulled = await self._pull_model(need)

        waiting = getattr(self, "_engine_pending", None)
        if pulled and waiting and T.local_engine_model(waiting) == need:
            # 下好的正是用户选了、在等的那个模型：按「模型是不是同一个」换上，不看这次调用开头读的
            # engine（「自动」下 1.8B 的途中用户选了本地 1.8B，下好的是启动时那次，手上还是 "auto"）。
            # 在等的是 7B、下好的是 1.8B 时对不上，不换
            await self._apply_pending_engine(waiting)
        elif getattr(self.args, "translator", None) == "auto" and (started or pulled):
            # 下载要几分钟：看「现在」选的是不是自动，不看开头读的 engine（途中改选了别的引擎就不动它）
            # 惰性 import：读 app.pipeline 当前那份绑定（可能已被测试打桩），
            # 不要在本文件顶部一次性 import——理由见模块开头的说明
            from .pipeline import create_translator

            # 启动时 Ollama 还没起来，auto 已经落到了 Google；现在本地模型能用了
            old = self.translator                                              # 重建之前取
            was_local = self._engine_name(old) in self.LOCAL_ENGINES
            new = await loop.run_in_executor(None, create_translator, "auto")
            if self.translator is not old:
                # 探测那一两秒里别处已经换过翻译器（用户在字幕卡片里换了引擎，或另一路 ensure_local_translator
                # 先换好了）：以后来的为准，丢掉这里建的，也不再提示（写法同 _quota_fallback）
                try:
                    await new.close()
                except Exception:
                    pass
            else:
                self.translator = new
                if self._engine_name(new) == "google":
                    if was_local:
                        await self._announce_auto_google()   # 之前是本地、现在是 Google：数据去向变了
                elif getattr(self.args, "translator_note", None) is AUTO_GOOGLE_NOTE:
                    # 先前改走 Google 时写的那句，现在换回本地了：不清的话字幕卡片里会一边「已回退」
                    # 一边还写着字幕发给 Google。按对象比，不碰启动时 restore_engine 写的说明
                    self.args.translator_note = None
                await self._publish_engine()
        if pulled:
            await self._provision_note(L("本地翻译已就绪，可以开始了。",
                                         "Local translation is ready. You can start now."))
        if started or need is not None:
            # 启动时的自检和这里是并行跑的，那一行多半是在 Ollama 起来之前
            # 查的：等它跑完再查一遍，把红条刷掉
            pending = getattr(self, "_selfcheck_task", None)
            if pending is not None and pending is not asyncio.current_task() \
                    and not pending.done():
                try:
                    await pending
                except Exception:
                    pass
            await self.run_selfcheck()

    @staticmethod
    def _engine_name(translator):
        """翻译器的引擎名（外面套着的缓存层 CachedTranslator 自己的 name 会转给里面那层）。"""
        return getattr(translator, "name", None)

    async def _announce_auto_google(self):
        """「自动」中途改走 Google：写 translator_note、发一条 notice、挂持续提示（同 _quota_fallback 的
        Google 一支）。任何一步出错都不往外抛——换引擎和 _publish_engine 不能被它带崩。"""
        self.args.translator_note = AUTO_GOOGLE_NOTE
        notice = AUTO_GOOGLE_NOTICE
        try:
            print("[警告] " + notice)
            await self.server.broadcast({"type": "notice", "text": notice})
        except Exception:
            pass
        try:
            await self._incident(self.GOOGLE_FALLBACK_INCIDENT, "warn", notice)
        except Exception:
            pass

    @staticmethod
    def _sent_half(engine):
        """原来在用的引擎会把字幕文本发给谁：外发那半句（整段，不拼收件人）；不外发的引擎返回 None。
        收件人和界面上引擎说明（web/app.js 的 NOTES）里写的是同一个。说话的那一刻才取 L。"""
        if engine == "google":
            return L("字幕仍会发给 Google", "so captions are still sent to Google")
        if engine == "deepl":
            return L("字幕仍会发给 DeepL", "so captions are still sent to DeepL")
        if engine == "claude":
            return L("字幕仍会发给 Anthropic", "so captions are still sent to Anthropic")
        if engine == "openai":
            return L("字幕仍会发给这个接口的提供方",
                     "so captions are still sent to this API’s provider")
        return None

    @staticmethod
    def _sent_to(engine):
        """字幕发给谁：主行里只写收件人的那几句用（名单和 _sent_half 同一份）；不外发的引擎返回 None。"""
        return {"google": "Google", "deepl": "DeepL", "claude": "Anthropic",
                "openai": L("接口提供方", "the API provider")}.get(engine)

    def _pending_engine_text(self, model, live=False):
        """选了本地引擎、模型还没下好：下好之前用的是谁。live=False 是 A（下载在跑或失败过都成立，所以不写
        「正在下载」）；live=True 是 B（直播中、要等停止才下载）。整句一条 L，{sent} 是外发那半句。"""
        from .translator import engine_label, model_label

        current = self._engine_name(getattr(self, "translator", None))
        sent = self._sent_half(current)
        args = {"model": model_label(model), "engine": engine_label(current) if current else "",
                "sent": sent if sent is not None else ""}
        if not live:
            if not current:
                text = L("{model} 还没下好，先不翻译。下好自动换上。",
                         "{model} isn’t downloaded yet, so there’s no translation for now. It switches "
                         "when the download finishes.")
            elif sent is None:
                text = L("{model} 还没下好，先用「{engine}」。下好自动换上。",
                         "{model} isn’t downloaded yet. The app keeps using {engine} for now. It switches "
                         "when the download finishes.")
            else:
                text = L("{model} 还没下好，先用「{engine}」，{sent}。下好自动换上。",
                         "{model} isn’t downloaded yet. The app keeps using {engine} for now, {sent}. It "
                         "switches when the download finishes.")
        else:
            if not current:
                text = L("{model} 还没下好，这场先不翻译。停止后自动下载。",
                         "{model} isn’t downloaded yet, so there’s no translation this session. It "
                         "downloads after you click Stop.")
            elif sent is None:
                text = L("{model} 还没下好，这场先用「{engine}」。停止后自动下载。",
                         "{model} isn’t downloaded yet. The app keeps using {engine} for this session. It "
                         "downloads after you click Stop.")
            else:
                text = L("{model} 还没下好，这场先用「{engine}」，{sent}。停止后自动下载。",
                         "{model} isn’t downloaded yet. The app keeps using {engine} for this session, "
                         "{sent}. It downloads after you click Stop.")
        # 只 format 这一次：值（模型名、引擎名、外发那半句）原样填进去，不对填完的整句再 format——
        # 模型名带花括号（环境变量改出来的）时第二遍会抛 KeyError
        return text.format(**args)

    async def _say_engine_pending(self, model):
        """不在直播时选了缺模型的本地引擎：打一行终端、发一条 notice、写进 translator_note（字幕卡片里一直看得到）。
        这句话出什么错都不许挡住后面的起下载、公布引擎、自检。"""
        try:
            text = self._pending_engine_text(model)
            print("[信息] " + text)
            self.args.translator_note = text
            await self.server.broadcast({"type": "notice", "text": text})
        except Exception:
            pass

    async def _remind_engine_pending(self, session_task):
        """开播时选的引擎还在等模型、而且下载正在跑：把同一句再说一次，同一场只说一次。
        下载没在跑（失败过）时不说：_begin_session 里备货会走 _defer_pull，那一句已经带了「用的是谁」。
        下载在跑时备货走 in_progress、不会走 _defer_pull，两句叠不上，所以不看 _pull_deferred。"""
        from .translator import local_engine_model

        try:
            engine = getattr(self, "_engine_pending", None)
            model = local_engine_model(engine) if engine else None
            if model is None or model not in self._pulls_running() \
                    or getattr(self, "_pending_told_session", None) is session_task:
                return
            self._pending_told_session = session_task
            text = self._pending_engine_text(model)
            print("[信息] " + text)
            await self.server.broadcast({"type": "notice", "text": text})
        except Exception:
            pass

    _NOT_NOTED = object()

    @staticmethod
    def _local_wanted(engine):
        """本地引擎 → (它生成时真正调用的模型, 本机有没有**这一个**模型的同步探测)。

        和自检（selfcheck.check_translator）同一个判据：按名字精确比（model_listed），
        环境变量改过的模型名也照认。以前这里按子串认——Ollama 里只有 translategemma:12b、
        或 1.8B 只有别的量化档时，自检红着说「会自动下载」，这里却当作有、一个字节都不下，
        set_engine 也照换不误，每句 404。探测在调用时才去 translator 模块里取，测试替换
        得到。不是本地引擎时模型是 None。"""
        from . import translator as T

        model = T.local_engine_model(engine)
        if model is None:
            return None, lambda: True
        return model, lambda: T._ollama_has_model(model)

    def _pulls_running(self):
        """正在下载的模型名（进程级集合：一次下载可能跨场次）。"""
        running = getattr(self, "_pulling", None)
        if running is None:
            running = self._pulling = set()
        return running

    def _audit_pull(self, state, model, error=None):
        """下载本身跨场次，记进事件发生这一刻正开着的那场审计；没有开着的就不记。"""
        audit = getattr(self, "audit", None)
        if audit is not None:
            audit.model_pull(state, model, error)

    async def _defer_pull(self, need):
        """直播中（或一键更新进行中）缺模型：不下载，记下来之后再下；同一场只说一次。"""
        from .translator import model_label

        audit = getattr(self, "audit", None)
        if getattr(self, "_pull_deferred", None) == need \
                and getattr(self, "_pull_deferred_session", self._NOT_NOTED) is audit:
            return
        self._pull_deferred = need
        self._pull_deferred_session = audit
        self._audit_pull("deferred", need)
        when = (L("更新结束后", "after the update finishes") if self._update_in_progress()
                else L("停止后", "after monitoring stops"))
        text = L("翻译模型未下载\n{} 将在{}自动下载。",
                 "Translation model not downloaded\n{} downloads automatically {}.").format(model_label(need), when)
        said, tone = "本地翻译模型 {} 还没下载，{}自动下载".format(model_label(need), when), "attn"  # i18n: terminal（said 进终端，字不动）
        from .translator import local_engine_model
        waiting = getattr(self, "_engine_pending", None)
        if waiting and local_engine_model(waiting) == need and not self._update_in_progress():
            # 选了、在等的就是这个模型：这一句要说清本场用的是谁
            said = text = self._pending_engine_text(need, live=True)
            tone = None
        print("[信息] " + said)
        await self._provision_note(text, tone=tone)

    async def _pull_model(self, need):
        """真的去下载（调用方已确认不在直播）。进度和结果都告诉界面；失败时带上
        Ollama 的原话，替换掉停在半截的百分比。返回是否成功。"""
        from . import localmodel
        from .translator import HYMT2_SMALL, engine_label

        await self._provision_note(
            L("正在准备翻译模型…\n约 1.1 GB，仅需下载一次。",
              "Preparing translation model…\nAbout 1.1 GB, only needed once.") if need == HYMT2_SMALL
            else L("正在准备翻译模型…\n仅需下载一次。", "Preparing translation model…\nOnly needed once."),
            tone="attn")
        last = [-10.0]
        finished = [False]

        async def note(text):
            if not finished[0]:         # 下载结束后才轮到的进度，别盖掉结果
                await self._provision_note(text)

        def progress(pct, done_mb, total_mb):
            if pct - last[0] < 5:       # 别把界面刷爆
                return
            last[0] = pct
            self._spawn(note(
                L("正在下载本地翻译模型：{:.0f}%（{:.0f} / {:.0f} MB，"
                  "只需这一次）…",
                  "Downloading the local translation model… {:.0f}% ({:.0f} of {:.0f} MB, "
                  "only needed once)").format(pct, done_mb, total_mb)))

        running = self._pulls_running()
        running.add(need)
        self._pull_deferred = None      # 推迟的那一次就是这一次
        self._audit_pull("start", need)
        try:
            result = await localmodel.pull(need, on_progress=progress)
        finally:
            finished[0] = True
            running.discard(need)
        ok, error = result if isinstance(result, tuple) else (bool(result), None)
        if ok:
            print("[信息] 本地翻译模型已就绪")
            self._audit_pull("done", need)
            return True
        error = error or L("Ollama 没有给出说明", "Ollama gave no details")
        print("[警告] 本地翻译模型下载失败：{}".format(error))
        self._audit_pull("failed", need, error)
        current = getattr(self.translator, "name", None)
        shown = bimap(lambda s: s[:120], error)
        to = self._sent_to(current)
        if to is not None:              # 在用的引擎会把字幕发出去：发给谁写在主行
            text = L("翻译模型下载失败，字幕将发送至 {to}\n技术细节：{error}\n当前使用 {engine}。\n"
                     "下一场停止后自动重试。",
                     "Translation model download failed. Captions are sent to {to}.\nDetails: {error}\n"
                     "{engine} is in use.\nThe app tries again after the next session stops.").format(
                to=to, error=shown, engine=engine_label(current))
        elif current:
            text = L("翻译模型下载失败\n技术细节：{error}\n当前使用 {engine}。\n下一场停止后自动重试。",
                     "Translation model download failed\nDetails: {error}\n{engine} is in use.\n"
                     "The app tries again after the next session stops.").format(
                error=shown, engine=engine_label(current))
        else:
            text = L("翻译模型下载失败，仅显示原文\n技术细节：{error}\n当前仅显示原文。\n下一场停止后自动重试。",
                     "Translation model download failed. Original text only.\nDetails: {error}\n"
                     "Captions show the original text.\nThe app tries again after the next session stops."
                     ).format(error=shown)
        await self._provision_note(text, tone="attn")
        return False

    async def _apply_pending_engine(self, engine):
        """界面上选了一个当时本机还没有模型的本地引擎：模型下好之后才换上它。"""
        from .pipeline import create_translator  # 惰性 import，理由见模块开头

        loop = asyncio.get_running_loop()
        try:
            new = await loop.run_in_executor(None, create_translator, engine)
        except Exception as exc:
            print("[警告] 换用 {} 失败: {}".format(engine, exc))
            return
        if getattr(self.args, "translator", None) != engine \
                or getattr(self, "_engine_pending", None) != engine:
            try:                        # 下载期间用户又换了别的引擎：以后来的选择为准
                await new.close()
            except Exception:
                pass
            return
        old, self.translator = self.translator, new
        self._engine_pending = None
        self.args.translator_note = None
        if old is not None and old is not new:
            try:
                await old.close()
            except Exception:
                pass
        await self._publish_engine()

    async def _pull_after_session(self, session_task):
        """补上直播中推迟的模型下载。_end_session 跑在直播任务自己里面，那一刻
        _stream_active() 还是真：等这个任务真正结束再动手。这期间又开了新的一场，
        ensure_local_translator 会自己再推迟一次。"""
        try:
            if session_task is not None and session_task is not asyncio.current_task():
                await asyncio.wait({session_task})
            if self._update_in_progress():
                return          # 一键更新停掉的这一场：更新收尾时再补（见 _apply_update）
            if getattr(self, "_pull_deferred", None) and not self._stream_active():
                await self.ensure_local_translator()
        except Exception as exc:
            print("[警告] 停止后补下载本地翻译模型失败: {}".format(exc))

