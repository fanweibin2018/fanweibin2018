---
title: 'Universal Brain Model：五类脑信号如何交给同一个 Transformer'
date: 2026-12-11
slug: 'meta-universal-brain-model-multimodal-neural-signals'
author: 范伟彬
description: 'Meta FAIR 开放 Universal Brain Model，用设备专属输入层和共享 Transformer 统一编码 EEG、MEG、iEEG、fMRI 与 fNIRS。本文拆解它的时空 Token、掩码预训练和刺激表征目标，并说明公开权重与论文结果之间的差距。'
source: 'https://aidemos.atmeta.com/universal-brain/'
categories:
  - 人工智能
  - 技术
  - 开源
  - AI 科研
tags:
  - Meta FAIR
  - Universal Brain Model
  - EEG
  - MEG
  - fMRI
  - NeuralBench
---

# Universal Brain Model：五类脑信号如何交给同一个 Transformer

12 月 9 日，Meta FAIR 开放了 Universal Brain Model（UBM）的论文、代码和四档权重。它试图解决的不是“用脑信号生成一句话”这样单独的任务，而是一个更基础的问题：能不能让同一个主干模型读取 EEG、MEG、颅内 EEG、fMRI 和 fNIRS 五类形态差异很大的脑活动记录，再针对分类、回归和检索等任务做适配。

项目上线约两天后，GitHub API 在 12 月 11 日早晨显示仓库已有 1,099 个 Star 和 126 个 Fork。这个快照只能说明它迅速吸引了注意，不能证明模型已被广泛采用，更不能验证论文中的性能结论。真正值得关注的是它提出了一套具体的统一方法：**五类设备保留各自的输入“翻译器”，时间、空间位置和设备类型被写进 Token，后面则共用一个 Transformer。**

这不像把五种原始文件直接拼在一起训练，更像给制式不同的仪器各接一个转接头，把数据翻译成统一格式的卡片，再交给同一位分析员阅读。

## 五种设备看到的不是同一种东西

“脑信号”只是一个宽泛称呼。五种设备的测量对象、速度和空间结构都不同：

| 设备 | 主要记录内容 | 统一预处理后的采样率 | 一个 Token 覆盖的时间 |
| --- | --- | ---: | ---: |
| EEG | 头皮电活动 | 200 Hz | 单通道 0.5 秒 |
| MEG | 头部周围的磁场 | 200 Hz | 单传感器 0.5 秒 |
| iEEG | 脑内或脑表面的电活动 | 500 Hz | 单接触点 0.5 秒 |
| fMRI | 血氧水平变化 | 1 Hz | 单脑区 2 秒 |
| fNIRS | 近红外光测得的血红蛋白变化 | 5 Hz | 单源—探测器对 2 秒 |

EEG 和 MEG 变化快，但空间定位相对粗；fMRI 的时间分辨率低，却覆盖大量皮层和皮层下区域；iEEG 信号直接、速度快，但需要侵入式电极；fNIRS 又有自己的光源、探测器和 HbO/HbR 通道结构。

因此，统一模型不能假设“第 17 个通道”在不同数据里代表同一个位置，也不能把 200 Hz 的 EEG 与 1 Hz 的 fMRI 直接切成同样长度的数组。UBM 的统一发生在 Token 层，而不是原始波形层。

## 每种设备先走自己的入口

UBM 为五类设备各保留一个 tokenizer。EEG、MEG 和 iEEG 的时间片经过卷积投影，fNIRS 使用线性投影；fMRI 则把 fs_LR 91k grayordinates 聚合到 360 个 Glasser 皮层区域和 47 个皮层下区域，再为不同区域做输入投影。

每个 Token 不只有信号数值，还会加上三类“地址”：

1. 时间片在窗口中的时间；
2. 传感器、接触点或脑区在统一 MNI 空间中的三维位置；
3. 设备类型，以及能取得时的传感器方向、线圈类型、解剖区域等信息。

如果把 Token 比作快递包裹，信号片段是包裹内容，时间和三维位置是收发地址，设备嵌入则是运输方式。共享 Transformer 不必猜一段数值来自头皮电极还是 fMRI 脑区，因为这些信息已随 Token 一起送入。

这种设计统一的是“带时间和空间坐标的脑活动片段”，没有抹掉设备差异。新增一种设备时，也仍然需要为它定义预处理、空间表示、切片方式和输入投影。

## 遮住 75% 的脑信号，让模型补回来

预训练采用 masked autoencoder。每个窗口中，75% 的脑 Token 被随机遮住，共享编码器只读取剩余 25%；随后一个四层解码器尝试恢复被遮住的目标。

EEG、MEG、iEEG 和 fNIRS 的主要目标是预测信号片段经过残差向量量化后的离散代码，同时补充幅度等统计量；fMRI 直接回归被遮住的片段，iEEG 还会额外回归片段本身。因此，“恢复隐藏脑信号”是便于理解的概括，但不能理解成五类设备都在逐点回归原始波形。

