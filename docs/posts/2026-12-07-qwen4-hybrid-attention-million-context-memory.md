---
title: 'Qwen4-35B-A3B：百万上下文为什么只让十层保留 KV Cache'
date: 2026-12-07
slug: 'qwen4-hybrid-attention-million-context-memory'
author: 范伟彬
description: 'Qwen4-35B-A3B 用 30 层 Gated DeltaNet、10 层 Qwen Sparse Attention、20.5B n-gram 参数表与 MTP 组合百万上下文，重点解释三种记忆路径、35B-A3B 的参数口径、部署内存账和稀疏检索边界。'
source: 'https://huggingface.co/blog/qwen4'
categories:
  - 人工智能
  - 技术
  - 开源
  - 模型推理
tags:
  - Qwen4
  - MoE
  - Gated DeltaNet
  - Sparse Attention
  - Long Context
  - vLLM
---

# Qwen4-35B-A3B：百万上下文为什么只让十层保留 KV Cache

Qwen 团队在 12 月 4 日开放了 Qwen4 系列的第一个权重模型 Qwen4-35B-A3B。它支持文本、图像和视频输入，原生上下文长度为 1,048,576 token，并以 Apache 2.0 许可发布。到 12 月 7 日观察 Hugging Face 模型页时，官方权重已有 102,783 次下载和 5,831 个点赞。这些数字只能说明模型页和权重正在获得集中关注与下载，不能证明实际试用、生产采用或效果。

真正值得注意的是它怎样处理长上下文。Qwen4 没有让 40 层都对百万 token 做完整注意力，而是把“记住过去”拆成几条不同的路径：30 层用固定大小的状态压缩历史，10 层才保留可以随机回看的 KV Cache；每次稀疏注意力最多从历史中选 2,048 个 token；另有一张约 20.5B 参数的 bigram/trigram 表，为局部词组提供低成本容量。

这不是单一稀疏技巧，而是一套分层的记忆系统。也正因为如此，模型名里的“35B-A3B”、Hugging Face 页面上的约 57B，以及部署时几十 GB 的 GPU 与主机内存可以同时成立。

## 先拆开 35B-A3B 这组名字

Qwen4-35B-A3B 的参数至少要分四本账看：

| 组成 | 官方口径 | 每个 token 是否全部参与计算 | 主要占用 |
| --- | ---: | --- | --- |
| 主模型 | 约 35B | 否，MoE 每次只走部分专家 | GPU 权重与计算 |
| 每 token 激活参数 | 约 3.8B，名称近似写作 A3B | 是当前前向路径真正执行的部分 | 计算量 |
| PLE n-gram 表 | 约 20.5B | 每次只查询少量行 | 默认可放主机内存 |
| MTP 模块 | 约 2B | 用于提出草稿 token | 额外权重与推理计算 |

Hugging Face 因此把整个仓库标为约 57B，而模型名仍以 35B 主模型和约 3B 激活参数命名。这里最容易误读的是“A3B”：它主要描述单个 token 经过 MoE 路径时的计算规模，不代表只要装下一个 3B 模型，也不包含百万上下文的运行时状态。

MoE 可以类比成一座有 256 个专科科室的医院。一个病人只会去其中 8 个路由专家和 1 个共享专家，单次诊疗不需要所有医生同时工作；但医院仍要保留全部科室，下一位病人可能被分到另一组专家。激活参数影响的是这一轮做多少计算，总参数更接近需要保存多少权重。

Qwen4 的每个注意力或线性记忆子层后都接一个 MoE。256 个路由专家中每个 token 选择 8 个，此外固定经过 1 个共享专家。模型还把残差流扩成 4 路，再用秩为 256 的门控决定各子层从哪些流读取、把结果写回哪里。它不是把所有信息塞进一条残差“主干道”，而是保留四条并行车道并动态汇流。

## 三层 Gated DeltaNet，加一层稀疏回看

40 层文本解码器把同一个四层结构重复十次：

```text
Gated DeltaNet → MoE
Gated DeltaNet → MoE
Gated DeltaNet → MoE
Qwen Sparse Attention → MoE
```

