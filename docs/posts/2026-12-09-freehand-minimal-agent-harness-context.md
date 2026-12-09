---
title: 'Freehand：当 Agent Harness 只剩 Bash、记忆与计量器'
date: 2026-12-09
slug: 'freehand-minimal-agent-harness-context'
author: 范伟彬
description: 'Microsoft Research 的 Freehand 把 Agent Harness 收缩为约 200 词的运行时说明、一个 Bash 工具、可编辑上下文和资源计量器。本文拆解这套“少替模型做决定”的设计，核对项目方基准、实际安装公开版本，并说明它何时有效、为何必须放进沙箱。'
source: 'https://github.com/microsoft/FreeHand'
categories:
  - 人工智能
  - 技术
  - 开源
  - AI Agent
  - 开发工具
tags:
  - Freehand
  - Agent Harness
  - Context Management
  - Bash
  - Microsoft Research
  - Coding Agent
---

# Freehand：当 Agent Harness 只剩 Bash、记忆与计量器

Microsoft Research 参与开发的 Freehand，正在做一件看起来很反常的事：多数编程 Agent 不断增加文件读取、补丁、搜索、子 Agent 和浏览器等专用工具，Freehand 却把模型面对的界面收缩为约 200 个英文单词、一项 `bash` 工具、一份可以自己修改的对话记录，以及一行显示上下文、Token、费用和时间的计量信息。

GitHub 在 12 月 3 日发布首个公开预览版，12 月 6 日发布 v0.1.3。北京时间 12 月 9 日 08:00 左右通过 GitHub API 观察时，仓库有 8,174 个 Star 和 560 个 Fork；本文核验期间，08:21 又发布了包含 Web 安全修复的 v0.1.4。这些数字只能说明它在几天内获得了集中关注，不能证明已有同等规模的真实使用或生产采用。

它现在值得理解，不只是因为“一个新 Agent 火了”，而是因为它提出了一个更基础的问题：当模型已经会搜索代码、编写脚本、等待任务和整理上下文时，Harness 预先替它规定的每一条工作流，究竟是在帮忙，还是在挡路？

## Harness 不是模型，而是模型身边的驾驶舱

语言模型负责预测下一步行动，Harness 则负责把模型接到真实环境。它会组装提示和历史，定义可调用的工具，执行命令，把结果送回模型，并决定上下文太长时怎样压缩。

可以把模型想成驾驶员，Harness 是驾驶舱。常见设计会给驾驶员准备很多有固定用途的按钮，还附上一套检查清单：先读文件、再制订计划、只用某种工具修改代码、命令超过固定时间就停止、上下文达到阈值就自动摘要。这样做能减少模型犯低级错误，也会把所有任务压进设计者提前想好的流程。

Freehand 只保留三个控制面：

| 控制面 | Freehand 提供什么 | 由模型决定什么 |
| --- | --- | --- |
| 执行 | 一个 Bash 工具 | 用现成命令、管道还是临时脚本；每条命令等多久 |
| 记忆 | 可编辑的 `transcript.json` | 哪些结果保留、压缩、重写或移出上下文 |
| 资源 | 每轮后的上下文、Token、费用和耗时 | 是否继续探索、缩减历史或结束任务 |

安全边界并不属于这三项自由。论文明确把权限、沙箱和总预算留给运行环境：模型可以决定“怎样完成任务”，但不能由模型自己决定“允许访问哪些目录和凭据”。这个区分是理解 Freehand 的前提。

## 第一处减法：七行说明和一个 Bash 工具

在 v0.1.4 源码中，模型的基础运行时说明只有七行。它告诉模型自己处在一个循环里、可使用 Bash、可以编辑对话记录，以及不调用工具的回复会结束任务；其中没有规定先规划还是先搜索，也没有指定应优先使用哪条命令。

Bash 工具的参数同样很小：

```json
{
  "command": "python -m pytest -q",
  "description": "运行测试套件",
  "timeout_s": 900
}
```

`command` 是要执行的命令，`description` 简述这次操作，`timeout_s` 由模型针对这次调用选择。v0.1.4 的默认值是 120 秒，允许范围是 1 至 86,400 秒；需要持续运行的任务可以转为后台进程，再从日志读取结果。

这与“只有 Bash 的简化版聊天机器人”仍有差别。若 Harness 只删掉专用工具，却继续强制六步工作流、固定 30 秒超时，并让历史只能不断增长，任务仍会被 Harness 的决定限制。Freehand 的核心不是工具数量为一，而是把策略、执行粒度、等待时间和工作记忆一起交还给模型。

一个通用 Shell 也允许模型临时创造适合任务的工具。例如，要从一百份日志中定位同一错误，它可以写一段 Python 脚本一次完成解析与汇总，而不必在“读文件—搜索—再读文件”的工具调用之间反复搬运大段文本。代价是 Harness 不再替你限制命令形状；错误的模型判断会直接变成错误的 Shell 操作。

