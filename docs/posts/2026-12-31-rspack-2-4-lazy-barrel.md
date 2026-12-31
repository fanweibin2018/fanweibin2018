---
title: 'Rspack 2.4 的 lazy barrel：只用一个图标，为什么曾经要构建整个图标库'
date: 2026-12-31
slug: 'rspack-2-4-lazy-barrel'
author: 范伟彬
description: 'Rspack 2.4 改进嵌套 export * 的按需构建。区分模块图构建和 tree shaking，理解副作用声明、性能评估及升级风险。'
source: 'https://rspack.rs/blog/announcing-2-4'
categories:
  - 技术
  - 开源
tags:
  - Rspack
  - 前端工程化
  - Tree Shaking
  - 构建性能
---

# Rspack 2.4 的 lazy barrel：只用一个图标，为什么曾经要构建整个图标库

一个后台管理页面只用了几个图标，但每次冷启动开发服务器，构建器却可能先处理上千个图标模块。12 月 30 日发布的 [Rspack 2.4](https://rspack.rs/blog/announcing-2-4) 对这个问题做了进一步优化：当组件库用多层 `export *` 组织入口时，只把真正需要的导出名向下传递，减少尚未被使用的模块进入构建流程。它节省的不只是最终产物里的字节，还有构建器自己做的工作。

## Tree shaking 不等于少构建模块

组件库经常把多个文件集中在 `index.js` 重新导出，方便业务统一导入。这种入口叫 barrel file。可以把它想象成一份商品目录：订购一件商品时，不必把仓库里的每件商品都搬出来核对。

但传统构建器需要沿导入关系解析代码，才能知道哪些模块、哪些导出有用。很多未使用的模块已经经过文件读取、loader、语法解析和依赖分析，才会在 tree shaking 阶段被删除。最终产物很小，不代表前面的构建开销也小。

Rspack 的 lazy barrel 优化则试图更早做筛选。只要能够确认一个入口没有副作用，构建器就可以避免构建其中那些未被请求的重新导出。这个优化在 2.4 之前已经存在，2.4 的重点是完善跨层的星号重新导出。

## 改进发生在哪里

下面是一个虚构的组件目录示意，只用于解释导出关系，并非基准测试：

```text
src/main.js             import { Download } from './icons/index.js'
src/icons/index.js      export * from './all.js'
src/icons/all.js        export { Download } from './Download.js'
                        export { Upload } from './Upload.js'
                        export { Chart } from './Chart.js'
```

假设两个入口都明确声明无副作用。在旧版实现中，最外层入口虽然只收到 `Download`，遇到 `export *` 时却可能向下层入口请求全部导出。这样，不用的 Upload 和 Chart 仍会被构建。

[对应实现 PR #17069](https://github.com/web-infra-dev/rspack/pull/17069) 改变了名字传递方式：构建器记录每个入口收到的导出名，将当前入口没有直接提供的名字转交给星号重新导出的目标，而不是默认要求全部导出。于是当下层入口能根据名字定位 Download 时，不相关的两个叶子模块就有机会继续保持未构建状态。

这不是说所有 `export *` 都没有代价。构建器仍需知道某个名字由哪个目标提供；如果入口将多个普通模块用星号连接，仍可能需要构建那些目标来判断导出关系。相比之下，按名字显式重新导出更容易建立精确的映射。

这里也有 JavaScript 本身的语义限制：`export *` 不传递默认导出。新版不能为了避免构建而改变模块语义。对于 CommonJS 的入口，lazy barrel 也没有提供相同的普适优化。

## 官方数据为什么差别这么大

发布方用每个包两个具名导入进行冷构建对比，报告的构建模块数变化如下：

| 测试包 | 旧版构建模块数 | 新版构建模块数 |
| --- | ---: | ---: |
| @ant-design/icons | 1719 | 15 |
| @mui/material | 853 | 524 |
| motion/react | 460 | 299 |

这些是 Rspack 发布方公布的数据，不是本站独立实测，也不是完整应用的耗时。图标库通常有大量独立叶子模块，只选两个图标时，跳过无用模块的空间很大；组件库可能仍需处理共享状态、样式和公共依赖，收益自然不同。一个包减少了大量模块，不能直接换算为整个项目同样比例的加速。

## 升级前先弄清 sideEffects

这项优化依赖明确的副作用标记。直观地说，即使业务代码没有读取某个文件的导出，该文件也可能通过加载样式、注册全局事件、安装 polyfill 等方式改变运行行为。构建器不能随意跳过它。

有些项目为了加速，直接给整个包写 `"sideEffects": false`，但这等于向构建器承诺包内所有文件的顶层执行都没有必须保留的作用。如果承诺不实，可能出现样式缺失或初始化不执行的回归。Rspack 的 [lazy barrel 文档](https://rspack.rs/guide/advanced/lazy-barrel) 解释了为什么该阶段依赖显式标记，而不能先完整分析所有模块再决定是否构建：那样早期跳过的成本优势就消失了。

对于第三方包，优先尊重包作者的声明；对于自有组件库，应核对哪些文件故意有副作用，并检查实际业务行为，不能把所有 JavaScript 文件一股脑当作纯模块。

## 自己的项目该怎么比较

如果是已有 Rspack 项目，可以在隔离分支按下面的方法做小规模验证：

1. 固定 Node、锁文件之外的试验条件、入口和 mode，分别使用 Rspack 2.3 与 2.4，保持相关依赖与配置兼容。
2. 先选一个只用少量图标的页面，再选一个图表依赖较多的页面。每次从清空构建缓存的相同条件开始，重复跑几轮，记录构建耗时、构建模块数，再分别对比缓存命中后的构建。
3. 对比生产产物大小，同时运行页面和关键交互测试，尤其是样式和全局初始化。不要只看最终 JS 文件有没有缩小。
4. 如果想隔离 lazy barrel 的贡献，可以将入口改为显式具名重新导出，再重复对照。整版升级还包含其他优化，只比较总耗时不能把所有改善归给 lazy barrel。

还有一处值得留意：2.4 默认把生产构建的模块与 chunk ID 策略切换到 `compact-hashed`，升级可能改变 ID 及含有 `[id]` 的产物文件名。如果部署或监控工具依赖旧数字 ID，应先检查这些外部约定；发布说明提供切回 `deterministic` 的配置选项。先通过行为和缓存更新回归，再评估是否获得性能收益。

这次进展适合已经使用 Rspack、又长期被大型组件入口拖慢构建的团队。尚未使用 Rspack 的项目，不必只为这一个优化迁移整个工具链。先定位耗时究竟在模块解析、loader、网络文件系统还是插件上，再选择能真正减少那部分成本的工具。

## 原始资料

- [Rspack 2.4 官方发布说明](https://rspack.rs/blog/announcing-2-4)
- [Rspack v2.4.0 发布记录](https://github.com/web-infra-dev/rspack/releases/tag/v2.4.0)
- [Lazy barrel：跨 export * 传递导出名的实现 PR](https://github.com/web-infra-dev/rspack/pull/17069)
- [Barrel file optimization：适用条件与限制](https://rspack.rs/guide/advanced/lazy-barrel)
