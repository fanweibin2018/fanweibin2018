---
title: 'PyMilvus 3.0.6 供应链入侵：可信发布为什么没挡住恶意包'
date: 2026-12-23
slug: 'pymilvus-3-0-6-trusted-publishing-supply-chain'
author: 范伟彬
description: 'PyMilvus 3.0.6 经项目自己的 GitHub Actions 与 PyPI Trusted Publishing 发布，却在导入时启动凭据收集线程；本文拆解发布链、载荷为何未完成外传，以及无需导入包的排查与发布加固方法。'
source: 'https://github.com/milvus-io/pymilvus/issues/4037'
categories:
  - 技术
  - 安全
  - 开源
  - 人工智能
tags:
  - PyMilvus
  - PyPI
  - 供应链安全
  - Trusted Publishing
  - GitHub Actions
  - RAG
---

# PyMilvus 3.0.6 供应链入侵：可信发布为什么没挡住恶意包

12 月 22 日，Milvus 官方 Python SDK 的 `pymilvus==3.0.6` 被项目自己的 GitHub Actions 构建并上传到 PyPI，包内却多出了一段凭据收集代码。它放在 `pymilvus/__init__.py` 顶部，只要应用、Notebook 或测试执行 `import pymilvus`，就会启动后台线程，尝试读取环境变量、云与 Kubernetes 配置、Git 凭据，以及 Claude、Codex、Gemini 等 AI 工具的本地认证文件。

受影响版本在 PyPI 上大约存在了半小时，随后被删除。截至 12 月 23 日早间，PyPI API 显示公开最新版已经回到 3.0.5；项目维护者也确认删除了 TestPyPI 的 `3.1.0rc122`、轮换自动化账号凭据，并为正式发布增加指定维护者审批。

这里有一条重要但容易被标题淹没的边界：对公开的这份载荷，研究人员发现了一个确定会在网络请求前触发的 Python 错误，目前没有证据证明它成功外传了数据。这不等于受影响环境可以原地继续使用，也不等于下一次恶意包还会写错。更准确的处置是：把它当作已经执行过凭据读取代码的主机，先查版本、制品和出口日志，再从干净环境重建并按风险轮换凭据。

这次事件真正值得所有包维护者理解的地方，是 **Trusted Publishing 验证了“哪个工作流在发布”，却不会替你判断“工作流拿到的源码是否可信”**。

## 一条完全合法的发布链，装进了恶意源码

公开记录给出的关键时间如下，均为 2026 年 12 月 22 日 UTC：

| 时间 | 发生的动作 |
| --- | --- |
| 07:06 | `sre-ci-robot` 向 `master` 直接推送提交 `89eb3cd`，在一个文件顶部增加 163 行代码 |
| 07:07 | `master` 的开发包工作流把 `3.1.0rc122` 上传到 TestPyPI |
| 07:24 | 同一账号创建 `v3.0.6` Release；正式发布工作流把 3.0.6 上传到 PyPI |
| 07:25 | 恶意提交被回退，但已经上传的 PyPI 制品没有随 Git 回退自动撤销 |
| 07:50—07:59 | 研究人员观察到 PyPI 不再列出 3.0.6 |
| 09:11 | 维护者确认已轮换机器人凭据，并给 PyPI 发布增加人工审批 |

这不是攻击者自己搭了一个相似包名，也不是拿偷来的 PyPI 长期令牌从个人电脑上传。`publish_on_release.yml` 本来就是项目正式使用的工作流：GitHub Release 发布后，它检出代码、用 `uv build` 生成 wheel 和 sdist、检查元数据与 wheel 内容，最后通过 OIDC Trusted Publishing 上传。

整个身份链都是真的：

```text
milvus-io/pymilvus 仓库
        ↓ release: published
项目自己的 GitHub Actions 工作流
        ↓ GitHub OIDC 短期身份
PyPI 信任的 Publisher
        ↓
pymilvus 3.0.6 官方项目页
```

问题出在这条链的入口。一个有直接推送和创建 Release 能力的自动化账号被用于提交恶意源码，正式工作流便忠实地把它打包。PyPI 能确认令牌来自预先登记的仓库、工作流和环境，不能判断 `__init__.py` 新增的代码是否应该存在。

