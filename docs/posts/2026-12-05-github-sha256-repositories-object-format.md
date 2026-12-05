---
title: 'GitHub 开放 SHA-256 仓库：为什么它不只是把 Commit ID 变长'
date: 2026-12-05
slug: 'github-sha256-repositories-object-format'
author: 范伟彬
description: 'GitHub 已允许新仓库选择 SHA-256 对象格式。本文用本地实验拆解 Git 对象 ID 的生成方式、两种仓库为何不能直接互推，以及 CI、Webhook、数据库和镜像工具需要排查的兼容性假设。'
source: 'https://github.blog/changelog/2026-12-03-sha-256-git-repositories-are-now-in-public-preview/'
categories:
  - 技术
  - 开源
  - 开发工具
  - 安全
tags:
  - Git
  - GitHub
  - SHA-256
  - SHA-1
  - Object ID
  - 软件供应链
---

# GitHub 开放 SHA-256 仓库：为什么它不只是把 Commit ID 变长

GitHub 在 12 月 3 日开放了 SHA-256 Git 仓库公测。新建仓库时，现在可以在 SHA-1 和 SHA-256 之间选择；克隆时，Git 会沿用远端仓库的对象格式。现有仓库不会自动变化，也不能在创建后原地切换算法。

表面上看，这只是把熟悉的 40 个十六进制字符换成 64 个。真正需要关注的却是更深一层：哈希算法属于仓库的对象格式。它会改变对象怎样命名、对象内部怎样引用其他对象，以及仓库之间能否交换数据。最容易先出问题的，往往不是 `git commit`，而是写死了 40 字符的数据库、Webhook 模型、正则表达式、镜像任务和第三方 Git 实现。

这也是它现在值得理解的原因。Git 项目计划在 Git 3.0 中让 SHA-256 成为新仓库的默认值，GitHub 则把托管支持推到了公开预览阶段。不过，Git 3.0 目前没有确定的发布日期，Git 也没有宣布弃用 SHA-1 对象格式。更合理的动作不是立即搬迁所有生产仓库，而是趁默认值改变之前，把工具链里暗藏的 SHA-1 假设找出来。

## Commit ID 到底在标识什么

Git 更接近一个内容寻址的对象数据库，而不是“给每次提交发一个流水号”的系统。它主要保存四类对象：

- `blob` 保存文件内容；
- `tree` 保存目录项，并引用 blob 或下级 tree；
- `commit` 引用一棵 tree、父提交，并保存作者、时间和提交说明；
- `tag` 可以引用另一个对象，并附上标签信息和签名。

对象 ID 也不是简单地对文件字节求哈希。Git 会先在内容前加上对象类型、一个空格、内容字节数和一个 NUL 字节，再计算哈希。对于一个内容为 `hello, sha demo\n` 的文件，参与计算的数据可以写成：

```text
blob 16\0hello, sha demo\n
```

我在 Linux、Git 2.56.1 中创建了一对内容和提交元数据完全相同的仓库，分别使用 SHA-1 与 SHA-256。下面这组命令也独立计算了 blob 的哈希：

```bash
printf 'hello, sha demo\n' > note.txt

git hash-object note.txt
{ printf 'blob 16\0'; cat note.txt; } | sha256sum
```

在 SHA-256 仓库中，两条命令得到相同结果：

```text
07594a4d235de224c70cef8ece2c69530592121c50441497f608f7e4e5038056
```

把同一文件放进 SHA-1 仓库，对象 ID 则是：

```text
450b999e1f350ed513f8edefc50037a3a554a209
```

因此，64 个字符并不是展示层把短编号拉长了，而是同一个对象输入了另一种哈希函数。SHA-256 的输出为 256 位，也就是 32 字节、64 个十六进制字符；不能把它称为“64 位哈希”。

## 为什么 commit 和 tree 的变化比 blob 更深

blob 不引用其他 Git 对象，所以同一份文件在两种格式中的对象内容相同，只是最后使用的哈希函数不同。tree、commit 和 tag 不一样：它们的内容里包含其他对象的 ID。

在上面的实验中，我为两个仓库设置了相同文件、作者、时间和提交说明。查看 commit 对象的前三行，最先出现的差异就是它引用的 tree：

```text
SHA-1:
tree b24b77ca785099283d4e1cb2a8091c89542ab91a
author Demo <demo@example.com> 1796428800 +0000
committer Demo <demo@example.com> 1796428800 +0000

SHA-256:
tree 49c0db946f27876a2274c7d86a12447683c16519a6b24c85e72eb08ca64eeb69
author Demo <demo@example.com> 1796428800 +0000
committer Demo <demo@example.com> 1796428800 +0000
```

