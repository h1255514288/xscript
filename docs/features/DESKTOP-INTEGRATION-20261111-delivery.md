# 2026-11-11：桌面预检、追踪报告与节点快照组合交付

状态：三项源码已纳入主目录，主机自动验证与真实 Qt / mock 组合链路通过，待用户验收。分支 `feat/webide-node-selector`，基础 `eb0e18c` 后的未提交改动。桌面版本仍为 `0.6.0`；本轮没有提交、推送、合并、发布安装包或执行实体机业务操作。

## 本轮范围与入口

| 能力 | 用户入口 | 当前行为 |
| --- | --- | --- |
| [FEATURE-014 追踪报告](FEATURE-014-trace-report.md) | 流程 → 底栏“轨迹” → 导出追踪报告… | 导出当前观察日志、来源、原异常与最后成功启动构建；默认不取设备内容，可选附导出时屏幕 / 树，失败说明缺项 |
| [FEATURE-015 运行预检](FEATURE-015-runtime-preflight.md) | 流程 → 检查运行条件；设备运行前自动检查 | 显示设备状态和流程可能依赖的能力；条件未验证时明确继续 / 取消，继续前重新读取状态；设备或流程变化不使用旧确认 |
| [FEATURE-016 节点快照](FEATURE-016-node-snapshot.md) | 侧栏 → 节点快照，Ctrl/⌘+7 | 显式采集、保存 / 重开 `.xscript-nodes.json`，离线浏览与属性查询，保留冻结来源和未保存内容 |

三个原工作区 `automation-evolution`、`runtime-preflight`、`node-snapshot` 均保留。共享 `context.py`、客户端 API、词典和页面状态逐项合并，保留前轮 CLI 编译器、名称诊断、trace / 源码映射以及 Web IDE 草稿的既有改动；没有整文件覆盖其他功能。

本轮合并前备份了 93 个既有改动文件；最终核对 87 个字节不变，6 个为本轮共享文档与部署测试的预期修改，无文件缺失或意外变化。三份源工作区与主目录均基于 `eb0e18c`，74 条源码 / 文档来源及组合修复记录的 SHA-256、构建摘要见本机忽略目录 `build/desktop-integration-20261111/source-manifest.json`，前后端明细分别为 `frontend-source.json`、`backend-source.json`。这些审计记录不是已提交或已发布版本。

本轮另外修复文件对话框取消边界：尚未显示的已取消请求不再弹窗；取消后的晚结果 / 异常不再写入已结束 Future。报告证据取消须终止本例读取并保留旧目标文件，不影响后续预检与快照重开。

未完成或有语法错误的 DSL 文本切页后再返回仍保留原文和解析错误；画布使用最近一次有效图，不将未完成文本替换成旧的有效文本。这是当前应用会话内的页面切换保护。

设备 HTTP、数据库结构、应用 ID、签名与更新源不变，不增加依赖或收费服务。FEATURE-017 / 018 图色资产与偏色校准仍在独立工作区，未包含在本轮主目录集成。

## 启动与验收准备

按 [桌面开发说明](../../desktop/README.md) 使用现有 Node / Python / Qt 环境，在主目录构建 `npm --prefix desktop/frontend run build`，然后从 `desktop/app` 执行：

```text
python -m xscript_desktop --data-dir <独立测试目录>
```

不要用旧安装器验收新入口。自动组合检查连接本机 mock，Qt 对话框选择可以由测试回调替代；mock 的截图、树、日志和运行结果不能说明实体机或业务流程通过。真实设备验收需用户自己的空闲设备、现有通道 / 权限和独立测试工程；报告及快照可能含屏幕文字，应只保存用户决定保留的内容。

## 用户验收步骤

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | 流程中点击“检查运行条件”，再模拟离线或设备忙 | 说明缺项与状态来源；不部署、不运行，不把未知字段当作可用 |
| 2 | 对有未验证能力的测试流程点击运行，先取消，再明确继续 | 取消不写工程；继续重新检查状态，状态 / DSL / 设备变化须重新查看，已忙设备阻止运行 |
| 3 | 成功运行自己的测试流程后修改画布，进入底栏“轨迹”再点击“导出追踪报告…” | ZIP 内保留实际启动的 Python / DSL / map；后改画布不替代旧构建，不把全局日志说成按次归档 |
| 4 | 导出一次默认报告，取消一次，再按需勾当前屏幕与控件树 | 默认无设备证据；取消无文件及采集；采集失败保留原异常并说明缺项，截图时间为导出时刻 |
| 5 | 采集节点快照，切到流程页后再返回，先取消保存再保存到自己的测试文件 | 未保存快照仍保留并参与关窗保护；取消保存不清 dirty；文件来源与树模式明确 |
| 6 | 断开设备，重开快照并添加属性条件查询 | 不联系设备，匹配数与原属性可查，复制代码保留树模式；缺字段、精简树和尺寸不符明确说明 |

