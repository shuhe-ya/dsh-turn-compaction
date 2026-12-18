# DSH 按轮次压缩 · Turn-based compaction

[中文说明](docs/USAGE.zh.md) · [English guide](docs/USAGE.en.md) · [结构与流程 / Architecture](docs/ARCHITECTURE.md) · [更新记录 / Changelog](CHANGELOG.md)

**在下一次模型请求前，按每个渠道设置的回复次数调用 DSH 原生上下文压缩。** 默认 90 次，可单独改为 80 等；每个渠道只有一个次数输入和一个开关。

`v0.5.5` · 支持 8 个 DSH 版本 · **MIT**

## 使用

1. 安装插件后，打开左侧 **按轮次压缩**。
2. 页面自动列出“模型服务”里已有的渠道。已开启的直接显示，其他渠道默认折叠；新渠道默认关闭。
3. 修改次数后按 Enter 或移出该行保存。**修改次数不会开启渠道**。
4. 开关点击即保存。关闭会保留次数，再次开启沿用原值。

保存会排队执行。保存失败会在对应渠道保留提示，并提供明确的恢复操作；另一个渠道保存成功不会抹掉失败提示。发生并发冲突时，先选择采用当前设置或应用自己的修改。

## 安装

| 支持的 DSH 版本 | DSH 要求的 Node.js 版本 |
| --- | --- |
| `0.2.2-rc.1`、`rc.2`、`rc.3`、`rc.4`、`rc.5` | `>=24.9.0` |
| `0.2.3-alpha.4`、`0.3.0-rc.1`、`0.3.0-rc.4` | `^24.22.3` 或 `>=26.13.1` |

下载与插件版本匹配的 `.tgz`，在 DSH 插件管理中选择本地包安装。在服务器上使用命令行时，可把安装包的绝对路径作为插件来源。

```sh
dsh plugin --profile web add /path/to/local-dsh-turn-compaction-0.5.5.tgz
```

