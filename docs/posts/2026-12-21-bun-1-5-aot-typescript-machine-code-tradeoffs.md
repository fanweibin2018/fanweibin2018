---
title: 'Bun 1.5 把 TypeScript 程序编译成机器码：AOT 快在哪里，代价是什么'
date: 2026-12-21
slug: 'bun-1-5-aot-typescript-machine-code-tradeoffs'
author: 范伟彬
description: 'Bun 1.5 新增面向完整 JavaScript/TypeScript 程序的 AOT 编译：类型信息用于建立带 guard 的快速路径，Bun 1.5.0 实测则展示了 AOT、JIT、trim 与 harden 在语义、体积和启动时间上的取舍。'
source: 'https://bun.com/blog/release-notes/bun-v1.5.0'
categories:
  - 技术
  - 开源
  - JavaScript
  - 性能优化
tags:
  - Bun
  - TypeScript
  - AOT
  - JavaScriptCore
  - JIT
  - Serverless
---

# Bun 1.5 把 TypeScript 程序编译成机器码：AOT 快在哪里，代价是什么

Bun 在 12 月 18 日发布 1.5，最值得关注的变化不是又多了一个“单文件打包”命令，而是 `bun compile` 开始把整套 JavaScript 或 TypeScript 程序提前编译成机器码：

```bash
bun compile ./server.ts --outfile ./server
./server
```

生成物仍然带着 JavaScriptCore 的对象表示、垃圾回收、字符串、数组和解释器，所以它不是把 TypeScript 变成 Rust，也不是一个脱离 JavaScript 语义的静态二进制。对于构建时可见、已经提前编译的程序，真正被拿掉的是 JIT 编译器，以及运行时为了热点分析而保留的字节码、类型画像和优化状态；`eval`、`new Function` 生成的字符串代码仍会交给解释器。

这让 AOT 更适合 CLI、Serverless、短生命周期任务和高密度多进程部署：程序不用在每次启动时重新解析源码、收集画像、编译热点。但它不会自动让所有长期运行的服务更快；动态加载、运行时生成代码和自动插桩还可能不再沿原有路径生效。

Bun 目前仍把 AOT 和 `--trim` 标为实验性能力。生产环境更稳妥的做法是先灰度，保留 `--no-aot` 构建作为回退，而不是只凭一次基准直接替换现有产物。

## 它与原来的单文件可执行程序有什么不同

Bun 早已支持 `bun build --compile`，但旧路径的核心是把 JavaScript 和 Bun 运行时装进一个文件，启动后仍由 JIT 执行。1.5 的命令关系更清楚：

```text
bun build --compile       → 打包进可执行文件，运行时使用 JIT
bun compile               → bun build --compile --aot，构建时生成机器码
bun compile --no-aot      → 回到带 JIT 的单文件路径
```

JIT 像一位边营业边观察的厨师：先用通用做法出菜，再把高频菜式换成专门流程。AOT 则在开门前看完整份菜单，把能确定的流程预先排好。前者会从真实流量学到热点，后者没有热身成本，也不需要在每个进程里保留编译器。

Bun 的 AOT 前端在 lowering 时建立 SSA（静态单赋值）表示，经过一轮 `Walk` 优化和反向死代码清理，再为 x64 或 arm64 做指令选择、基本块排序、寄存器分配和机器码编码。它不会在构建时运行用户代码，优化器本身也不以运行时类型或热点画像为输入；当前构建之间没有编译缓存。可选的 `--aot-order` 能记录一次启动并调整二进制布局，但不会把这份记录变成类型推断或热点优化依据。

这解释了两类取舍：

| 特性 | AOT 更有优势 | JIT 更有优势 |
| --- | --- | --- |
| 启动 | 不解析源码、不等待分层编译 | 仍要经过解释与热身 |
| 内存 | 静态可达的程序不带 JIT、字节码和画像状态 | 需要保存优化状态 |
| 长期热点 | 构建时只能根据静态信息判断 | 能根据真实运行分布继续优化 |
| 动态代码 | 需要保守处理或回到解释器 | 更擅长运行时出现的新代码 |
| 构建 | 要编译完整程序，且目前不缓存 | 构建更接近普通打包 |

## TypeScript 类型是优化假设，不是运行时验证

“TypeScript 类型让代码更快”很容易被误解成“写了 `number`，运行时就一定是数字”。TypeScript 的 `as`、`any` 和非空断言本来就不会转换数据，Bun 也没有改变这条语义。

AOT 编译器会把值分成三种知识状态：

- **已证明**：值由编译器能追踪的定义产生，可以直接使用固定字段偏移；
- **预期如此**：声明类型或上下文给出了假设，先执行 guard 再进入快速路径；
- **未知**：只能调用通用属性查找或运算逻辑。

guard 失败不会自动抛出类型错误。编译器会转入兼容普通 JavaScript 的慢路径。例如一个函数可能有参数检查、已类型化的主体和通用慢主体三个代码单元；调用者已经证明类型时可直接进入主体，外部输入则先检查。

