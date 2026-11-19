# FEATURE-015：流程运行条件预检交付

## 主目录集成复验（2026-11-11）

本功能已从 `build/worktrees/runtime-preflight` 逐项纳入主目录，与追踪报告、节点快照和既有 CLI 共同合并；原工作区与既有改动保留。当前分支 `feat/webide-node-selector`，基础 `eb0e18c`，桌面版本仍为 `0.6.0`。入口为“流程 → 检查运行条件”，设备运行前同样检查，明确继续时重新读取状态。

本轮验证与交付状态统一见 [桌面组合交付](DESKTOP-INTEGRATION-20261111-delivery.md)。下文为原独立工作区的历史记录，浏览器 / 模拟器结果和 Qt 失败不视为本轮结果；本轮真实 Qt 组合验证以总交付记录为准。当前主目录仍未提交、推送、合并或发布；本轮无实体机业务验收。

本轮实际通过：前端全量 924 项、组合 61 项，另有 1 项 Windows POSIX mode 跳过；三服务 Python 同步专项 174 项、既有异步断言 4 项通过。真实 Qt 最终自检为 loaded / bridge roundtrip，同窗 mock 链路检查预检仅 GET 状态、明确继续再运行及报告构建归属；旧工作区 `ui_ready=false` 不再代表本轮结果。缺 pytest 插件的专项运行、文件选择替换及未验设备边界见总交付。

## 原工作区记录（2026-11-10）

日期：2026-11-10；需求见 [功能说明](FEATURE-015-runtime-preflight.md)。状态：本期实现完成，待用户验收。

## 版本与入口

分支 `codex/flow-runtime-preflight`，基础 `eb0e18c` 加本轮未提交改动；工作区 `E:\Xscript\build\worktrees\runtime-preflight`，桌面版本声明沿用0.6.0。未提交、推送、合并或发布安装包，保留其他工作区原改动。

桌面端 → 流程 → “检查运行条件”，结果在底栏“运行条件”页。点“在设备上运行”会先检查；条件未验证时查看说明，选择“按当前条件继续运行”或取消。继续会重新读取设备状态，条件变化需重新查看。

使用现有 [桌面开发环境](../../desktop/README.md)，在本工作区构建 `npm --prefix desktop/frontend run build`，再以配置好桌面依赖的Python在desktop/app运行 `python -m xscript_desktop --data-dir <本工作区独立测试目录>`；旧安装包没有本轮新增入口。

## 验收步骤

| 步骤 | 操作 | 预期 | 用户验收 |
| --- | --- | --- | --- |
| 1 | 连接设备，流程工具栏点击检查运行条件 | 显示当前设备、时间、状态依据及相关节点，无工程写入/运行 | 待验收 |
| 2 | 离线或设备已有工程运行时点击设备运行 | 显示无法启动及处理入口；不部署 | 待验收 |
| 3 | 使用缺权限节点或自定义Python流程点击运行 | 展示需处理/未验证，取消无写入；明确继续后重新检查再部署 | 待验收 |
| 4 | 检查中修改DSL或切设备，再完成原检查 | 原结果失效，不启动旧计划；重新运行使用当前目标 | 待验收 |
| 5 | 在继续前让设备变为占用，再继续 | 新状态阻止运行，不沿用旧空闲结果 | 待验收 |
| 6 | 使用不依赖设备识别的纯日志流程 | 不要求无关截图权限；最终run响应仍可能因其他设备条件失败 | 待验收 |

## 实际验证

| 检查 | 结果 | 范围与未验证项 |
| --- | --- | --- |
| `npm test -- --no-fsModuleCache`（desktop/frontend） | 689 passed /64文件 | 新增需求提取19项、状态评估49项、页面30项；全量含既有部署与桌面回归。兼容测试仅复用前轮Windows解释器选择/UTF-8/CRLF修复，未带入CLI/报告实现 |
| `npm run build`（desktop/frontend） | 通过 | 包含tsc类型检查及生产资源；main-yjeMn_ZS.js、main-BNjCUm2P.css。既有qwebchannel非module构建提示仍存在 |
| Python RPC与诊断同步专项 | 40 passed、1 deselected、3 warnings | 27项预检＋13项diagnostics；缺pytest异步/超时/Qt插件，显式移除required_plugins/addopts；不是标准全量Qt通过 |
| `python scripts/dev.py check repo` | 通过 | 10项开发入口、已跟踪文件、文档及六类生成一致性检查 |
| 新文件补检与`git diff --check` | 通过 | 额外覆盖变更/新增25文件、4份Markdown，0问题；独立检查新增文件，未暂存构建/设备数据 |
| Qt整壳`--selftest` | 未通过 | 默认禁GPU与软件OpenGL各尝试一次，均出现GLES上下文错误后ui_ready=false超时；实际无法证明当前环境Qt全链路可用 |
| 浏览器＋真实后端/模拟器只读链路 | 通过 | Edge 156加载最终main-yjeMn_ZS.js，经替换QWebChannel传输连接真实AppContext dispatcher及emulator-5556；在线状态、缺client阻断、恢复后重新检查通过。明暗主题、1440及430宽度无页面横向溢出，consoleErrors为空；不是Qt或原生QWebChannel验证 |

Python复现：本工作区根目录设置 `PYTHONPATH=desktop/app` 后执行 `python -m pytest -c desktop/app/pyproject.toml -o required_plugins= -o addopts= desktop/app/tests/test_flow_preflight.py desktop/app/tests/test_diagnostics.py -k 'not test_rpc_writes_a_redacted_bundle' -q`。当前Python3.13.13，缺插件产生asyncio_mode/timeout/timeout_method配置警告，未通过修改仓库依赖或降低测试断言隐藏限制。

本轮修复并回归：继续前检查签名改变必须重新查看；设备/流程变化停止后续部署；未同步或错误DSL不能运行旧画布；重新检查中及失败后移除旧绿色结果；设备当前值已渲染时不因延迟effect误取消新检查。

模拟器验证环境为Android 14 / SDK 34、XScript 0.6.0、720×1280，无障碍输入与截图通道、auto运行模式。验证先观察status、UI树和屏幕，页面预检只发送两次`GET /status`；缺client场景为连接故障模拟。连接、空闲、输入及节点状态显示“已上报”，未执行流程、设备动作、工程写入、配对或权限变更。临时AppContext使用内存存储，设备缓存状态未改，自建ADB转发已删除，转发列表恢复为空。

本地证据位于本工作区`build/preflight-verification/`，不纳入提交：`browser-verification.json`记录`passed=true`及最终资源；`preflight-light-desktop.png`、`preflight-dark-desktop.png`、`preflight-dark-narrow-scrolled.png`和`preflight-missing-client-narrow.png`记录界面。Qt失败记录为`shell-selftest.json`与`shell-selftest-software.json`。生产index SHA256为`9fa34ce6fb6125bf378d72d87f502291e4b576aea9f64e22b06a3d97e19f6361`。

## 限制与恢复

检查是status读取和静态潜在依赖判断；不试动作、OCR、模型加载和实际控件。未上报字段不会变成通过；条件分支未必执行，缺能力允许用户明确继续。设备已有status可能触发后台Root重探，见功能说明。预检到运行之间有竞争；run最终响应决定是否启动。

切换设备或改动后会停止后续部署步骤；已经发出的写入或run无法撤销，也不自动删除部分工程。无数据库迁移；移除此入口即可恢复旧运行方式。未验证实体机ROM、Root路径、Windows原生桌面全链路、打包安装器，未对外发布。完成自动检查不等于用户业务验收通过。
