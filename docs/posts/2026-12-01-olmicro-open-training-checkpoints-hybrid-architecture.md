---
title: 'Olmicro：把语言模型的训练过程变成可研究的时间线'
date: 2026-12-01
slug: 'olmicro-open-training-checkpoints-hybrid-architecture'
author: 范伟彬
description: 'Ai2 开放了五档 Olmicro 基础模型、训练数据、代码和 1707 个中间检查点。本文解释 4:1 混合架构如何控制长上下文状态、检查点能支持哪些实验，以及官方结果与当前复现边界。'
source: 'https://allenai.org/blog/olmicro'
categories:
  - 人工智能
  - 技术
  - 开源
  - 模型训练
tags:
  - Olmicro
  - Gated DeltaNet
  - Hybrid Attention
  - Long Context
  - Checkpoint
  - Reproducibility
---

# Olmicro：把语言模型的训练过程变成可研究的时间线

11 月 30 日，Ai2 发布了 Olmicro：五个从 2.75 亿到 27 亿参数的基础模型，以及配套训练数据、代码、评测结果和 1707 个中间检查点。它不是面向普通用户的聊天助手，最值得关注的也不是模型尺寸，而是研究者终于可以沿着同一套配方，观察能力如何从小模型延伸到较大模型、又如何随训练一步步形成。

多数模型发布只留下最终权重，像一场实验只交出结论页。Olmicro 留下的检查点更像实验录像：研究者可以回到某一步，比较损失、能力和内部表示的变化，也可以从同一个分叉点更换数据或训练方法。对于研究模型成长过程的人，这比单独多一个排行榜分数更有价值。

## 它开放的不只是五份最终权重

Olmicro 包含 275M、450M、810M、1.4B 和 2.7B 五档模型。它们采用相同架构、数据来源和三阶段训练流程，规模差异主要来自层数、隐藏维度和训练 token 数量。Ai2 还公开了：

- 训练与评测代码、数据混合及数据顺序；
- 预训练、中期训练和长上下文训练中的 1707 个检查点；
- 优化器状态、训练日志，以及包含逐条提示、生成结果和分数的评测输出；
- 可从检查点继续训练、转换权重和运行评测的脚本。

检查点通常每 1000 个训练步骤保存一次；较小模型在长上下文阶段改为每 5000 步保存。五个尺寸形成的并不是五个孤立样品，而是一张可以横向比较规模、纵向追踪训练时间的坐标网。

这仍不等于任何人都能低成本重跑完整训练。2.7B 模型总计看过约 5.27 万亿个 token；即使权重不大，完整数据、检查点和算力投入依然可观。开放的主要价值是让研究者选择一个合适的切面，而不是要求每个人从第一步重来。

## 四层“工作笔记”，配一层“原始档案”

Olmicro 的每五层中有四层是 Gated DeltaNet（GDN），一层是完整注意力，比例为 4:1。2.7B 模型共有 30 层，其中 24 层是 GDN，6 层是完整注意力。

可以把两种层理解成两种阅读方式：

- GDN 像一份固定页数的工作笔记。每读到一个 token，就用门控规则决定哪些内容写入、覆盖或保留；无论文章多长，笔记页数不随上下文增长。
- 完整注意力像保留全部原始档案。当前 token 可以回看此前每个位置，但保存键值缓存所需的空间会随上下文长度增加。

全用工作笔记，模型可能丢掉需要精确回看的细节；全留原始档案，长上下文的缓存会越来越重。4:1 混合让大部分层维持固定大小的循环状态，同时定期用完整注意力恢复对历史 token 的直接访问。

这套架构也没有使用位置编码。技术报告的解释是：循环层本身按顺序更新状态，已经传递了先后关系；省去 RoPE 等位置编码，还能避免把模型从短上下文延伸到 64K 时处理位置外推问题。这是 Olmicro 的设计选择，并不意味着所有混合模型都应该去掉位置编码。

## 64K 上下文时，状态内存省在哪里

Ai2 估算，在 65536 token 上下文下，Olmicro 2.7B 的上下文状态约占 1.55 GiB；如果同尺寸模型的 30 层全部采用完整注意力，约需 7.50 GiB。前者的来源可以用一小段标准库 Python 复核：报告给出的配置中，每个完整注意力层约占 256 MiB，每个 GDN 层约占 2 MiB。

```python
full_attention_layers = 6
gdn_layers = 24
full_attention_mib = 256
gdn_mib = 2

context_state_mib = (
    full_attention_layers * full_attention_mib
    + gdn_layers * gdn_mib
)

assert context_state_mib == 1584
print(f"{context_state_mib / 1024:.2f} GiB")
```

实际运行输出为：

```text
1.55 GiB
```

