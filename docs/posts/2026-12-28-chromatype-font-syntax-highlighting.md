---
title: 'ChromaType 把语法高亮写进字体：原生文本框为什么也能变色'
date: 2026-12-28
slug: 'chromatype-font-syntax-highlighting'
author: 范伟彬
description: 'ChromaType 用 OpenType 字形替换和彩色图层给原生文本框着色。用编译后的 Inconsolata 实测高亮开关、字形宽度和跨段注释的边界。'
source: 'https://github.com/paulirish/chromatype'
categories:
  - 技术
  - 前端
  - 开源
tags:
  - ChromaType
  - OpenType
  - 语法高亮
  - Web 字体
---

# ChromaType 把语法高亮写进字体：原生文本框为什么也能变色

在普通网页里，代码高亮通常会把 `const`、字符串和数字分别裹进带样式的标签。但原生 `textarea` 的值只有纯文本，不能把其中几个字符单独包起来。Paul Irish 的 [ChromaType](https://github.com/paulirish/chromatype) 换了个位置做这件事：把简单的着色规则写入字体，让浏览器在画字时挑选彩色字形。它在北京时间 12 月 23 日把首版发布到 npm，编辑时不需要额外维护一个跟着光标和滚动条走的高亮层。

## 浏览器看到的还是同一串字

用 `const x = 42;` 举例。可以把字体想成一盒印章：字母 `c` 有普通印法，也有「画成关键字颜色」的印法。输入仍是同一个 `c`，变化的是渲染时挑了哪枚章。

在编译后的字体里，`GSUB` 负责按上下文替换字形。遇到符合规则的关键字，它把对应的普通字形换成着色版本；引号、注释等情况有各自的规则。这个小词法器用临时字形来表示当前状态，例如「处于注释中」，不用页面脚本逐字改文本。TypeScript 是示例字体的默认语言，规则由 OpenType 的 `calt` 特性启用。

替换后的字形并不用再存一份 `c` 的轮廓。ChromaType 让 `COLR` 图层指回原轮廓，并指定一个色槽；`CPAL` 再为那个色槽提供颜色。这样，深色和浅色主题可以沿用相同的着色规则，只换色板。字形替换没有改写输入框里的字符，所以复制出来的仍是 `const x = 42;`，不是一段富文本。

## 用同一句话验证字形与宽度

想直接看效果，可以打开[项目演示页](https://paulirish.github.io/chromatype/)，选 TypeScript，在可编辑区输入 `const x = 42;`，再切换 **Syntax (calt)**。这是视觉试用；下面则能用本地工具核对变色到底发生在哪一步。

用 Node.js 24 在空目录运行两条命令。示例固定编译器版本和输入字体，命令会生成 TTF 和 WOFF2 两份产物。

```bash
curl -fL -o Inconsolata.ttf 'https://raw.githubusercontent.com/paulirish/chromatype/29b444baf0af2ce41f0a8a8a1c1e65ef989a0b7a/fonts/Inconsolata-Variable.ttf'
npm exec --yes --package=@paulirish/chromatype@0.1.1 -- chromatype \
  --input Inconsolata.ttf --output ChromaDemo.ttf --lang typescript
```

把下面保存为 `shape_demo.py`。它用 HarfBuzz 对同一段文字开启和关闭 `calt`，再去字体的 `COLR` 表中查输出字形对应的色槽。这里的「前进宽度」就是画完这个字形后，下一字的起点往前移多少。

```python
from pathlib import Path

import uharfbuzz as hb
from fontTools.ttLib import TTFont

filename = "ChromaDemo.ttf"
tables = TTFont(filename)
font = hb.Font(hb.Face(Path(filename).read_bytes()))
names = tables.getGlyphOrder()
layers = tables["COLR"].ColorLayers

def shape(text, color):
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"calt": color})
    ids = [g.codepoint for g in buf.glyph_infos]
    widths = [p.x_advance for p in buf.glyph_positions]
    return ids, widths

def slot(gid):
    records = layers.get(names[gid])
    return records[0].colorID if records else None

s = "const x = 42;"
plain, plain_widths = shape(s, False)
colored, color_widths = shape(s, True)
assert plain != colored and plain_widths == color_widths
assert slot(plain[0]) is None and slot(colored[0]) is not None
print("calt 关/开时，c 的色槽：", slot(plain[0]), slot(colored[0]))
print("逐字形的前进宽度相同：", plain_widths == color_widths)

same, _ = shape("/* const x = 42; */", True)
fresh, _ = shape("const x = 42; */", True)
assert slot(same[3]) != slot(fresh[0])
print("c 在同段注释/新段开头的色槽：", slot(same[3]), slot(fresh[0]))
```

```bash
python3 -m venv .venv
.venv/bin/python -m pip install 'uharfbuzz==0.53.3' 'fonttools==4.61.1'
.venv/bin/python shape_demo.py
```

实测关掉 `calt` 时，`c` 没有色槽；开启后是色槽 `2`，每个输出字形的前进宽度都没变。同一句话放在注释里，`c` 用色槽 `0`；把注释的后半段单独提交给字形引擎时，`c` 又被着成关键字。这不是浏览器的软换行测试，而是故意让两段文字独立塑形，展示为什么前一段的注释状态不会自动传到下一段。

## 何时值得用，何时留给解析器

它最适合已经使用等宽 Web 字体、又需要轻量输入区的页面，例如文档里的可编辑例子、SQL 片段输入框或 JSON 预览。页面不必为每个词生成标签；相比之下，普通的静态代码块也可以在构建时就生成高亮 HTML，本来就不一定需要运行时 JavaScript。仅为了给静态页面减脚本，不一定值得额外引入一份字体。

项目文档也列出了易踩的边界：换行、自动折行或字体回退会切断字形处理的片段，跨行注释、模板字符串就可能着错色。代码字体原有的连字规则也可能在转换中被移除。如果要稳定显示长代码、混排中文或准确识别嵌套语法，继续用能跨行跟踪状态的高亮器更合适。要分发处理后的字体，也应先查看原字体的许可和字体名要求。

## 原始资料

- [ChromaType 项目、演示与架构文档](https://github.com/paulirish/chromatype/blob/main/docs/how-it-works.md)
- [npm 发行记录](https://registry.npmjs.org/@paulirish%2fchromatype)
- [OpenType 的 GSUB 字形替换](https://learn.microsoft.com/en-us/typography/opentype/spec/gsub)与[COLR 彩色图层](https://learn.microsoft.com/en-us/typography/opentype/spec/colr)
