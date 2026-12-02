---
title: 'T-Decision-1：让大模型只输出一个可校准的决定'
date: 2026-12-02
slug: 't-decision-1-single-token-calibrated-decisions'
author: 范伟彬
description: 'T-Tech 开放了五档 T-Decision-1 决策模型。本文解释它怎样用单个标签 token 完成选择、为什么只在部分层改用双向注意力、概率校准如何影响自动化阈值，以及它与 Laya 和普通生成模型的边界。'
source: 'https://huggingface.co/blog/t-tech/t-decision-1'
categories:
  - 人工智能
  - 技术
  - 开源
  - 模型推理
tags:
  - T-Decision-1
  - Decision Model
  - Jev
  - Calibration
  - Qwen
---

# T-Decision-1：让大模型只输出一个可校准的决定

很多线上任务并不需要模型写一段话，只需要它做一个决定：工单进哪个队列、评论是否违规、工具调用有没有帮助，或者某项证据应评几分。12 月 1 日，T-Tech 开放了 T-Decision-1，提供 0.8B、2B、4B、9B 和 27B 五档权重，均采用 Apache 2.0 许可证。它保留语言模型理解长文本和临时选项的能力，却把输出收紧为一个标签及其概率。

这类模型值得关注的原因，不是排行榜上又多了五行数字，而是它把常见的“让聊天模型生成 JSON，再从 JSON 里取字段”改成了更短的计算路径。模型不需要逐字解释，也不需要猜输出格式；服务给出允许的答案，它在第一个答案位置比较这些答案对应的分数，直接返回选择、概率或等级。

## 从“写答案”改成“给候选项打分”

假设客服系统看到：“我忘了密码，登录不了。”候选队列是 `access`、`billing` 和 `delivery`。

普通生成模型会继续预测文本 token，可能输出 `{"queue":"access"}`，也可能附加解释。程序需要等待生成结束、解析格式，再确认答案是否属于允许集合。T-Decision-1 则把三个业务选项映射为单 token 标签 A、B、C，只读取模型在答案位置为这三个标签计算的 logit，然后仅在三者之间做 softmax：

\[
P(i)=\frac{e^{z_i}}{\sum_{j\in A}e^{z_j}}
\]

这里的 \(A\) 是允许的标签集合，\(z_i\) 是标签 \(i\) 的 logit。最高概率对应最终选择。它没有另加一个固定类别数的分类头，仍使用 Qwen 原有的词表输出层，所以新队列及其说明可以随请求传入，不必为了“售后新增一个队列”重新训练模型。

项目沿用 Jev 的三种结果形态：

- `choice`：在 2 至 256 个选项中选择，并返回每项概率；
- `noul`：返回“是”的概率，适合二元判断；
- `score`：返回各等级的概率分布和加权平均分。

这和传统固定标签分类器有一个关键差别：标签语义来自当前请求，而不是永久写死在训练时的类别编号里。它也不同于自由文本生成——输出空间虽然可动态定义，但一旦请求发出，模型只能在给定选项中选择。

## 为什么判断问题要让前文“看到后文”

普通语言模型使用从左到右的因果注意力。最后一个 token 能看到前文，但前面的词在形成表示时还没看到末尾的问题。例如对话开头是“这是我等待回复的第三天”，末尾才问“客户是否在抱怨等待时间”，前半段的表示并不知道之后要判断什么。

T-Tech 在 9B 模型上比较了三种注意力掩码。按项目方在 1 万道内部问题上的结果，标准因果掩码准确率为 91.78%，分隔上下文与问题的块掩码为 93.13%，整段输入双向可见为 94.38%。团队因此在五档模型中采用双向输入，但只修改 Qwen 混合架构里的完整注意力层；Gated DeltaNet 层仍然按从左到右的顺序更新状态。

可以把它理解成一次开卷选择题。生成模型像边读材料边做笔记，不能回头改写早期笔记；双向层则允许模型先看到题目，再重新理解材料中哪些词真正相关。代价是它不再适合普通的自回归生成，而且服务端必须关闭某些依赖因果前缀复用的缓存路径。官方 SGLang 示例关闭 radix cache，llama.cpp 示例也明确关闭 prompt cache 和 context shift。

## 概率不是装饰，它决定哪些请求能自动通过

只返回最高分选项还不够。生产系统通常需要一道门槛：概率高于 0.8 的工单自动路由，其余交给人工。若模型频繁把只有六成把握的答案报成 0.95，这个门槛就会失效。

T-Decision-1 用交叉熵加 0.5 倍 Brier loss 做监督微调。交叉熵推动正确标签获得更高概率；Brier 项同时惩罚允许集合内整组概率与目标分布的距离。项目方的留出实验中，加入 Brier 项后准确率只从 71.36% 变为 71.41%，但十档期望校准误差从 15.66% 降到 13.05%，负对数似然也从 0.2445 降到 0.2167。

这组结果说明校准优化的目标不是让最高分更漂亮，而是让“80%”更接近真实世界里十次约对八次。不过它仍是项目方实验，不能直接替代业务验证。官方数据里，27B 在俄语切片上的校准误差为 6.20 个百分点，在英语切片上为 1.60 个百分点；换成中文、行业缩写或不同类别比例，概率分布还会再变。

