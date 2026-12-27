---
title: 'quicktype 27 不再把通知揉成一张表：让 TypeScript 看懂必填字段'
date: 2026-12-27
slug: 'quicktype-27-discriminated-unions'
author: 范伟彬
description: '用同一份通知 JSON Schema 对照 quicktype 26.1.1 与 27.0.0 的输出，实测缺失字段的编译差异，并区分 TypeScript 类型检查与运行时校验。'
source: 'https://github.com/glideapps/quicktype/releases/tag/v27.0.0'
categories:
  - 技术
  - 开源
  - TypeScript
tags:
  - quicktype
  - TypeScript
  - JSON Schema
  - 代码生成
---

# quicktype 27 不再把通知揉成一张表：让 TypeScript 看懂必填字段

一条邮件通知需要收件人，一条 Webhook 通知需要回调地址。如果生成的类型把它们揉成一张表，收件人和地址就可能都变成选填：写下 `{ kind: "email" }`，编译器也不报错。更别扭的是，即使你已经检查了 `kind === "email"`，编译器仍然不能肯定收件人存在。

[quicktype 27.0.0](https://github.com/glideapps/quicktype/releases/tag/v27.0.0) 于 12 月 26 日发布，改变了这种输出。quicktype 是把 JSON Schema、OpenAPI 等输入转换成程序类型的工具；对有固定标签区分的对象联合，新版默认让不同分支各自保留类型。这是一次需要检查生成差异的升级：接口返回的 JSON 没有变，但你的代码现在可能会因为构造了不完整的对象而编译失败。

## 把「看标签选表单」写进类型

把邮件和 Webhook 想成两张不同表单。它们都有一个叫 `kind` 的栏目，但在邮件表单里它只能是 `"email"`，在 Webhook 表单里只能是 `"webhook"`。填哪张表，决定了接下来哪一栏必填。JSON Schema 用 `oneOf` 表示本例数据必须恰好匹配一个分支；两个分支里不同的 `const` 让它们互斥。

旧版把字段摊在一个对象里：`kind` 仍有两个可能值，`recipient` 和 `endpoint` 却都变成可选。丢失的不是标签，而是**标签和值之间的关系**。新版在这个例子里生成 `Notification = Email | Webhook`。检查 `kind` 后，TypeScript 可以排除不匹配的分支，于是无需用 `!` 告诉编译器「相信我，字段一定存在」。

在 quicktype 的[实现变更](https://github.com/glideapps/quicktype/pull/3581)中，关键发生在对象联合的归并阶段：目标语言支持这种联合时，不把已找到判别字段的对象分支合成一个对象。输入端的模式和输出端的表示是两件事；发行说明列明，Objective-C 和 Smithy 对这类联合仍沿用合并行为，不能根据 TypeScript 的结果推断所有生成目标都一样。

## 用同一份 Schema 跑两次

把下面保存为 `notification.schema.json`。例子使用 Node.js 24，首次运行需要从 npm 获取指定版本。

```json
{
  "title": "Notification",
  "oneOf": [
    { "$ref": "#/definitions/Email" },
    { "$ref": "#/definitions/Webhook" }
  ],
  "definitions": {
    "Email": {
      "type": "object",
      "properties": {
        "kind": { "const": "email" },
        "recipient": { "type": "string" }
      },
      "required": ["kind", "recipient"],
      "additionalProperties": false
    },
    "Webhook": {
      "type": "object",
      "properties": {
        "kind": { "const": "webhook" },
        "endpoint": { "type": "string" }
      },
      "required": ["kind", "endpoint"],
      "additionalProperties": false
    }
  }
}
```

在该文件所在目录运行：

```bash
npm exec --yes --package=quicktype@26.1.1 -- quicktype \
  --lang typescript --src-lang schema --just-types \
  --top-level Notification notification.schema.json --out notification-v26.ts

npm exec --yes --package=quicktype@27.0.0 -- quicktype \
  --lang typescript --src-lang schema --just-types \
  --top-level Notification notification.schema.json --out notification-v27.ts
```

实际生成的旧版是一个 `Notification` 接口，`kind` 为 `"email" | "webhook"`，另两个字段都可选；新版的根类型是 `Email | Webhook`，每个分支只有自己的标签和必填字段。在旁边创建 `check.ts`：

```ts
import type { Notification as Before } from "./notification-v26";
import type { Notification as After } from "./notification-v27";

const acceptedBefore: Before = { kind: "email" };
// @ts-expect-error email 分支少了 recipient
const rejectedAfter: After = { kind: "email" };

export function destination(event: After): string {
  switch (event.kind) {
    case "email":
      return event.recipient;
    case "webhook":
      return event.endpoint;
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}
```

```bash
npm exec --yes --package=typescript@5.9.3 -- tsc --strict --noEmit check.ts
```

实跑退出码为 `0`：旧类型接受缺收件人的对象；新类型必须报错，`@ts-expect-error` 才不会被编译器判为多余。在另一次没有该注释的对照里，新类型报 TS2322，指出缺少 `recipient`。相反，处理合法的消息时，`switch` 可以直接返回分支内的必填字段。这里的 `never` 检查还让未来新增通知类型时，漏改分支的地方能在编译阶段暴露出来。

## 升级时，先看接口边界

最适合优先重生成的是本来就有固定标签的接口，例如事件流、消息队列和多态 API 响应。先锁定生成器版本，拿同一份 Schema 生成新旧产物，再开严格类型检查。特别留意直接读取分支字段的调用点，以及依赖「先建空壳，后补字段」的对象构造。对前者，按标签分支；对后者，等必填值齐了再构造完整消息，而不是一律补类型断言。发行说明也明确，这项改动没有切回旧合并对象的开关。

别把类型变严格误当成数据已经校验。本例的 `--just-types` **只生成类型**。把网络收到的 JSON 用 `as Notification` 强行标注，并不会检查缺字段、多字段或未知标签。若这些数据来自接口外部，仍需在入口按 Schema 或等价规则校验，再把校验过的值交给业务代码。代码生成把规范带进编译器，运行时校验才守得住真实数据进来的那扇门。

## 原始资料

- [quicktype 27.0.0 发布记录](https://github.com/glideapps/quicktype/releases/tag/v27.0.0)
- [实现变更：保留带判别字段的对象联合](https://github.com/glideapps/quicktype/pull/3581)
- [JSON Schema 的组合规则](https://json-schema.org/understanding-json-schema/reference/combining)；[TypeScript 的联合类型缩窄](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions)