论文所用预训练语料合计 113,100 小时，来自 526 项公开研究。按研究分别统计时包含 38,100 名受试者，其中 iEEG 与 EEG 占了大部分时长。团队没有简单按原始小时比例抽样，而是提高了 MEG、fMRI 和 fNIRS 等较小数据源的抽样权重，避免共享模型几乎只学会处理数据量最大的设备。

## 不只猜信号，还猜参与者正在看什么、听什么

部分实验记录包含同步呈现的文字、声音、图片或视频。UBM 把这些刺激分别交给 Llama-3.2-3B、w2v-BERT 2.0 和 DINOv2-L，形成每 50 毫秒一组的刺激表征。

训练时，这些刺激 Token 被全部遮住，编码器只能根据脑活动预测它们。模型学习的是脑活动与外部刺激表征之间的关系，行为和临床标签并不是预训练目标。

论文消融实验显示，加入刺激预测后，五类设备的综合分数都有提升，其中 MEG 和 fMRI 的提升达到论文使用的显著性标准。不过刺激只出现在约 3% 的预训练小时中，而且结果来自项目团队自己的实验，不能外推为“模型已经理解人的思想”。

掩码信号恢复与刺激预测承担了不同角色：前者学习脑活动内部的时空结构，后者给表示增加与外部世界对齐的方向。

## NeuralBench 的第一名意味着什么

团队同时扩展了 NeuralBench：99 个公开数据集组成 74 个计分任务，按设备展开为 132 个“任务—设备”组合，约覆盖 15,200 名受试者。任务从视觉、听觉和运动，到睡眠分期、癫痫事件检测与部分临床分类。

论文报告，308M 编码器参数的 UBM Large 在五类设备的综合分数上均排名第一，并在 73% 的任务—设备组合中进入前三。它领先的是论文纳入比较的 60 个既有模型。评估不只使用线性分类器，还比较了 attentive probe、LoRA 和全量微调；团队发现，简单线性探针经常丢失 Token 中局部于特定通道或时间的信息，attentive probe 和 LoRA 更接近全量微调结果。

这些数字需要带着几个条件阅读：

- NeuralBench 与 UBM 由同一团队在同一工作中发布，尚不是独立第三方验证；
- 95 个任务—设备组合对应的数据集被完全排除在预训练之外，其余 37 个组合留出了测试和验证记录，但部分基准训练数据与预训练数据仍有重合；
- headline metric 的下游适配取三个随机种子的均值，但每个预训练配置只训练了一个种子；
- 论文中的主结果来自 308M 参数 Large，而这个版本尚未开放。

所以，“五类设备综合第一”说明这套统一架构值得继续验证，不能写成它已取代每个领域的专用模型。论文也承认，临床与个人特征类任务仍明显较弱，fNIRS 和 MEG 评测轨道规模较小，未来还需要私有盲测集来降低对公开基准过拟合的风险。

## 先验证安装，再看一次前向会经过什么

项目要求 Python 3.12 或更高版本。在只有 CPU 的环境中，先安装 PyTorch 的 CPU wheel，可以避免默认解析器下载数 GB 的 CUDA 依赖。下面这组安装和导入检查已在 Python 3.12.16 环境实际执行：

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install --index-url https://download.pytorch.org/whl/cpu \
  torch torchaudio torchvision
python -m pip install universal-brain==0.1.1
python - <<'PY'
import sys
import torch
import universal_brain

print("python", sys.version.split()[0])
print("torch", torch.__version__)
print("cuda_available", torch.cuda.is_available())
print("universal_brain_import", "ok")
PY
```

实际输出为：

```text
python 3.12.16
torch 2.15.0+cpu
cuda_available False
universal_brain_import ok
```

xtiny 的权重文件约 176 MiB，但 Python、PyTorch、MNE 和项目依赖本身也会占用内存，不能只按权重文件大小估算运行条件。

下面是按官方 `load_processor` 与 `load_encoder` 接口整理的**前向流程示意**。它不下载真实患者数据，而是构造 8 个标准位置、60 秒长的随机 EEG，再取其中一个 8 秒窗口。随机噪声没有神经科学含义，不能用于评价模型准确率。

```python
import mne
import numpy as np
import torch

from universal_brain import load_encoder, load_processor

channels = ["Fz", "Cz", "Pz", "Oz", "C3", "C4", "P3", "P4"]
sample_rate = 250.0
raw_seconds = 60

info = mne.create_info(channels, sample_rate, ch_types="eeg")
signal = 1e-5 * np.random.default_rng(0).standard_normal(
    (len(channels), int(sample_rate * raw_seconds))
)
raw = mne.io.RawArray(signal, info, verbose=False)
raw.set_montage("colin27_1020")

processor = load_processor("xtiny", device="eeg")
encoder = load_encoder("xtiny", device="eeg", progress=False).eval()
inputs = processor(raw, starts=[0.0], duration=8.0)

