# FEATURE-013：流程命令行校验与编译

## 范围与依据

- 状态：待验收；用户于 2026-11-08 选择本项作为后续功能，11 月 10 日补齐输入与输出保护、修正名称诊断并重新完成模拟器执行验证；11 月 11 日集成至主目录并完成主机复验。
- 入口：源码仓库 `desktop/frontend` 的 npm 命令，以及构建后的独立 Node 脚本。
- 依据：[桌面端设计](../桌面端设计.md) §12.1 P6 的 CLI/CI 编译方向、§8 的共享编译器与诊断码要求。
- 已核对：`dsl.ts`、`diagnostics.ts`、`map.ts`、`specs.ts`、签到 golden、桌面端 npm 命令和本地上游引用。现有画布能校验和编译，但没有离线 CLI；本轮不混入上游同步。

用户需要在终端和 CI 中校验流程、生成 Python，无需启动 Qt 或连接设备。本期复用现有 TypeScript 参考编译器和 Vite 节点规格加载，避免维护第二套 Python 编译器，不增加依赖。

## 用户行为与接口

```text
xflow check INPUT [--json] [--warnings-as-errors]
xflow compile INPUT [-o OUTPUT.py] [--map OUTPUT.map.json] [--trace]
                    [--warnings-as-errors]
xflow --help
xflow --version
```

- 一次处理一个 UTF-8 文件；`.json` 为语义图，其余按 `.xflow` DSL 解析，支持 BOM 与 CRLF。
- `check` 同时检查可编译性；不执行 Python，也不生成文件。
- `compile` 默认将纯 Python 写到 stdout；`-o` / `--output` 写文件；`--map` 显式生成配套源码映射。诊断写 stderr。
- 默认不注入 trace；`--trace` 使用与画布相同的 trace 编译模式。源码映射对应当前生成版本，`file` 为输出文件 basename；Python 输出到 stdout 时为 `main.py`。
- `check --json` 的 stdout 为单个对象：`version: 1`、`command: "check"`、`file`、`ok`、`diagnostics`。每条诊断保留 `code`、`severity`、`message` 和可选 `node` / `fix`。
- 共用画布的语义诊断码；输入解析/结构错误为 `E100`，编译器拒绝的图为 `E302`。`E303` 检查实际绑定，拒绝名称转换后的冲突、代码节点 `_code_<id>` 辅助函数覆盖、`__debug__` 绑定和无效/重复形参；普通日志等不产生绑定的标签和独立函数作用域中的合法重名可用。I/O 与命令行使用错误写 stderr。
- 退出码：`0` 成功（默认允许警告），`1` 流程错误或 `--warnings-as-errors` 下有警告，`2` 参数、文件 I/O 错误。I/O 错误不承诺 JSON 报告。
- 出错不输出部分 Python；编译/校验失败不改已有产物。输出路径不得指向输入，Python 和 map 不得指向同一文件（包括硬链接及链接父目录别名）；已有只读输出在暂存前拒绝。先暂存所有文件再替换，保留已有文件权限；替换失败尝试恢复旧文件，恢复替换失败时保留旧内容副本并报告位置。

暂不实现：stdin、批量目录/通配符、设备运行/上传、MCP 新工具、Python 编译器端口、全量 Python 类型/语法检查、自定义外部节点注册表或插件加载、正式包分发。代码节点里的 Python 内容仍由既有编译器处理，CLI 校验成功不代表任意 Python 片段都可执行。

## 验收标准

| 编号 | 操作 | 预期结果 |
| --- | --- | --- |
| AC-01 | 构建 CLI，校验签到 DSL 和 JSON 示例 | 两者退出 0；JSON 报告可解析，语义诊断与画布相同 |
| AC-02 | 分别编译签到 DSL / JSON | Python 与现有 golden 逐字相同（统一 LF）；map 行号与节点相同 |
| AC-03 | 编译时加 `--trace` 和 `--map` | trace 注入，map 对应实际 Python，未使用浏览器/Qt |
| AC-04 | 输入非法 DSL/JSON、未知节点、重复 ID、错误入口或无法降低的图 | 退出 1，报告明确错误，不覆盖已有产物 |
| AC-05 | 输入含悬空引用警告，分别普通/严格校验 | 普通退出 0；严格退出 1；编译时诊断不污染 Python stdout |
| AC-06 | 缺文件、未知参数、输出指向输入或 map 同路径 | 退出 2；保留输入与旧产物 |
| AC-07 | 中文/空格路径、BOM/CRLF，以及脱离源码目录的 bundle | 正常校验编译；bundle 只依赖 Node 内置模块 |
| AC-08 | 编译名称冲突、不可绑定名称或重复形参的流程 | CLI / 画布共用 `E303`，拒绝生成会覆盖含义或语法非法的代码 |
| AC-09 | 运行普通、trace 及故意失败的代码节点 | 代码节点产生 enter/span；异常最深帧映射回节点，支持手写、折叠及状态机路径 |

## 实现与验证

- `desktop/frontend/cli/`：参数、文件 I/O、诊断输出和输入结构保护。
- 复用 `src/flow/{dsl,diagnostics,map,specs}.ts`；通过专用 Vite SSR 构建保留 generated → builtin → overlay 的规格加载顺序。构建不会修改桌面 UI 的产物目录。
- JSON 输入先按真实 `FlowGraph` 可编译模型校验，再交给诊断和编译；检查函数/宏的序列化局部变量声明，拒绝损坏配置及非有限默认值；保留 `registry` / 节点 `v` 元数据，但不加载外部注册表。现有 JSON Schema 对 `params` 等模型字段仍滞后，本轮不宣称用它做全量 Schema 校验。
- 自动验证：输入单元测试、真实 CLI 子进程、签到 golden、现有前端类型检查/测试/构建、仓库检查。CI 桌面前端作业增加 CLI 构建与 JSON 校验冒烟。
- 设备验证工具 `scripts/device_flow_cli_e2e.py`：先读取实际界面，动态生成只读控件查询，用真实 CLI 编译、上传并运行 UUID 临时工程，验证屏幕尺寸、循环、trace 和故障映射。仅在空闲设备上执行，保留用户工程和全局日志，清理自己的工程；日志被清空后仍递增的 seq 能正确建立基线。报告记录 CLI 版本、SHA256、字节数和设备应用 ID，供交付产物核对。
- 无设备 API、数据库、应用 ID、签名或已安装版本变更；停止使用新 CLI 即可恢复原有开发流程。
- 原实现位于独立 `codex/feature-013-flow-cli` 分支与工作区；11 月 11 日已逐项纳入主目录 `feat/webide-node-selector`，原工作区和主目录此前未提交改动均保留。

交付与实际测试见 [交付记录](FEATURE-013-delivery.md)。用户业务验收、提交、合并与发布分别记录。