这个数字只计算报告所定义的推理状态，不等于运行模型所需的全部显存。模型权重、临时张量、批大小、生成长度和推理框架仍会改变总占用；7.50 GiB 也是同尺寸全注意力架构的假设比较，不是对某个已发布模型的实测。

官方长上下文评测还显示了一个更重要的边界：Olmicro 并没有在所有综合指标上超过相近规模的新型混合或滑动窗口模型。团队报告它在若干长文问答和上下文学习任务上有优势，但 Qwen3.5、Gemma 4 和 Granite 4.0 H 等模型在部分综合结果或内存效率上更强。因此，更稳妥的结论是它提供了一套透明、可控制的研究对象，而不是已经证明了一种普遍更优的架构。

## 三段训练把“能力形成”拆开观察

五个模型都经过三个阶段：

1. **预训练**：使用 8K 上下文，按模型大小处理约 4230 亿到 5.07 万亿 token；
2. **中期训练**：再加入 1000 亿 token，调整数据混合，为推理和下游能力做准备；
3. **长上下文延伸**：继续使用 1000 亿 token，把上下文长度扩展到 64K。

这样的切分让研究问题更具体。例如，可以比较某项长文能力是在预训练阶段已出现，还是到第三阶段才形成；也可以从同一个中期检查点出发，替换长上下文数据，观察收益究竟来自架构还是数据。

项目还展示了监督微调和零强化学习实验。Ai2 报告，2.7B 模型经过 400 步零强化学习后，MATH-500 从 37.4 提升到 77.3，AIME 2026 从 1.5 提升到 14.5。这些结果来自项目团队在特定训练与评测设置下的实验，适合说明检查点可被继续训练，不应当作独立验证过的通用性能。

## 怎样开始一个可控的小实验

如果有 CUDA 环境，可以先从 275M 基础模型开始。官方模型卡给出的依赖和加载方式如下：

```bash
pip install "torch==2.11.0" \
  "transformers>=5.12,<5.16" \
  "flash-linear-attention==0.5.2"
```

```python
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

repo = "allenai/olmicro-275m-base"
tokenizer = AutoTokenizer.from_pretrained(repo, trust_remote_code=True)
model = AutoModelForCausalLM.from_pretrained(
    repo,
    trust_remote_code=True,
    dtype=torch.bfloat16,
).to("cuda")

inputs = tokenizer(
    "The capital of France is",
    return_tensors="pt",
).to("cuda")
output = model.generate(**inputs, max_new_tokens=20)
print(tokenizer.decode(output[0]))
```

这段是需要 GPU 和下载模型权重的官方示例，我没有在当前环境运行。`flash-linear-attention` 提供 GDN 的高效内核；缺少它时会回退到较慢的 PyTorch 路径。模型仓库目前还依赖自定义代码，因此 `trust_remote_code=True` 会执行仓库代码，实际使用前应固定 revision 并审查代码。

275M 仓库提供 212 个中间检查点分支。加载时可以在 `from_pretrained` 中增加类似 `revision="stage1-step0081000"` 的参数，从两个相邻步骤生成或评测同一组输入。一个有意义的入门实验不是比较几段主观文本，而是固定 tokenizer、随机种子和评测集，记录两个检查点的损失、任务准确率及生成变化。

## “可复现”目前仍有几处缝隙

项目 README 对复现边界写得相当明确：

- 不同 GPU 型号、注意力内核和 GPU 数量不会得到逐位相同的结果；从头训练时，初始权重也可能受硬件和分片方式影响；
- 275M、450M 和 2.7B 的中期训练数据可精确对应，810M 与 1.4B 约有 0.18% 的 token 不同；
- 当前公开的长上下文数据混合不是原训练所用的完全相同样本，项目方表示精确数据仍在上传；
- 架构尚未原生进入 Transformers 和 vLLM，上游支持完善前需要自定义代码或插件。

此外，Olmicro 是基础模型，没有做指令跟随或安全对齐，训练语料也以英语为主。它可能输出错误、偏见或有害内容，不适合直接充当生产聊天助手。64K 是训练和评测支持的上下文长度，也不等于模型能可靠记住其中每个细节。

因此，它最适合模型训练研究、课程实验、架构消融、能力涌现分析和后训练方法比较。若目标只是部署一个效果成熟的通用助手，同尺寸的指令模型会更直接；若目标是追问“模型在什么时候学会了什么”，Olmicro 留下的时间线才是它真正稀缺的部分。

## 原始资料

- [Ai2 发布说明](https://allenai.org/blog/olmicro)
- [Olmicro 技术报告](https://allenai.org/papers/olmicro)
- [Olmicro 训练与评测代码](https://github.com/allenai/olmicro)
- [Olmicro 275M 模型卡](https://huggingface.co/allenai/olmicro-275m-base)
- [Olmicro 模型集合](https://huggingface.co/collections/allenai/olmicro)
