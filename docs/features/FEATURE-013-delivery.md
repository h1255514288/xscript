# FEATURE-013：交付与验收记录

## 主目录集成复验（2026-11-11）

CLI 已从原独立工作区逐项纳入主目录 `E:\Xscript`，当前分支 `feat/webide-node-selector`，仍基于 `eb0e18c` 后的未提交改动。原 `build/worktrees/flow-cli` 保留；主目录既有修复与 API 文档未被覆盖。后文 11 月 9 日 / 10 日的设备结果属于历史验证，本次没有调用设备、安装 APK 或改变应用身份。

使用入口为主目录 `desktop/frontend` 中的 `npm run build:cli`，随后 `npm run --silent flow -- check ../schema/golden/daily_signin.xflow --json`。本次还冻结了有效 DSL / JSON、非法 DSL、普通 / trace Python 和对应 map，以及可直接复制运行的独立 bundle，保存在本机忽略目录 `build/integration-20261111/flow-cli/`。版本仍为 `0.6.0`；`xflow.mjs` 为 471940 字节，SHA-256 为 `31f18e362b475c6a1fd6b8ba651147d7bc12640349bbef3d709cd443e9de8a5c`，与原工作区产物一致，不代表已经发布。

| 主目录实际执行 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm run test:coverage` | 66 个文件，767 项通过、1 项跳过；行 91.98%、语句 88.53%、分支 79.45%、函数 85.29%，达到既有门槛 |
| `npm run build` | 原桌面前端生产构建通过；沿用既有 qwebchannel 非 module 提示 |
| `npm run build:cli` | 独立 bundle 构建通过，内嵌 MIT 原作者许可证，仅 Node 内置模块依赖 |
| `python -m unittest scripts/tests/test_flow_cli_device.py scripts/tests/test_device_scripts.py scripts/tests/test_ci_changes.py scripts/tests/test_python_syntax.py` | 48 项通过；无设备调用 |
| 冻结产物冒烟 | 从源码目录外执行；DSL / JSON 校验成功，非法字段报 `E200` / 退出 1，普通输出等于 golden，trace / map 与生成行一致，非法输入不覆盖已有输出 |

本次环境为 Windows、Node 24.14.0、Python 3.13.13，设置 `XSCRIPT_TEST_PYTHON=D:/python/python.exe` 与 `PYTHONUTF8=1`。依赖按原锁文件从本地缓存安装，没有升级依赖；npm 提示部分 jsdom 相关包声明要求 Node 24.15+ / 22.22.2+，本机实际检查通过，仍建议日常开发遵循 [开发指南](../DEVELOPMENT.md) 的 Node 版本要求。唯一跳过为 Windows 无法验证的真实 POSIX 文件 mode，Windows 只读文件及 junction / 硬链接保护实测通过。

完整日志在本机 `build/integration-20261111/flow-cli-*.log`，产物验证报告为同目录 `flow-cli/smoke-report.json`；临时验证脚本为 `verify_flow_cli_artifact.py`。这些日志、依赖和构建产物不纳入版本控制。仓库检查与本轮其他功能组合结果见本轮总交付记录。Linux / macOS、Node 22、实体机及用户业务验收待补验；本次未提交、推送、合并或公开发布。

## 本次交付

- 功能：[流程命令行校验与编译](FEATURE-013-flow-cli.md)。
- 状态：实现完成，自动验证通过，用户业务验收待进行；未提交、推送、合并或发布。
- 分支：`codex/feature-013-flow-cli`，基于 `eb0e18c`；独立工作区 `E:\Xscript\build\worktrees\flow-cli`，原工作区及上一轮未提交改动保留。
- 版本：沿用仓库开发版本 `0.6.0`，本次新增 CLI 尚未正式发版。
- 最新产物（2026-11-10）：本机 `E:\Xscript\dist\flow-cli-20261110\xflow.mjs`，内嵌原作者 MIT 许可证；只需 Node，无需 Qt、npm 运行时依赖或设备。11 月 8 日与 9 日旧产物保留，不含本次优化。
- 产物 SHA256：`31f18e362b475c6a1fd6b8ba651147d7bc12640349bbef3d709cd443e9de8a5c`（471940 字节）。同目录包含 `.sha256`、签到 DSL / JSON 示例、普通/trace Python、对应 map 和 LICENSE。
- 本次完善：共享 `E303` 按实际绑定检查，允许日志等普通标签、检测代码辅助函数名称冲突；校验局部变量配置及溢出默认值；保护只读输出、别名、权限及写入失败恢复副本；设备报告关联实际 CLI 摘要。此前源码映射与 trace 改动保留。
- 源码入口：`desktop/frontend/cli/main.ts`；构建 `npm run build:cli`，输出 `desktop/frontend/dist/cli/xflow.mjs`。

## 验收准备与操作

本机验证环境为 Windows、Node 24.22.1；前端回归的 Python 执行器为 3.13.13。CLI 本身只需 Node 22+，建议沿用[开发指南](../DEVELOPMENT.md)的版本要求。Node 22 的实际执行待 CI 补验。

可在 PowerShell 中直接使用交付目录，示例流程来自仓库签到 golden，不会被 CLI 执行：

```powershell
cd E:\Xscript\dist\flow-cli-20261110
node xflow.mjs --help
node xflow.mjs check daily_signin.xflow --json
node xflow.mjs compile daily_signin.xflow -o daily_signin.py --map daily_signin.xflow.map.json
node xflow.mjs compile daily_signin.xflow --trace -o traced.py --map traced.xflow.map.json
```

| 步骤 | 操作 | 预期行为 | 用户验收 |
| --- | --- | --- | --- |
| 1 | `--help`、`--version` | 显示命令、退出码与 0.6.0 | 待验收 |
| 2 | `check daily_signin.xflow --json`；也可校验同目录 JSON 示例 | `ok: true`，`diagnostics: []`，退出 0 | 待验收 |
| 3 | 普通编译和 trace 编译 | 生成 Python 与对应 map，普通版不含 trace | 待验收 |
| 4 | 把示例复制到临时文件，将 `text=` 改为 `txt=`，再 check/compile | 报 `E200`、退出 1，不修改已有输出 | 待验收 |
| 5 | 将 Python 输出路径指向输入，或把 Python/map 指向相同文件 | 报错、退出 2，保留输入及已有产物 | 待验收 |
| 6 | 声明 `var __debug__: int = 1`，或同一作用域声明 `var class: int = 1` 与 `var class_: int = 2` | 校验报告 `E303`，退出 1；仅将日志标签命名为 `class` / `class_` 可正常编译 | 待验收 |
| 7 | 将已有 Python 或 map 设为只读，再编译覆盖 | 退出 2，两份旧产物保持原样，无暂存文件遗留 | 待验收 |

CLI 不保持后台进程。生成的 Python 仅供后续运行时使用；清理自己生成的 `.py` / map 即可，不改工程或设备数据。

## 实际技术验证

| 验证 | 结果 | 覆盖与证据 |
| --- | --- | --- |
| `npm run test:coverage` | 11 月 10 日：66 个文件，767 项通过、1 项跳过 | 输入 81 项、实际打包 CLI 子进程 40 项、名称诊断 36 项、输出专项 14 项及既有测试；行覆盖率 91.98%、语句 88.53%、分支 79.45%、函数 85.29%，达到既有门槛。跳过为 Windows 无法验证的真实 POSIX mode；真实 Windows 只读文件、目录 junction、硬链接及模拟 umask 测试通过 |
| `npm run typecheck` | 通过 | CLI 源码、新配置、所有测试及现有前端 |
| `npm run build` | 通过 | 原桌面端生产网页构建，未修改 Qt 实现；保留既有 qwebchannel 非 module 构建提示 |
| `npm run build:cli`、交付产物冒烟 | 通过 | 真实独立 bundle、DSL/JSON golden、普通/trace Python 和源码映射；仅 Node 内置模块依赖 |
| `python -m unittest discover -s scripts/tests -p test_flow_cli_device.py -v` | 16 项通过 | 隔离验证工程所有权、409、他人任务、游标、原始 trace、证据路径及脱敏 |
| `python -m unittest discover -s scripts/tests -p test_device_scripts.py -v` | 8 项通过 | 现有设备脚本规则，包含空闲检查 |
| `python -m unittest scripts/tests/test_ci_changes.py scripts/tests/test_python_syntax.py` | 24 项通过 | CI 路径选择及 Python 语法规则；16 项设备脚本隔离测试已加入 CI 自检列表 |
| `python scripts/dev.py check repo` | 11 月 10 日通过 | 便携入口 10 项；仓库文件、67 篇已跟踪文档与六类生成文件一致性 |
| 新增文件专项检查、`git diff --check` | 11 月 10 日通过 | 15 个新增文件纳入同一文件规则；69 篇文档（含新增）链接检查 0 问题，无空白错误 |

本机最新日志位于主工作区 `build/flow-cli-{coverage,build,repo,device}-20261110.log`，不提交日志或构建产物。覆盖率统计沿用原 `src/` 范围；CLI 子进程行为由 40 项集成测试验证，不把该进程计入前端覆盖率。输出模块由额外的故障注入与真实文件测试验证。

全量回归初跑暴露旧测试依赖 `python3` 及 LF 的 Windows 环境假设；已让测试复用 `XSCRIPT_TEST_PYTHON` / `PYTHON`，并规范化 fixture / Python stdout 的换行，随后全量通过。CLI 不增加 Python 运行时依赖。

## 模拟器执行验证（2026-11-09）

用户提供的 `emulator-5556`：型号 `25060RK16C`，Android 14 / SDK 34，720×1280，竖屏，无障碍通道及无障碍截图可用；设备 App `com.xscript.app` 0.6.0 / versionCode 12，本轮未更换 APK。通过 ADB 动态端口转发连接，只清理本次转发。

先观察真实 `/status`、`/ui-tree?mode=0` 和截图，再从控件树中选出唯一的“日志”文本，生成只读 `node.find` 流程，无点击或坐标操作。通过本次交付的独立 CLI 编译以下三轮，每次上传后读回入口核对字节、运行前确认空闲，以增量游标读取日志：

| 场景 | 实际结果 |
| --- | --- |
| 普通编译 | `screen.size()` 返回 `[720, 1280]`；循环/加法输出 `1, 2, 3`；找到已观察的控件；无 trace、无 traceback |
| `--trace` 编译 | 输出相同；9 条 trace，覆盖 size / begin / tick / probe / hit，tick 完成 3 次，全部节点存在于配套 map |
| 故意代码异常 | 收到预期 `RuntimeError`；failure 节点有 enter、没有成功 span；最深帧 `__init__.py:36` 映射为 `failure` |
| 清理 | UUID 工程已删除，设备恢复空闲；原有 `demo` / `demo1` 保留，未清除全局日志 |

可复用命令（仓库工作区中执行；需先建立指向设备 9860 的 ADB 转发，把实际返回端口填入）：

```powershell
adb -s emulator-5556 forward tcp:0 tcp:9860
python scripts/device_flow_cli_e2e.py http://127.0.0.1:PORT --serial emulator-5556 --artifacts build/flow-cli-device
```

脚本不自动启动 App、不点击、也不安装 APK；有用户任务运行会拒绝。运行 API 会更新 App 的“上次运行”选择，清理后可从小程序列表重新选择原工程；不承诺恢复所有界面偏好。

该次证据位于工作区 `build/flow-cli-device-20261109/flow-cli-20261109T081533Z-0111a507/`，含 `report.json`、脱敏日志、DSL、普通/trace Python 和 map。该次 bundle SHA256 为 `ab99f885145683c8a4ddc796fa25be62f706492dbd2a25a300893b1713827a9d`。此证据属于模拟器技术验证，用户业务验收仍待反馈。

## 模拟器复验（2026-11-10）

沿用 `emulator-5556`、Android 14 / SDK 34、720×1280、无障碍通道，App 0.6.0；先确认空闲并观察控件树与实际截图，再以唯一可见的“日志”标签进行只读查询。使用本次最新交付 bundle 完成普通、trace、故意异常三轮：屏幕尺寸正确、循环输出 `1, 2, 3`、标签查询成功；trace 共 9 条，故障最深帧第 36 行映射回 `failure` 节点。

最终报告 `build/flow-cli-device-20261110/flow-cli-20261110T044324Z-639142ec/report.json` 中的 `cli_sha256` / `cli_bytes` 与本次产物一致。日志与前后截图位于同一工作区的忽略目录。临时工程删除成功、设备恢复空闲、原有 2 个工程保留，只移除了本次创建的端口转发；未安装 APK、点击业务控件或清空日志。

技术验证通过，用户业务验收仍待反馈。代码节点辅助函数冲突检查覆盖 `_code_<id>`，未扩展为对任意 Python 代码、运行时导入和所有编译器临时名称的完整分析。

## 限制与状态

- 单文件离线校验/编译；不提供设备运行、上传、MCP 命令或通用 Python 类型/语法检查。任意代码节点仍需目标运行时验证。
- JSON 按现有可编译 `FlowGraph` 模型校验，不宣称完整实现滞后的 JSON Schema；`registry` / 节点 `v` 仅保留，不加载第三方节点。
- Linux/macOS、Node 22 尚未在本机实跑；已接入现有 Linux 前端 CI，但此时没有新提交的远端 CI 结果。Windows 路径大小写、尾随点/空格冲突已实测拒绝。
- 多个文件先暂存再替换；替换失败尝试恢复旧内容并报告恢复错误，不承诺进程强杀/断电时 Python 与 map 跨文件事务。
- 本功能未修改设备 API、数据库、应用 ID、签名、更新源或已有安装。停止使用 CLI 即可回到原来的画布工作流程。
- 用户业务验收：待反馈；合并与正式发布未进行，模拟器执行验证已完成，实体机/其他 ROM 尚未验证。
