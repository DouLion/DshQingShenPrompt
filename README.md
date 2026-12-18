# 请神 · dsh-qingshen

给 [DeepSeek Harness](https://deepseek.com/harness/) 用的模式切换插件：**在消息发送的那一刻**，按当前会话选中的一个或多个模式追加指令文本，输入框里始终只有你自己写的话。

内置两个默认模式（`modes.json` 可继续添加）：

| 模式 | 行为 |
|---|---|
| **张飞**（默认） | 追加「执行纪律」段落——逼模型先交付结果，而不是无限分析 |
| **诸葛亮** | 不追加任何内容——需要模型自由探索、深度思考时用 |

## 为什么不是把文本填进输入框

DSH 的输入框是 Lexical 编辑器，没有公开的草稿写入服务；直接改 DOM 会被它下一次 reconcile 覆盖。所以本插件**完全不碰输入框**：

```
浏览器半                         宿主半
─────────                       ─────────
[张飞✓][诸葛亮][验收检查✓]        agent/pre-step
   │                                 │
   │ PUT /qingshen/mode              │ 读取所选模式
   │ {sessionId, modes:[...]}        │ 追加提示词到最后一条人类消息
   ▼                                 ▼
宿主内存 selections            返回 { ...decision, messages }
```

注入发生在消息进入会话日志之前的最后一个接缝，模型收到的就是注入后的内容。

## 安装

### 从 Release 安装

在 DSH 的 **Plugins → Add plugin** 里粘贴下面任一个地址：

- 最新版（固定文件名，始终指向最新 release）：
  `https://github.com/DouLion/DshQingShenPrompt/releases/latest/download/dsh-qingshen.tgz`
- 指定版本（示例为 v2.3.1）：
  `https://github.com/DouLion/DshQingShenPrompt/releases/download/v2.3.1/dsh-qingshen-2.3.1.tgz`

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
git tag v2.3.1
git push origin v2.3.1
```

GitHub Actions 会校验标签与版本一致，执行 `npm pack`，并把两个 tarball 作为资产发布到对应的 GitHub Release。

## 使用

输入框上方右侧会出现：

```
请神 · 可多选  [张飞 ✓] [诸葛亮] [验收检查 ✓]   已保存
```

每个模式按钮都是独立的开关，**可以同时选中多个**：

- 点亮任意多个模式 → 发送时按 `modes.json` 中的模式顺序追加它们的非空提示词，提示词之间空一行；
- 再次点击已点亮的按钮 → 取消该模式；全部取消时不追加任何文本；
- 选择是**按会话**保存的，不同会话互不干扰；
- 选中的按钮会显示 `✓`；全部取消后状态栏明确显示「未选择（不追加）」；
- 状态栏会显示「已保存」「保存中…」「保存失败，已恢复」等反馈；首次读取完成前按钮保持禁用，避免覆盖已保存的选择。

> 如果显示「读取失败，重试」，点击即可重新读取；仍失败时请检查插件是否已启用并被宿主加载。

### 宿主路由

- `GET /qingshen/mode`：返回 `{ selections, modes, defaultMode }`，其中每个会话的 `selections[sessionId]` 是模式 id 数组。
- `PUT /qingshen/mode`：请求体为 `{ sessionId, modes: ["zhangfei", "验收检查"] }`；`modes: []` 表示不追加。旧的 `{ sessionId, mode: "zhangfei" }` 写法仍兼容。
- `GET/PUT /qingshen/config`：读写模式配置。

## 配置（modes.json）

模式、标签、提示词全部在插件目录的 **`modes.json`** 里，改它就行，不用碰 JS：

```json
{
  "default": "zhangfei",
  "modes": [
    {
      "id": "zhangfei",
      "label": "张飞",
      "prompt": "[执行纪律]\n你的首要目标是交付可用的结果，而非穷尽分析。\n- 思考仅用于消除歧义和规划步骤……"
    },
    {
      "id": "zhugeliang",
      "label": "诸葛亮",
      "prompt": ""
    }
  ]
}
```

- `id`：唯一标识，按钮和会话选择都用它。
- `label`：按钮上显示的名字。
- `prompt`：发送时追加的文本；**空字符串 = 不追加**。
- `default`：缺省模式（必须是某个 `id`）。

改完保存即生效（宿主监听文件变化）；浏览器**刷新一次**按钮就按新列表出现。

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

直接编辑 `zhangfei`（或任意模式）的 `prompt` 字段即可，支持 `\n` 换行。内置默认值只在 `modes.json` 缺失或损坏时才用。

## 在界面里管理（+ 按钮）

输入框上方那条栏右侧有个 **+**。点开是一个面板，可以：

- 点任意模式 chip → 改名称 / 提示词，保存即写回 `modes.json`；
- **+ 新增** → 填名称和提示词，保存后新按钮立刻出现在条形栏上；
- **删除** → 删掉当前选中的模式（至少保留一个）。

> 新增模式的 `id` 默认等于名称，中文也能用；想换 id 就直接改配置文件。
> 宿主监听 `modes.json` 变化，所以手改文件和界面操作效果一样。

## 已知限制

- **模式选择存在宿主进程内存里，重启 DSH 会回到缺省模式**。想常驻请把 `modes.json` 的 `default` 改成你要的。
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
- 版本：`2.3.1`

## 许可

插件代码按 **MIT** 发布，见 `LICENSE-MIT`。  
仓库根 `LICENSE` 是仓库模板的 Apache-2.0；两者并存，不改变插件原始许可。
