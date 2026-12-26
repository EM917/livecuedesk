"""tools/agent_guard.py（Claude Code 的 PreToolUse 钩子）：该拦的拦、常用命令不误伤。

用子进程把 JSON 喂给脚本，只看退出码：2 = 拦，0 = 放。
"""
import importlib.util
import json
import subprocess
import sys
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
GUARD = REPO / "tools" / "agent_guard.py"


def run_guard(stdin_text):
    # 用 sys.executable：Windows 上 python3 可能不叫这个名字；-I 和实际钩子的调用方式一致
    return subprocess.run(
        [sys.executable, "-I", str(GUARD)],
        input=stdin_text.encode("utf-8"),
        capture_output=True,
        timeout=30,
    )


def bash(cmd):
    return run_guard(json.dumps({"tool_name": "Bash", "tool_input": {"command": cmd}}))


def fetch(url):
    return run_guard(json.dumps({"tool_name": "WebFetch", "tool_input": {"url": url}}))


K = "kill"   # 批量杀进程那条理由
P = "port"   # 连 9333 / 9334 那条理由

# （命令, 该拦的理由）
BLOCKED_BASH = [
    ("pkill -f main.py", K),
    ("sudo pkill -9 python3", K),
    ("killall python3", K),
    ("/usr/bin/killall -9 Python", K),
    ("cd app && pkill -f translator", K),
    ("{ pkill -f main.py; }", K),
    ("npx kill-port 8765", K),
    ("npx -y kill-port 8765 8766", K),
    ("bunx fkill :8765", K),
    ("fuser -k 8765/tcp", K),
    ("fuser -k -n tcp 8766", K),
    ("kill -9 $(lsof -ti :8765)", K),
    ("kill $(pgrep -f main.py)", K),
    ("kill -9 `lsof -t -i:8766`", K),
    ("kill $(pidof python3)", K),
    ("lsof -ti :8765 | xargs kill", K),
    ("lsof -ti:8765 | xargs kill -9", K),
    ("lsof -ti:8765 | xargs -n1 kill -9", K),
    ("pgrep -f main.py | xargs kill", K),
    ("ps aux | grep main.py | awk '{print $2}' | xargs kill -9", K),
    ("pids=$(lsof -t -i :8765); kill $pids", K),
    ("lsof -t -i :8766 && kill -9 4242", K),
    ("PID=$(lsof -i :8765 | awk 'NR==2{print $2}'); kill $PID", K),
    ("for p in $(ps aux | grep main.py | awk '{print $2}'); do kill $p; done", K),
    ("for p in $(pgrep -f main.py); do kill $p; done", K),
    ("ps aux | grep '[m]ain.py' | awk '{print $2}' | while read p; do kill $p; done", K),
    ("if pgrep -f main.py; then kill 4242; fi", K),
    ("curl http://127.0.0.1:9334/status", P),
    ("curl -X POST http://localhost:9334/stop", P),
    ("curl \"http://127.0.0.1:9334/status\"", P),
    ("wget -qO- http://127.0.0.1:9333/json", P),
    ("echo hi | nc 127.0.0.1 9334", P),
    ("telnet localhost 9333", P),
    ("http :9334/status", P),
    ("websocat ws://127.0.0.1:9333/devtools/page/1", P),
    ("wscat -c ws://127.0.0.1:9333/x", P),
    ("npx wscat -c ws://127.0.0.1:9333/x", P),
    ("exec 3<>/dev/tcp/127.0.0.1/9334", P),
    ("python3 -c \"import urllib.request as u; u.urlopen('http://127.0.0.1:9334/x')\"", P),
    ("python3 -c \"import socket; socket.create_connection(('127.0.0.1', 9333))\"", P),
    ("python3 -c \"import requests; requests.post('http://localhost:9334/stop')\"", P),
    ("python3 -c \"import http.client as h; h.HTTPConnection('127.0.0.1', 9334)\"", P),
    ("python3 -c \"chromium.connect_over_cdp('http://127.0.0.1:9333')\"", P),
    ("python3 - <<'EOF'\nimport urllib.request\nurllib.request.urlopen('http://127.0.0.1:9334/x')\nEOF", P),
    ("node -e \"fetch('http://127.0.0.1:9334/status')\"", P),
    ("node -e \"new WebSocket('ws://127.0.0.1:9333/x')\"", P),
    ("node -e \"require('http').get('http://127.0.0.1:9334/status', r => {})\"", P),
    ("node -e \"require('node:http').get('http://127.0.0.1:9334/status')\"", P),
    ("node -e \"puppeteer.connect({browserURL:'http://127.0.0.1:9333'})\"", P),
    ("open http://127.0.0.1:9333/json", P),
    ("open -a \"Google Chrome\" http://127.0.0.1:9333/json", P),
    ("cd tools && curl localhost:9334/status", P),
    ("until curl -sf http://127.0.0.1:9334/status >/dev/null; do sleep 1; done", P),
    ("if curl -s localhost:9334/status | grep -q running; then echo up; fi", P),
    ("while ! curl -s localhost:9334/status; do sleep 1; done", P),
    ("timeout 5 curl -s localhost:9334/status", P),
    ("watch -n 2 curl -s localhost:9334/status", P),
    ("PORT=9334; curl localhost:$PORT/status", P),
    ("bash -c \"curl localhost:9334/stop\"", P),
    ("bash -c \"pkill -f main.py\"", K),
]