对应的 commit ID 也分别变成 40 和 64 个字符：

```text
SHA-1   81ee921114b07c9aa7f96d0279018d0e8545405d
SHA-256 9307c89a370e1185bdc2ce8eecd7c168344c1f587f50e42fe7c5b9049a406aed
```

这形成了一条从底向上的引用链：文件内容决定 blob ID，tree 记录 blob ID，commit 再记录 tree ID。底层命名方式变化后，上层对象的内容和 ID 都随之变化。它不是在仓库外面套一层转换规则，而是一套贯穿对象图的格式选择。

本地仓库会把这个选择写进配置。用下面的命令创建 SHA-256 仓库：

```bash
git init --object-format=sha256 demo
git -C demo rev-parse --show-object-format
```

第二条命令会输出 `sha256`，仓库配置中则能看到：

```ini
[core]
    repositoryformatversion = 1
[extensions]
    objectformat = sha256
```

不要通过“当前看到的 ID 有多长”来猜仓库格式。脚本检查本地仓库时应调用 `git rev-parse --show-object-format`；检查 GitHub 仓库时，应读取仓库哈希算法的 REST API。这样即使输入是缩写 ID、引用名或未来出现新的对象格式，判断逻辑也不会绑在字符串长度上。

## 不能互推，不是 GitHub 人为加的一道限制

当前的 SHA-1 与 SHA-256 仓库不能直接互相 push 或 fetch。GitHub 的说明明确要求 clone 和 fork 保持源仓库的算法；本地 Git 文档同样写明两种格式目前没有互操作性。

我把上面的 SHA-256 工作仓库推向一个本地 SHA-1 bare 仓库，Git 2.56.1 实际返回：

```text
fatal: the receiving end does not support this repository's hash algorithm
fatal: the remote end hung up unexpectedly
```

推向 SHA-256 bare 仓库则正常成功。原因不只是双方期待的 ID 长度不同：接收端需要理解对象内部的引用格式、验证对象名，并把对象写进自己的数据库。两端格式不一致时，简单复制 packfile 并不能完成这些工作。

Git 的哈希迁移设计文档描述了 SHA-1 与 SHA-256 ID 双向映射、对象转换和兼容格式等长期方案，但那是迁移设计，不等于今天所有操作已经实现。判断当前能力时，应以所用 Git 版本和 `git init`、GitHub 产品文档为准；现在仍要把不同格式的仓库视为不可直接同步的两个边界。

这也解释了为什么不能把现有仓库的 `.git/config` 手工改成 `sha256`。旧对象、引用、索引和 packfile 仍是 SHA-1 格式，改一个配置键只会制造一个内部矛盾的仓库。GitHub 目前也不提供现有仓库的原地转换。若试用后需要退回 SHA-1，只能重新创建合适格式的仓库，并用受支持的方法重新导入内容，而不是切换一个开关。

## 真正需要排查的是这些 40 字符假设

GitHub 要求常规操作至少使用 Git 2.30。还有一个容易漏掉的边界：克隆空的 SHA-256 仓库需要 Git 2.41 或更高版本。Git 2.30 至 2.40 在没有远端对象可供判断时，可能建立一个默认的 SHA-1 本地仓库，直到第一次 push 才暴露格式不匹配。

系统 Git 版本通过，并不意味着整条链路已经通过。需要逐项检查的至少包括：

| 环节 | 常见的隐含假设 | 更稳妥的处理 |
| --- | --- | --- |
| 正则与解析器 | 对象 ID 必须匹配 `[0-9a-f]{40}` | 接受当前支持的完整格式，不用长度判断仓库算法 |
| 数据库 | commit、tree 或 blob 列是 `CHAR(40)` | 扩展字段与索引，核对唯一约束和缓存键 |
| Webhook | `before`、`after` 永远是 40 字符 | 同时处理 40/64 字符及相应长度的全零 ID |
| API 客户端 | 模型验证、序列化或 URL 拼接固定 40 字符 | 将对象 ID 当不透明字符串，并显式读取算法字段 |
| CI 与开发镜像 | 只检查主机上的 Git | 盘点容器、Runner、构建机和部署机的实际版本 |
| Git 库与桌面工具 | 系统 Git 支持，libgit2、JGit 等就一定支持 | 对每个实现和调用路径分别做兼容性测试 |
| 镜像、备份与同步 | 任意两个 Git 远端都能互相 fetch/push | 保证源与目标对象格式一致，并演练恢复流程 |

分支或标签创建、删除时，GitHub 的 `push` Webhook 会使用全零对象 ID 表示“之前不存在”或“之后不存在”。不少类型定义把这个值直接写成 40 个零；SHA-256 仓库需要相应长度的零值。如果业务代码先做严格长度校验，再判断是否全零，公测仓库的第一次推送就可能被拒绝。

