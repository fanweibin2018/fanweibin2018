---
title: '一个 ZIP 如何带走两种凭据：Lambda Deploy Action 的打包边界'
date: 2026-12-20
slug: 'lambda-deploy-artifact-credential-boundary'
author: 范伟彬
description: 'AWS Lambda Deploy GitHub Action 1.2.0 修复符号链接越界与 Git 元数据打包导致的两类凭据泄露；通过无敏感数据的版本对照实验，解释构建产物为何也是 CI 安全边界，并给出可运行的预检脚本与工作流整改方式。'
source: 'https://aws.amazon.com/security/security-bulletins/2026-234-aws/'
categories:
  - 技术
  - 安全
  - 云计算
  - DevOps
tags:
  - GitHub Actions
  - AWS Lambda
  - CI/CD
  - 供应链安全
  - 符号链接
  - 凭据泄露
---

# 一个 ZIP 如何带走两种凭据：Lambda Deploy Action 的打包边界

一个部署目录里多出一条符号链接，为什么可能把临时 AWS 凭据装进 Lambda？把仓库根目录直接当作部署目录，为什么又可能把 GitHub 令牌一起发布？

AWS 在 12 月 18 日披露了 `aws-actions/aws-lambda-deploy` 的两项凭据泄露问题：**CVE-2026-155687** 和 **CVE-2026-155688**。受影响的是 1.2.0 之前的版本，修复版 1.2.0 已发布。它们不是 Lambda 运行时漏洞，也不是“知道函数 URL 就能攻击”；问题发生在 GitHub Actions runner 把 `code-artifacts-dir` 制作成 ZIP 的阶段。

这两项漏洞指向同一个容易被忽略的事实：**构建产物目录不只是待上传的文件集合，也是一条从 CI runner 通往生产制品的信任边界。** 只审查应用源码而不检查 ZIP 实际收进了什么，临时凭据就可能跟着代码离开 runner。

## 两条泄露路径，前提并不相同

部署链路可以压成四步：

```text
仓库与构建输出 → Action 遍历目录 → 生成 ZIP → 上传为 Lambda 代码
```

1.2.0 之前的打包实现会先复制目录，再由 ZIP 库读取复制结果。整个流程最终会把符号链接指向的文件内容写进 ZIP，也不会排除名为 `.git` 的目录或文件。

| 问题 | 攻击者需要什么条件 | runner 上的敏感对象 | 泄露到哪里 |
| --- | --- | --- | --- |
| CVE-2026-155687 | 能向部署产物目录加入文件或符号链接 | 部署角色的临时 AWS 凭据，例如部署步骤的进程环境 | Lambda 部署 ZIP |
| CVE-2026-155688 | 对 Lambda 函数具有读取权限，且工作流把 Git checkout 包进产物 | `actions/checkout` 默认写入 `.git/config` 的 GitHub 令牌 | 可下载的 Lambda 部署 ZIP |

第一条路径像是在打包箱里放了一张“取件地址”。链接本身很小，但打包程序沿着地址走到产物目录之外，把目标文件的内容装了进来。上游修复测试专门覆盖了指向进程环境的链接；如果工作流先配置 AWS 凭据、再处理攻击者可影响的产物，临时凭据就处在可被读取的范围内。

第二条路径不需要越界。`actions/checkout` 为了让后续 Git 命令继续认证，默认会把访问令牌配置进本地 Git 配置，并在任务结束时清理。若部署目录就是仓库根目录，旧版 Action 会在清理发生前把 `.git/config` 放进 ZIP。拥有 Lambda 代码读取权限的人随后可下载部署包。令牌权限和有效期会限制影响，但不会让打包行为变得安全。

这也解释了为什么“我的 Lambda 代码没有读取凭据”不是有效防线：泄露发生在函数启动之前，秘密已经成为部署制品的一部分。

## 用假凭据重放旧版与修复版

我固定源码到 v1.1.2 的提交 `d496277188b89f0be02d7a2216fc912c0427702a`，在临时目录中只放三样东西：一个普通 `index.js`、一份写有 `DUMMY_GITHUB_TOKEN` 的 `.git/config`，以及一条指向产物目录外 `DUMMY_AWS_SECRET` 文件的符号链接。没有使用真实云凭据，也没有连接 AWS。

旧版生成的 ZIP 包含：

```text
v1.1.2 entries: .git/config, index.js, leak.txt
symlink payload: DUMMY_AWS_SECRET
git payload: http.extraheader=AUTHORIZATION: basic DUMMY_GITHUB_TOKEN
```

同一个外部链接交给 v1.2.0，会在上传前失败：

```text
Security error: Symbolic link 'leak.txt' resolves to '.../outside.txt'
which is outside the code artifacts directory '.../artifact'.
```

