# XScript 0.6.1：上游同步与本地验收

## 交付范围

- 日期：2026-11-19。开发分支 `codex/sync-upstream-0.6.1`；上游正式版 `v0.6.1`，合并基线为官方 `main` 的 `2ff90d0294c0282e2e47e19a296a5e6d80a28ee2`。本地工作台基线提交为 `1891696`，两侧历史都保留。
- 接入上游的 Electron 桌面壳、管理工作台、节点树改进和私有 OSS/COS 分发；保留本地节点工作台、离线节点快照、流程预检、追踪报告、草稿、签名热更新与回滚。
- 旧 OSS 控制台配置继续可用，清单不等待对象探测/上传；新配置 `XSCRIPT_UPDATE_STORAGE=oss|cos` 优先，下载异常时以本源 ZIP 回退。签名、大小和 SHA-256 校验保持。
- 控制台仍按路由懒加载，React 单独缓存。比较本机两次同锁文件构建，入口和 `index.html` 预加载 JavaScript 的 gzip 合计从 471,113 降至 321,252 字节（约 32%）；不等同于浏览器实测首屏耗时。

## 用户验收

| 入口 | 操作 | 预期 |
| --- | --- | --- |
| 设备 Web IDE → 节点工作台 | 打开原 `editor.html#nodes` 链接；打开独立工作台、填组合条件并预览代码 | 普通旧链接进入独立页；工作台生成匹配树模式的选择器 |
| 桌面 → 流程、节点快照 | 在流程编辑器留下未完成文本，采集但不保存节点快照，往返两个页面 | 草稿与快照均保留，退出保护仍报告未保存快照 |
| 桌面 → 流程追踪与报告 | 跟随某设备后改选另一设备，打开追踪报告导出 | 新设备从自己的游标读取，旧设备的迟到响应不会进入当前报告 |
| 管理后台 → 热更新 | 在隔离环境中发布并回滚脚本版本，分别验证本源、云端可用和云端失败 | 清单即时反映当前版本，源站可取回通过摘要校验的 ZIP，未发布版本不提供下载 |

以上是复验步骤，不代表用户已完成业务验收。启动方式见[开发指南](../DEVELOPMENT.md)、[桌面说明](../../desktop/README.md)与[热更新验收](../UPDATE_BUILD_ACCEPTANCE.md)。

## 已完成的本地验证

| 验证项 | 结果 |
| --- | --- |
| 仓库、文档、生成文件、测试矩阵与发布版本对照 | 通过；各客户端版本对照为 0.6.1 |
| Android | 362 项 JVM 测试通过，Lint 与 Debug APK 构建通过 |
| Android Python 运行时 | 执行 506 项，503 通过，3 跳过；含同名 GP 包和旧包相对导入 |
| Web IDE | Edge 无头浏览器及 Node：630 通过、2 跳过（两项浏览器启动失败模拟） |
| 管理后台 | 整套 255 项中 250 通过、5 跳过；新增的 OSS 并行预热场景单独复验通过。OSS/COS SDK mock 边界另有 6 项全部通过 |
| MCP 与 VS Code | MCP 46 项、mock 设备串联及扩展 86 项通过；VSIX 已在本机打包，未安装或发布 |
| 桌面 | 前端 980 通过、1 跳过，生产构建通过；Windows Qt 离屏/Python 835 通过、51 跳过；Electron 策略测试 3 项通过（本机无法创建符号链接时保留其它断言） |
| 控制台 | Node 22：154 项通过；类型检查及生产构建通过 |

## 未完成验证或不在本次范围

- Android：实际 Debug APK 的 ZIP 对齐通过，206 个 ELF 中 46 个仍低于 16 KB，普通兼容策略通过，原生严格模式失败。至少补验一台 16 KB Android 设备的安装、NumPy/OpenCV/OCR 与后台运行；不得将兼容模式视为原生对齐。
- 未验证带发布签名的升级/安装、macOS 截图基线、设备真机或生产云存储端到端请求。OSS/COS 已通过本地 mock 覆盖，未配置真实凭据。
- PyCharm 已完成 Windows 本地测试和打包；仍未运行对 2024.2.6 与 2025.1.6 两个版本的 Plugin Verifier 矩阵，也未在用户已安装的 IDE 中加载；保留对应 CI 作业。
- 所有修改仅在本地提交；未推送、合并共享分支或发布。保留原工作区三个未跟踪的临时截图，未纳入提交。

## Windows Electron 启动复验

- 使用官方 Electron 45.3.2 的 Windows x64 发布资产（SHA-256 校验通过），运行 `npm --prefix desktop/electron run smoke`。隐藏窗口内 React 经 preload、Electron IPC 和 Python 完成启动握手。确认烟测不写正常配置目录，退出后清理 Chromium 和 Python 的临时数据。
- 7 项 Electron Node 测试通过。在隔离副本中分别移除 preload、前端构建或 Python 解释器，实际 Electron 均报告对应错误、退出码为 1，临时数据已清理。现有 Linux CI 新增缺失 Python 的反向检查。
- 这是源码模式的启动验证；不代表 Windows 安装包、签名升级、连接真机或 macOS 环境验证通过。

## Windows PyCharm 插件构建复验

- JetBrains 缓存跳转域名解析失败后，使用官方直连仓库取得锁定的 PyCharm Community `2024.2.6`；复用本机带编译器的 JDK 21。未修改平台目标或 Gradle 构建配置。
- 在独立构建目录运行 `test buildPlugin`，87 项通过，无跳过。`XSCRIPT_TEST_PYTHON` 指定实际 Python 解释器，设备客户端测试使用本机模拟设备，不连接真机。
- 本机产物 `build/pycharm-windows-validation/distributions/xscript-pycharm-0.6.1.zip` 通过 ZIP 完整性检查；插件版本为 `0.6.1`、最低兼容构建号为 `242`，同时包含 `xscript` 和 `ascript` 的补全声明。入口为 PyCharm **Settings → Plugins → Install Plugin from Disk…**；本次未安装或发布。
