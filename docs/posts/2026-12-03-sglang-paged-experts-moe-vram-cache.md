---
title: 'SGLang Paged Experts：把显存变成 MoE 专家权重缓存'
date: 2026-12-03
slug: 'sglang-paged-experts-moe-vram-cache'
author: 范伟彬
description: 'SGLang 公布了 Paged Experts 的完整实现与测量。本文解释 K 槽、LRU 换入、CUDA Graph 预搬运，以及 KV Cache、主机内存和 NVMe 如何共同决定大 MoE 模型能否在单张消费级 GPU 上实用运行。'
source: 'https://www.lmsys.org/blog/2026-12-02-paged-experts/'
categories:
  - 人工智能
  - 技术
  - 开源
  - 模型推理
tags:
  - SGLang
  - Paged Experts
  - MoE
  - GPU Memory
  - NVMe
  - Model Serving
---

# SGLang Paged Experts：把显存变成 MoE 专家权重缓存

MoE 模型每个 token 只调用少数专家，但部署时通常仍要为全部专家权重准备空间。12 月 2 日，SGLang 团队公开了 Paged Experts 的完整技术拆解：每层只让一部分专家常驻 GPU，其余放在锁页主机内存，容量再不够时还能落到 NVMe；路由选中但不在显存的专家，才按需搬回 GPU 计算。

这项功能本身不是 12 月 2 日才出现。核心代码在 10 月 19 日合入，11 月 2 日发布的 SGLang v0.5.23 已把它作为可选能力交付。此次新材料的价值在于把三层存储、CUDA Graph 内的换页路径、显存分配方式和测试条件完整公开，也清楚展示了“模型能启动”与“交互体验可用”之间的距离。

## MoE 省了计算，却没有自动省下权重空间

以 Qwen3-30B-A3B 为例，每个 MoE 层有 128 个路由专家，每个 token 只选 8 个。4 位 GPTQ 权重约 17 GB，已经超过不少 16 GB 显卡的可用显存；FP8 版本约 31 GB，差距更大。

这正是 MoE 容易让人误判的地方。稀疏路由减少的是当前 token 要执行的矩阵乘法，不代表其余专家权重可以消失。下一个 token 可能选择另一组专家，服务端必须让它们随时可用。本站此前在 [MoE 为什么省计算却不省显存](/posts/2026-10-04-kolibri-moe-active-parameters-memory) 中拆过这两本账，Paged Experts 则给出了一种新的工程答案：不再要求所有专家同时留在显存，而是让显存保存当前工作集。

## 一层 MoE 变成“路由器 + K 个槽位 + 后备仓库”

Paged Experts 在每个 MoE 层只建立 `K` 个 GPU 槽位，而模型仍有 `E` 个专家。不启用磁盘层时，完整的 `E` 份专家权重保存在锁页主机内存中；路由器也仍然在全部 `E` 个专家上做选择，没有为了省显存缩小候选范围。

每个解码步骤大致经过四步：

1. 路由器照常选出当前 token 的 `top_k` 个专家；
2. GPU 上的 decide 内核检查这些专家是否已经占据槽位；
3. 命中者原地使用，缺失者通过 PCIe 搬入，并替换本步不需要的最近最少使用专家；
4. 专家编号被映射为槽位编号，原有 fused-MoE 内核仍在 GPU 上完成计算。

若一个批次同时需要的不同专家超过 `K`，实现会退回 eager 路径分波执行，而不是丢掉部分路由结果。模型输出仍然正确，但这一步不能继续享受同一张捕获图的性能优势。

它很像操作系统的虚拟内存：专家是一块固定大小的“页”，槽位是物理内存，缺失专家会产生一次“缺页”。区别在于，这里不是把计算交给 CPU。主机内存只保存后备权重，真正的专家矩阵乘仍然发生在 GPU。

SGLang 还把 decide 和 copy 内核放进解码步骤的 CUDA Graph。这样每次 replay 都由 GPU 自己决定搬哪些专家，不需要 CPU 先读回路由结果再逐次发起复制。对使用普通 softmax top-k 路由的模型，侧流还会提前运行下一层的路由器，最多预搬三个预测会用到的专家；若搬运能在下一层使用前完成，它便可与上一层计算重叠，隐藏一部分复制延迟。

## 为什么缓存少量专家可能命中大多数路由访问

若每个专家被均匀选择，Qwen3-30B-A3B 只保留 91/128 个专家时，理论未命中率会是 28.9%。项目团队在关闭提前搬运、单请求运行的路由轨迹中，按每个被选专家统计的实际未命中率却只有 0.8%；这不是请求失败率。原因并不神秘：连续 token 通常围绕同一段内容生成，路由选择也有明显局部性，热门专家会被反复使用。

