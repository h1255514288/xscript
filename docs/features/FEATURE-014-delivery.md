# FEATURE-014：追踪报告交付与验收

## 主目录集成复验（2026-11-11）

本功能已从 `build/worktrees/automation-evolution` 逐项纳入主目录，与运行预检、节点快照和既有 CLI 共同合并；原工作区与既有改动保留。当前分支 `feat/webide-node-selector`，基础 `eb0e18c`，桌面版本仍为 `0.6.0`。入口为“流程 → 底栏‘轨迹’ → 导出追踪报告…”。

本轮验证与交付状态统一见 [桌面组合交付](DESKTOP-INTEGRATION-20261111-delivery.md)。下文为原独立工作区的历史记录，其模拟器、保存对话框和测试结果不视为本轮重新执行。当前主目录仍未提交、推送、合并或发布；本轮无实体机业务验收。

本轮实际通过：前端全量 924 项、组合 61 项，另有 1 项 Windows POSIX mode 跳过；三服务 Python 同步专项 174 项、既有异步断言 4 项通过。真实 Qt / QWebChannel / AppContext 与本机 mock 的同窗链路验证了预检、部署日志、成功构建与 ZIP 一致、停止及节点快照离线重开；原生文件选择返回值替换，不能称人工或实体机验收。当前 CLI 构建摘要保持不变，详细命令、覆盖率和限制见总交付。

## 原工作区记录（2026-11-10）

日期：2026-11-10。需求见 [功能说明](FEATURE-014-trace-report.md)，全部后续建议见 [演进规划](../plans/AUTOMATION_EVOLUTION.md)，调研结论见 [平台研究](../research/AUTOMATION_PLATFORMS.md)。

## 版本与入口

- 工作分支：`codex/automation-evolution`；基础提交 `eb0e18c` 加本轮未提交改动。源码位于独立工作区 `E:\Xscript\build\worktrees\automation-evolution`，保留主目录与 `flow-cli` 的未提交工作。
- 版本声明沿用桌面端 `0.6.0`；未打标签、提交、推送、合并或发布新安装包。前端生产资源已在该工作区构建。
- 用户入口：桌面端 → 流程 → 追踪 → **导出追踪报告…**。网页预览无原生保存对话框时按钮不可用。
- 当前状态：本期实现完成、待用户业务验收；实际测试范围及未验证项如下。

## 本次变化

ZIP 保存当前观察日志、来源、已知缺口、错误信息及可用的最后成功启动构建，后续修改画布不会替换旧源码/map。设备日志、粘贴追踪、本地预演分别标识。默认不采集设备内容；可选屏幕/控件树取自导出时刻，采集失败以警告保留，原异常不会被覆盖。

报告包含 `report.json`、`logs.txt`、`trace.txt`、`README.txt`。有部署构建时附 `build.py`、`flow.xflow`、`source-map.json`；证据成功时附 `screen.png`、`ui-tree.json`。文本使用现有诊断脱敏，PNG原样保存，分享前检查内容。它不是按次运行自动归档，也不能证明所有全局日志均来自所附构建。

## 启动与验收

使用已有桌面开发环境（[环境说明](../../desktop/README.md)），在本工作区执行 `npm --prefix desktop/frontend run build`，随后以配置好依赖的Python在 `desktop/app` 运行 `python -m xscript_desktop --data-dir <本工作区内独立测试目录>`。运行设备流程需要在线且已具备相关权限的 XScript 设备；仅导出粘贴追踪不需要设备。不要用旧安装包验收新按钮。

| 步骤 | 操作 | 预期 | 用户结果 |
| --- | --- | --- | --- |
| 1 / AC-01 | 打开追踪面板，粘贴一段现有trace，导出到测试目录 | ZIP可打开，标识pasted-trace，无设备内容、旧日志或构建；提示缺少部署快照 | 待验收 |
| 2 / AC-02 | 从流程页运行自己的测试流程，再编辑画布并导出 | 构建文件仍与启动时一致；错误用该构建map定位 | 待验收 |
| 3 / AC-03 | 不勾证据并导出一次；再点导出并取消 | 默认ZIP无屏幕/树；取消无文件和设备证据采集，显示已取消 | 待验收 |
| 4 / AC-04 | 跟随设备日志并勾证据导出，再在断线时导出 | 在线可附当前证据；断线仍导出原日志并提示缺项；显示导出时刻的时间语义 | 待验收 |
| 5 / AC-05 | 切换另一设备后跟随，或改为本地预演/粘贴 | 不混入前一设备日志和构建；本地预演保留本地输出 | 待验收 |
| 6 / AC-06/07 | 检查有缺口/裁切的报告及失败提示 | 缺口有说明；路径/写入失败可理解，已有目标文件在写失败时保留 | 待验收 |