去掉外部链接、只保留 `.git/config` 后，v1.2.0 的 ZIP 仅剩 `index.js`，日志明确显示 `Skipping Git metadata: .git`。

我还在 Node.js 24.24.0 的 Linux 环境中，对 v1.2.0 提交 `7e433b7373c0aa43cf2ca1bd32b3f670e60c5759` 运行了项目测试：17 个测试套件、264 项测试全部通过。其中新增用例覆盖顶层和嵌套外部链接、链接链、指向进程环境的链接、指向 `.git` 的链接、大小写不同的 Git 元数据，以及产物根目录本身越出 workspace 的情况。

这组实验验证的是公开源码在当前环境中的打包行为，不代表已发现真实攻击，也不能替代其他操作系统和复杂 monorepo 布局下的回归测试。本文讨论的是 ZIP 部署的 `code-artifacts-dir` 打包路径；容器镜像部署不经过这段 ZIP 逻辑。

## 1.2.0 改的不只是一个黑名单

修复后的实现先取得 workspace 和产物目录的真实路径，再用相对路径判断后者是否仍位于允许范围内。遍历每个条目时，它会先用 `lstat` 区分普通文件和符号链接；遇到链接就解析最终目标，并执行三类检查：

- 目标必须仍在 `code-artifacts-dir` 内；
- 目标路径不能进入任何层级、任何大小写形式的 `.git`；
- 链接不能回到自己的祖先目录，避免循环遍历。

内部链接仍可使用，但 ZIP 保存的是其目标内容；越界链接和指向 Git 元数据的链接会让部署直接失败。普通 `.git` 条目则在每一层都被跳过。生成的临时 ZIP 使用随机文件名，并在 Action 结束时删除。

这是“解析后验证”，而不是只看链接字符串里有没有 `../`。例如 `artifact/lib` 可以先链接到 workspace 内另一个目录，再由第二条链接跳到外部；只检查第一段文本会漏掉最终目标。

## 先升级，再收窄产物和凭据窗口

发布说明特别提醒：早期标签包括 `v1` **没有同步更新**。因此不能只确认工作流写了 `@v1`，需要显式切换到 1.2.0 或经审计的完整提交。

只在同一个 job 里把构建放到凭据配置之前还不够：`id-token: write` 是 job 级权限，恶意构建脚本即使看不到已导出的 `AWS_*` 变量，仍可能主动申请 GitHub OIDC 令牌。更稳妥的做法是把构建与部署拆成两个 job，只让部署 job 获得 OIDC 权限：

```yaml
permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          persist-credentials: false
      - run: npm ci && npm run build
      - run: node scripts/audit-lambda-artifact.mjs dist
      - uses: actions/upload-artifact@v4
        with:
          name: lambda-dist
          path: dist

  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment: production
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: lambda-dist
          path: dist
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_ROLE_TO_ASSUME }}
          aws-region: ap-southeast-1
      - name: Deploy the downloaded artifact
        uses: aws-actions/aws-lambda-deploy@7e433b7373c0aa43cf2ca1bd32b3f670e60c5759 # v1.2.0
        with:
          function-name: my-function
          code-artifacts-dir: dist
          handler: index.handler
          runtime: nodejs22.x
```

`persist-credentials: false` 让 checkout 令牌不落进 `.git/config`；跨 job 传递的只有 `dist`，构建脚本既拿不到已导出的 AWS 临时凭据，也没有申请 OIDC 令牌的权限。部署 job 下载制品后，固定到 v1.2.0 提交的 Action 会在真正上传前再次执行安全打包。这些措施是纵深防御，不是继续使用旧版 Action 的理由。

示例只为突出本次修复，把 Lambda Deploy 固定到了已核验的完整提交；正式工作流也应将 checkout、凭据配置等第三方 Action 固定到团队审阅过的提交，并由依赖更新流程显式升级。

如果 monorepo 的 `dist` 依赖 workspace 外的链接，1.2.0 会拒绝部署。正确处理方式是让构建步骤把所需文件复制进 `dist`，而不是放宽边界。这样最终制品也更容易在本地、CI 和生产之间保持一致。

## 一个可运行的产物预检

升级 Action 是第一步。为了在其他 ZIP 工具、旧工作流或自建发布脚本中发现同类问题，可以把下面的脚本保存为 `scripts/audit-lambda-artifact.mjs`。它只读目录：拒绝 `.git`、无法解析的链接、越出产物根目录的链接，以及位于 workspace 之外的产物根目录。