前三层 Gated DeltaNet（GDN）按顺序读取 token，把历史更新进固定大小的状态。上下文从一万增长到一百万 token 时，这份状态不会跟着线性扩张。它像边听会议边维护一页滚动纪要：旧内容被压缩进摘要，保存成本稳定，但逐字细节可能丢失。

如果 40 层都只靠这份压缩状态，模型很难准确找回很久以前的一行编号、变量名或图像细节。每组的第四层因此换成 Qwen Sparse Attention（QSA），给模型一条重新翻阅原文的通道。

QSA 也不会遍历全部百万 token。它先把历史按每 4 个 token 分成一组，用轻量索引器给这些组打分；每个查询最多选择 512 个完整组，然后注意力层读取组内的原始 token，并加上当前尚未凑满的一组（最多 3 个 token）。完整历史块的基本预算就是：

```text
512 组 × 每组 4 token = 2,048 token
```

可以把 GDN 看成随手写的会议纪要，把 QSA 看成带索引的录音档案。大多数时候靠纪要继续思考；遇到需要精确引用的地方，再由索引器挑出少量原始片段。它比每层翻完全部录音便宜得多，但代价也很直接：索引器若没有选中真正关键的片段，后面的注意力层就看不到它。

这也是“原生支持一百万 token”与“能在任意百万 token 中稳定找回任何细节”之间的差别。前者是结构和配置能力，后者还取决于索引质量、任务类型、输入噪声以及评测方法。

## 为什么百万上下文的缓存可以降到 8 GiB

GDN 层只维护固定状态，只有 10 个 QSA 层需要随上下文增长的 KV Cache。Qwen4 还针对 NVFP4 KV Cache 做了量化感知训练；QSA 的索引器缓存则可用 FP8。

vLLM 团队给出的部署账是：一个一百万 token 上下文的 NVFP4 KV Cache 约占 8 GiB；如果 40 层都使用 BF16 完整注意力，同等上下文约需 80 GiB。这个十倍差距不能全部归功于“稀疏注意力”四个字，它同时来自两个变化：需要 KV Cache 的层从 40 层降到 10 层，缓存精度又从 BF16 降为模型原生训练过的 NVFP4。

8 GiB 也只是上下文缓存，不包括模型权重、视觉编码器、CUDA 工作区和并发请求。vLLM 的官方配方列出的权重账如下：

| 检查点 | GPU 常驻权重 | 默认放在主机内存的 PLE 表 | 另需考虑 |
| --- | ---: | ---: | --- |
| FP8 | 39.7 GB | 20.5 GB | KV Cache、运行时和视觉输入 |
| BF16 | 72.7 GB | 41 GB | KV Cache、运行时和视觉输入 |

所以“3.8B 激活”和“百万上下文只要 8 GiB KV”都不等于消费级显卡可以无压力运行完整模型。前者主要省计算，后者主要省上下文状态；完整权重仍要在 GPU、主机内存或量化后的本地文件之间找到位置。

## 20.5B 参数为什么可以不常驻 GPU

Qwen4 在第 2 层加入 Per-Layer N-gram Embedding（PLE）。配置中有一张 10,000,000 行、宽度 2,048 的参数表，使用当前 token 附近的 bigram 和 trigram 做哈希查询。它很像一本巨大的短语词典：遇到常见的局部组合时直接查表，再通过门控投影和短卷积把结果写回残差流。

这张表大约贡献 20.5B 参数，却不是每个 token 都遍历 20.5B 个参数。一次只读取少量行，vLLM 可以把整张表放在主机内存，再异步预取需要的行，与 GPU 计算重叠。它增加了模型容量，却没有按同样比例增加每 token 的矩阵乘法和 GPU 常驻权重。

交换条件是系统不再只有“显存够不够”一个瓶颈。主机内存容量、内存带宽、CPU 到 GPU 的传输和预取命中都会影响实际速度。数据中心 GPU 上的官方结果，不能直接外推到内存较慢或 PCIe 条件不同的工作站。

## MTP 是草稿员，不是免费得到三倍速度

Qwen4 还带有一个约 2B 参数的 Multi-Token Prediction 模块。vLLM 的配方让它一次提出 3 个草稿 token，再交给主模型验证。若草稿连续被接受，一次主模型前向可以确认多个输出；若经常被拒绝，草稿计算就会变成额外开销。