ALLOWED_BASH = [
    "kill 12345",
    "kill -0 12345",
    "kill -9 12345",
    "kill %1",
    "kill $(cat run.pid)",
    "kill $PID; sleep 1; lsof -ti :8767 || echo 已停",
    "kill -0 $PID && pgrep -fl main.py",
    "kill \"$(cat run.pid)\"; [ -z \"$(lsof -ti:8767)\" ] && echo freed",
    "lsof -i :8765",
    "ps aux | grep main.py",
    "python3 -I tools/livecheck.py",
    "python3 -I tools/livecheck.py | grep -qx idle || { echo GATE-SKIP; exit 0; };",
    "python3 -I tools/livecheck.py | grep -qx idle || { echo GATE-SKIP; exit 0; }; "
    "TLT_DOM_SCAN=1 pytest tests/test_i18n_dom.py -q",
    "grep 9334 docs/flash.md",
    "git grep 9333",
    "pytest tests/test_livecheck.py",
    "pytest -k kill tests/test_flash.py",
    "python3 -m pytest -q tests/x.py",
    "node --test tests/x.test.mjs",
    "git status",
    "git log --oneline -5",
    "git log --grep=kill",
    "grep -rn \"kill\" app/",
    "grep -rn \"pkill\" docs/",
    "grep -rnE \"pkill|killall\" docs/",
    "grep -rn \"pkill\\|killall\" .",
    "grep -rnE \"curl|wget\" tools | grep 9334",
    "grep -rn \"9334\\|nc \" tools/",
    "sed -i '' 's|http://127.0.0.1:9334/stop|http://example.test/stop|g' x.js",
    "sed -n '/pkill/p;/killall/p' CLAUDE.md",
    "sed -i '' 's/9333/9335/' x.txt",
    "git grep -l lsof | xargs grep -n kill",
    "rg -l pgrep | xargs sed -n '/kill/p'",
    "echo 9334",
    "echo 9334 >> notes.txt",
    "curl -sL https://example.test/org/repo/pull/9334.diff",
    "cat tools/livecheck.py | head -20",
    "sed -n '1,20p' docs/ports-9333.md",
    "git commit -m \"doc: curl 9334 说明\"",
    "git commit -m \"livecheck：python3 只用 urllib 读 9334\"",
    "git commit -m \"$(cat <<'EOF'\n守卫：补规则\n\npkill 和 killall 都拦\ncurl 连 9334 也拦\nnc localhost 9333\nhttp 请求\nEOF\n)\"",
    "ls -la && pwd",
]

WEBFETCH_BLOCKED = [
    "http://127.0.0.1:9334/status",
    "http://localhost:9333/json",
    "https://example.test:9334/x",
    "localhost:9334/status",
]
WEBFETCH_ALLOWED = [
    "https://example.com/docs",
    "http://127.0.0.1:8765/",
    "http://localhost:19334/x",
    "not a url",
]


