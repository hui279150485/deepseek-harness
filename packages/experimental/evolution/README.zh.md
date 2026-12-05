---
description: "确定性无模型进化：观测会话、搜索有界参数与工具集、用分离回放评估、把结果写进 profile patch。"
kind: "package-reference"
---

# @deepseek-ai/dsh-evolution

[English](README.md) | 中文

## 概述

这个实验包实现纯代码、确定性的进化闭环。它从持久会话事件观测轨迹，用命名种子生成有界候选，通过在分离 Session 中回放已记录轨迹评估候选（不调用任何模型），并把胜出候选写进当前 profile patch。学习循环不改 agent-loop、不改自身源码、不写任意工具代码。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 profile 中设 `enabled: true` 挂载。默认惰性。所有部署相关选择都是 Config 字段：领域、自动触发、工具集强制、种群大小、样本下限、改进阈值、轨迹窗口、参数范围、工具名、种子盐。

配置领域的每个完成 turn 会折叠出一条 `plugin:evolution/episode` 记录。开启 `autoTrigger` 且样本达到 `minEpisodes` 时运行一轮：变异器产出 `population` 个候选，评估器回放，选择器只在超过 incumbent `improvementMargin` 时晋升。晋升会写 `plugin:evolution/candidate` 和 `plugin:evolution/promotion` 记录、在文件锁下更新领域状态、并把有界工具布尔值写进 profile 的 `cordis.patch.yml`。记录在后续宏任务中追加，避免重入产生它的 `session/event` 发布过程。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>维护者的实现上下文 — 点击展开</summary>

录制会话覆盖位于 `snapshots/session/evolution-observe/`：它通过随包发布的 headless profile 回放一个编写好的 turn，其提交的会话日志包含一轮循环写入的 `plugin:evolution/*` 记录。该场景标记为 `platform: posix`，因为 headless 默认组合在 POSIX 主机注册 `bash`、在 Windows 注册 `pwsh`。`tests/engine.spec.ts` 固定了该 fixture 中提交的候选 id、胜出者与晋升 delta，因此静默改变录制输出的变异改动会先在单元测试中失败。

`src/engine.ts` 拥有循环与全部集合；`src/index.ts` 只导出 Loader 读取的内容。把引擎移出入口模块意味着本包不贡献 `ctx` 服务、不贡献 live 事件，因此不增加 Cordis catalog 表面。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### 请求上下文与条件

#### 模型看到什么

开启 `enforceToolSet` 后，晋升候选通过 `tools/pre-execute` 拒绝指定工具；模型对这些调用看到 `disabled by evolution`。不添加其他模型可见文本。

#### token 影响

条件性：只有被禁用工具的调用拒绝原因进入模型上下文。

#### KV 缓存影响

启用工具集策略改变有效工具视图，可能从第一个变化的 schema token 起失效前缀复用；无工具变化的进化轮次对前缀中性。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- 评估回放已记录轨迹，不调用模型，因此优化的是观测到的工具结果而非新行为。
- 参数基因目前贡献有界适应度偏置，尚未配置真实运行时参数。
- profile patch 写入只更新有界工具布尔值和标识元数据，不写任意代码。
- 定义在进程内存中，直到下一轮从磁盘重新加载持久状态。
- 评估器对观测到的轨迹结果打分，不运行任意用户代码，也不调用模型。它是在固定基因空间中的搜索，不是开放式程序合成。
- 插件记录在 `agent/turn-stopping` 追加，该事件在 `turn/end` 之前串行执行；从 `session/event` 发布过程中追加会被 Session 的重入保护拒绝。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

无。

</details>