结束后停止自己的测试流程，移除自行导出的测试ZIP即可；应用不会上传这些文件，不改设备权限、运行模式、签名或更新源。

## 实际技术验证

| 项目 | 结果 | 范围与限制 |
| --- | --- | --- |
| `npm run typecheck`（desktop/frontend） | 通过 | 当前新增类型/RPC/UI代码 |
| `npm run build`（desktop/frontend） | 通过 | 生产前端资源；qwebchannel非module脚本提示沿用现有构建 |
| `npm test`（desktop/frontend） | 通过：610项 / 63文件 | 新报告19项，含先红后绿的3项延迟部署/启动来源回归；其余流程与桌面测试一并通过 |
| Python专项与诊断同步回归 | 通过：53项，1项异步测试另行执行，3条配置警告 | 报告40项、diagnostics同步13项。系统Python缺pytest-asyncio/timeout/qt插件，专项显式清空required_plugins/addopts；不是标准全量Qt pytest通过 |
| 已有context/diagnostics异步断言 | 通过：4项 | 以asyncio.run直接执行已有测试，含ping/hello、错误映射、mock连接/刷新/断开与诊断RPC；不冒称pytest-asyncio运行 |
| 真实Qt保存对话框＋AppContext RPC | 通过：三种来源均落盘 | Python3.13.13、PySide6/Qt6.11.1；真实Qt widget对话框程序化选择并接受。不是Windows原生对话框，也未验证整页React QtWebEngine按钮链路 |
| Android14模拟器当前证据 | 通过：ZIP内PNG与树可读 | emulator-5556、SDK34、XScript0.6.0、720×1280、auto/无障碍通道；截图为XScript首页，未运行业务工程。PNG Qt解码正确、树含219个对象。自建ADB转发已移除、列表恢复为空 |
| `python scripts/dev.py check repo` | 通过 | 10项入口回归、已跟踪文件、文档及六类生成文件一致性 |
| 新文件与链接补检、`git diff --check` | 通过 | 额外检查全部变更/新增22个文件、6份Markdown：0问题；不只使用已跟踪文件检查结果 |

Python专项复现：在本工作区根目录设置 `PYTHONPATH=desktop/app`，执行 `python -m pytest -c desktop/app/pyproject.toml -o required_plugins= -o addopts= desktop/app/tests/test_flow_reports.py desktop/app/tests/test_diagnostics.py -k 'not test_rpc_writes_a_redacted_bundle' -q`。缺插件产生asyncio_mode/timeout/timeout_method三条配置警告，完整插件环境仍需补验。测试兼容修复仅复用并行CLI工作区的解释器选择/CRLF处理，并为生成Python测试启用UTF-8；没有带入CLI功能实现。

本地证据保存在本工作区的 `build/report-verification/`（已忽略，不提交设备数据）。`verification-results.json` 记录实际设备观察、Qt保存、ZIP条目和转发清理；`existing-async-results.json` 记录4项异步断言。`verify_qt_device.py`、`verify_existing_async.py` 为本轮临时验证脚本。三份 `qt-export-1794288950953-{0,1,2}.zip` 分别为粘贴、本地预演和当前设备证据的烟测报告；输入为空/合成数据，不证明任何业务流程成功。Qt烟测先于最后的路径严格保存修复；烟测选择的原始.zip路径在两版行为相同，最终路径边界由新增2项专项验证。

自审另外修复：延迟启动不能抢回用户已经切换的追踪来源；保存后缀不能静默改成未经选择的邻近ZIP路径。相关回归均通过。独立审查的采集中取消复现返回rpc.cancelled，取消采集且未生成文件。

## 限制、恢复和发布状态

会话内构建快照不会自动归档到跨会话历史；日志仅保留当前观察窗口，最多200条用户日志、200行trace。缺map不猜历史节点，缺设备证据不补造。导出截图不能还原过去的失败画面。未运行完整pytest/pytest-qt、整页React QtWebEngine交互、Windows原生保存对话框、真实手机ROM和Root证据采集；系统权限与设备运行模式适用各自验证范围。

撤回此改动仅移除导出入口和桌面RPC，原追踪/运行仍可使用，无数据库迁移。用户业务验收、实体机ROM兼容、打包安装器、公开发布均未据此宣称完成。
