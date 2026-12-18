# Architecture and flows / 结构与流程

The plugin has two cooperating parts: a settings page that saves per-route policy, and a Host hook that applies that policy before a model request. DSH owns configuration persistence, session history and actual summarization.

[交互式请求流程图 / Interactive source-linked diagram](compaction.html) · [可复现图源 / Diagram source](compaction.architecture.json)

GitHub displays the Mermaid diagrams below directly. To use the interactive diagram, download the HTML and open it in a browser. Its embedded Archify runtime retains the original license notices; see [third-party notices](../THIRD_PARTY_NOTICES.md).

插件由设置页面和请求前检查两部分组成。页面保存每个渠道的策略；Host 在下一次模型请求前检查计数。配置持久化、会话历史和摘要执行均由 DSH 原生服务负责。

## Runtime compatibility / 版本兼容

DSH admits only owner requests to the exact settings route. Older Connection versions expose an additional `requestRejection` check. Newer versions handle admission in WebServer. Enabled rules require the native `compactRegion` method, tool-pairing helpers and a projection handle with `stateOf(session)` before the plugin installs its request hook.

设置接口沿用 DSH 的所有者权限检查。旧版 Connection 提供额外的 `requestRejection` 检查，新版由 WebServer 统一处理准入。开启规则时，插件会先确认原生压缩、工具配对和会话投影接口可用，再注册请求前检查。各版本的会话创建和配置补丁差异由隔离测试环境处理。

## Components / 组成

```mermaid
flowchart TD
    subgraph Client[DSH Web client]
        Page[Sidebar page / 侧栏页面]
        Store[Drafts, queue and per-row errors / 草稿与保存队列]
        Page --> Store
    end
    subgraph Host[DSH Host]
        Settings[Authenticated settings endpoint / 设置接口]
        Discovery[Configured route metadata / 已配置渠道元数据]
        Editor[Native ConfigEditor / 原生配置编辑器]
        Gate[agent/pre-step guard / 请求前检查]
        Counter[Effective reply projection / 有效回复计数]
        Coordinator[Compaction coordinator / 压缩协调]
        Native[Isolated native compaction backend / 独立原生压缩后端]
        Inbox[Native session inbox / 原生输入队列]
        Settings -->|list names and saved policy| Discovery
        Settings -->|validated edit| Editor
        Gate -->|read count| Counter
        Gate -->|enabled rule needs compaction| Coordinator
        Coordinator -->|compactRegion| Native
        Gate -->|failure before admission, unless canceled| Inbox
    end
    Store -->|GET state / POST one route| Settings
    Settings -->|revision and actual state| Store
    Editor -->|persist and reconcile policy| Gate
```

The isolated compaction service has `auto: false`; this plugin supplies the turn trigger. Existing global compaction settings are not rewritten. A threshold is matched against the current effective conversation history, not a private counter obtained from a provider.

独立压缩后端关闭自身自动触发，由本插件按回复数触发；原有全局压缩配置不改写。阈值针对当前有效对话历史，无法读取上游服务内部计数。

The isolated engine overrides `summarize()` only. A per-call context reads the resolved policy for the route used by the native summary stream. Each eligible retry starts a fresh summary within the same transaction. The turn signal or backend disposal cancels the wait. Recognized 100-turn conversation limits end retries in either mode, and `IMAGE_OFFLOAD_REQUIRED` exits directly to DSH's native `compaction/summary-error` recovery.

插件仅在独立后端扩展 `summarize()`。每次调用按原生摘要流实际选中的渠道读取策略，只对模型请求失败重试。每次重新生成摘要均使用新的输出缓冲区，保留同一笔压缩事务。用户停止、卸载或识别出上游 100 轮对话上限时结束重试；遇到 `IMAGE_OFFLOAD_REQUIRED` 时直接抛出，交由 DSH 原生 `compaction/summary-error` 卸载图片后再重试。

## Saving a route / 保存渠道

