# 2026-11-11：离线流程 CLI 与本机草稿集成

状态：主目录源码与主机自动验证完成，待用户验收。分支 `feat/webide-node-selector`，基础 `eb0e18c` 后的未提交改动。保留全部既有修复与 API 文档；本轮未提交、推送、合并、安装 APK 或对外发布。

## 本轮交付

- [FEATURE-013 离线流程 CLI](FEATURE-013-flow-cli.md)：从 `build/worktrees/flow-cli` 逐项纳入 28 个来源文件。复用桌面编译器，在终端校验 `.xflow` / JSON，生成 Python、trace 和对应源码映射；非法输入与输出写入失败保护既有文件。
- [FEATURE-019 本机草稿](FEATURE-019-webide-drafts.md)：从 `build/worktrees/webide-drafts` 纳入 13 个来源文件。750ms 自动备份、并排预览、恢复前保护、刷新恢复、导出 / 删除，保存期间新输入继续保留。
- 两项组合完善：节点工作台插入的完整 Python 进入本机草稿，刷新后可恢复；修复日志请求失败会吞掉设备身份变化的问题，避免继续向旧设备作用域备份。
- 同步 MCP 包内的编码规则副本，保证 `get_coding_rules` 返回本轮 API 文档的准确短信和未支持能力边界。

App / 运行时仍为 `0.6.0` / `versionCode 12`，后台仍为 `0.4.0`。不增加依赖、设备 HTTP 接口、数据库迁移、权限或收费服务；沿用既有应用身份和签名。FEATURE-014–018 尚在其 5 个原工作区，没有宣称已纳入当前源码或 APK。

来源与保护记录在本机忽略目录 `build/integration-20261111/`：`flow-cli-source.json` 记录 28 个 CLI 文件的源 / 主目录 SHA-256，`drafts-source.json` 记录 13 个草稿来源文件的集成时摘要；`before-drafts.json` 与 `before-drafts/` 保存草稿集成前 48 个已有修改 / 未跟踪文件的摘要与副本。草稿后续身份修复与文档更新以当前主目录为准，不修改或删除原工作区。这些临时备份不进入版本控制，也不等于已经创建确定提交的发布基线。

## 使用入口与验收

