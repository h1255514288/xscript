# 2026-11-10 开发进度与可靠性续做

状态：本次可靠性修复与自动验证完成，待用户业务验收。主工作区分支 `feat/webide-node-selector`、基础 `eb0e18c`；保留 11 月 8 日尚未提交的修复。本次未提交或推送。本文记录源码工作和独立工作区现状，不代表功能已集成、合并或发布。

## 已有进度

主目录的节点工作台、打包名称、安装恢复及热更新进展见 [11 月 8 日续做](ITERATION-20261108-followup.md)。另有 7 个本地工作区，全部基于 `eb0e18c`，各自实现尚未提交或集成。下表验证来自各工作区交付记录与既有日志，本轮没有重新执行这 7 项的全部测试。

工作区位于 `build/worktrees/`，不随仓库发布；每项具体范围、操作步骤、产物和限制在其 `docs/features/FEATURE-编号-delivery.md`。直接从主目录启动程序不会得到这些独立功能。

| 功能 | 本地工作区与用户入口 | 既有验证与主要限制 |
| --- | --- | --- |
| FEATURE-013 流程 CLI | `flow-cli`；产物 `dist/flow-cli-20261110/xflow.mjs` 的 `check / compile` | 767 通过、1 跳过，构建与产物摘要核对通过；模拟器普通运行、trace、异常映射通过。Linux/macOS、Node 22、实体机待验 |
| FEATURE-014 追踪报告 | `automation-evolution`；桌面流程 → 追踪 → 导出追踪报告 | 前端 610 项、Python 同步 53 项及异步断言 4 项通过；Qt 保存对话框和模拟器证据通过。整页 QtWebEngine 未验证；不等于逐次运行自动归档 |
| FEATURE-015 运行条件预检 | `runtime-preflight`；桌面流程“检查运行条件”，设备运行前自动检查 | 前端 689 项、Python 40 项通过，浏览器与真实 AppContext / 模拟器只读链路通过；Qt 整壳自检因 GLES 上下文错误、`ui_ready=false` 超时失败，不能记为全链路通过 |
| FEATURE-016 节点快照 | `node-snapshot`；桌面侧栏“节点快照”，Ctrl/⌘+7 | 前端 626 项、Python 84 项通过；模拟器采集、保存、断开后重开与离线属性查询通过。Qt 整壳、人工原生对话框、实体机待验；任意 XPath / 关系回放未实现 |
| FEATURE-017 识别资产库 | `vision-assets`；图色工具左侧“识别资产”，源码预览加 `--vision` | Web IDE 352 通过、2 平台跳过，四工具连接模拟器既有 API 通过；未安装新 APK，真实工程覆盖、实体机、Qt 外壳待验 |
| FEATURE-018 偏色校准 | `color-calibration`；图色工具“跨截图偏色校准” | Web IDE 320 通过、2 平台跳过；模拟器验证不匹配 → 应用后匹配 → 撤销恢复。仅同尺寸双图、最多 9 点；未安装新 APK |
| FEATURE-019 本机草稿 | `webide-drafts`；Web IDE 工具栏“本机草稿” | Web IDE 348 通过、2 平台跳过，最后快捷键回归 19 项通过；Edge、原生 IndexedDB 与 mock 验证。实体设备、手机 Chrome、新 APK 待验；恢复后仍须手动保存 |

后续演进规划保存在 `build/worktrees/automation-evolution/docs/plans/AUTOMATION_EVOLUTION.md`。目前优先处理实际验收问题并准备集成，字库、离线识别回归、按次运行归档等仍是后续候选。

## 本次修复

- 节点代码插入：只从当前 import 的名称列表判断是否已导入；分号后 lambda、元组或列表中的 `node` 不再使必要的 import 被漏掉。保留此前模块 docstring、future import、多行导入、缩进及末尾换行修复。
- 演示数据：新演示项目同步持久版本码上限；再次启动时仅向上补齐已有版本的上限，保留用户编辑、已发布版本、源文件和更高计数。演示项目初始化后可继续上传版本。
- Windows 更新包缓存：修复首次使用锁文件时初始化写入与持锁者冲突的竞态；继续由操作系统管理线程 / 进程间互斥和异常退出后的锁释放。