项目方在一张 NVIDIA B300 上使用 FP8 检查点、单请求、SPEED-Bench 提示和推荐采样参数，报告了 514 token/s。这个数字说明特定软硬件组合已经能高效运行，不是普通工作站的预期速度，也不是本站独立复现。批大小、输入长度、采样配置、MTP 接受率、KV 精度和 GPU 架构都会改变结果。

## 不下载权重，先核对配置是否符合描述

完整权重很大，但架构配置只有几 KB。下面的 Python 只使用标准库读取官方 `config.json`，核对层数、QSA 预算、MoE 路由和原生上下文。它不会下载模型权重，也不会运行推理。

代码已在 Python 3.12.16 下实际运行：

```python
import json
from urllib.request import urlopen

URL = (
    "https://huggingface.co/Qwen/Qwen4-35B-A3B/"
    "resolve/main/config.json"
)

with urlopen(URL, timeout=30) as response:
    text = json.load(response)["text_config"]

layers = text["layer_types"]
qsa_layers = layers.count("full_attention")
gdn_layers = layers.count("linear_attention")
selected_tokens = text["indexer_budget"]
block_size = text["indexer_compress_ratio"]
selected_blocks = selected_tokens // block_size

assert len(layers) == text["num_hidden_layers"] == 40
assert (gdn_layers, qsa_layers) == (30, 10)
assert selected_blocks == 512
assert text["max_position_embeddings"] == 1_048_576

print(f"layers: GDN={gdn_layers}, QSA={qsa_layers}")
print(
    f"QSA budget: {selected_blocks} blocks x "
    f"{block_size} tokens = {selected_tokens} tokens"
)
print(
    f"MoE: {text['num_experts_per_tok']} routed / "
    f"{text['num_experts']} total + 1 shared"
)
print(f"context: {text['max_position_embeddings']:,} tokens")
```

输出为：

```text
layers: GDN=30, QSA=10
QSA budget: 512 blocks x 4 tokens = 2048 tokens
MoE: 8 routed / 256 total + 1 shared
context: 1,048,576 tokens
```

这一步不能验证模型质量，却能在下载几十 GB 文件前排除几类常见误读：并非 40 层都保存 KV，2,048 是单次稀疏回看的预算而不是总上下文长度，8/256 只描述路由专家，模型仍额外经过共享专家。

## 真正启动时，先按硬件选择路径

Hugging Face 与 Qwen 团队在发布时同步接入了 Transformers、llama.cpp、vLLM、SGLang 和 MLX。选择哪条路径，首先取决于硬件，而不是接口喜好。

- **想在单机上体验文本或图片输入**：优先查看官方 GGUF 的 Q4、Q6、Q8 量化版本，使用 llama.cpp；Apple Silicon 可查看 MLX 转换版本。量化能降低权重空间，但不会让 PLE、上下文和视觉编码成本消失。
- **有 80 GB 级数据中心 GPU**：FP8 配方更现实。vLLM 文档称 H100 可以容纳 FP8 检查点，H200 和数据中心 Blackwell 还可使用官方一百万上下文配方；仍要给主机 PLE 表和运行时留余量。
- **需要生产服务**：使用 vLLM 或 SGLang 的专用 Qwen4 镜像，并同时记录预填充延迟、解码速度、并发数、KV 精度和真实提示分布。不要用一条短提示的 token/s 代替容量规划。
- **硬件不足，只想评估能力**：先用官方 API 或托管 Endpoint 跑自己的任务集，再决定是否下载权重。开放权重降低的是控制和部署门槛，不会自动降低硬件账单。

下面是 Hugging Face 给出的 llama.cpp 入口。它需要先准备相应硬件和足够磁盘，当前环境没有下载权重，因此这里只作为官方复现路径，不把它写成本站已完成的推理实测：

```bash
llama serve -hf ggml-org/Qwen4-35B-A3B-GGUF:Q6_K

# 或进入命令行对话
llama cli -hf ggml-org/Qwen4-35B-A3B-GGUF:Q6_K
```