这和路口的 ETC 很像：标签可信的车辆走快速通道，信息对不上就转人工通道，但不能把车直接变成标签上写的型号。

## 本地实验：错误的类型断言仍保留 JavaScript 结果

我在 Linux x86-64 环境中固定使用 Bun 1.5.0，准备了下面这段 13 行 TypeScript：

```ts
type Point = { x: number; y: number };

function score(point: Point, scale: number): number {
  return point.x + point.y * scale;
}

const typed = score({ x: 3, y: 4 }, 2);
const fromJson = JSON.parse('{"x":"3","y":4}') as Point;

console.log(JSON.stringify({
  typed,
  fromJson: score(fromJson, 2),
}));
```

`fromJson.x` 实际是字符串。把它断言成 `Point` 没有做转换，因此 `+` 仍会执行字符串拼接。用 npm 固定 Bun 版本后，我分别构建 AOT 和 JIT 可执行文件：

```bash
npm exec --yes bun@1.5.0 -- compile ./probe.ts --outfile ./probe-aot
npm exec --yes bun@1.5.0 -- compile --no-aot ./probe.ts --outfile ./probe-jit

./probe-aot
./probe-jit
```

两者输出完全相同：

```json
{"typed":11,"fromJson":"38"}
```

这不是编译器把错误类型“优化坏了”，而是 TypeScript 断言从来不负责校验外部数据。AOT 发现参数 guard 失败后走了通用版本，保留了 JavaScript 的实际行为。

`--explain=guards` 可以在构建前找出这种边界：

```bash
npm exec --yes bun@1.5.0 -- \
  check --aot --explain=guards ./probe.ts
```

实际输出的关键部分是：

```text
1 type guard can fail at run time.

3 | function score(point: Point, scale: number): number {
    ^
note: If this isn't of the expected type, the rest of score() runs slower
```

正确修复不是再加一层 `as Point`，而是把 JSON 当作 `unknown`，验证并转换字段，再构造自己的对象。这样同时解决输入正确性和编译器无法确定对象形状的问题。

## AOT、trim 和 harden 分别解决什么

同一份探针还可以观察三个容易混淆的开关：

```bash
# 去掉未使用的 Bun/Node API
npm exec --yes bun@1.5.0 -- \
  compile --trim ./probe.ts --outfile ./probe-aot-trim

# 增加针对编译器错误的运行时检查
npm exec --yes bun@1.5.0 -- compile \
  --aot-harden=proof-checks,bounds-checks \
  ./probe.ts --outfile ./probe-aot-hardened
```

四个产物都能运行，AOT、trim 和 hardened 三个版本也都得到同一份 JSON。实际文件大小如下：

| 构建方式 | 文件大小 | 含义 |
| --- | ---: | --- |
| `bun compile` | 67.3 MiB | AOT 机器码和运行时，不含 JIT |
| `bun compile --trim` | 19.6 MiB | 再移除静态分析确认未使用的 API |
| `bun compile --aot-harden=...` | 67.4 MiB | 加入更多 proof 与数组边界检查 |
| `bun compile --no-aot` | 153.7 MiB | 单文件中保留 JIT 路径 |

小程序的大部分体积本来就是运行时，`--trim` 才会让“只用了几个 API”的事实反映在文件大小上。动态访问 `globalThis[name]`、`Bun[name]` 或运行时构造导入路径，会迫使裁剪器保留更多能力。

`--aot-harden` 也不是输入验证器。它防的是 AOT 编译器的证明或边界消除出现错误：`proof-checks` 会在更多读取位置复查类型，`bounds-checks` 会恢复更多索引检查。官方给出的紧循环样例中，两者分别可能带来约 5 倍和 1.7 倍开销；它们不能捕获全部编译器错误，更不能替代业务数据校验。

## 一个很小的程序不会自动变快

我又用 Node.js 24.24.0 的 `spawnSync` 驱动两个可执行文件：先交错预热各 10 次，再做 80 轮测量，并在每轮交换启动顺序，标准输出丢弃。这测到的是页面缓存已经热起来之后的完整新进程启动，不是机器重启或清空文件缓存后的严格冷启动。基准驱动如下：

```js
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
};

const files = ["./probe-aot", "./probe-jit"];
for (let i = 0; i < 10; i++) {
  for (const file of files) spawnSync(file, { stdio: "ignore" });
}

const samples = new Map(files.map((file) => [file, []]));
for (let i = 0; i < 80; i++) {
  const order = i % 2 === 0 ? files : [...files].reverse();
  for (const file of order) {
    const started = performance.now();
    const run = spawnSync(file, { stdio: "ignore" });
    if (run.status !== 0) throw new Error(`${file} failed`);
    samples.get(file).push(performance.now() - started);
  }
}

for (const file of files) {
  console.log(file, median(samples.get(file)).toFixed(2), "ms");
}
```

本次输出为：

```text
./probe-aot 3.34 ms
./probe-jit 3.31 ms
```

