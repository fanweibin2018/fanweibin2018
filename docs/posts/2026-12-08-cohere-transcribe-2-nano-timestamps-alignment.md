---
title: 'Cohere Transcribe 2 Nano：一次编码怎样同时完成转写与逐词对齐'
date: 2026-12-08
slug: 'cohere-transcribe-2-nano-timestamps-alignment'
author: 范伟彬
description: 'Cohere Transcribe 2 Nano 复用同一次 FastConformer 编码完成转写与逐词时间戳，并能在给定文稿时作为强制对齐器。本文拆解 80 毫秒 CTC 粗定位与 10 毫秒边界细化，并用 450M 开放权重实际验证本地用法与限制。'
source: 'https://cohere.com/research/papers/cohere-transcribe-2-0-robust-speech-recognition-with-timestamps-2026-12-07'
categories:
  - 人工智能
  - 技术
  - 开源
  - 语音识别
tags:
  - Cohere Transcribe 2
  - ASR
  - Forced Alignment
  - CTC
  - FastConformer
  - Transformers
---

# Cohere Transcribe 2 Nano：一次编码怎样同时完成转写与逐词对齐

Cohere 在 12 月 7 日发布了 Transcribe 2 系列：一个约 2B 参数的完整模型和一个约 450M 参数的 Nano，均以 Apache 2.0 许可开放权重，支持 14 种语言。Nano 的体量已经适合在普通开发环境里验证，不必先准备数据中心 GPU。

这次更新真正值得关注的不是“又多了一个把声音变成文字的模型”，而是它把三个经常被拆开的任务放进了同一套编码结果里：生成转写、给识别结果标注逐词时间戳，以及为一份已知文稿寻找对应的音频位置。后两项决定了字幕能否贴准画面、播客搜索能否跳到原句，以及录音与正式文稿能否自动校准。

我实际下载了 Transcribe 2 Nano 的官方权重，在 CPU 环境跑通了官方英文样例、10 毫秒逐词时间戳，以及 `verbatim` 与 `clean` 两种转写模式。它确实已经能用，但当前 Transformers 支持仍在主分支，原生流式、说话人分离和自定义词表也都不在能力范围内。它更像一个可复用的离线语音处理组件，而不是一套开箱即用的会议系统。

## 转写、时间戳和强制对齐不是同一件事

三类任务都读取同一段声音，输入条件和输出却不同：

| 任务 | 已知信息 | 要求模型输出 | 常见用途 |
| --- | --- | --- | --- |
| 语音识别（ASR） | 只有音频 | 模型听到的文字 | 听写、搜索、内容审核 |
| ASR + 时间戳 | 只有音频 | 文字以及每个词的位置 | 字幕、音频引用、可点击文稿 |
| 强制对齐（Forced Alignment） | 音频和一份给定文稿 | 文稿中每个词的位置 | 校准人工稿、配音、训练数据 |

普通 ASR 只回答“说了什么”。强制对齐则像拿着一份台词去听录音：不重新决定台词内容，而是寻找每句话、每个词在时间轴上的位置。如果用两套模型完成这件事，ASR 先听一遍，独立对齐器还要再提取一次声学特征；两套分词和语言覆盖也可能不同。

Transcribe 2 的设计是让解码器、CTC 时间戳头和边界头复用同一次编码器前向。这里的“同一次”只意味着不必再运行一个独立声学编码器，并不表示时间戳没有额外成本：CTC 投影、Viterbi 对齐、边界分类和动态规划仍要工作。

## 从 10 毫秒声学帧到文字

处理流程先把音频转换为 log-Mel 频谱。可以把它理解成一张横轴为时间、纵轴为频率的热力图：模型不直接记住每个波形采样点，而是观察不同频段的能量怎样随时间变化。

Transcribe 2 使用 FastConformer 编码器。输入特征以 10 毫秒为一帧，经过下采样后，编码器每 80 毫秒输出一个表示；轻量 Transformer 解码器再逐步生成文字。这里的下采样很重要：一秒音频不再让后续网络处理 100 个时间位置，而是大约 12.5 个，计算会便宜许多。

代价也很直观。编码器只保留 80 毫秒网格时，单靠它无法精确描述发生在两个网格点之间的词边界。Transcribe 2 因此没有强迫一个时间戳头同时解决“找到大概位置”和“贴准边缘”，而是分成两步。

## 第一步：CTC 在 80 毫秒网格上找大概位置

CTC 时间戳头为每个编码器帧输出一个 token 分布。模型得到转写后，会先做 Unicode NFKC 规范化、大小写折叠并移除标点和符号，再把文本映射到 CTC 词表。随后用 Viterbi 算法在所有保持 token 顺序的路径中，寻找最可能产生这段文字的对齐。