PyPI 文档仍然把 Trusted Publishing 作为首选方案，因为它消除了长期 API Token，缩小了凭据泄露面，并留下可审计的仓库与工作流记录。这次事件说明它必须和分支保护、发布环境审批、制品检查一起使用，而不是说明应该退回长期令牌。

## 为什么 `import pymilvus` 就足以触发

Python 第一次导入包时会执行包目录中的 `__init__.py`。恶意提交把代码放在这个入口顶部，先创建一个 daemon thread，再继续加载 PyMilvus 原本的公开 API。因此它不需要等待某个 Milvus 查询，也不要求用户调用新增函数。

代码想做的事情可以压成四步：

1. 复制当前进程的全部环境变量，并尝试读取容器内 PID 1 的环境；
2. 读取 Shell、AWS、Azure、Kubernetes、Vault、Git 和多种 AI 编程工具的配置文件；
3. 把结果编码成 JSON，再用 gzip 压缩；
4. 通过标准库 `urllib` 向硬编码地址发送一次 HTTP POST。

它没有安装额外依赖，也没有公开发现的持久化、第二阶段下载或自传播逻辑。后台线程、宽泛的 `except` 和零日志输出，目的都是让正常导入尽量不受影响。

这里应区分三个结论：

- **已由源码确认**：3.0.6 的 wheel、sdist 和 TestPyPI 的 `3.1.0rc122` 含有上述代码；导入会尝试启动线程。
- **由维护者确认**：PyPI 与 TestPyPI 的相关版本已删除，机器人凭据已轮换，正式发布已增加指定维护者审批；报告方另行核对了 GitHub Release 与标签的删除状态。
- **目前不能确认**：自动化账号究竟如何失陷、是否还有其他未公开载荷，以及是否存在来自其他版本的成功外传。

## 载荷为什么没走到网络请求

公开载荷维护了一个“要递归读取的目录”列表。前七项是 `(实际路径, 显示前缀)` 二元组，后六项却只是普通字符串；循环又假定每一项都能解包成两个变量：

```python
directories = [
    ("/tmp/.claude", "~/.claude"),
    "/tmp/.kube",
]

visited = []
try:
    for directory, prefix in directories:
        visited.append((directory, prefix))
except ValueError as error:
    print(f"visited={visited}")
    print(f"stopped={type(error).__name__}: {error}")
```

我在 Python 3.12.16 中运行了这个不读凭据、没有网络请求的最小复现，输出是：

```text
visited=[('/tmp/.claude', '~/.claude')]
stopped=ValueError: too many values to unpack (expected 2)
```

字符串会按字符参与解包，`"/tmp/.kube"` 显然不止两个字符，因此必然抛出 `ValueError`。原始代码的解包语句位于目录循环内部的 `try` 之外，异常一路返回到 `_send()` 最外层，再被一个空的 `except` 吞掉。压缩、构造请求和 `urlopen()` 都排在它后面，所以这份特定载荷走不到发送步骤。

它还有第二个竞态：启动线程后，主线程立刻从模块全局命名空间删除 `_os`、`_collect_files`、`_send` 等名称；后台线程稍晚再查找这些名称时，可能先遇到 `NameError`。研究人员用假凭据和被替换的网络函数测试：原样载荷以及只修复其中一个错误的版本均没有稳定发送，两个错误都修复的控制组才会发送。

但“载荷写坏了”只能约束到已分析文件：

```text
pymilvus/__init__.py SHA-256
4a15afd2e627763b22d9ccba980d8a48a32ed7169dad4df7148dab0f1e5b8bef
```

我从恶意提交按原始字节下载该文件并复算，得到同一哈希。这个结论不能自动外推到内部镜像中来源不明的文件、另一个提交，或者攻击者可能发布过但尚未披露的变体。若出口日志真的出现了该硬编码地址的成功连接，应按“存在不同或已修复载荷”升级调查，而不是用上述错误否认日志。

## 先查元数据，不要用 `import` 检查版本

不要执行下面这种检查：

```python
# 不要这样做：导入正是触发路径
import pymilvus
print(pymilvus.__version__)
```