CLI 无需设备，冻结产物在本机 `build/integration-20261111/flow-cli/`，内含 `xflow.mjs`、有效 / 无效样例、普通 / trace Python 与 map。产物 471940 字节，SHA-256 为 `31f18e362b475c6a1fd6b8ba651147d7bc12640349bbef3d709cd443e9de8a5c`。也可按 [桌面端说明](../../desktop/README.md#离线流程-clifeature-013) 从当前源码 `npm run build:cli`。

草稿入口为 Web IDE 工具栏“本机草稿”。目前没有新版 APK，可从主目录运行只读源码预览：

```powershell
node scripts/preview_nodes.cjs --device http://<设备地址>:9860 --port 19862
# 打开 http://127.0.0.1:19862/tools/ui/editor.html
```

配对沿用 `XSCRIPT_TOKEN` 环境变量；同一浏览器、origin（含端口）、设备和应用才共享草稿。预览拒绝保存 / 运行 / 删除工程，真实设备保存仍需含当前源码的 APK。不要把预览的 405 当作保存成功。详细前提与限制见 [草稿交付](FEATURE-019-delivery.md)。

| 步骤 | 用户操作 | 预期 |
| --- | --- | --- |
| 1 | 在冻结产物目录运行 `node xflow.mjs check daily_signin.xflow --json` | `ok: true`，退出 0；不连接设备 |
| 2 | `node xflow.mjs compile daily_signin.xflow --trace -o trial.py --map trial.map.json` | Python 与 map 来自同一输入，含 trace；不会执行 Python |
| 3 | 将自己复制的样例字段 `text=` 改为 `txt=` 后重新检查 | 报 `E200`，退出 1；已有输出不被覆盖 |
| 4 | 在测试工程打开 Python 文件，从节点页插入真实观察所得的查询，停顿至少 750ms | 显示本机已备份；import 与缩进合法，设备文件未变 |
| 5 | 刷新编辑器，打开本机草稿并预览，先取消再确认恢复 | 取消不改文本；确认先保留当前稿，再恢复到编辑器，仍需手动保存 |
| 6 | 同版本 APK 环境中保存时继续输入；设备 / 应用身份改变后继续编辑 | 新输入仍未保存且有备份；身份变化后暂停旧作用域备份，提示刷新；此步真实设备待验 |

CLI 无后台进程，清理自己生成的 `trial.py` / map 即可。预览服务用 Ctrl+C 停止。草稿误恢复可从“恢复前保留稿”恢复，重要草稿先导出再删除；清理浏览器站点数据会删除草稿。

## 本轮实际验证

环境：Windows、Node 24.14.0、Python 3.13.13、真实无头 Edge；设备请求只发往本机 mock。没有使用用户设备、真实后台数据库或外网服务。

| 范围 | 实际结果 | 本机证据 |
| --- | --- | --- |
| Web IDE 全量 | `python scripts/dev.py check webide`：352 通过、0 失败、2 个 Windows POSIX 场景跳过；浏览器用例执行 | `build/check-integration-webide-20261111.log` |
| 节点 / 草稿组合与身份回归 | 16 项组合通过、8 项草稿浏览器检查通过；身份问题修复前明确失败，修复后通过 | `build/check-node-drafts-integration-20261111.log`、`build/check-drafts-identity-*-20261111.log` |
| 桌面前端与 CLI | typecheck、桌面构建、CLI 构建通过；767 通过、1 个 Windows POSIX mode 跳过，行覆盖率 91.98% | `build/integration-20261111/flow-cli-{typecheck,coverage,build,build-standalone}.log` |
| 独立 bundle | 源码目录外执行：有效 DSL / JSON、错误退出码、golden Python、trace / map 一致性、旧输出保护与内嵌 MIT 通过 | `build/integration-20261111/flow-cli/smoke-report.json` |
| CLI 设备工具 / CI / 语法隔离测试 | 48 项通过；未调用设备 | `build/integration-20261111/flow-cli-python-tests.log` |
| 后台 | `check python` 的后台阶段 223 项：218 通过、5 跳过 | `build/check-integration-python-20261111.log` |
| MCP 与模拟链路 | 规则副本同步后重跑 MCP 46 项全通过；`scripts/vertical_slice.py --mock` 通过 | `build/check-integration-mcp-20261111.log`、`build/check-integration-vertical-20261111.log` |
| 仓库与生成物 | `python scripts/dev.py check repo`：10 项入口测试、文件规则、67 篇已跟踪文档及六类生成物一致性通过 | `build/check-integration-repo-20261111.log` |
| 新增文件与文档补充核验 | 81 篇文档链接 / 锚点、49 个未跟踪文件规则均通过；Python 3.10.21 核验 10 个 API 示例与 37 段代码语法通过 | `build/check-integration-docs-20261111.log` |

首次 `check python` 在 MCP 阶段发现 API 文档规则与包内副本不一致；已从源文档同步并复验该阶段及后续模拟链路，没有重复已通过的后台阶段。仓库检查随后发现规则副本中的相对链接无法同时适配两处目录，已统一改为仓库路径说明，最后针对目录 / 编码规则的 12 项检查、仓库与全部新增文档检查通过。后台 5 项跳过为 Windows POSIX worker 3 项、未配置 PostgreSQL 2 项。CLI 的 Node 依赖引擎提示、本轮具体命令与未验平台见 [CLI 复验记录](FEATURE-013-delivery.md)。`git diff --check` 通过；本轮源码经独立只读复核，无阻断问题。

## 限制与下一步

本轮未构建 / 安装新 APK，未验证手机 Chrome、真实 ROM、Qt 整壳、Linux / macOS、PostgreSQL或实体设备。自动测试不等于用户业务验收、代码合并或产物发布；仓库历史设备和 CI 结果不能替代本轮结果。

下一项按 [任务计划 N3](../plans/NEXT_ITERATION.md#n3集成桌面报告运行预检与节点快照p0) 逐接口整合 FEATURE-014 / 015 / 016，保留本轮 CLI 的诊断、名称规则和源码映射。随后整合图色资产与偏色校准，并准备对应确定源码提交的统一验收包。用户业务验收待进行。