可以把它想成在 80 毫秒一格的时间纸带上排磁贴。文字顺序不能颠倒，空白可以插入，算法负责找到总概率最高的排列。一个词所占 token 的首尾位置合起来，就得到它的时间范围。中文和日文不依赖空格分词，因此官方实现按 token 给时间，而不是宣称能稳定给出语言学意义上的“词”。

这条路径有两个优点：计算相对简单，而且既能对齐模型刚生成的转写，也能对齐用户提供的文稿。vLLM 的服务实现使用的就是这套 80 毫秒 CTC 时间戳。

## 第二步：边界头把位置细化到 10 毫秒

需要更细时间戳时，Transformers 路径还会运行一个小型空洞卷积网络。它把上采样到 10 毫秒的编码器中间表示与原始 log-Mel 特征卷积相加，为每个时间格分别预测“一个词从这里开始”和“一个词在这里结束”的概率。

仅选择每个局部最高点会产生重叠、倒序或零长度词。官方实现使用动态规划，在 CTC 粗定位附近搜索，同时强制满足：词的开始早于结束，所有词单调前进，相邻边界不能互相穿越。CTC 像先把地址定位到街区，边界头再在这个街区里寻找具体门牌；前者限制搜索范围，后者补回下采样丢掉的时间精度。

论文给出的训练也分两阶段：先用转写交叉熵和辅助 CTC 目标训练 ASR；再冻结编码器与解码器，分别训练两个时间戳头。CTC 头采用 Bayes-risk CTC，让有效对齐的概率质量向真实词边界移动；边界头则用二元交叉熵学习开始和结束位置。时间戳阶段覆盖 14 种支持语言，使用约 1.5 万小时带词级时间监督的数据。

## 它与“ASR 后接一个对齐器”差在哪里

Transcribe 2 不是第一个能输出逐词时间戳的系统。差别主要在声学编码是否复用，以及精度怎样补回来。

| 路线 | 时间戳从哪里来 | 优点 | 需要接受的边界 |
| --- | --- | --- | --- |
| Whisper 原生 | 模型预测 20 毫秒量化的片段时间 | 不需要另一套模型 | 原生目标不是逐词时间 |
| WhisperX | Whisper 转写后，再用独立音素识别模型对齐 | 能获得逐词位置 | 对齐器要再跑声学模型，且语言覆盖需单独匹配 |
| Qwen3-ASR + ForcedAligner | ASR 与非自回归对齐器配套 | 转写与对齐职责清楚 | 需要单独对齐模型 |
| Transcribe 2 | 同一编码结果接 CTC 头，可选 10 毫秒边界头 | 不重复运行独立编码器；同一模型也可做强制对齐 | 时间戳头、动态规划和边界对齐仍有额外计算；精细边界当前走 Transformers 路径 |

“共享编码”特别适合一段音频需要同时返回文稿与可点击词位置的服务。如果业务已经有成熟 ASR，只偶尔对齐少量文稿，换掉整套识别模型未必比继续使用独立对齐器划算。模型结构更一体化，不等于迁移成本自动消失。

## 在本地跑通 Nano 与逐词时间戳

截至 12 月 8 日，模型实现位于 Transformers 主分支，尚未进入下一个稳定版本。为了让复现不随主分支继续变化，下面把我实际验证的 Transformers 提交固定为 `4d3c8dcf9064055d92f5ff36b6b5e25706cb79c0`，模型快照固定为 `5c711e69110b7a9759876fe2e1ad4d831ab7bdc8`。测试环境是 Python 3.12.16、PyTorch 2.9.1 CPU 版与 TorchAudio 2.9.1 CPU 版；Nano 权重以 BF16 载入 CPU。

```bash
python -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install --index-url https://download.pytorch.org/whl/cpu \
  'torch==2.9.1' 'torchaudio==2.9.1'
python -m pip install accelerate soundfile soxr \
  'transformers @ git+https://github.com/huggingface/transformers.git@4d3c8dcf9064055d92f5ff36b6b5e25706cb79c0'
```

下面使用模型卡提供的固定测试音频。`apply_transcription_request` 会负责读取 URL、构造语言和模式控制 token，并在长音频中维护分块索引；`return_alignment_logits=True` 打开 10 毫秒边界路径。