## 第二处减法：让模型编辑自己正在读取的记忆

Freehand 把当前对话以模型供应商原生消息格式写进 `transcript.json`。模型可以通过 Bash 修改这份文件：删除已经无用的长日志，把完成的子任务压成几行结论，或把重要结果保存到普通文件后只在上下文里保留路径。

它很像工程师整理工作台。短任务不需要先花时间收拾；长任务完成一个阶段后，再把临时包装、重复输出和过期假设移走。计量器让模型看到工作台已经占了多大空间，而不是在固定的 90% 阈值上突然收到一份自动摘要。

这个设计有两个容易误解的地方。

第一，模型编辑的是下一轮真正使用的“活动记忆”，不是修改模型权重。Freehand 会先检查顶层 JSON 结构，在独立的追加式 trace 中保存编辑前后条目的哈希引用，并把原值留在 blob 日志里；可选的自动压缩也会先归档完整记录。活动上下文可以变短，但会话日志与审计数据并不会因为一次删除就自动等同于从磁盘消失。

第二，自己整理上下文不保证整理正确。模型可能删掉后来仍需要的错误信息，也可能把一次失败压缩成过于肯定的结论。Freehand 默认关闭自动摘要，等于把摘要丢失风险换成了模型自我编辑风险；两条路线都需要在长任务中验证。

## 论文结果支持什么，又不能支持什么

Freehand 论文在 Terminal-Bench 4、Terminal-Bench Science、Agents' Last Exam、OSWorld 2.1 和 AutomationBench 五类任务上测试了三种前沿模型，共形成 11 个“模型—基准”设置。项目方报告，Freehand 在这 11 个设置中都同时取得更高分数和更低费用；相对各模型的一方 Harness，平均分数高 5.1 个百分点。

成本数字需要特别谨慎。12 月 1 日的论文 v1 写的是平均低 49%，但项目 12 月 9 日的最新 README 已把口径修订为低 45%，相关提交也明确写着“corrected costs”。因此，更稳妥的结论是：项目方的实验显示了明显成本下降，但具体比例仍在修订，不能把论文早期数字当成独立复现后的常数。

实验里最有解释力的不是总榜，而是两组对照：

- 在相同 Freehand 循环中同时恢复较长的提示与专用工具，两个基准测得分数下降、费用上升；不过两项改动无法拆开归因，分数差的统计证据也有限；
- 关闭模型自主管理上下文、改为固定阈值压缩后，准确率没有检测到明显变化，但长任务费用增加。

这说明论文作者认为主要能力收益来自策略与执行自由，而上下文自主管理更多影响长任务成本。它也提醒我们，不能把所有改善都归因于“Bash 比专用工具高级”。

更关键的反例来自较弱模型。在 Terminal-Bench 4 上，GPT-6 Sol、Claude Sonnet 5.5 和 DeepSeek V4.1 Flash 搭配各自一方 Harness 时，得分均高于 Freehand，差距为 5.1 至 6.7 个百分点。预设流程在这些模型上仍然像拐杖；只有模型足够会规划、会等待、会整理记忆时，拐杖才可能变成限制。

所有这些结果都来自作者团队的基准运行，不是本站复测。五类公开基准也不能代表真实仓库里的权限控制、团队协作、私有依赖和发布责任。它们证明“极简 Harness 值得认真比较”，没有证明“所有专用工具都该删除”。

## 实际安装：先验证工具，不交出项目权限

我在 Python 3.12.16 环境安装了 PyPI 的 `freehand-ai==0.1.4`，并使用单独的 `FREEHAND_HOME` 运行离线检查：

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'freehand-ai==0.1.4'

export FREEHAND_HOME="$PWD/.freehand-home"
freehand --version
freehand doctor
```

实际输出确认版本为 `freehand 0.1.4`，Git、Bash 和 Node 检查通过；因为测试环境没有配置模型凭据，`credentials` 项明确显示未配置，磁盘占用为 0。这个步骤验证了公开包、命令入口和离线诊断可以工作，没有运行真实 Agent 任务，也没有产生模型效果或速度结论。

还可以不安装任何模型服务，直接核对“约 200 词、七行提示”是否属实。下面的标准库代码已在固定的 v0.1.4 源码上运行：

```bash
git clone --branch v0.1.4 --depth 1 \
  https://github.com/microsoft/FreeHand.git
cd FreeHand

python3 - <<'PY'
from pathlib import Path

