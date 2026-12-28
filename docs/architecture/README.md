# 音频链路架构图 · Audio pipeline diagram

每种语言有**两份几何、一套内容**，因为两个产物的约束正好相反：

| 源文件 | 产物 | 画布 | 为什么 |
|---|---|---|---|
| `audio-chain.{zh,en}.architecture.json` | `assets/*.svg`（`mermaid.md` 里用） | 830×810 | Markdown 页的栏宽只有约 1012px，画布必须窄，字才够大 |
| `audio-chain.{zh,en}.wide.architecture.json` | `docs/architecture/*.html`（网页版） | 1240×580 | 网页版不受栏宽限制，宽扁才能一屏放下、不用滚 |

两份的节点、关系、卡片、引导视图、标题逐字相同，只有坐标、节点和画布尺寸、边界框不同。改内容时**两份都要改**，
改完跑 `python3 tools/check_architecture_sync.py` 确认没有分叉。每个组件的 `sources` 字段指向它在仓库里的实际位置，
渲染时会逐条核对，对不上就渲染失败。

## 重新生成 · Regenerate

需要 [Archify](https://github.com/tt-a1i/archify)（Agent Skill，一次性安装）：
`npx -y skills add tt-a1i/archify --skill archify --agent claude-code --global --yes`。
改完 JSON 后在仓库根目录跑（注意两个产物用**不同的源**；英文版把 `zh` 换成 `en`）：

```bash
A=~/.claude/skills/archify/bin/archify.mjs

# 网页版：用 .wide. 源，直接产出到 docs/ 供 Pages 发布
node $A deliver architecture docs/architecture/audio-chain.zh.wide.architecture.json \
  docs/architecture/audio-chain.zh.html --quality showcase --repo-root .

# README 用的 SVG：用窄版源先出一个临时 HTML，再从里面导出 SVG
node $A deliver architecture docs/architecture/audio-chain.zh.architecture.json \
  /tmp/audio-chain.zh.html --quality showcase --repo-root .
```

`deliver` 会做结构校验、核对全部 `sources` 引用。改完网页版后建议跑一次
`node $A visual-check docs/architecture/audio-chain.zh.html --json`，确认 1440×900 起的四个视口都不溢出
（宽扁画布就是为这个选的）。它会在同目录留下 `*.visual-check.*` 旁生文件，看完删掉，别提交。

`mermaid.md`、`mermaid.zh-CN.md` 里那两张图由**窄版**临时 HTML 用 **Export → SVG 可编辑矢量图** 导出，放到 `assets/audio-chain.{zh,en}.svg`
（深浅主题规则都在文件里，导一次就够）。SVG 的固有宽度等于画布宽（830），文档里要写 `width="1000"` 把它拉到栏宽，
否则字比预期小。

GitHub Pages 从 `main` 分支的 `/docs` 目录发布：改完 JSON 重新 `deliver` 到
`docs/architecture/audio-chain.{zh,en}.html`，推上去 Pages 会自动重建。
