---
title: 'DT-OCR 1.0 读表格：为什么字都对了，合并单元格还是会错'
date: 2026-12-29
slug: 'dt-ocr-otsl-table-structure'
author: 范伟彬
description: '蚂蚁数科开放了 DT-OCR 1.0 权重和文档解析工具。用一个三行表格实测 OTSL 如何还原跨行跨列，并区分版面、文字和表格结构三类错误。'
source: 'https://github.com/ant-research/DT-OCR#news'
categories:
  - 技术
  - AI
  - 开源
tags:
  - DT-OCR
  - OCR
  - 文档解析
  - OTSL
---

# DT-OCR 1.0 读表格：为什么字都对了，合并单元格还是会错

把一张扫描报表转成文字，得到的数字可能一个都没错，却落在了错误的列里。蚂蚁数科在 12 月 28 日开放 [DT-OCR 1.0 的权重和配套代码](https://github.com/ant-research/DT-OCR#news)。这套工具值得看的地方，是它把「这页先读哪一块」「这块写了什么」和「一个表格单元格横跨几行几列」分开处理。出了错，你也能分开查，而不是一遍遍重跑整份 PDF。

## 先找到表格，再读表格

给识别模型一张已经裁好的图，就可以指定它读正文、表格或公式。模型由 Qwen3.5 微调而来，发布方标注为 0.8B 参数；它可以转写文字和 LaTeX，也能输出专门描述表格的 OTSL。它不是整套解析工具的全部：给它一整页双栏 PDF 时，配套工具先用 PP-DocLayoutV4 找出区域和阅读顺序，再把裁出的区域交给识别模型。最后，程序把这些区域拼成 Markdown，表格通常以 HTML 表示，同时保留可检查的结构化 JSON。

想象把一张报表剪成几张卡片：版面模型负责剪下来并标上顺序，识别模型负责读卡片。若版面检测把右栏插在左栏中途，单张卡片上的文字即使全对，拼回去的文章也会乱。反过来，如果表格区域框得很准，但识别时漏掉合并标记，重排行文顺序也修不好表。只需要读一张已裁好的表格时，可以跳过版面检测；要处理双栏论文或包含正文、表格、公式的扫描件时，两段才都派得上用场。

## 合并单元格如何从格子变成 HTML

OTSL 可以理解成一张方格纸。左上角的起始格写内容，合并区域里其余格子只用标记说明「我接着左边」「我接着上边」或「我同时接着左边和上边」。换行有单独的标记。这样，识别阶段描述的是格子之间的关系；把这些关系变成 HTML 的 `rowspan`、`colspan`，由后处理代码负责。

下面用项目原版的转换器验证。准备 Python 3，在空目录下载固定提交中的单个源码文件，不需要安装 OCR 模型和 GPU 依赖。脚本里的字符串手工构造，模拟表格识别器的输出。

```bash
curl -fL -o otsl.py 'https://raw.githubusercontent.com/ant-research/DT-OCR/3d2c025aa911717ace0475f964711bbd7f4fb501/src/dtocr/postprocess/otsl.py'
```

把下面保存为 `check_table.py`，和 `otsl.py` 放在一起，再执行 `python3 check_table.py`。

```python
from html.parser import HTMLParser

from otsl import convert_otsl_to_html


class Table(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.cells = []
        self.labels = []
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        if tag == "td":
            attrs = dict(attrs)
            self.cells.append((int(attrs.get("rowspan", 1)),
                               int(attrs.get("colspan", 1))))

    def handle_data(self, data):
        self.labels.append(data)


otsl = (
    "<fcel>区域<lcel><fcel>本期<nl>"
    "<ucel><xcel><fcel>10<nl>"
    "<fcel>华东<fcel>华西<fcel>21<nl>"
)
# 保留所有文字，只把合并范围内的三个位置改成普通空格子。
flat = otsl
for mark in ("<lcel>", "<ucel>", "<xcel>"):
    flat = flat.replace(mark, "<ecel>")

correct_html = convert_otsl_to_html(otsl)
correct = Table(correct_html)
wrong = Table(convert_otsl_to_html(flat))
assert correct.labels == wrong.labels == ["区域", "本期", "10", "华东", "华西", "21"]
assert correct.cells[0] == (2, 2) and wrong.cells[0] == (1, 1)
assert len(correct.cells) == 6 and len(wrong.cells) == 9
print("文字一致，首格跨行/跨列：", correct.cells[0], wrong.cells[0])
print(correct_html)
```

在 Python 3.12 上，两份结果读出的文字完全相同，但原表的「区域」跨两行两列，去掉标记后只占一格。这个实验跑的是项目的转换器，没有运行 OCR 推理；它验证的是为什么只比较字符，会漏掉结构错误。反过来，能生成合法表格也不代表结构一定忠于原图：原版转换器会对参差不齐的行做补齐或截齐，但无从判断扫描件里的真实合并范围。

## 拿自己的文档试时，先看哪里错了

如果在做合同归档、账单录入或论文索引，先挑几页真正难读的样本：双栏顺序、跨行跨列、带单位符号的小数，再加一个容易误读的上下标。整页解析后，先用标注图和 JSON 的 `bbox`、`reading_order` 检查有没有裁漏、顺序有没有走错；再比金额、单位、公式和合并范围。若区域 JSON 与最终 Markdown 不同，还可以用 `--no-page-rules` 对照，隔离最后一步页面级修正的影响。`layout_score` 是版面检测分数，不能当成字符正确率。

如果原 PDF 已有质量好的文本层，而任务只是全文搜索，先试原生文本提取，没必要把每页都送进视觉模型。如果目标是把财报表格直接灌进数据库，建议把识别结果当作可校对的底稿：保留页码和区域坐标，按关键字段抽查，网页端展示时也别把生成的表格 HTML 当可信输入。发布方的吞吐测试采用单张 A800 和特定并发配置，不能替代自己文档的端到端测量。

## 原始资料

- [DT-OCR 项目、发布记录与部署说明](https://github.com/ant-research/DT-OCR#news)
- [DT-OCR 1.0 模型卡：权重、单区域识别和发布方评测](https://huggingface.co/inclusionAI/DT-OCR-1.0)
- [固定版本的 OTSL 转换器](https://github.com/ant-research/DT-OCR/blob/3d2c025aa911717ace0475f964711bbd7f4fb501/src/dtocr/postprocess/otsl.py)与[输出字段说明](https://github.com/ant-research/DT-OCR/blob/3d2c025aa911717ace0475f964711bbd7f4fb501/docs/usage.md#输出约定)
- [OTSL 论文：Optimized Table Tokenization for Table Structure Recognition](https://arxiv.org/abs/2305.03393)