下面这段标准库 Python 演示如何用一组已经标注的历史样本选择自动化阈值。示例中的概率是虚构数据，只用于说明流程，不能代表模型性能。

```python
samples = [
    (0.96, True),
    (0.91, True),
    (0.86, False),
    (0.83, True),
    (0.78, True),
    (0.71, False),
    (0.64, True),
    (0.58, False),
]

for threshold in (0.7, 0.8, 0.9):
    automated = [ok for probability, ok in samples if probability >= threshold]
    coverage = len(automated) / len(samples)
    error_rate = 1 - sum(automated) / len(automated)
    print(threshold, f"coverage={coverage:.1%}", f"error={error_rate:.1%}")
```

实际运行输出为：

```text
0.7 coverage=75.0% error=33.3%
0.8 coverage=50.0% error=25.0%
0.9 coverage=25.0% error=0.0%
```

真实评测还应给误差率计算置信区间，并按语言、队列、文本长度和风险等级切片。阈值越高，自动覆盖率通常越低；系统选择的是可接受的错误成本，而不是寻找一个放之四海皆准的“最佳置信度”。

## 怎样接入现有服务

官方适配器可以连接 SGLang、vLLM 或 llama.cpp。服务运行后，请求把业务上下文放在 `state`，把问题和候选项放在 `questions`：

```python
from src.tdecision_adapter import TDecisionClient

request = {
    "state": "The customer returned an unopened item after 12 days. Returns are allowed for 30 days.",
    "questions": {
        "action": {
            "type": "choice",
            "instructions": "Which action follows the policy?",
            "criteria": {
                "accept": "Accept the return",
                "reject": "Reject the return",
            },
        }
    },
}

client = TDecisionClient(url="http://127.0.0.1:30000", backend="sglang")
try:
    answer = client.decide(request)["answers"]["action"]
    print(answer["choice"], answer["probabilities"])
finally:
    client.close()
```

这是官方 27B 示例的精简版本，需要先下载适配器、模型权重并启动推理服务；当前环境没有 H100，也没有下载权重，因此我没有把它写成已完成的本地模型实测。官方 BF16 配方在单张 H100 上运行 27B，量化版还提供 llama.cpp 路径。若只是验证接口和业务评测，先从 0.8B 或 2B 开始更现实，再依据错误率决定是否升级模型尺寸。

## 它与 Laya、普通分类器有什么不同

站内此前介绍过的 Laya 同样实现 `choice`、`noul` 和 `score`，但主要使用数亿参数的双向编码器，一次前向计算可共享多个问题，重点是低延迟和小体积。T-Decision-1 从 0.8B 到 27B，建立在 Qwen 语言模型上，每个问题形成自己的提示，并在答案位置读取标签概率；它更重，却能利用较大语言模型的长文本理解和临时指令能力。

传统分类器通常最轻量、最容易稳定部署，但类别集合和输出头往往在训练时固定。三条路线没有绝对胜负：

| 方案 | 更适合 | 主要代价 |
|---|---|---|
| 固定标签分类器 | 类别长期稳定、数据充足、追求最低成本 | 改标签常需重新训练 |
| Laya 式编码器 | 多个类型化问题、低延迟、本地 CPU/GPU | 长文本与复杂语义能力受模型规模限制 |
| T-Decision-1 | 候选项动态、上下文较长、需要概率阈值 | 模型更重，服务配置与校准成本更高 |
| 生成式 LLM | 需要解释、规划或开放答案 | 生成时延、格式漂移和解析成本 |

## 不能把“有概率”误当成“可以自动决策”

T-Decision-1 仍有几条明确边界：

- 排行所用 T Decision Index 由发布团队构建，更换数据集和权重方式可能改变排名；英语大模型在项目方比较中只是与同级强模型大致持平。
- 模型返回选择和概率，不解释推理过程。高风险拒绝、授信、医疗或合规决定不能只留下一个数字。
- 配置上下文为 262144 token，但公开质量测试只覆盖到 32768 token，不能把配置上限当作已验证能力。
- 视觉编码器来自基础 Qwen，决策微调使用的是文本数据；能接收图片不等于视觉判断已经充分训练。
- 官方吞吐数字来自特定 H100、BF16、请求长度与并发设置，不能直接外推到自己的服务。

更稳妥的上线顺序是：先整理真实且带人工标签的样本，影子运行模型；按业务损失选择阈值；把低置信度和高风险类别交给人工；持续记录分布漂移与人工推翻率。类型化输出解决了格式问题，概率校准改善了阈值的可用性，但语义错误、训练偏差和业务责任仍然存在。

T-Decision-1 真正值得观察的地方，是大模型产品开始把“生成一段看似合理的文字”与“执行一个可评测的决定”拆成两条路径。答案空间能够提前定义时，单 token 决策让系统更短、更容易测量；需要解释未知问题时，生成模型仍不可替代。

## 原始资料

- [T-Decision-1 发布说明与完整实验](https://huggingface.co/blog/t-tech/t-decision-1)
- [T-Decision-1 模型集合](https://huggingface.co/collections/t-tech/t-decision-1)
- [T Decision Index 可复现评测代码](https://github.com/apolinario/decision-index)
- [T-Decision-1 27B 模型卡](https://huggingface.co/t-tech/T-Decision-1-27B)