text = Path("src/freehand/prompt.md").read_text()
print("words:", len(text.split()))
print("lines:", len(text.splitlines()))
print("bytes:", len(text.encode()))
PY
```

输出为：

```text
words: 202
lines: 7
bytes: 1152
```

若要继续调用模型，官方支持 ChatGPT 登录、OpenAI 或 Anthropic API Key，以及兼容 OpenAI Chat Completions 的网关。真实尝试应先放进容器或虚拟机，并只挂载一份可丢弃的测试仓库；不要把主目录、SSH Agent、`~/.ssh` 或 Docker Socket 一并挂进去。

## “没有沙箱”不是小字免责声明

Freehand 当前是 Alpha，官方安全文档明确写出：没有内置沙箱，也没有逐命令批准提示。模型执行的命令继承启动用户的文件权限、网络能力和环境变量。仓库中的 README、代码注释和网页内容都可能成为提示注入入口，而模型只有一个 Bash 工具并不会降低 Bash 本身的权限。

v0.1.4 刚修复的漏洞恰好说明了这条边界有多实际：旧版 `freehand web` 把控制令牌放在 Cookie 中，而同一主机不同端口共享 Cookie，导致本机另一个开发服务器或 Jupyter 实例也可能收到令牌，并借此以当前用户权限运行命令。新版改用页面存储、请求头和短期只读票据；官方建议 Web 与桌面版用户升级。这个修复解决了具体的令牌泄露路径，并没有为 Agent 增加沙箱。

几个实际边界尤其重要：

- `/undo` 只是方便回退，不是备份；被 `.gitignore` 排除的文件、超过 1 MB 的文件、依赖缓存、工作目录之外的文件和已经发出的网络请求都不在恢复范围内；
- 凭据文件虽然以 0600 保存，但 Agent 命令与当前用户同权，仍可能读取它；
- 会话会保存模型看到的内容，命令若把密钥打印出来，密钥也可能进入明文历史；
- `pre_bash` Hook 可以拒绝命令，但它是额外防线，不会把一个同权进程自动变成隔离沙箱；
- 容器限制的是主机可见范围，不会自动阻止挂载目录里的数据通过网络外发。

因此，Freehand 更适合在边界先由操作系统划清的环境中使用：临时容器、独立虚拟机、最小凭据、受限网络和可恢复仓库。先决定 Agent 最多能损失什么，再讨论让它拥有多少策略自由。

## 哪些任务适合它，哪些任务先别用

Freehand 的优势更可能出现在长任务、开放式技术探索和需要临时编写工具的场景：复杂测试修复、科学计算、批量日志分析、需要等待数分钟的编译或优化，以及会产生大量中间结果的研究任务。足够强的模型可以根据现场证据调整工作方式，极简 Harness 减少重复提示和工具描述带来的固定开销。

它不适合因为“榜单更高”就直接接管生产环境。使用较弱模型、流程必须可预测、操作涉及生产凭据，或每一步都需要人工批准时，带专用工具、权限检查和显式工作流的 Harness 仍然更合适。一个固定流程也许不够聪明，却更容易审计、培训和追责。

Freehand 最有价值的启发不是“把所有 Agent 都改成 Bash”，而是把 Harness 的每个功能重新当作一项有成本的决定。增加工具前可以问：这个抽象是在阻止真实错误，还是只让模型重复绕路？自动摘要前可以问：固定阈值是否比模型看到当前任务后再整理更合理？规定超时前可以问：运行环境能否允许模型在明确总预算内自己决定等待多久？

未来的 Agent Harness 可能不会单向变得更复杂。更合理的分工是：操作系统和平台把权限、网络、预算与审计做得更硬，模型面对的任务接口反而可以更少、更通用。Freehand 仍处在快速变化的预览阶段，但它已经把这个取舍变成了一套可以安装、检查和对照实验的实现。

## 原始资料

- [Freehand GitHub 仓库](https://github.com/microsoft/FreeHand)
- [Freehand 项目页](https://microsoft.github.io/FreeHand/)
- [论文：Freehand: The Bitter Lesson Comes to Agent Harnesses](https://arxiv.org/abs/2612.02442)
- [Freehand v0.1.4 Preview 发布记录与安全修复](https://github.com/microsoft/FreeHand/releases/tag/v0.1.4)
- [README 成本口径修订提交](https://github.com/microsoft/FreeHand/commit/7bf4788d02bc6bc46863b05c55caa2fb1a4e4a13)
- [v0.1.4 的七行运行时提示](https://github.com/microsoft/FreeHand/blob/v0.1.4/src/freehand/prompt.md)
- [v0.1.4 的 Bash 工具与上下文实现](https://github.com/microsoft/FreeHand/blob/v0.1.4/src/freehand/runtime/agent.py)
- [Freehand 安全模型](https://github.com/microsoft/FreeHand/blob/v0.1.4/docs/security.md)
- [在容器中运行 Freehand](https://github.com/microsoft/FreeHand/blob/v0.1.4/docs/container.md)
- [上下文管理与可选自动压缩配置](https://github.com/microsoft/FreeHand/blob/v0.1.4/docs/config.md)
- [freehand-ai 0.1.4 PyPI 页面](https://pypi.org/project/freehand-ai/0.1.4/)
