# DSH Plugins

DeepSeek Harness（DSH）桌面版的插件合集。全部是在实际使用里长出来的，不是示例工程。

## 插件

| 插件 | 形态 | 作用 |
| --- | --- | --- |
| `cost-meter` | 客户端 | 输入框下方的 `¥` 药丸：按峰谷价估算当前会话花费，点开看三档明细 |
| `reload-ui` | 客户端 | 侧栏底部的「重新加载界面」按钮，只重载渲染进程 |
| `tool-stats` | Host 工具 | `tool_stats`：跨会话统计工具调用；`tool_stats_report`：写一份 HTML 报告 |
| `prompt-refiner` | Host 工具 | `refine_prompt` / `apply_refinements`：把用户的草稿锚定式改写，逐条确认后才应用 |
| `prompt-brief` | Host 工具 | `brief_task` / `compose_prompt`：先出 2–4 个方案，用户选完再生成最终提示词 |
| `github-sentinel` | Host | 审查 `mcp__github__*` 的返回内容，命中提示注入特征就整条扣下 |
| `github-mcp` | 配置包 | 托管 GitHub MCP 的连接配置，只读，PAT 由使用者自己填 |
| `approval-explainer` | 客户端 | 审批弹窗里的步骤面板，把命令拆成人话（默认未安装） |

## 安装

插件是本地 bundle，用 DSH 的 `plugin_manager` 安装，target 传本目录下的绝对路径：

```
plugin_manager { action: "install_bundle", target: "/abs/path/dsh-plugins/cost-meter" }
```

- 替换已安装的插件必须先 `remove_bundle` 再 `install_bundle`，直接装会报 `already-installed`。
- 客户端插件（带 `client.js` / `dsh.client` 段）装完要点一次侧栏的「重新加载界面」。
- 交付判定看 `install_bundle` 返回的 `application: applied`，不要只看日志。

## 包结构

每个插件都是同样的形状：

```
<name>/
  package.json        包名 @local/<name>，dsh.bundle / dsh.client 段
  cordis.patch.yml    往 profile 里插的配置
  index.js            Host 侧代码（工具、生命周期）
  client.js           客户端代码（仅 UI 插件）
  locale/{en,zh}.json 文案
  icon.svg            图标
```

## 注意

- 客户端 bundle 写坏会让整个应用启动失败（不是少一个面板）。改完先做四层检查：编译 → 顶层执行 → `factory()` → 组件渲染。
- 「重新加载界面」等于一次完整的 web boot；文件改回去之后 Host 可能还缓存旧 bundle，需要完全退出应用再开。
- 插件里不要写死密钥。需要 token 时放到 profile 的补丁文件里，不要放进这个仓库。

## License

MIT
