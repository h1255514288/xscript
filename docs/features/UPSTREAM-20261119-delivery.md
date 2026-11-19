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

- Android：实际 Debug APK 的 ZIP 对齐通过，206 个 ELF 中 46 个仍低于 16 KB，普通兼容策略通过，原生严格模式失败。已加入 16 KB 模拟器运行检查，仍待实际 CI 执行及 ARM64 真机验证；不得将兼容模式视为原生对齐。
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

## Android 16 KB：依赖复核与运行验收入口

- 2026-11-19 从 [Chaquopy 官方 wheel 索引](https://chaquo.com/pypi-13.1/) 下载 14 个候选包，逐个验证 ZIP 完整性并审查实际 ELF `PT_LOAD`。NumPy 1.26.2 虽提供两种 CPython 3.10 wheel，但两种 ABI 各 19 个 ELF 全为 4 KB；OpenCV 4.5.1.48 和 FreeType 2.9.1 的候选也均未对齐。x86_64 的 OpenBLAS、libgfortran、libjpeg、libpng 仍未对齐。这批官方候选不能消除原生对齐缺口，因此保留现有依赖和兼容策略，不改 ELF 头或放宽严格检查。
- 本机实际 Debug APK 再检为 206 个 ELF、46 个低于 16 KB，ZIP 对齐通过；普通模式退出 `0`，严格模式退出 `1`。APK SHA-256 为 `22d34d06c511fd6a49a8ceed266ee1c4f96d8ff96611c45e88cf23a11cf81dc5`，wheel 审计及 APK 报告在本机忽略目录 `build/android-16kb-20261119/`。
- 新增 API 36 x86_64 16 KB 夜间 CI 分支，使用 Google 官方系统镜像。验收从实际系统读取 `PAGE_SIZE`，使用现有 HTTP 接口运行隔离的合成数据样例，覆盖 NumPy 数值、OpenCV 图像、Pillow/FreeType 和内置 OCR。静态 APK、系统页大小和运行结果单独记录，步骤见 [Android 开发说明](../../android/README.md#16-kb-模拟器运行验收)。
- 本机 ADB 无设备，模拟器硬件加速检查失败；未安装系统组件或更改系统设置。74 项相关本机测试及仓库检查通过；已用模拟 ADB 核对编排（4 KB 在安装前拒绝，16 KB 分支传播失败并释放端口转发）。远端 CI 未运行，真实 16 KB 运行、ARM64 和后台保活均未验收。


## 后续：交付优化与本地复验

版本仍为 `0.6.1`；默认应用 ID、更新源、签名信任配置、Python 版本和公共接口不变。下面的本地验证不代表已推送、已发布或用户验收通过。

| 验收方向 | 实际结果和入口 |
| --- | --- |
| Android 4 KB 运行 | Android 14 x86_64 模拟器采用独立 Debug 包 `com.xscript.app.nativeproof` 并经 ADB 回环访问。实际内核与 Python 均报告 4096 字节；冷启动和退后台后各通过 13 项原生运行检查，回前台为热启动。合成 OCR 没有读屏；测试 App 已卸载，原 App 保留。Nightly 同时保存 4 KB / 16 KB 分支的各自报告。 |
| Android 原生 16 KB | 双 ABI Debug APK（91,303,934 字节）构建、ZIP 对齐通过；严格检查仍拒绝 206 个 ELF 中的 46 个。新增 [wheel 候选审计入口](../../android/README.md#原生-16-kb-wheel-候选验收)，复查 14 个官方 wheel，4 个包的库均对齐、10 个包仍有不对齐库；无可直接替代的完整依赖集。真实 16 KB 模拟器运行、ARM64 真机、Android 新版本覆盖及原生 wheel 重编译尚未完成。 |
| Windows x64 | 修复 electron-builder 尝试生成未使用的更新元数据导致的打包退出错误；本机构建 `xscript-desktop-v0.6.1-windows-x64-setup.exe` 成功。在打包后的应用目录运行 React → preload → Python 烟测；本地回环实际拒绝错误签名及错误摘要，未调用安装器。合成流程草稿和更新偏好在独立配置中跨两次启动保留。发布 dry run 加入真实 NSIS 新装、正确签名源升级和旧包手工恢复演练，未在隔离 Windows runner 执行；不等价于 Authenticode、macOS 公证或真实升级通过。 |
| PyCharm | 修复状态栏连接入口的废弃 API 使用，仍共用同一连接对话框。`test buildPlugin verifyPlugin` 实际运行，87 项通过；Verifier 1.411 对 PyCharm Community 2024.2.6（`PC-242.26775.22`）及 2025.1.6（`PC-251.29188.22`）均给出 `Compatible`，不再报告原有废弃调用。CI 失败时也保留 Verifier 报告。未把插件安装到用户日常 IDE。 |
| 私有 OSS/COS | 后台回归同时覆盖两个私有存储分支：重定向不缓存，回源绕开云端，结果校验签名清单中的大小及 SHA-256，存储失败不泄漏 SDK 凭据。17 项相关测试通过（含 2 个供应商子用例）；真实测试桶和设备端到端尚未执行，见 [隔离验收清单](../HOT_UPDATE_OSS.md#oss--cos-隔离验收清单)。 |
| 性能基线 | 4 KB 模拟器首次 Activity 启动 569 ms，首轮原生导入 280 ms，脚本内 438 ms，宿主侧含轮询 1046 ms；Windows 打包版空白配置到完整握手单次 426 ms。这些是当前机器样本，不是性能提升比例或发布门槛。 |

补充检查：85 项脚本相关单元测试、8 项 Electron Node 测试、43 项桌面更新 Python 测试通过（3 项 macOS 专用跳过），仓库生成物和文档检查通过。本机性能及运行报告写入忽略的 `build/`，不提交二进制产物、测试配置或设备资料。