GitHub CLI 和 GitHub Desktop 目前没有创建 SHA-256 仓库的专用选项。这不应被扩大解释成它们完全不能操作 SHA-256 仓库，但它提醒我们：网页入口已经出现，不代表每个创建流程、管理界面和外围工具同时补齐。使用 API 自动建库的团队，还应检查请求模型是否接受 `hash_algorithm: "sha256"`，并把这一选择记录进仓库模板或平台配置。

## SHA-256 改善了什么，又没有替你解决什么

SHA-1 已经出现现实的碰撞攻击。Git 从 2.13 起默认使用带碰撞检测的强化 SHA-1 实现，GitHub 也会拒绝检测到碰撞攻击特征的内容；这降低了已知攻击的风险，却没有让 SHA-1 重新成为长期理想的密码学哈希。Git 项目选择 SHA-256，是为了在后续攻击和硬件能力继续发展之前完成生态迁移。

不过，对象 ID 仍然不是身份认证。SHA-256 可以更可靠地让一个 ID 绑定到特定对象内容，并让 commit 通过 tree 间接覆盖一组文件；它不会证明“这次提交确实由某个人发布”，也不会阻止有权限的攻击者提交一套全新恶意内容并得到一个全新的合法哈希。

需要发布者身份和来源保证时，仍要使用提交或标签签名、受保护分支、最小权限、构建来源证明等机制。需要阻止密钥进入仓库时，仍要依靠 secret scanning 和 push protection。把对象格式换成 SHA-256，是内容寻址基础的一次加固，不是软件供应链安全的总开关。

## 现在怎样试，才不会把公测变成生产事故

最合适的首批对象，是新建、依赖少、可以丢弃重建的仓库，例如内部实验、工具原型或专门的兼容性测试仓库。核心生产仓库、承担多方镜像的开源项目、依赖老旧 IDE 或嵌入式 Git 库的流程，不适合只因为界面上多了一个选项就立即切换。

一次有价值的试点可以按下面的顺序进行：

1. 先把所有开发机、CI Runner、容器和部署机的 Git 版本列出来；涉及空仓库 clone 时，以 2.41 作为实际最低线。
2. 盘点 libgit2、JGit、go-git、IDE、代码审查工具、发布机器人和镜像服务，逐个确认 SHA-256 支持，而不是从系统 Git 推断。
3. 搜索代码与数据库迁移中的 `40`、`CHAR(40)`、40 个零和 `{40}` 正则，检查 API 模型、日志解析和缓存键。
4. 创建隔离的 SHA-256 仓库，覆盖 clone、首个 push、PR、标签、Webhook、制品构建、发布、备份和恢复整条路径。
5. 故意把它连接到 SHA-1 镜像，确认监控能看见算法错配，而不是让同步任务静默停摆。
6. 把对象格式写进建库模板和运维文档。创建后不可修改，因此它应当是显式的架构选择。

GitHub 的公测让 SHA-256 从“Git 本地已经能做”进入了主流托管工作流，但离“所有仓库都该迁移”还有明显距离。它眼下最大的价值，是给团队一个真实的兼容性探针：只要一座新仓库就能暴露哪些系统把 Git 对象 ID 误当成固定 40 字符的普通字段。

把这些假设修掉，即使暂时继续使用 SHA-1，也会得到更健壮的工具链；等 SHA-256 真正成为默认值时，变化才更可能只是一次建库参数调整，而不是一场从 Webhook 到备份系统的连锁故障。

## 原始资料

- [GitHub：SHA-256 Git repositories are now in public preview](https://github.blog/changelog/2026-12-03-sha-256-git-repositories-are-now-in-public-preview/)
- [GitHub Docs：About SHA-256 repositories](https://docs.github.com/en/repositories/creating-and-managing-repositories/about-repositories#about-sha-256-repositories)
- [GitHub REST API：Repository hash algorithm](https://docs.github.com/en/rest/repos/repos?apiVersion=2026-03-10#get-the-hash-algorithm-for-a-repository)
- [GitHub：SHA-1 collision detection on GitHub.com](https://github.blog/news-insights/company-news/sha-1-collision-detection-on-github-com/)
- [Git：git-init 与 object-format 说明](https://git-scm.com/docs/git-init)
- [Git：Hash Function Transition](https://git-scm.com/docs/hash-function-transition)
- [Git：Git 3.0 Breaking Changes](https://git-scm.com/docs/BreakingChanges)
- [Git 2.41 发布说明](https://github.com/git/git/blob/master/Documentation/RelNotes/2.41.0.adoc)