但“热门专家”不是一张永久名单。在 Qwen3-Next-80B 的官方实验中，三条普通文本提示每层只触及 512 个专家中的 169 个；加入代码、数学、JSON、德语和法语后，12 条混合提示会触及 450 个。固定集合在这种混合轨迹中的命中率会下降，因此 Paged Experts 维护的是随工作负载变化的 LRU 工作集，而不是发布前离线挑一组专家钉死在显存里。

换页增加的成本可以写成一笔很直观的字节账：

```text
每 token 搬运字节数
= 未命中率(K) × top_k × MoE 层数 × 单个专家字节数
```

下面的标准库 Python 使用官方 CUPTI 轨迹中的搬运量和耗时，计算有效链路带宽与复制时间占整个解码步骤的比例。它不会运行模型，只复核这两项派生指标；代码已在本文环境实际执行。

```python
cases = [
    ("Qwen3-30B GPTQ", 7.4, 0.195, 4.376),
    ("Qwen3-30B FP8", 179.0, 3.525, 9.824),
]

for name, copied_mb, copy_ms, step_ms in cases:
    bandwidth_gbps = copied_mb / copy_ms  # MB/ms 等价于十进制 GB/s
    copy_share = copy_ms / step_ms
    print(
        f"{name}: {bandwidth_gbps:.1f} GB/s, "
        f"copy share={copy_share:.1%}"
    )
```

实际输出为：

```text
Qwen3-30B GPTQ: 37.9 GB/s, copy share=4.5%
Qwen3-30B FP8: 50.8 GB/s, copy share=35.9%
```

两组模型使用同一台机器，复制占比却相差很大。分页不是一个固定比例的税：模型格式、可保留的 K、路由局部性和 PCIe 链路共同决定它是否只是零头，还是已经成为主要瓶颈。

## KV Cache 和专家槽位在争同一块显存

`--paged-experts-num-resident auto` 并不是先尽量塞专家。SGLang 会先兑现 KV Cache 的容量，再把静态显存预算的剩余部分分给每层专家槽位。因此，更长上下文或更多并发意味着 K 变小、换页变多；减少 KV 容量则能让更多专家常驻。

官方在 RTX 5070 Ti 16 GB、PCIe 5.0 x16 和 62 GB 主机内存上给出的 Qwen3-30B-A3B GPTQ 曲线如下。吞吐为项目团队在指定 nightly、预热后用 8 条 ShareGPT 提示逐条生成 256 个 token 得到的单流中位数，并非本站独立实测：

| KV Cache 总容量 | 每层常驻专家 K/E | 解码吞吐 |
| ---: | ---: | ---: |
| 10,240 token | 91/128 | 241.5 tok/s |
| 16,384 token | 84/128 | 238.3 tok/s |
| 40,960 token | 62/128 | 218.3 tok/s |
| 65,536 token | 44/128 | 183.1 tok/s |

这张表不只是说明“上下文越长越慢”。它揭示了两种不同显存消费者的联动：KV Cache 多占一部分，专家槽位就少一部分，随后又通过更高的缺页率影响每个输出 token。部署时不能分别估算模型权重和 KV Cache，再假定二者互不干扰。

## NVMe 让 167 GB 模型能启动，也把首 token 延迟写在账单上

当主机内存也放不下全部专家时，SGLang 可以增加第三层：GPU 保存 K 个槽位，锁页内存保存 R 个 host row，NVMe 文件保存全部专家。只在磁盘上的专家先通过 `O_DIRECT` 读入 host row，再复制到 GPU；被淘汰的专家不需要写回，因为 NVMe 上始终保留完整副本。

项目方在同一张 16 GB RTX 5070 Ti、62 GB 内存和 PCIe 5.0 NVMe 上运行 167 GB 的 DeepSeek-V4-Flash，报告单流解码约 13.0 tok/s。这个数字很容易制造“消费级显卡也能轻松跑超大模型”的错觉，首 token 时间提供了必要的另一半信息：约 1500 token 的自然提示会在预填充阶段触及几乎全部专家，读取约 93 GB，TTFT 中位数约 8.9 秒。

也就是说，NVMe 层更像一种容量兜底。它适合离线实验、低频长生成或确认模型能否运行；若业务依赖短提示、低首 token 延迟和高并发，仅看解码 tok/s 会严重高估体验。

## 怎样开始验证，而不是先承诺生产性能

官方最小启动方式只多一个开关：

```bash
python -m sglang.launch_server \
  --model-path Qwen/Qwen3-30B-A3B-GPTQ-Int4 \
  --enable-paged-experts
```

若要复现 10,240-token KV 预算那组配置，官方给出的命令是：

```bash
python -m sglang.launch_server \
  --model-path Qwen/Qwen3-30B-A3B-GPTQ-Int4 \
  --enable-paged-experts \
  --paged-experts-num-resident auto \
  --context-length 4096 \
  --max-running-requests 4 \
  --max-total-tokens 10240 \
  --mem-fraction-static 0.88 \
  --attention-backend triton \
  --disable-radix-cache
```