```js
import fs from 'node:fs';
import path from 'node:path';

const requested = path.resolve(process.argv[2] ?? 'dist');
const workspace = fs.realpathSync(process.cwd());
const root = fs.realpathSync(requested);
let blocked = 0;

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function fail(reason, relative) {
  blocked += 1;
  console.error(`BLOCK ${reason}: ${relative}`);
}

function walk(directory, prefix = '', ancestors = [root]) {
  for (const name of fs.readdirSync(directory).sort()) {
    const full = path.join(directory, name);
    const relative = path.join(prefix, name);

    if (name.toLowerCase() === '.git') {
      fail('Git metadata', relative);
      continue;
    }

    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      let target;
      try {
        target = fs.realpathSync(full);
      } catch (error) {
        fail(`unresolvable link (${error.code ?? error.message})`, relative);
        continue;
      }
      if (!inside(root, target)) {
        fail(`link escapes artifact root -> ${target}`, relative);
      } else if (path.relative(root, target).split(path.sep)
        .some((part) => part.toLowerCase() === '.git')) {
        fail(`link enters Git metadata -> ${target}`, relative);
      } else {
        const targetStat = fs.statSync(full);
        if (targetStat.isDirectory()) {
          if (ancestors.includes(target)) {
            fail(`link loops to an ancestor -> ${target}`, relative);
          } else {
            walk(target, relative, [...ancestors, target]);
          }
        } else if (!targetStat.isFile()) {
          fail('link targets a non-regular entry', relative);
        }
      }
      continue;
    }

    if (stat.isDirectory()) {
      const target = fs.realpathSync(full);
      walk(target, relative, [...ancestors, target]);
    } else if (!stat.isFile()) {
      fail('non-regular entry', relative);
    }
  }
}

if (!inside(workspace, root)) {
  fail(`artifact root escapes workspace -> ${root}`, requested);
} else if (path.relative(workspace, root).split(path.sep)
  .some((part) => part.toLowerCase() === '.git')) {
  fail('artifact root is inside Git metadata', requested);
} else {
  walk(root);
}

if (blocked > 0) {
  console.error(`artifact audit failed: ${blocked} unsafe entries`);
  process.exit(1);
}
console.log(`artifact audit passed: ${root}`);
```

我用一份包含 `.git/config` 和外部链接的假产物运行，脚本返回状态码 1，并报告两个危险条目；对只含 `index.js` 的干净 `dist` 运行则返回 0：

```text
BLOCK Git metadata: .git
BLOCK link escapes artifact root -> /tmp/.../dummy-secret: leak
artifact audit failed: 2 unsafe entries

artifact audit passed: /tmp/.../dist
```

预检与实际打包之间仍可能发生文件变化，所以它不是安全打包器的替代品。更可靠的做法是让打包器自身执行相同检查、限制谁能写入产物目录，并在获得凭据之后禁止再运行不受信任的构建代码。

## 现在应该检查什么

可以从四个问题开始排查：

1. 工作流是否仍引用 `aws-actions/aws-lambda-deploy@v1`、v1.1.2 或更早版本；
2. `code-artifacts-dir` 是否指向仓库根目录，而不是干净的构建输出；
3. PR、代码生成器、依赖安装脚本或缓存恢复是否能在产物目录创建链接；
4. 谁拥有 `lambda:GetFunction` 等读取函数代码的权限，是否真的需要这项能力。

若历史部署可能包含 Git 元数据或 runner 文件，应检查对应工作流日志、Lambda 代码读取记录和云审计日志，并重新生成干净制品。临时令牌可能已经失效，但历史 ZIP 中不该出现的文件仍应作为异常制品闭环处置。

这次修复的价值不只在两个 CVE。它提醒我们，部署目录应该像容器 build context 一样被明确、最小化和可检查：构建什么、从哪里读取、最终发出哪些字节，都应是发布流程的一部分，而不是 ZIP 工具的默认副作用。

## 原始资料

- [AWS 安全公告 2026-234-AWS（2026-12-18）](https://aws.amazon.com/security/security-bulletins/2026-234-aws/)
- [aws-lambda-deploy v1.2.0 发布说明](https://github.com/aws-actions/aws-lambda-deploy/releases/tag/v1.2.0)
- [v1.1.2 到 v1.2.0 的源码差异](https://github.com/aws-actions/aws-lambda-deploy/compare/v1.1.2...v1.2.0)
- [v1.2.0 打包逻辑与测试源码](https://github.com/aws-actions/aws-lambda-deploy/tree/7e433b7373c0aa43cf2ca1bd32b3f670e60c5759)
- [CVE-2026-155687 记录](https://www.cve.org/CVERecord?id=CVE-2026-155687)
- [CVE-2026-155688 记录](https://www.cve.org/CVERecord?id=CVE-2026-155688)