App 仍为 v0.6.0 / versionCode 12，后台仍为 0.4.0；本次未新增数据库迁移，沿用 11 月 8 日工作区的 schema 10 要求。尚未重新构建或安装 APK，既有验收包不包含本次修复。没有操作用户设备、真实数据库、OSS 或外部发布平台。

## 集成边界

1. 主目录修复不在 7 个工作区中；先保存并纳入集成，不能用旧工作区替换整个主目录。
2. FEATURE-014 / 015 / 016 共享桌面 `context.py`、客户端 `api.ts`、`demo.ts`、`strings.ts`；014 / 015 同改 `FlowPage.tsx`，015 / 016 同改组件样式，须合并接口和行为。
3. FEATURE-017 / 018 同改 `color.html`、`color.js`、`color.css`、`plug-colors.js`；需要同时验证资产保存 / 重开、校准应用 / 撤销及代码参数一致性。
4. FEATURE-019 的 `editor.js` 草稿保护与本次 `editor-nodes.js` 修复分处不同文件；集成仍须验证跨页插入会触发草稿更新，并保留保存中输入保护。
5. 所有工作区的 `ITERATION_PLAN.md` 都有各自变更，须汇总而非覆盖；桌面测试已有相同兼容补丁，集成时保留 `PYTHONUTF8=1`。

## 本次验收入口

1. 按 [节点工作台说明](../NODE_WORKBENCH.md) 启动主目录的本地源码预览，使用其中的 IDE 入口；不要用旧 APK 页面判断本次源码行为。
2. 在 Python 文件写入 `from xscript.android import action; choose = lambda: (action, node)`，另建 `main` 函数并在函数空行插入节点查询。预期自动补上 `from xscript.android import node`，保留缩进；重复插入不会重复添加该 import。
3. 使用隔离演示后台 `python backend/scripts/demo.py`，在控制台向示例小程序上传新版本。预期版本码继续递增，不因唯一约束返回 500；再次启动演示入口保留已编辑内容。
4. 在测试后台并发请求同一版本的更新包。预期共用完整缓存，下载摘要一致，首次构建失败可重试；无需清理锁文件。

## 本次实际验证

本机 Windows、Python 3.13.13、Node 24.14.0、无头 Edge。以下只计本次实际执行的检查；没有沿用 11 月 8 日或其他工作区的通过结果。

| 检查 | 结果 |
| --- | --- |
| Web IDE | `python scripts/dev.py check webide`：240 项中 238 通过、2 个 POSIX 浏览器失败模拟在 Windows 跳过；真实 Edge 浏览器用例执行 |
| 节点导入 | 上述全量包含 19 项 helper 测试，以及跨页插入、模块 docstring / future / 多行导入和分号后表达式回归；CPython 实际编译并执行插入后的导入，确认名称绑定有效 |
| 版本码与演示数据 | 定向 8 项通过；含新演示种子后上传、修复既有演示计数器、重复初始化保留已编辑数据与更高版本码 |
| 更新包缓存 | 定向 4 项通过；含真实 Windows 空文件字节锁、4 线程、2 子进程、构建失败重试和持锁进程退出恢复 |
| Python 全量 | 按 `scripts/dev.py` 的 UTF-8 环境执行后台 223 项：218 通过、5 跳过；MCP 46 项全通过，`scripts/vertical_slice.py --mock` 返回 `vertical slice ok`。5 项跳过为 Windows POSIX worker 3 项及未配置 PostgreSQL 2 项 |
| 仓库与文档 | `python scripts/dev.py check repo`：10 项入口测试、链接与生成文件一致性通过；另外检查两份未跟踪交付文档及新增源文件，0 问题 |

完整日志保存于被 Git 忽略的 `build/check-*-20261110-followup*.log`，其中 Python 依次使用 `.venv/Scripts/python.exe -m unittest discover -s backend/tests -v`、`-s ide/mcp-server/tests -v` 与 `scripts/vertical_slice.py --mock`，覆盖 `check python` 的三个阶段。最初受限环境的浏览器超时，以及未设置 `PYTHONUTF8=1` 的直接命令解码失败，不计为通过；Web IDE 通过结果来自正常权限与开发入口的 UTF-8 环境。代码只读复核未发现需继续修复的问题。

本次没有重新构建或安装 APK，没有本次提交对应的 CI，也未验证实体机、设备存储故障、PostgreSQL 或 Linux。用户业务验收待反馈。
