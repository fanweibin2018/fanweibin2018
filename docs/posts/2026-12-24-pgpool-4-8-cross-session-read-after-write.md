---
title: 'Pgpool-II 4.8：写完换一条连接，怎样少读到旧数据？'
date: 2026-12-24
slug: 'pgpool-4-8-cross-session-read-after-write'
author: 范伟彬
description: 'Pgpool-II 4.8.0 开始跨连接追踪最近写入的表。用购物车的例子解释主库回读、复制延迟窗口和失效边界，并给出可运行的离线示例与上线前验证方法。'
source: 'https://www.pgpool.net/docs/4.8/en/html/release-4-8-0.html'
categories:
  - 技术
  - 数据库
  - 开源
tags:
  - Pgpool-II
  - PostgreSQL
  - 流复制
  - 读写分离
---

# Pgpool-II 4.8：写完换一条连接，怎样少读到旧数据？

用户把商品数量改成 2，接口返回成功，刷新页面却又看到 1。写入未必出了问题：提交发生在 PostgreSQL 主库，刷新时的读请求走了另一条数据库连接，被分给尚未重放这笔更新的副本。两个请求都成功，用户仍然看到了旧值。

12 月 22 日发布的 Pgpool-II 4.8.0 增加了一个新选择：代理可以记住最近哪些表被写过，短时间内把其他连接对这些表的查询也发往主库。对使用连接池、把读写拆成两个请求的应用，这是实实在在的变化。旧办法记得「这条连接写过什么」，新办法还会在同一代理实例里提醒别的连接：「这张表刚改过，先别去副本读。」

## 记住的是表，不是用户

Pgpool-II 位于客户端和 PostgreSQL 之间，负责为符合条件的读请求选择后端。它不是负责追赶更新的副本，也不会因为收到一次 SELECT 就替副本补齐数据。想象主库是一份刚改好的菜单，副本是正在分发的复印件。新模式做的事，是暂时把询问这份菜单的人引回柜台；它既没停止发其他菜单，也不知道每份复印件何时换好。

此前的 `dml_adaptive` 会跟踪显式事务内的写入，用于决定当前事务里的读是否应留在主库。4.8.0 的 `dml_adaptive_global` 保留事务内行为，再用共享内存记录本实例各客户端会话中刚写过的表。显式事务成功提交后才写入这份共享记录，回滚不会留下标记；自动提交语句在成功完成后记录。这样，连接 A 改了 `cart_items`，随后连接 B 查同一张表，即使 B 没有执行过任何写入，窗口内也会回主库。连接 B 查没被标记的 `product_catalog`，则仍有机会走副本。

这份记录不是按购物车 ID、用户 ID 或具体行维护的。哪怕刚才只改了一个人的购物车，窗口内对其他购物车的同表查询也可能回到主库。这是代理不需要应用传递会话标识的代价：用更粗的粒度，换取跨连接生效。

## 窗口越长，主库承担的读越多

窗口不是一个写死的「等五秒」。Pgpool-II 按观测到的时间型复制延迟乘以系数计算保留时间，`track_table_mutation_ttl_factor` 默认是 5。可以让它读 PostgreSQL 的 `pg_stat_replication.replay_lag`，也可以接入外部延迟测量。如果观测值维持在 40 毫秒，乘以 5 就是 200 毫秒。代理查到写入记录时，用的是当时的共享窗口值；新采样可以使窗口变长或变短。如果两种时间型监测都没有配置，文档明确说窗口停留在默认的 100 毫秒，不会按实际延迟调整。

放大窗口能给副本多留一些时间，却不能把已观测的延迟变成下一次重放的承诺。PostgreSQL 文档也提醒，`replay_lag` 不是副本还要多久才能赶上的预测。如果下一笔提交恰好遇到副本拥塞，窗口可能到期，旧值却还在。反过来，如果副本很快跟上，窗口未到期的读依然会去主库。

还有两道影响上线判断的边界：

- 同一张表连续把读请求推向主库有时间上限，默认从首次标记算起 60 秒。到达上限会使条目失效，后续写入可以再次建立记录。跟踪表默认最多容纳 2048 张表，容量打满时，仍有效的记录也可能被挤掉。不能靠把系数调大来获得永久主库路由。
- 共享记录不是跨代理集群的复制进度。维护者的 watchdog 回归用例验证的是切换领导节点后进入冷启动保护，不是验证多个代理拥有同一份写入历史。4.8 文档也明确列出 SQL `PREPARE` 的写入跟踪限制。实际应用若通过驱动发送预备语句，应该用原驱动和真实调用方式验证，不能用一次手写 SQL 成功来代替。