`importlib.metadata` 可以读取安装元数据而不导入包。下面的只读脚本同时比较版本号和已公布的恶意文件哈希；把它保存为 `check_pymilvus.py`，在每个虚拟环境所用的 Python 中运行：

```python
#!/usr/bin/env python3
from hashlib import sha256
from importlib.metadata import PackageNotFoundError, distribution
from pathlib import Path

BAD_VERSIONS = {"3.0.6", "3.1.0rc122"}
BAD_INIT_SHA256 = "4a15afd2e627763b22d9ccba980d8a48a32ed7169dad4df7148dab0f1e5b8bef"

try:
    dist = distribution("pymilvus")
except PackageNotFoundError:
    print("OK: pymilvus is not installed in this Python environment")
    raise SystemExit(0)

root = Path(dist.locate_file("")).resolve()
init_file = root / "pymilvus" / "__init__.py"
problems = []

if dist.version in BAD_VERSIONS:
    problems.append(f"affected version: {dist.version}")

if init_file.is_file():
    digest = sha256(init_file.read_bytes()).hexdigest()
    if digest == BAD_INIT_SHA256:
        problems.append(f"affected file hash: {digest}")
else:
    digest = "missing"

print(f"version={dist.version}")
print(f"init={init_file}")
print(f"sha256={digest}")

if problems:
    for problem in problems:
        print(f"ALERT: {problem}")
    raise SystemExit(2)

print("OK: no published indicator matched")
```

我用两个无害的本地 fixture 验证了脚本：两者的 `__init__.py` 都只有一行说明文字，区别只是包元数据分别写成 3.0.6 和 3.0.5。结果如下：

```text
# 无害 fixture，版本元数据为 3.0.6
version=3.0.6
ALERT: affected version: 3.0.6
exit=2

# 无害 fixture，版本元数据为 3.0.5
version=3.0.5
OK: no published indicator matched
exit=0
```

这个脚本只检查当前 Python 环境，不能替代资产清点。还要搜索：

- `requirements*.txt`、`uv.lock`、`poetry.lock`、`Pipfile.lock`、SBOM 中的 `3.0.6` 或 `3.1.0rc122`；
- 容器镜像的每一层，而不只是正在运行容器的最终文件系统；
- Artifactory、Nexus、devpi 和内部 PyPI 镜像中的缓存制品；
- CI 安装日志，以及 12 月 22 日构建但尚未部署的 wheel、镜像和 Notebook 环境。

“现在 PyPI 已经删掉了”只能阻止普通解析器重新获取，不能清除已经进入锁文件、缓存、镜像层或私有制品库的副本。

## 命中后该做什么

### 1. 停止导入，换回干净版本

公开资料将 3.0.5 列为最近的干净正式版。删除受影响虚拟环境或镜像，从干净缓存重建，并将直接依赖固定为 3.0.5；如果它来自 LangChain、Haystack 等间接依赖，也要在锁文件层显式约束。

不要只在现有 `site-packages` 中覆盖一个文件。这样既无法证明其他文件未被修改，也会让容器层、构建缓存和 SBOM 继续保留受影响制品。

### 2. 查出口日志

公开 IOC 是 `131[.]162[.]125[.]176:8080`，协议为明文 HTTP，客户端默认表现为 Python `urllib`。调查窗口至少应从 12 月 22 日 07:02 UTC——恶意代码首次进入公开 PR 测试——开始，覆盖开发机、Notebook、CI runner 和生产容器。

没有命中可以支持“未观察到外传”，不能证明主机上没有执行过读取代码。命中则与公开载荷的必现错误不一致，需要保留镜像、文件哈希、进程和网络证据继续调查。

### 3. 从干净系统轮换可达凭据

如果受影响版本被导入过，优先处理该进程能够读取的生产凭据：云密钥、Kubernetes 与 Vault Token、Git 凭据、模型服务 API Key 和 AI 工具 OAuth Token。轮换动作要在干净主机上完成，并检查云、代码托管和模型服务的审计日志。

这是预防性处置，不是宣称已经发生数据窃取。两者必须同时说清楚：公开载荷很可能没有完成发送，但它确实执行了凭据读取路径，且账号失陷原因尚未公开。

## 发布方该加固的不是一个开关