def load_guard():
    spec = importlib.util.spec_from_file_location("agent_guard", GUARD)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class AgentGuardTest(unittest.TestCase):
    def test_该拦的命令都拦下并给出对的那条理由(self):
        for cmd, kind in BLOCKED_BASH:
            with self.subTest(cmd=cmd):
                r = bash(cmd)
                self.assertEqual(r.returncode, 2, f"该拦没拦：{cmd}")
                err = r.stderr.decode("utf-8")
                self.assertIn("批量杀进程" if kind == K else "9333 / 9334", err)

    def test_常用命令放行(self):
        for cmd in ALLOWED_BASH:
            with self.subTest(cmd=cmd):
                r = bash(cmd)
                self.assertEqual(r.returncode, 0, f"误伤：{cmd}；{r.stderr.decode('utf-8')}")

    def test_该放的命令规则函数返回None(self):
        # 子进程里异常会被吞成放行；这里直接调函数，规则代码崩了会当场红
        guard = load_guard()
        for cmd in ALLOWED_BASH:
            with self.subTest(cmd=cmd):
                self.assertIsNone(guard.check_command(cmd))

    def test_Monitor和终端工具的字段也查(self):
        r = run_guard(json.dumps({"tool_name": "Monitor", "tool_input": {
            "command": "until curl -sf localhost:9334/status; do sleep 1; done"}}))
        self.assertEqual(r.returncode, 2)
        r = run_guard(json.dumps({"tool_name": "Monitor", "tool_input": {
            "ws": {"url": "ws://127.0.0.1:9333/devtools/page/1"}}}))
        self.assertEqual(r.returncode, 2)
        r = run_guard(json.dumps({"tool_name": "mcp__terminal__run_in_terminal", "tool_input": {
            "command": "pkill -f main.py"}}))
        self.assertEqual(r.returncode, 2)
        r = run_guard(json.dumps({"tool_name": "mcp__Claude_Browser__navigate", "tool_input": {
            "url": "http://127.0.0.1:9333/json/list"}}))
        self.assertEqual(r.returncode, 2)
        r = run_guard(json.dumps({"tool_name": "mcp__Claude_Browser__navigate", "tool_input": {
            "url": "https://example.com/"}}))
        self.assertEqual(r.returncode, 0)

    def test_很长的命令一秒内有结果(self):
        body = "\n".join(f"第 {i} 行：说明文字 pkill curl 9334 lsof xargs kill" for i in range(5000))
        cmd = "git commit -m \"$(cat <<'EOF'\n" + body + "\nEOF\n)\""
        self.assertGreater(len(cmd), 200_000)
        t0 = time.monotonic()
        r = bash(cmd)
        self.assertLess(time.monotonic() - t0, 1.0 + 1.0)   # 含起 Python 的时间，给 1 秒余量
        self.assertEqual(r.returncode, 0)
        guard = load_guard()
        t0 = time.monotonic()
        guard.check_command("echo " + "lsof " * 40000)
        # 这个钩子只在开发用的 Mac 上跑，一秒是那里的要求；网上的 Windows 机器慢一倍多（量到过 1.4 秒），那里只防成倍变慢
        self.assertLess(time.monotonic() - t0, 5.0 if sys.platform == "win32" else 1.0)

    def test_WebFetch指向闪购端口的拦(self):
        for url in WEBFETCH_BLOCKED:
            with self.subTest(url=url):
                self.assertEqual(fetch(url).returncode, 2)

    def test_WebFetch别的地址放行(self):
        for url in WEBFETCH_ALLOWED:
            with self.subTest(url=url):
                self.assertEqual(fetch(url).returncode, 0)

    def test_读不了JSON或字段缺了放行(self):
        for text in ("", "不是 JSON", "[]", "null", "{}", '{"tool_name": "Bash"}',
                     '{"tool_name": "Bash", "tool_input": {"command": 5}}',
                     '{"tool_name": "Read", "tool_input": {"file_path": "x"}}'):
            with self.subTest(text=text):
                self.assertEqual(run_guard(text).returncode, 0)

    def test_settings只注册这个脚本(self):
        data = json.loads((REPO / ".claude" / "settings.json").read_text(encoding="utf-8"))
        self.assertEqual(list(data), ["hooks"])
        self.assertEqual(list(data["hooks"]), ["PreToolUse"])
        entries = data["hooks"]["PreToolUse"]
        self.assertEqual(len(entries), 1)
        self.assertEqual(set(entries[0]["matcher"].split("|")),
                         {"Bash", "WebFetch", "Monitor", "mcp__.*"})
        hooks = entries[0]["hooks"]
        self.assertEqual(len(hooks), 1)
        self.assertEqual(hooks[0]["type"], "command")
        self.assertLessEqual(hooks[0]["timeout"], 10)
        cmd = hooks[0]["command"]
        self.assertIn("python3 -I", cmd)
        self.assertIn("$CLAUDE_PROJECT_DIR", cmd)
        self.assertIn("tools/agent_guard.py", cmd)
        self.assertTrue(GUARD.is_file())


if __name__ == "__main__":
    unittest.main()