将 `web` 换成实际使用的配置名称。也可在 [GitHub Releases](https://github.com/shuhe-ya/dsh-turn-compaction/releases) 查看已发布版本。升级保留已有渠道规则，无需重新填写。仅声明逐版测试过的 DSH 版本。`0.2.1-rc.5` 缺少请求前的模型选择信息，无法可靠地匹配渠道。

包名保留为 `@local/dsh-turn-compaction`，保证已有安装的配置标识稳定。`private: true` 仅防止意外发布到 npm，不影响 MIT 开源、GitHub 或本地包安装。没有安装脚本或编译步骤，运行时依赖由 DSH 提供。

## 如何工作

![请求前检查、原生压缩与失败时的输入恢复](docs/compaction.svg)

开启规则后，插件在每次请求前检查有效回复数。压缩时会保留近期回复及完整的工具调用与结果。只有压缩事务成功、回复数下降且低于阈值，才会继续请求。下载并打开[交互图](docs/compaction.html)可查看各组件的源码位置。

### 触发与恢复条件

```mermaid
flowchart TD
    A[原生策略允许下一次请求] --> B{渠道规则已开启?}
    B -->|否| C[继续请求]
    B -->|是| D{低于阈值且压缩事务安全?}
    D -->|是| C
    D -->|否| E{可安全压缩或等待同会话压缩?}
    E -->|是| F[调用原生压缩或等待已有任务]
    F --> G{事务完整成功且回复数降至阈值以下?}
    G -->|是| C
    G -->|否或失败| H{用户已取消?}
    E -->|否| H
    H -->|是| I[停止，已取消输入不再排队]
    H -->|否| J[暂停本轮，按序恢复未发送输入]
```

完整结构、保存流程、失败恢复和源码位置见 [架构文档](docs/ARCHITECTURE.md)。

## 行为与边界

- 计数是当前有效历史中的模型回复数，工具调用回复也计入；一次回复包含多个工具调用只计一次。压缩摘要请求不计为主对话回复。
- 默认保留近期 6 次回复。阈值较小时安全减少保留数；工具调用与结果配对可能扩大保留范围。
- 摘要模型请求失败时，按**实际生成摘要的渠道**执行 DSH 重试策略。「仅临时错误」遵循渠道的错误码、次数和等待设置，次数为 0 时不重试。「所有错误」没有次数上限，可能持续产生费用，可点停止取消。普通对话的重试设置不变。
- 两个例外不会在内部继续重试：一是上游明确报出 100 轮对话上限（识别中英文报错，或同一条错误中的会话限轮错误码加 100 轮说明；仅凭本地计数、HTTP 状态或错误码不会停止）；二是 `IMAGE_OFFLOAD_REQUIRED` 图片超限错误，会直接交还 DSH 原生 `compaction/summary-error` 卸载旧图后再重新生成摘要。无法确认的错误仍按渠道策略处理。
- 压缩最终失败会暂停当前轮，将尚未发送的整批输入按原顺序放回下一步队列，排在后来输入前。恢复后仍可能按 DSH 原生规则与新输入同批进入。主动 Stop 遵循原生取消语义。
- 摘要会增加模型请求和可能的费用，也可能遗漏细节。关闭只停止后续触发，不恢复已压缩历史。
- **DSH 侧计数不等于上游内部计数。** 本插件不能保证解决某个中转服务的回复次数上限，也没有探测或绕过服务限制的逻辑。真实中转限轮行为尚未联测。

## 隐私与权限

插件读取已配置渠道的本地元数据，通过 DSH 原生配置编辑器保存自己的规则；不读取凭据、不调用模型发现、不改模型连接、不上传遥测。原生压缩仍会把需要摘要的上下文交给 DSH 的压缩后端及其配置的模型，遵循现有模型的数据流。

测试使用合成示例和不含身份信息的上游错误文案；不包含运行配置、对话日志、账户密钥、个人文件或其他项目资产。图标为本项目原创 SVG。详见 [安全说明](SECURITY.md) 和 [MIT 许可证](LICENSE)。

## 开发与测试

```sh
# 将路径指向上表中任一版本的 DSH 包目录
export DSH_INSTALL_DIR="$(npm root -g)/@deepseek-ai/dsh"
npm test
```

若安装在其他位置，将 `DSH_INSTALL_DIR` 指向该安装的 `@deepseek-ai/dsh` 包目录。无运行时可用 `npm run test:unit`，此时 `npm test` 会跳过原生集成测试。完整的[多版本回归](CONTRIBUTING.md#compatibility-matrix)使用 `npm run test:matrix`，缺少任一声明版本或跳过测试都会报错。测试使用隔离的临时配置及合成模型，不连接真实上游或改动运行中的 profile。

## English

Automatically compact DSH context before the next model request when a route reaches its configured reply threshold. Open **Turn-based compaction** in the sidebar, choose existing Model services routes, and set a threshold per route (default **90**). Enabled routes are visible; other configured routes are collapsed. New routes start off.

Editing a threshold never enables a route. Turning a route off preserves its threshold. Switch changes save immediately; press Enter or leave a row to save its threshold. Writes are serialized, conflicts require an explicit choice, and a failed route keeps its own visible error while other routes continue saving.

Install the local `.tgz` with the DSH plugin manager. Version **0.5.5** supports DSH **0.2.2-rc.1 through 0.2.2-rc.5**, **0.2.3-alpha.4**, **0.3.0-rc.1** and **0.3.0-rc.4**. Use the Node.js version required by your release. Tests across all eight releases use Node.js 24.22.3. The stable package identifier remains `@local/dsh-turn-compaction`. The package is distributed outside npm.

Only failed summary requests follow the actual summary route’s retry policy. The **All errors** mode can retry indefinitely. Both modes stop for a recognized upstream 100-turn conversation limit, and both let `IMAGE_OFFLOAD_REQUIRED` exit directly to DSH's native `compaction/summary-error` recovery so images can be offloaded instead of retrying the same request. A local count, HTTP status or error code alone does not trigger the 100-turn exception.

This plugin uses DSH's native compaction and config editor. It has no credential access, model discovery or telemetry. Summarization uses the configured DSH model, adds requests and possible cost, and can lose detail. A compaction failure pauses the turn and restores unsent input in order; the native inbox may combine it with later input on resume. Local reply counts do **not** establish that an upstream limit resets. Real-relay limits and rendered GUI interactions remain unverified.

Read the [English guide](docs/USAGE.en.md), [architecture and flow diagrams](docs/ARCHITECTURE.md), and [contribution guide](CONTRIBUTING.md) for details.

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