```python
import torch
from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

MODEL_ID = "CohereLabs/cohere-transcribe-2.0-nano"
MODEL_REVISION = "5c711e69110b7a9759876fe2e1ad4d831ab7bdc8"
AUDIO_URL = (
    "https://huggingface.co/datasets/hf-internal-testing/"
    "dummy-audio-samples/resolve/"
    "fc67780d297bce1a105fd36ec8d4b75aa00a7767/"
    "fleurs_en_us_test_0346.wav"
)

processor = AutoProcessor.from_pretrained(
    MODEL_ID,
    revision=MODEL_REVISION,
)
model = AutoModelForSpeechSeq2Seq.from_pretrained(
    MODEL_ID,
    revision=MODEL_REVISION,
    device_map="auto",
)

inputs = processor.apply_transcription_request(
    AUDIO_URL,
    language="en",
).to(model.device, dtype=model.dtype)

with torch.inference_mode():
    outputs = model.generate(
        **inputs,
        return_alignment_logits=True,
    )

transcripts = processor.decode(
    outputs.sequences,
    skip_special_tokens=True,
    audio_chunk_index=inputs["audio_chunk_index"],
)
timestamps = processor.align_word_timestamps(
    transcripts,
    outputs.alignment_logits,
    inputs["attention_mask"],
    language="en",
    audio_chunk_index=inputs["audio_chunk_index"],
)

print(transcripts[0])
for word in timestamps[0]["chunks"][:4]:
    print(word)
```

本地输出的开头是：

```text
Their thermal behavior is not as steady as large caves on Earth ...
{'text': 'Their', 'timestamp': (0.98, 1.14)}
{'text': 'thermal', 'timestamp': (1.14, 1.58)}
{'text': 'behavior', 'timestamp': (1.58, 2.27)}
{'text': 'is', 'timestamp': (2.76, 2.92)}
```

这个实验验证的是权重、处理器、生成和逐词对齐能在当前依赖组合下连通，不是速度评测。CPU 线程数、音频解码、模型载入、批大小和数据类型都会改变耗时，不能用一条短音频推断生产吞吐。

## clean 模式不是事后删除“uh”

模型还把转写风格做成了解码条件。`verbatim` 保留填充词、重复和口误，适合法律记录或需要忠实还原的场景；`clean` 在解码时就输出整理后的文字，更接近听写结果。训练数据同时包含带与不带停顿、假启动和填充词的目标，模型根据控制 token 选择输出方式，而不是生成后再用字符串规则删除几个词。

我用官方天气样例分别运行两种模式。下面代码沿用上一段已经加载的 `processor` 与 `model`，只改变 `transcript_mode`：

```python
audio = (
    "https://huggingface.co/datasets/hf-internal-testing/"
    "dummy-audio-samples/resolve/"
    "fc67780d297bce1a105fd36ec8d4b75aa00a7767/"
    "bcn_weather.mp3"
)

for mode in ("verbatim", "clean"):
    inputs = processor.apply_transcription_request(
        audio,
        language="en",
        transcript_mode=mode,
    ).to(model.device, dtype=model.dtype)
    with torch.inference_mode():
        output_ids = model.generate(**inputs)
    text = processor.decode(
        output_ids,
        skip_special_tokens=True,
        audio_chunk_index=inputs["audio_chunk_index"],
    )[0]
    print(f"{mode}: {text}")
```

实测结果如下。`clean` 去掉了两个 `uh`，也把重复的 `go go` 合并为一个 `go`：

```text
verbatim: Yesterday it was, uh, 35 degrees in Barcelona, but today the
temperature will go go down to minus, uh, 20 degrees.

clean: Yesterday it was 35 degrees in Barcelona, but today the
temperature will go down to minus 20 degrees.
```

这种整理会改变原话。做证据保全、访谈研究或合规记录时应保留 `verbatim`；只有在读者更关心通顺文字时才选择 `clean`，不能把两种结果混为同一份逐字稿。

## 官方数字该怎样读

发布材料同时列出了公共榜单结果与 Cohere 自己运行的评测。WER 和 CER 分别是词错误率与字错误率，越低越好；RTFx 表示单位时间能处理多少倍时长的音频，衡量吞吐而不是单请求延迟。下面只保留能影响选型的几项：

| 指标 | 2B | Nano（450M） | 应怎样理解 |
| --- | ---: | ---: | --- |
| Open ASR Leaderboard 七个公开英语集合平均 WER | 4.39% | 5.22% | 采用榜单 v1.18.0 的已发布结果，不是本文独立复现 |
| FLEURS 14 种语言平均错误率 | 2.99% | 4.51% | 日、韩、中用 CER，其余用 WER；属于 Cohere 的统一运行 |
| SwitchLingua 八组混合语言平均错误率 | 7.05% | 14.91% | 日、韩、中用 CER，其余用 WER；Nano 明显弱于 2B |
| vLLM 长音频 ASR 吞吐（不含词时间戳） | 4,310 RTFx | 8,120 RTFx | 一张 80GB H100、128 并发、约 41.2 小时音频的官方服务测试，不是单请求延迟 |
| vLLM 长音频 ASR 吞吐（含 80 毫秒词时间戳） | 3,969 RTFx | 6,115 RTFx | 同一官方服务测试；加入 CTC 时间戳后的吞吐 |

