# 请神 · dsh-qingshen

给 [DeepSeek Harness](https://deepseek.com/harness/) 用的模式切换插件：**在消息发送的那一刻**，按当前会话选中的一个或多个模式追加指令文本，输入框里始终只有你自己写的话。

内置三个默认模式（`modes.json` 可继续添加），**默认不选中任何模式**（不追加任何提示词）：

| 模式 | 行为 |
|---|---|
| **高效** | 追加「高效模式」段落——逼模型先交付结果，而不是无限分析 |
| **子Agent** | 主会话负责规划与监督，按任务依赖自行决定子Agent串行或并行，并验收成果 |
| **MCP** | 优先从 MCP 检查用法与缺失信息，再动手实现 |

## 为什么不是把文本填进输入框

DSH 的输入框是 Lexical 编辑器，没有公开的草稿写入服务；直接改 DOM 会被它下一次 reconcile 覆盖。所以本插件**完全不碰输入框**：

```
浏览器半                         宿主半
─────────                       ─────────
[高效✓][子Agent][MCP]        agent/pre-step
   │                                 │
   │ PUT /qingshen/mode              │ 读取所选模式
   │ {sessionId, modes:[...]}        │ 追加提示词到最后一条人类消息
   ▼                                 ▼
宿主内存 selections            返回 { ...decision, messages }
```

注入发生在消息进入会话日志之前的最后一个接缝，模型收到的就是注入后的内容。

## 安装

> 需要 DSH `^0.4.0-rc.1`（`engines.dsh`），更旧的 DSH 请使用 v2.4.0。配置热更新使用轮询，不占用插件目录句柄，Windows 上升级不会卡住目录。

### 从 Release 安装

在 DSH 的 **Plugins → Add plugin** 里粘贴下面任一个地址：

- 最新版（固定文件名，始终指向最新 release）：
  `https://github.com/DouLion/DshQingShenPrompt/releases/latest/download/dsh-qingshen.tgz`
- 指定版本（示例为 v2.5.2）：
  `https://github.com/DouLion/DshQingShenPrompt/releases/download/v2.5.2/dsh-qingshen-2.5.2.tgz`

或者用命令行：

```bash
dsh plugin --profile <profile> add https://github.com/DouLion/DshQingShenPrompt/releases/latest/download/dsh-qingshen.tgz
```

每个 release 附带版本号命名的 `dsh-qingshen-<version>.tgz`，以及内容相同、文件名固定的 `dsh-qingshen.tgz`。

### 本地目录 / GitHub 源码安装（开发时用）

```bash
# 从本地目录安装（开发时用）
dsh plugin --profile <profile> add /path/to/dsh-qingshen

# 从 GitHub 源码安装
dsh plugin --profile <profile> add github:DouLion/DshQingShenPrompt
```

DSH 0.3+ 的标准插件管理流程会通过 HMR 热应用变更，无需重启 DSH；仅在禁用 HMR 的 profile 上按宿主提示重启。

### 发布新版本

改完 `package.json` 的 `version` 后，提交并推送匹配的 `v<version>` 标签：

```bash
git tag v2.5.2
git push origin v2.5.2
```

GitHub Actions 会校验标签与版本一致，执行 `npm pack`，并把两个 tarball 作为资产发布到对应的 GitHub Release。

## 使用

输入框上方右侧会出现：

```
[高效] [子Agent] [MCP]  +
```

每个模式按钮都是独立的开关，**可以同时选中多个**：

- 默认不选中任何模式，不追加任何文本；
- 点亮任意多个模式 → 发送时按 `modes.json` 中的模式顺序追加它们的非空提示词，提示词之间空一行；
- 再次点击已点亮的按钮 → 取消该模式；全部取消时不追加任何文本；
- 选择是**按会话持久化**的，不同会话分别记住自己的上一次选择；
- 选中的按钮会显示 `✓`；未选择任何模式时状态栏显示「未选择（不追加）」；
- 条栏不显示「请神 · 可多选」标题，保存成功也不显示「已保存」；「保存中…」「保存失败，已恢复」等状态仍会提示；首次读取完成前按钮保持禁用，避免覆盖已保存的选择。

> 如果显示「读取失败，重试」，点击即可重新读取；仍失败时请检查插件是否已启用并被宿主加载。

### 宿主路由

- `GET /qingshen/mode`：返回 `{ selections, modes, defaultMode }`，其中每个会话的 `selections[sessionId]` 是模式 id 数组。
- `PUT /qingshen/mode`：请求体为 `{ sessionId, modes: ["efficient", "mcp"] }`；`modes: []` 表示不追加。旧的 `{ sessionId, mode: "efficient" }` 写法仍兼容。
- `GET/PUT /qingshen/config`：读写模式配置。

## 会话选择持久化

每次切换模式都会先把该 `sessionId` 的选择写入当前 profile 的状态文件，再更新内存并返回成功：

```text
<DSH_PROFILE_DIR>/.qingshen/selections.json
```

没有 `DSH_PROFILE_DIR` 时落在插件目录的 `.qingshen/selections.json`。文件格式：

```json
{
  "version": 1,
  "selections": {
    "session-a": ["efficient", "mcp"],
    "session-b": [],
    "session-c": ["subagent"]
  }
}
```

- **同一会话**：发消息、刷新页面、插件热更新、DSH 重启后，仍使用上一次成功保存的选择。
- **不同会话**：按 `sessionId` 分别记录，互不覆盖；从未选择过的新会话使用 `modes.json` 的 `default`（为空则不选中任何模式）。
- **显式空选择**：保存为 `[]`，重启后仍是不追加，而不会退回默认模式。
- **模式配置变化**：删除模式时，各会话里对应的旧 id 会自动剔除；新增模式不会自动选中。
- **写入失败**：`PUT /qingshen/mode` 返回错误，宿主保留上一次成功保存的选择，界面回滚并提示。

## 配置（modes.json）

模式、标签、提示词全部在插件目录的 **`modes.json`** 里，改它就行，不用碰 JS：

```json
{
  "default": "",
  "modes": [
    { "id": "efficient", "label": "高效", "prompt": "[高效模式]\n你的首要目标是交付可用的结果，而非穷尽分析。\n……" },
    { "id": "subagent", "label": "子Agent", "prompt": "[子Agent模式]\n主会话负责规划任务与监督，具体实施交给子Agent完成。\n……" },
    { "id": "mcp", "label": "MCP", "prompt": "[MCP模式]\n优先使用 MCP 获取事实、检查用法与缺失信息。\n……" }
  ]
}
```

- `id`：唯一标识，按钮和会话选择都用它。
- `label`：按钮上显示的名字。
- `prompt`：发送时追加的文本；**空字符串 = 不追加**。
- `default`：缺省模式（必须是某个 `id`）；**留空字符串表示默认不选中任何模式**。

改完保存即生效（宿主监听文件变化）；浏览器**刷新一次**按钮就按新列表出现。

> v2.5.1 起内置模式 id 为 `efficient` / `subagent` / `mcp`；旧内置 `zhangfei` / `zhugeliang` / `验收检查` 已移除，各会话里这些旧 id 的已保存选择会在加载时自动清理。

### 加一个新模式

往 `modes.json` 的 `modes` 里加一条即可，例如「周瑜」只要结论：

```json
{
  "id": "zhouyu",
  "label": "周瑜",
  "prompt": "只输出结论，不要铺垫和过程。"
}
```

保存后刷新页面，输入框上方就会出现 `[周瑜]` 按钮。

> 重新安装 / 覆盖插件会替换 `modes.json`，记得先备份自己的配置。

### 改默认提示词

直接编辑 `efficient`（或任意模式）的 `prompt` 字段即可，支持 `\n` 换行。内置默认值只在 `modes.json` 缺失或损坏时才用。

## 在界面里管理（+ 按钮）

输入框上方那条栏右侧有个 **+**。点开是一个面板，可以：

- 点任意模式 chip → 改名称 / 提示词，保存即写回 `modes.json`；
- **+ 新增** → 填名称和提示词，保存后新按钮立刻出现在条形栏上；
- **删除** → 删掉当前选中的模式（至少保留一个）。

> 新增模式的 `id` 默认等于名称，中文也能用；想换 id 就直接改配置文件。
> 宿主监听 `modes.json` 变化，所以手改文件和界面操作效果一样。

## 已知限制

- **选择按 sessionId 持久化，不跟随会话分叉或删除自动复制/清理**；需要全新默认选择时，新建会话或在该会话里重新点选即可。
- 依赖宿主 `agent/pre-step` 的 `decision.messages` 可改写这一行为。DSH 若修改该签名需要跟着调整；同类插件 [dsh-prompt-injector](https://github.com/yukk4159-bit/dsh-prompt-injector) 用的是同一个接缝。
- 注入后的文本会进入会话日志——这是有意的：记录应当等于模型真正收到的内容。

## 结构

```
dsh-qingshen/
├── package.json        # dsh.bundle / dsh.client 声明
├── cordis.patch.yml    # bundle 挂载点
├── index.js            # 宿主半：agent/pre-step 注入 + 模式路由 + 读 modes.json
├── client.js           # 浏览器半：模式按钮（深/浅主题自适应）
├── modes.json          # 模式与提示词配置（可热改）
├── LICENSE-MIT         # 插件原始 MIT 许可
└── README.md
```

## 仓库

- GitHub：https://github.com/DouLion/DshQingShenPrompt
- 插件包名：`dsh-qingshen`
- 版本：`2.5.2`

## 许可

插件代码按 **MIT** 发布，见 `LICENSE-MIT`。  
仓库根 `LICENSE` 是仓库模板的 Apache-2.0；两者并存，不改变插件原始许可。