服务端配方还会启用 `--trust-remote-code`。生产部署不应把它当成无关紧要的开关：固定模型与镜像版本，审查远程代码，并在隔离环境中验证后再升级，避免同一个模型 ID 后续更新改变实际执行代码。

## 它与完整注意力、纯线性注意力有什么区别

| 路线 | 如何保存历史 | 长上下文成本 | 主要边界 |
| --- | --- | --- | --- |
| 每层完整注意力 | 每层保存全部 K/V，并遍历全部历史 | KV Cache 与计算随长度快速增长 | 百万上下文的缓存和计算昂贵 |
| 纯线性注意力 | 把历史压进固定状态 | 状态大小基本不随长度增长 | 难以精确找回很久以前的细节 |
| 滑动窗口注意力 | 只保存最近一段原文 | 成本受窗口大小限制 | 窗口外信息无法直接回看 |
| Qwen4 混合架构 | 30 层固定状态，10 层从全局索引中稀疏回看 | 只有十层需要随上下文增长的 KV；支持的 vLLM/NVIDIA 后端可用 NVFP4 | 依赖索引器选对远程片段 |

QSA 也不是 RAG。RAG 在模型上下文之外从文档库找资料，再把结果放进提示；QSA 只在已经进入上下文的 token 中选择注意位置。外部知识没有被放进这一百万 token 时，稀疏注意力不会凭空检索到它。

## 哪些任务值得试，哪些结论还不能下

Qwen4 更适合长文档、多文件代码、长会话 Agent，以及需要同时处理图像或视频的长程任务。它的混合架构尤其适合这样的负载：大部分历史只需保留压缩趋势，少量远程片段却必须能被精确找回。

但上线前要守住几条边界：

- 1,048,576 是配置与训练支持的原生长度，不代表每个任务在一百万 token 处仍保持同等准确率；应使用自己的远程细节检索、跨段推理和多轮工具任务测试。
- QSA 每次从完整历史块中最多选 2,048 个 token，另加当前未完成块；索引选择错误时，关键证据不会进入注意力计算。
- 3.8B 激活参数不代表 3.8B 模型的显存和延迟；主模型权重、PLE、MTP、视觉编码器和缓存都要单独计账。
- PLE 默认卸载到主机内存会降低 GPU 占用，却可能把瓶颈移到系统内存和传输路径。
- 发布首周的框架支持仍很新，量化、工具调用、视觉输入和百万上下文不一定在每个后端都具有相同功能与性能。
- 模型卡的能力比较来自 Qwen 团队，vLLM 的速度与内存数字来自指定硬件和配方；它们能说明项目方完成了什么，不能代替独立评测。

Qwen4-35B-A3B 最有意思的地方，是它没有用一种机制包办所有记忆。GDN 保存持续更新的摘要，QSA 提供稀疏但精确的回看，PLE 用主机中的大词组表增加局部容量，MoE 控制每个 token 的计算路径，MTP 再尝试提前写出草稿。每一层都省下一部分成本，也引入一条新的失败路径。

判断它是否值得上手，不能只看“A3B”或“一百万上下文”两个标签。先核对权重和缓存能否放下，再用真实长任务测索引是否找得到关键片段，最后测主机内存、并发和 MTP 接受率共同决定的端到端延迟。能装下百万 token 是架构成果，能否在你的任务上可靠利用它，仍要靠自己的证据回答。

## 原始资料

- [Hugging Face：Welcome Qwen 4](https://huggingface.co/blog/qwen4)
- [Qwen4-35B-A3B 官方模型卡](https://huggingface.co/Qwen/Qwen4-35B-A3B)
- [Qwen4-35B-A3B 官方 config.json](https://huggingface.co/Qwen/Qwen4-35B-A3B/blob/main/config.json)
- [Qwen4 官方仓库与发布记录](https://github.com/QwenLM/Qwen4)
- [vLLM：Qwen4-35B-A3B Day-0 Support](https://vllm.ai/blog/2026-12-04-qwen4-35b-a3b)
- [vLLM 官方 Qwen4 部署配方](https://recipes.vllm.ai/Qwen/Qwen4-35B-A3B)
- [Transformers 的 Qwen4 模型文档](https://huggingface.co/docs/transformers/main/model_doc/qwen4)