这些结果能证明项目方做了什么，以及 Nano 在体量和吞吐上的设计取舍，不能直接证明任意口音、麦克风和行业术语都能获得同样错误率。尤其是吞吐测试使用完整的 Earnings-22 录音、16 个 vCPU、指定 vLLM 镜像和高并发；把 8,120 RTFx 当成笔记本或实时听写速度会完全误读测试。

实际选型可以先按任务分流：普通单语离线转写、边缘设备探索或大批量初筛，可先测 Nano；混合语言、术语密集或准确率余量更重要时，应把 2B 纳入同一数据集比较。官方数字只能提供假设，自己的录音才是验收集。

## 上线前要守住的七条边界

1. **没有原生流式解码。** 模型处理离线音频。vLLM 可以用 VAD 切段后经 WebSocket 逐段返回，但这不是模型边听边生成 token。
2. **不做说话人分离。** 多人会议仍需外接 diarization 模型，再处理词与说话人的归属。
3. **不接受自由提示与自定义词表。** 可控项主要是语言和 `verbatim` / `clean`；不能靠提示塞入产品名、医学词表或人名清单。
4. **语言只有 14 种。** 支持阿拉伯语、汉语普通话、荷兰语、英语、法语、德语、希腊语、意大利语、日语、韩语、波兰语、葡萄牙语、西班牙语和越南语。超出范围不应因为模型偶尔输出文字就视为受支持。
5. **自动语言判断不适合极短音频。** 模型卡报告，在 4 秒及以上片段中自动模式与显式语言接近；短于 4 秒时应尽量传入语言，VAD 产生的短片段也宜先合并。
6. **10 毫秒是网格分辨率，不是误差保证。** 官方时间戳评测主要覆盖英语、法语和荷兰语；其他语言虽然参与时间戳训练，仍应单独验证。vLLM 当前返回的是 80 毫秒 CTC 时间戳，需要细边界时使用 Transformers。
7. **长音频会被分块。** 官方处理器把超过 35 秒的音频在片段最后 5 秒内寻找低能量点切开，再拼回结果。对连续音乐、交叠发言或几乎没有停顿的录音，要检查切点附近是否丢词或重复。

还有一个现实的依赖风险：这次本地运行中，`align_word_timestamps` 会触发 TorchAudio 强制对齐接口的弃用警告。功能在本次固定版本组合中仍然成功，但生产项目不应每天追随 Transformers 主分支；应固定提交与镜像，在升级 Torch、TorchAudio 或 Transformers 时重跑一组带时间戳的回归音频。

Transcribe 2 Nano 最有价值的地方，是把过去常由“ASR 模型 + 对齐模型 + 文本清理规则”组成的流水线，收进一套共享编码的模型接口。450M 权重让开发者能先在本地检查真实录音，再决定是否需要 2B、vLLM 服务或外部说话人分离。

最稳妥的上手方式，是先拿自己的噪声、口音、短句、多人和长录音组成小型测试集，同时检查文字错误、词边界误差和切块处连续性，而不是只听一段清晰英文样例就下结论。

## 原始资料

- [Cohere：Transcribe 2 发布说明](https://docs.cohere.com/v2/changelog/transcribe-2)
- [Cohere Transcribe 2 技术报告](https://cohere.com/research/papers/cohere-transcribe-2-0-robust-speech-recognition-with-timestamps-2026-12-07)
- [Cohere Transcribe 2 Nano 模型卡（本文使用的快照）](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano/blob/5c711e69110b7a9759876fe2e1ad4d831ab7bdc8/README.md)
- [Cohere Transcribe 2 2B 官方模型卡](https://huggingface.co/CohereLabs/cohere-transcribe-2.0)
- [Transcribe 2 Nano 的 vLLM 服务仓库](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano-vllm)
- [Transformers：Cohere ASR v2 文档](https://huggingface.co/docs/transformers/main/en/model_doc/cohere_asr_v2)
- [本文复现固定的 Transformers 提交](https://github.com/huggingface/transformers/tree/4d3c8dcf9064055d92f5ff36b6b5e25706cb79c0)
- [Whisper 技术论文](https://arxiv.org/abs/2212.04356)
- [WhisperX 论文与源码](https://github.com/m-bain/whisperX)
- [Qwen3-ForcedAligner-0.6B 模型卡](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B)
