"""文档里的「清单 / 目录 / 成对的两份」要和实物对得上（只比名字，不比文字）。

三条：
1. benchmarks/annotation_guide.md「按钮语义」表里的动作名 == tools/annotate.py 的 ACTIONS；
2. comment_guard/README.md「目录」那棵树里 defaults/ 下列的文件名 == comment_guard/defaults/ 里实际的文件；
3. docs/architecture/mermaid.md 和 mermaid.zh-CN.md 是同一张图的中英两份：节点 id、连线（谁指向谁、实线虚线）要一致。
"""
import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def _annotate_actions():
    """tools/annotate.py 导入会改标准输出的编码，这里只读源码里的 ACTIONS 元组。"""
    for node in ast.parse(_read("tools/annotate.py")).body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "ACTIONS" for t in node.targets):
            return ast.literal_eval(node.value)
    raise AssertionError("tools/annotate.py 里找不到 ACTIONS")


def test_标注指南的按钮语义表_动作名和_ACTIONS_一致():
    text = _read("benchmarks/annotation_guide.md")
    section = text.split("## 按钮语义", 1)[1].split("\n## ", 1)[0]
    in_doc = re.findall(r"^\| `([a-z_]+)` \|", section, re.M)
    assert in_doc, "没读到「按钮语义」表，检查本身坏了"
    actions = _annotate_actions()
    assert sorted(in_doc) == sorted(actions), "指南里的动作 {} 和 tools/annotate.py 的 ACTIONS {} 对不上".format(in_doc, list(actions))


def test_comment_guard_README_目录里_defaults_下的文件和实际一致():
    text = _read("comment_guard/README.md")
    tree = text.split("## 目录", 1)[1].split("```", 2)[1]
    listed, inside = [], False
    for line in tree.splitlines():
        if re.match(r"^  defaults/", line):
            inside = True
            continue
        if inside:
            m = re.match(r"^    ([\w.-]+)\s", line)
            if not m:
                break
            listed.append(m.group(1))
    assert listed, "没读到目录树里 defaults/ 下的文件，检查本身坏了"
    actual = sorted(p.name for p in (ROOT / "comment_guard" / "defaults").iterdir() if p.is_file())
    assert sorted(listed) == actual, "README 目录树列的 {} 和 comment_guard/defaults/ 里实际的 {} 对不上".format(sorted(listed), actual)


def _mermaid_edges(rel):
    block = _read(rel).split("```mermaid", 1)[1].split("```", 1)[0]
    block = re.sub(r'"[^"]*"', "Q", block)            # 文字不比，只比结构：引号里的内容换成 Q
    shape = r"(?:\[Q\]|\(\(Q\)\))"
    nodes = set(re.findall(r"([A-Za-z]\w*)" + shape, block))
    edges = re.findall(r"([A-Za-z]\w*)(?:" + shape + r")?\s*(-->|-\.->)(?:\|Q\|)?\s*([A-Za-z]\w*)", block)
    return nodes, sorted(edges)


def test_架构图_mermaid_中英两份结构一致():
    en_nodes, en_edges = _mermaid_edges("docs/architecture/mermaid.md")
    zh_nodes, zh_edges = _mermaid_edges("docs/architecture/mermaid.zh-CN.md")
    assert len(en_edges) >= 10 and len(en_nodes) >= 8, "没读到图，检查本身坏了：{} 个节点 {} 条线".format(len(en_nodes), len(en_edges))
    assert en_nodes == zh_nodes, "节点 id 不一致：只在英文版 {}，只在中文版 {}".format(sorted(en_nodes - zh_nodes), sorted(zh_nodes - en_nodes))
    assert en_edges == zh_edges, "连线不一致：只在英文版 {}，只在中文版 {}".format(
        [e for e in en_edges if e not in zh_edges], [e for e in zh_edges if e not in en_edges])