with torch.inference_mode():
    tokens = encoder(**inputs)

print("signal:", tuple(inputs["x"].shape))
print("positions:", tuple(inputs["channel_positions"].shape))
print("tokens:", tuple(tokens.shape))
print("finite:", bool(torch.isfinite(tokens).all()))
```

这段完整前向没有被本文声称为已运行通过。本次验证环境在 MNE 开始滤波后，以及绕过 processor 直接加载 xtiny 权重时，都因共享环境可用内存不足被系统以退出码 137 终止；这说明依赖与资源要求值得提前检查，却不能据此判断模型接口有问题。官方仓库另提供五个使用真实公开数据的 CPU 教程，适合在内存更充足的环境或 Colab 中继续复现。

按照公开配置，预处理会把 250 Hz 输入重采样到 200 Hz，得到一个窗口、8 个通道、1,600 个采样点。8 个通道各被切成 16 个 0.5 秒片段，因此理论输出是 128 个 Token；xtiny 的编码宽度也是 128。

这里最值得检查的不是随机数据“预测了什么”，而是输出形状是否符合 `通道数 × 时间片数`，以及全部数值是否有限。真实任务还需要经过相同预处理的目标数据、严格的数据划分和下游读取头；直接对 Token 求平均只会得到一个粗略窗口向量，不会自动产生睡眠阶段、图像类别或临床结论。

## 它适合哪些任务

UBM 更像一个通用特征底座，而不是开箱即用的脑机接口应用。比较合适的方向包括：

- 标注数据不多时，为分类、回归或检索任务提取预训练表示；
- 比较同一任务在 EEG、MEG 等不同设备上的迁移效果；
- 用 attentive probe、LoRA 或微调适配新的研究数据集；
- 在统一协议下与其他脑信号基础模型做基准比较；
- 研究多设备联合训练是否能帮助数据稀缺的模态。

单设备专用模型仍有明显价值。它们可以针对特定传感器结构、采样方式和任务加入更强的归纳偏置，依赖也往往更少。UBM 的优势是一个主干、统一接口和跨设备预训练；代价则是输入约束复杂，完整验证昂贵，而且共享表示未必对每个任务都有收益。论文消融中，联合训练相对单设备训练在 MEG 与 iEEG 上显著更好，fMRI 却略低且差异不显著。

如果手头只有一种设备、一个成熟任务和足够标注数据，先比较专用基线通常比直接假设通用模型更稳妥。

## 开放权重与论文模型之间有一道不能省略的差距

项目目前开放 xtiny、tiny、small 和 base 四档编码器，编码器参数量分别为 1.6M、5.3M、21M 和 85M。算上五种设备的输入投影后，参数量分别约为 46M、50M、66M 和 130M。

但 v0.1 权重只使用“获准随发布公开”的一部分预训练研究，按 90,000 步的 scaling recipe 训练，并不是论文主结果所用的运行。论文中的 Large 有 308M 编码器参数，连输入层约 354M，使用八张 H100 训练 396,000 步；它仍标注为 coming soon。

这意味着读者现在下载 xtiny 或 base 后，不能期待复现论文中 Large 的五设备第一名。公开权重适合验证接口、抽取表示和建立自己的下游对照，论文成绩则要等对应检查点、完整配置或第三方复现后才能更严格地比较。

还有几条边界同样重要：

- 代码使用 MIT 许可证，模型权重是 CC BY-NC 4.0，不能按 MIT 许可证用于商业项目；
- 模型卡明确排除临床诊断、监测、针对个人的决策，以及推断个人特质、精神状态或健康状况；
- 公开研究数据的人群、设备和实验范式不能代表所有现实环境；
- 临床评估都是回顾性研究，不能直接推导为医疗部署能力；
- 真实使用前必须在目标人群、目标设备和目标任务上重新验证。

Universal Brain Model 最有价值的地方，不是把五类脑记录变成了“同一种数据”，而是给它们建立了一种共同表达方式：设备专属入口处理物理差异，统一的时间与空间地址保留测量语境，共享 Transformer 再从大规模异构记录中学习可迁移表示。

这条路线是否最终胜过每个领域的专用模型，还需要公开 Large 权重、更多独立基准和真实研究复现来回答。但它已经把“跨设备脑信号基础模型”从一个抽象愿景，推进成了可以安装、检查接口并接入下游实验的工程项目。

## 原始资料

- [Meta FAIR：Universal Brain Model 项目页](https://aidemos.atmeta.com/universal-brain/)
- [Universal Brain Model 论文](https://github.com/facebookresearch/universal-brain/blob/main/paper/universal_brain_model.pdf)
- [Universal Brain Model 源码与教程](https://github.com/facebookresearch/universal-brain)
- [Hugging Face：Universal Brain Model Tiny 模型卡](https://huggingface.co/facebook/universal-brain-tiny)
- [NeuralBench 官方文档](https://facebookresearch.github.io/neuroai/stable/neuralbench/)
