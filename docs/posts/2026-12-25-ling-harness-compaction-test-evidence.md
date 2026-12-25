---
title: 'Ling-Harness 1.0：压缩上下文时，别把失败的测试一起删了'
date: 2026-12-25
slug: 'ling-harness-compaction-test-evidence'
author: 范伟彬
description: '从一份末尾才报告失败的测试日志出发，看 Ling-Harness 1.0.0 怎样保留工具输出的头尾、跨轮固定任务原文，以及这些机制为什么不能替代 CI。'
source: 'https://github.com/inclusionAI/Ling-Harness/releases/tag/v1.0.0'
categories:
  - 技术
  - 人工智能
  - 开源
tags:
  - Ling-Harness
  - 编程智能体
  - 上下文压缩
  - 测试
---

# Ling-Harness 1.0：压缩上下文时，别把失败的测试一起删了

一次重构跑了半小时。测试工具输出几百行，前面都是进度，最后才有「1 个测试失败」。恰好这时编程助手的上下文快满了：它准备把旧对话缩成一份交接笔记，再继续工作。如果交给摘要模型的日志只剩开头，下一轮就可能记得「跑过测试」，却不知道测试没过。

蚂蚁 inclusionAI 在 12 月 24 日发布了 Ling-Harness 的[首个公开版本 1.0.0](https://github.com/inclusionAI/Ling-Harness/releases/tag/v1.0.0)。这是从 pi 派生的终端编程助手，发布包内带运行时，不用另装 Node.js。它值得看的不是又多了一个终端入口，而是它把「交接笔记里至少得留什么」的一部分决定，从模型提示移到了程序代码里。

## 先把测试结论送到摘要模型面前

会话压缩不是对日志文件做 ZIP。运行框架先把旧消息和工具结果整理成较短的输入，再请模型写摘要。Ling-Harness 1.0.0 的这条代码路径里，关闭默认加载的 `compact-guard` 扩展时，一条过长的工具结果只保留开头 2,000 个 JavaScript 字符串长度单位。扩展开启时，长度不超过 2,500 的整条保留；更长的则保留头部 2,000 和尾部约 500，中间放省略标记。若尾部开始处附近有换行，程序可再往前保留最多 200 个单位，尽量从完整的一行开始。

这像是把检测报告的封面和结论页一起交给接班人：开头可能是命令或完整输出的位置，尾部常有失败用例和汇总。数字是序列化的长度预算，不是 Token 数，更不是测试集大小。规则也不识别「哪一行最重要」：如果关键诊断只在中间，它一样可能被省略。头尾保留只能保证这些片段进入**摘要输入**，不能保证模型把它们写进**最终摘要**。

## 任务原文不必每次都重新概括

工具日志是事实证据，用户要求则是另一类信息。比如开工时说「可以重命名内部字段，不要改公开接口」，如果每轮都由模型把这句话再概括一遍，几次之后可能只剩「重命名字段」。默认扩展会把当前会话分支路径上第一条非空的用户文本额外放进摘要开头。下一次压缩时，程序从已有摘要里读回这段文本，接到新摘要上，不靠新一轮模型重新理解后再复述。

这不是「所有要求永不丢失」。后面追加的用户消息不享受同样的固定机制，仍依赖摘要或保留下来的上下文；超过 8,000 个长度单位的首条文本也不会整段固定。如果输出中还需要精确的早期信息，有会话记录路径的场景会附上找回细节的线索，但那不等于模型已经重新读取了记录。执行下一步之前，仍值得把当前最重要的约束写进仓库的实际测试或验收条件里。

## 不接模型，先试一份合成日志

把下面的代码保存为 `compaction-demo.mjs`，用 Node.js 运行。它只对比「只留开头」和「同时留头尾」，省略了官方实现中的换行对齐和短输出分支，不启动 Ling-Harness，也不需要模型账号。

```js
import assert from "node:assert/strict";

const failure = "1 个测试失败";
const log =
  "测试开始\n" +
  "处理了一条普通测试记录\n".repeat(350) +
  "结尾：1 个测试失败，72 个通过\n";

const headOnly = log.slice(0, 2_000);
const headAndTail = headOnly + "\n（中间省略）\n" + log.slice(-500);

assert.equal(headOnly.includes(failure), false);
assert.equal(headAndTail.includes(failure), true);
console.log("只留开头，能看到失败：", headOnly.includes(failure));
console.log("同时留头尾，能看到失败：", headAndTail.includes(failure));
```

运行结果：

```text
只留开头，能看到失败： false
同时留头尾，能看到失败： true
```

我还在同一份合成日志上单独运行了固定版本的序列化函数，只替换省略提示的格式化依赖，确认失败汇总仍在输出里；另用两次模拟压缩核对了首条任务文本的接力。这些检查验证的是字符串处理和摘要组装，没有调用模型，也没有测长任务的成功率。

## 什么任务值得先试

适合先拿来试的是跨多个目录的重构、命令输出很长的构建，以及会反复运行测试的迁移。可以在一个临时分支里造一个已知失败的测试，跑一轮长任务，然后对照压缩前后的日志、实际退出码和最终报告。不要只看助手有没有说「已通过」：要看它报告的结论能不能指回那次测试。短小的改动没有跨摘要交接的问题，未必值得为此换掉团队已有工具。

另外，`compact-guard` 不是权限沙箱，Ling-Harness 默认也不会替你限制进程、文件、网络和凭据访问。要试真实任务，先用无生产凭据的隔离工作区；不能接受错误结论的检查，就让 CI 依据真实命令的退出码决定能否合并。保留失败证据，是为了让下一轮有机会做对；证明测试通过，仍然要靠测试。

## 原始资料

- [Ling-Harness 1.0.0 发布记录](https://github.com/inclusionAI/Ling-Harness/releases/tag/v1.0.0)：首个公开版本及各平台独立构建。
- [固定版本的工具输出序列化](https://github.com/inclusionAI/Ling-Harness/blob/18581a385dc913c3a5e00ce4b3ea7ca98fbcb074/packages/coding-agent/extensions/lingcode/compact-guard/tool-results.ts)与[任务文本固定实现](https://github.com/inclusionAI/Ling-Harness/blob/18581a385dc913c3a5e00ce4b3ea7ca98fbcb074/packages/coding-agent/extensions/lingcode/compact-guard/anchors.ts)。
- [同版本回归用例](https://github.com/inclusionAI/Ling-Harness/blob/18581a385dc913c3a5e00ce4b3ea7ca98fbcb074/packages/coding-agent/test/compact-guard.test.ts)和[权限说明](https://github.com/inclusionAI/Ling-Harness/blob/18581a385dc913c3a5e00ce4b3ea7ca98fbcb074/README.md#permissions-and-network-access)。