当前环境没有 NVIDIA GPU，也没有下载模型权重，因此我没有把这段命令写成已完成的模型实测。基础 Paged Experts 已进入 v0.5.23；12 月 2 日文章中的完整结果则固定在 SGLang 主干提交 `1bad592d4c` 和镜像 `lmsysorg/sglang:nightly-dev-cu13-20261121` 上。若目标是复现文章数字，应固定同一提交、驱动、CUDA、模型量化和提示集，而不是直接拿最新版本比较。

一次有意义的小规模验证至少要记录：启动日志里的 K、KV Cache 总 token、主机锁页内存、TTFT、解码 tok/s、并发数和提示类型。官方还特别提示要丢弃冷启动结果、使用自然提示而不是重复拼接文本，并在测试末尾重跑第一组配置，以排除温度或缓存漂移。

## 它与量化、普通卸载和专家并行不是替代关系

| 方案 | 主要做法 | 更适合 | 主要代价 |
| --- | --- | --- | --- |
| 权重量化 | 缩小全部权重 | 模型整体略超显存、希望保持简单 | 需要量化内核，质量与速度取决于格式 |
| SGLang 普通 CPU offload | 每次前向搬运被卸载的权重块 | 稠密层或非专家权重卸载 | 不利用专家工作集的命中，只要被卸载就反复搬运 |
| CPU 专家卸载 | 部分专家留在 CPU 计算 | 更看重容量、CPU 内存带宽尚可 | CPU 计算与内存带宽可能限制速度 |
| 专家并行 | 把专家分散到多张 GPU | 多卡生产服务与较高并发 | 需要多卡和跨卡通信 |
| Paged Experts | 按需或预测换入专家，仍在 GPU 计算 | 单卡、低并发或单流证据最明确、解码占主导 | PCIe/NVMe 搬运、锁页内存与功能限制 |

量化和 Paged Experts 可以叠加：官方最快的示例本来就是 GPTQ、FP8、NVFP4 或 MXFP4 权重。它也不是专家并行的低成本替身；当前实现正是以单 GPU 为边界，张量并行、专家并行、流水线并行和数据并行都会被启动检查拒绝。

## 当前最重要的限制

- **预填充与解码不是同一种负载。** 长提示会触及大量专家，短提示 TTFT 可能是 CPU 专家计算更占优势的区域；12 月 2 日的文章没有做同场 CPU offload 对照。
- **批处理会扩大专家并集。** 单流的高命中率不能直接外推到多个不同主题的并发请求；捕获的解码图也只覆盖到 `K // top_k` 个请求。
- **目前不支持投机解码和多 GPU 并行。** 这些组合会在启动时被拒绝，不能把各自的加速比例相乘。
- **锁页内存不能被系统换出。** 主机必须真正留出足够空间；WSL2 可锁定内存通常还受系统内存比例限制。
- **磁盘层有格式和平台约束。** 当前要求 x86-64，以及能通过 mmap 读取、每个专家独立存储的 safetensors 检查点。
- **磁盘缓存就是模型权重的一部分。** SGLang 文档明确提醒，能写入 `$SGLANG_CACHE_DIR` 的用户能够影响后续实际提供的专家权重；其抽样检查也不是完整内容校验，生产环境应限制目录权限并在可疑时重建缓存。
- **官方数字只代表给定设置。** 5070 Ti、PCIe 代际、内存通道、提示分布、K、量化格式和 SGLang 提交都会改变结果。

Paged Experts 真正改变的不是 MoE 的数学结构，而是部署时对“全部专家必须同时在显存”这一前提的处理方式。它把专家容量变成可以按工作集换入的资源，也把原本隐藏的权衡摆到台面上：更多 KV Cache 会挤掉专家，更低 K 会增加 PCIe 流量，NVMe 能继续扩容，却会把预填充延迟拉长。

如果目标是在单张显卡上研究一个原本装不下的 MoE，它已经是一条可操作的路径；如果目标是高并发、低 TTFT 的生产服务，则仍要围绕真实请求重新测量。能启动是容量问题，是否值得上线则是延迟、吞吐、内存和运维风险共同决定的问题。

## 原始资料

- [SGLang：Paged Experts 技术说明与完整测试](https://www.lmsys.org/blog/2026-12-02-paged-experts/)
- [SGLang Paged Experts 官方文档](https://docs.sglang.io/docs/advanced_features/paged_experts)
- [SGLang v0.5.23 发布记录](https://github.com/sgl-project/sglang/releases/tag/v0.5.23)
- [核心实现 PR #42557](https://github.com/sgl-project/sglang/pull/42557)
- [磁盘层 PR #49195](https://github.com/sgl-project/sglang/pull/49195)
- [提前搬运专家 PR #51279](https://github.com/sgl-project/sglang/pull/51279)
- [合并槽位查找与路由输入 PR #46457](https://github.com/sgl-project/sglang/pull/46457)