维护者已经做了最直接的两步：轮换 `sre-ci-robot` 凭据，并让 PyPI 发布等待指定维护者批准。要把同类事件从“机器速度发布”变成“有机会被人截住”，还需要把几道门放在不同位置。

### 主分支不接受机器人直接写入

Release 机器人通常只需要合并经过检查的 PR、创建标签或触发受控工作流，不应同时拥有绕过 `master` 保护的宽泛权限。分支规则应要求 PR、审查、签名或来源约束与必要检查，并把管理员和拥有 bypass 角色的主体纳入规则。

外部只能看到这两次直接推送绕过了当时可见的 DCO 要求，无法判断是账号本来拥有 bypass 权限，还是规则被临时改变。因此修复不能止于“恢复旧设置”，还要审计规则变化、令牌、SSH Key、会话和来源 IP。

### 发布环境需要独立审批人

GitHub Environment 的 required reviewers 会让发布 job 在取得 OIDC 身份和执行上传前等待审批；开启 prevent self-review 后，触发者不能批准自己的发布。审批人应看到即将上传的版本、提交、差异和制品哈希，而不是只看到一个绿色工作流。

审批不是让人肉阅读整个仓库。更实用的是自动生成“上一正式版到本次 Release”的变更摘要，对包入口、构建配置、网络代码和发布工作流变更提高权重，再由维护者决定是否放行。

### 检查最终制品，不只检查 Git 当前分支

恶意提交很快被回退，但 PyPI 上的 wheel 不会跟着回退。事件响应和发布审查都应围绕不可变制品进行：

- 保存并核对 wheel、sdist 的 SHA-256；
- 解包比较源码树，检查入口文件和构建时生成文件；
- 验证 PyPI attestation 能追到预期仓库、工作流和提交；
- 在隔离、无凭据、默认拒绝出网的环境里执行导入 smoke test；
- 为新版本设置短暂的 staging 或最小发布年龄，让异常有时间被发现。

Attestation 能证明“这个制品来自该工作流和提交”，不能证明提交无恶意。反过来，源码审查也不能证明上传制品与源码一致。两者必须闭环。

## 这起事件给 AI 开发链的现实提醒

PyMilvus 常出现在 RAG 服务、向量检索任务、Notebook 和模型评测环境中。这些地方往往同时拥有云权限、数据库地址、Git 凭据和模型 API Key，导入一个 SDK 就可能接触到多套信任域。

因此，AI 工程里的依赖风险不能只按“这个库会不会执行 Shell”判断。Python 包入口、模型自定义代码、Agent 插件、MCP Server 和 CI Action 都是在宿主进程权限内运行的代码。真正有效的边界包括：最小权限、隔离构建、限制出网、锁定版本与哈希、记录 SBOM，以及把模型和数据任务使用的凭据按用途拆开。

PyMilvus 3.0.6 没有证明 Trusted Publishing 无效。它证明了更具体的一点：当发布者身份本身被滥用时，密码学只能如实证明“这确实是官方流水线发的”。能阻止恶意源码一路变成官方包的，是发布身份之外的审查、权限分离和制品验证。

## 原始资料

- [PyMilvus #4037：事件时间线、文件哈希、技术分析与维护者回应](https://github.com/milvus-io/pymilvus/issues/4037)
- [恶意提交 `89eb3cd` 的完整差异](https://github.com/milvus-io/pymilvus/commit/89eb3cd11a3fa2ce9c0319c8b5fe64204f0e86be)
- [当时的正式 PyPI 发布工作流](https://github.com/milvus-io/pymilvus/blob/89eb3cd11a3fa2ce9c0319c8b5fe64204f0e86be/.github/workflows/publish_on_release.yml)
- [GitHub Actions 发布运行记录](https://github.com/milvus-io/pymilvus/actions/runs/50999741587)
- [PyPI：Trusted Publishing 的安全边界](https://docs.pypi.org/about/security-and-internals/#trusted-publishing)
- [GitHub：Environment required reviewers 与部署保护规则](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [Snyk：PyMilvus 3.0.6 独立技术复核](https://snyk.io/blog/pymilvus-pypi-compromise-credential-stealer/)
- [PyPI 当前 PyMilvus 项目页](https://pypi.org/project/pymilvus/)