差异只有约 0.03 毫秒，不足以说明谁更快；进程创建、调度和计时误差已经接近被测程序本身。这也只是一个没有固定硬件承诺的单次环境观测，不能外推为通用性能结论。这个反例很重要：AOT 省掉了解析和 JIT，不代表一个几乎不做工作的 CLI 会出现可重复的大幅收益。

Bun 官方在 Intel Xeon 2.5 GHz、Linux x64 上做的较大样例显示，Express 首次响应由 JIT 的 78 毫秒降至 AOT 的 22 毫秒，峰值内存从 88 MiB 降至 53 MiB；但预热 20 秒后处理 10 万请求，AOT CPU 时间是 5.1 秒，JIT 是 4.8 秒。官方把该机器上低于 10% 的差异视为噪声，因此这里更稳妥的解读是：预热后 JIT 可能追平或胜出，而这组 Express 数字本身不足以证明稳定态差异。

这些数字来自 Bun 项目方的特定硬件、版本和负载，不是独立验证。它们更适合说明取舍：AOT 把成本移到构建期，JIT 则可能在长时间真实运行后找到更好的热点优化。

## 真正的迁移难点在程序边界

AOT 需要在构建时看见完整程序，因此最容易出问题的不是普通语法，而是“运行后才知道”的部分：

- 用 `fs` 或 `Bun.file()` 读取源码旁的模板、证书和静态文件时，要用 `--asset` 显式嵌入；
- 计算出来的 `import()`、`require()` 和 `Worker` 路径，若能从静态前后缀推导出 glob，匹配文件可被一并编入；无法确定的外部代码则需要额外入口或 `--aot-allow-code-from-disk`；
- `Module._resolveFilename`、`Module._extensions`、`Bun.plugin()` 等加载器 hook 看不到已编译模块；
- 通过加载器打补丁的 OpenTelemetry 自动插桩可能什么也没有插到；
- `.env`、`bunfig.toml`、`NODE_ENV` 和 `--development` 的行为要在构建配置中显式确认；
- AOT 不能跨平台构建，更换目标平台必须重新编译；若使用 `--no-compile-runtime` 共享运行时，运行端还必须保持同一 Bun 版本，升级 Bun 后也要重编译；普通单文件产物则只在要采用新版运行时或修复时重建；
- 断点、运行时生成的代码和高度多态的热点仍更适合 JIT。

1.5 还有与 AOT 无关但会影响迁移的破坏性变化：`Bun.serve()` 和 `bun build` 默认改为 production，异步测试断言必须显式 `await`，部分 Windows 原生插件行为也改变。不能只看到 `bun compile` 成功，就认为整个升级已经完成。

## 哪些项目值得先试

优先试验 AOT 的场景通常具备几个共同点：启动频繁、进程寿命短、程序边界稳定、动态加载少，而且每个实例都要为 JIT 和画像数据付内存成本。例如：

- 命令行工具和代码生成器；
- Serverless 函数与短任务 worker；
- 大量同构进程的服务；
- 需要降低冷启动内存、又已能完整打包依赖的应用。

长时间运行的 API 服务、插件宿主、依赖运行时 `eval` 或动态模块发现的工具，以及依靠模块加载 hook 做观测的系统，不应只看发布页数字就切换。比较可靠的评估顺序是：

1. 同时构建 AOT 与 `--no-aot`，先比较输出、退出码和错误行为；
2. 用 `bun test --aot` 跑同一组测试，覆盖真实 JSON、环境变量、资源文件和动态加载；
3. 用 `bun check --aot --explain` 找 guard 与慢路径，但只优化真正的热点；
4. 在没有源码树和 `.env` 的干净目录中启动产物，确认资源确实被嵌入；
5. 分别测量冷启动、首批请求、稳定态吞吐、RSS 和产物体积；
6. 固定 Bun 版本和目标平台，把编译产物纳入签名、回滚与供应链审计。

Bun 1.5 的意义不是让 TypeScript 突然拥有静态语言的全部保证，而是把完整程序和类型信息变成可利用的优化线索。判断是否迁移的关键很朴素：如果成本主要发生在每次启动，提前编译很可能有价值；如果性能来自运行很久之后形成的真实热点，JIT 仍然有理由留下。

## 原始资料

- [Bun 1.5 发布说明（2026-12-18）](https://bun.com/blog/release-notes/bun-v1.5.0)
- [Bun 编译能力与实验状态总览](https://bun.com/docs/compiler)
- [Bun AOT 编译使用说明](https://bun.com/docs/compiler/aot)
- [Bun AOT 编译器实现概览](https://bun.com/bun-aot-how)
- [TypeScript 类型如何参与 AOT 编译](https://bun.com/docs/compiler/types)
- [`bun compile --explain` 与慢路径报告](https://bun.com/docs/compiler/explain)
- [AOT 兼容性与迁移边界](https://bun.com/docs/compiler/compatibility)
- [`--trim` 与可执行文件体积](https://bun.com/docs/compiler/size)
- [JavaScriptCore AOT 实现说明](https://github.com/oven-sh/WebKit/blob/main/Source/JavaScriptCore/aot/README.md)