测试后停止自己启动的流程，删除自己生成的 ZIP / 快照即可；不清除用户工程、全局日志或旧数据。若不使用新功能，可继续原在线节点工具和流程运行入口，没有数据库迁移。

## 本轮技术验证

本节只记录当前源码实际执行结果，原三份交付记录中的测试 / 模拟器结果仅作为历史背景，不作为本轮通过。

| 检查范围 | 当前状态 / 证据 |
| --- | --- |
| 前端全量与覆盖率 | 73 个文件，924 项通过、1 项 Windows POSIX mode 跳过；语句 88.88%、分支 80.53%、函数 85.32%、行 92.20%；`build/desktop-integration-20261111/frontend-coverage.log` |
| 前端组合回归 | 61 项全部通过，覆盖预检阻断 / 取消 / 继续条件变化不丢旧构建、晚响应的停止目标与追踪来源、快照与未完成 DSL 跨页保留；`frontend-combination-tests.log` |
| 前端类型、桌面及 CLI 构建 | `npm run typecheck`、`npm run build`、`npm run build:cli` 通过；对应 `frontend-{typecheck,build,build-cli}.log`。CLI 摘要仍为 `31f18e362b475c6a1fd6b8ba651147d7bc12640349bbef3d709cd443e9de8a5c` |
| Python 三项服务与文件对话框 | 172 项通过、1 项异步测试筛出、3 个缺插件配置警告；`build/desktop-integration-20261111/backend-final-tests.log` |
| 同一 AppContext RPC 与取消清理 | 2 项通过，含五个 RPC 同时注册、预检 / 快照 / 证据报告 / 断开重开及取消保留旧文件；`backend-combined-tests.log` |
| 既有 context / diagnostics 异步断言 | 4 项以 `asyncio.run` 直接调用通过，包含前述筛出项；`existing-async-tests.log`。不是 pytest 异步插件运行 |
| 对话框取消缺陷复现 | 修复前 6 项失败 / 2 项通过，修复后相关 8 项全部通过；`dialog-cancel-before.log`，后续通过计入 172 项 |
| 真实 Qt 基础自检 | 主目录正常权限自检已通过，页面 loaded、bridge roundtrip；`build/desktop-integration-20261111/selftest-final.log` / `.json`。旧工作区的 `ui_ready=false` 不作为当前结果 |
| 同一真实 Qt 外壳的预检 / 报告 / 快照组合链路 | 4.87 秒通过，真实 React / QtWebEngine / xsapp scheme / QWebChannel / AppContext，连接本机 mock；`qt-combination-result.json`、`qt-combination.log` |
| 仓库与生成物 | `python scripts/dev.py check repo` 通过：10 项开发入口、文件规则、67 篇已跟踪文档及六类生成物一致性；`repo-check.log`。另补检 90 篇 Markdown（含 23 篇未跟踪文档）、80 个各类未跟踪文件，以及 10 个完整 Python 文件 / 37 个文档代码块语法，均为 0 问题；`docs-final.log` |

Python 专项命令与环境见 `build/desktop-integration-20261111/backend-results.json`：Python 3.13.13，缺 pytest 的异步、超时、Qt 和 xdist 插件，对同步专项显式设置 `-o required_plugins= -o addopts=`；不是标准桌面 pytest 全量通过。真实 Qt 组合复用新增 `test_desktop_tools_integration.py` 的同一测试函数，以 `run_qt_combination.py` 直接驱动 Qt 事件循环，未冒称通过 pytest-qt。

Qt 组合实际覆盖：预检只读状态、mock 部署运行与日志、导出 ZIP 和实际成功构建一致、停止、节点快照跨页 dirty、取消保存继续保留关窗保护、保存、断开设备后重开 / 查询 / 生成代码且无额外设备 HTTP。文件路径返回值替换，但真实 FileSaver / FileOpener 信号仍排队至 GUI 线程，文件真实读写。

本轮没有实体机、Root 专用路径、Linux / macOS 或安装器验证；未构建 / 安装新 APK，也无当前提交 CI。保存对话框程序化替换不能称为人工操作 Windows 原生对话框，mock 流程不能称为真实设备业务运行。最终自动结果与用户业务验收分别记录。

## 下一步

按 [N4 / N5 计划](../plans/NEXT_ITERATION.md) 整合 FEATURE-017 / 018 的共享图色工具，重新验证资产保存 / 重开、校准应用 / 撤销和代码参数；随后冻结实际源码、构建统一版本验收包，补齐设备与恢复检查。当前用户业务验收待进行，代码尚未提交、合并或发布。