```mermaid
sequenceDiagram
    actor User as User / 用户
    participant UI as Page + store / 页面
    participant API as Settings endpoint / 设置接口
    participant DSH as Native ConfigEditor
    User->>UI: Change threshold or switch
    UI->>UI: Keep draft and explicit switch intent
    UI->>API: POST one route + base revision
    API->>API: Validate body, availability and revision
    alt Accepted and still active
        API->>DSH: Queue atomic config edit
        DSH-->>API: Persisted and reconciled
        API-->>UI: Read actual state
        UI-->>User: Saved
    else Conflict, failure, abort or unload
        API-->>UI: Error / unavailable
        UI->>API: Read actual state when possible
        UI-->>User: Keep row error or conflict and unsaved draft
    end
```

Writes are serialized. A threshold-only queued change inherits the latest effective switch state for display; only an explicit switch action changes the switch. A failed row keeps its own error even while a different row saves. Uncertain results pause later writes until a read verifies current state; the failed write itself is not silently retried.

The settings lifecycle does not wait for an edit queued behind the same reload that is disposing the endpoint. Aborted or disposed requests settle, and a queued edit checks its cancellation state before mutating configuration. An edit already admitted to native persistence can still complete; cancellation is not a rollback.

设置保存按顺序执行；只修改次数的排队项不会把开关显示回退到过期状态。失败反馈保留在对应行，其他行成功不会清除它。无法确认结果时暂停后续写入，重新读取验证后继续。卸载或取消会结束对应请求，尚未执行的编辑在回调入口再次检查状态；已经进入原生持久化的编辑仍可能完成，取消不等于回滚。

## Compaction and recovery / 压缩与恢复

```mermaid
flowchart TD
    Enter[Native pre-step decision is enter] --> Rule{Enabled matching rule?}
    Rule -->|No| Continue[Continue model request]
    Rule -->|Yes| Check{Below threshold with no active or unsafe transaction?}
    Check -->|Yes| Continue
    Check -->|No| Shared{Plugin already compacting this session?}
    Shared -->|Yes| Wait[Wait for the shared result]
    Shared -->|No| Select{Session idle and a tool-balanced range available?}
    Select -->|Yes| Compact[Run native compactRegion]
    Select -->|No| Cancel{Explicit Stop or canceled signal?}
    Compact --> Verify{Transaction complete, history consistent and count reduced below threshold?}
    Wait --> Verify
    Verify -->|Yes| Continue
    Verify -->|No or error| Cancel
    Cancel -->|Yes| Stop[Respect native cancellation]
    Cancel -->|No| Restore[Prepend unsent batch to native next-step inbox]
    Restore --> Pause[Pause current turn]
```

Recovery deduplicates against current queues and admitted history. It preserves input order and places the recovered batch before newer input. On resume, native DSH may combine that batch with later next-step input and one queued next-turn input. This does not recreate the original claim boundaries. A partially replaced compaction record is treated conservatively and may require an explicit recovery choice.

恢复会对当前队列和已接收历史去重，保留输入顺序；后续恢复运行时，DSH 仍可能合并新的输入，因此不保证原始回合边界。历史替换后若事务没有完整成功，插件会继续阻止请求，要求明确处理。

## Source map / 源码导航

| Responsibility / 职责 | Source / 文件 |
|---|---|
| Native sidebar registration and row rendering | [client.js](../client.js) |
| Drafts, serial saves, conflicts and persistent row errors | [channel-store.js](../src/channel-store.js) |
| Grouping, input validation and displayed switch state | [channel-view.js](../src/channel-view.js) |
| Route discovery, per-route rules, revision checks and native edits | [route-settings.js](../src/route-settings.js) |
| Compatibility export for older settings imports | [channel-preferences.js](../src/channel-preferences.js) |
| Host registration and unload ownership | [index.js](../src/index.js) |
| Reply projection and compaction transaction state | [counter.js](../src/counter.js) |
| Route guard and ordered input recovery | [gate.js](../src/gate.js) |
| Safe compaction, concurrency and progress verification | [compactor.js](../src/compactor.js), [range.js](../src/range.js) |
| Isolated `summarize()` override, route policy and 100-turn limit | [backend.js](../src/backend.js), [summary-retry.js](../src/summary-retry.js) |
| Isolated native backend and safe defaults | [cordis.patch.yml](../cordis.patch.yml) |

## Scope / 图示范围

These diagrams explain plugin control flow; they do not assert a reset of any upstream service limit. Summary model calls follow the native DSH backend configuration and can transmit conversation content to that model. No real provider names, credentials, host paths or conversation examples are embedded.

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