## 在本机看见窗口到期后会怎样

下面是一个可直接用 Python 3 运行的离线示例。只模拟单次提交、两张表、一台副本和一次延迟采样，不复刻 Pgpool-II 的调度器，也不等待真实时间。假设采样值为 40 毫秒，但这笔提交遭遇排队，副本实际到第 1350 毫秒才重放。

```python
commit_ms = 1_000
sampled_lag_ms = 40
replay_at_ms = 1_350
marked_until = {"cart_items": commit_ms + 5 * sampled_lag_ms}

def read(table, at_ms):
    backend = "primary" if at_ms < marked_until.get(table, 0) else "replica"
    if table == "cart_items":
        count = 2 if backend == "primary" or at_ms >= replay_at_ms else 1
        return backend, count
    return backend, "unchanged"

checks = [
    (1_060, "cart_items", ("primary", 2)),
    (1_060, "product_catalog", ("replica", "unchanged")),
    (1_250, "cart_items", ("replica", 1)),
    (1_360, "cart_items", ("replica", 2)),
]

for at_ms, table, expected in checks:
    actual = read(table, at_ms)
    assert actual == expected, (table, at_ms, actual)
    print(f"{at_ms} ms {table}: {actual[0]}, {actual[1]}")
```

本机运行结果：

```text
1060 ms cart_items: primary, 2
1060 ms product_catalog: replica, unchanged
1250 ms cart_items: replica, 1
1360 ms cart_items: replica, 2
```

最值得看的是第三行。那时主库里仍是 2，代理的标记也确实已经到期；看到 1 并不说明其中任何一项失灵，只说明「已经过了窗口」和「副本已重放这笔提交」是两件事。

## 上线前怎么验

在隔离的流复制测试环境中，用两个独立客户端先验证一次未开启新模式时的路由，再启用 `dml_adaptive_global` 做对照。客户端 A 改购物车并提交，B 紧接着分别查购物车表和未写入的商品表；再用回滚替代提交重做一遍。不要只看返回值：副本可能太快追上，主副本刚好都返回 2。观察 Pgpool-II 的逐节点语句日志和路由原因，确认哪次是因为「表最近被写过」才转主库，而不是冷启动或副本延迟阈值已经把查询挡回主库。

项目的 [4.8.0 回归用例](https://github.com/pgpool/pgpool2/blob/V4_8_0/src/test/regression/tests/043.track_table_mutation/test.sh) 把测试副本设为正常的读目标，打开调试日志，并分别检查提交、回滚和冷启动。上面的 Python 只验证窗口示意；没有在本机运行这套真实双节点回归。试用时还应把日志检查做进应用测试，特别是连接池换连接、预备语句和代理切换这些手写 SQL 容易遗漏的路径。

这项能力适合「通常读副本，但写后几次读希望更可靠」的接口，尤其是写入集中在少数表、其他读流量仍值得分流的场景。可以观察写后旧值比例、主库读流量和尾延迟，判断窗口是否真的划算。对支付结果、权限撤销等不能接受旧值的读取，则应由应用或代理显式将这条读取固定到主库，并验证实际路由，不要把正确性押在一个由延迟估算出来的窗口上。

## 原始资料

- [Pgpool-II 4.8.0 发布说明](https://www.pgpool.net/docs/4.8/en/html/release-4-8-0.html)：发布日期、新路由模式和回归用例。
- [Pgpool-II 4.8 负载均衡配置](https://www.pgpool.net/docs/4.8/en/html/runtime-config-load-balancing.html#RUNTIME-CONFIG-TRACK-TABLE-MUTATION)：延迟采样、时间窗口和跟踪限制。
- [4.8.0 写入跟踪源码](https://github.com/pgpool/pgpool2/blob/V4_8_0/src/utils/pool_track_table_mutation.c#L713-L737)：用当前保留时间判断表是否仍需回主库。
- [4.8.0 watchdog 切换回归用例](https://github.com/pgpool/pgpool2/blob/V4_8_0/src/test/regression/tests/044.track_table_mutation_watchdog/test.sh)：领导节点切换后如何验证冷启动。
- [PostgreSQL：复制统计视图](https://www.postgresql.org/docs/18/monitoring-stats.html#MONITORING-PG-STAT-REPLICATION-VIEW)：`replay_lag` 的测量范围。
