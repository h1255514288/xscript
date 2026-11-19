# FEATURE-027：Android 兼容性第二轮优化

日期：2026-11-17。状态：实现与本机验证完成，待设备与用户验收。承接 [首轮方案](FEATURE-027-android-compatibility.md) 和 [首轮交付](FEATURE-027-delivery.md)，用户已授权继续优化。本轮没有连接设备，未重复首轮模拟器验证。

## 本轮范围与依据

1. 旧版存储权限：API 26–29 首页与工程权限检查把存储直接视为已授权，点击也不发起申请；脚本 `manage_storage` 同样缺少旧系统的实际读写授权流程。本轮统一检查与申请逻辑；API 30+ 保留所有文件访问入口，`storage` 别名原本的读取权限语义不变。
2. 更新跳转：独立打包应用的安装权限、安装器与浏览器入口直接调用系统，页面缺失或设备策略拒绝可能抛异常。本轮复用权限页有限回退，提供明确的失败提示并允许重试，不把打开安装器记为安装完成。
3. Lint：首轮离线尝试缺少 `lint-gradle:32.1.1`，补齐当前版本组件后实际发现 3 个错误、113 个警告。本轮修复 API 26 主题使用 API 27 属性、生成的 Windows SDK 属性转义及一处局部缩进错误；显式约束新权限动作的系统版本。将 Lint 接入现有 Android CI，保留警告与报告，不通过添加 baseline 或关闭检查消除错误。
4. 原生 16KB 依赖：核对当前 APK 与本机缓存的实际 wheel 版本和 ELF，形成后续升级 / 重编依据。缺少可用更新构建时保留已有兼容模式，不修改 ELF 头伪造对齐，不擅改 Python 版本、ABI 或依赖。

## 验收与验证计划

| 编号 | 场景 | 预期 | 验证方法 |
| --- | --- | --- | --- |
| AC-06 | API 26 / 29 存储未授权、部分授权、拒绝与授权 | 首页、工程引导和脚本按真实读写权限判断；运行时请求实际权限，拒绝不显示已开启 | JVM 策略测试与 Debug 编译；旧系统实际授权对话框待补验 |
| AC-07 | API 30+ 存储引导 | 继续请求所有文件访问，不申请失效的旧写权限 | JVM 版本边界与编译 / Lint |
| AC-08 | 安装设置页、安装器、浏览器不可用或被策略拒绝 | 失败有下一步提示，保持更新弹窗可操作；未允许安装时不启动安装器 | JVM 行为测试、调用者编译 |
| AC-09 | minSdk 26 资源 / API 与 Windows 构建属性 | Lint 无错误，构建脚本生成的属性能被 Java 正确读回；CI 保留报告 | Android Lint、实际属性读回测试、CI YAML 解析 |
| AC-10 | 原生库优化决策 | 对每个已发现的限制给出证据，不将缓存没有新版当成上游没有新版 | 离线 wheel / metadata / ELF 调查记录与最终 APK 静态报告 |

不新增依赖、不更改最低或目标 SDK、不添加厂商私有权限、不对外发布。本轮产物和日志保存在忽略目录 `build/android-compat-20261117/`。共享工作区其他未提交改动保留；本轮 APK 仍来自共享工作区，不代表独立的干净提交。

## 实现结果与验收操作

- 首页“文件访问权限”、工程“权限检查 / 一键开启全部”及脚本 `permission.request("manage_storage")` 已统一读取真实状态。API 26–29 请求 READ / WRITE，普通拒绝允许再试，永久拒绝引导到应用设置；API 30+ 保留所有文件访问设置。写权限只在 Manifest 中声明到 API 29。工程引导在权限回调前等待，避免重复推进；设置页全部无法打开时脚本返回 `UNSUPPORTED`。
- 独立打包应用的“下载并安装 / 打开下载页”在找不到安装器、浏览器或被系统策略拒绝时保留弹窗并显示下一步提示。未允许安装未知应用时仅打开权限设置；打开设置或安装器均不代表安装成功。共享组件已编译，本轮未单独构建打包应用或在设备上执行安装更新。
- API 26 主题使用黑色导航栏保证浅色图标可辨，API 27+ 才读取深浅图标属性；主题继续继承 Material 3 DayNight。新的权限页动作显式包含系统版本条件。Windows 构建脚本从源头转义 SDK 路径，下一次构建自动生成正确属性。

有设备后按以下步骤验收：

| 步骤 | 操作与前提 | 预期 | 本轮证据 / 边界 |
| --- | --- | --- | --- |
| 1 | API 26–29 上关闭存储权限，进入首页及引用 `/sdcard` 的工程权限检查 | 显示未授权，点击出现系统读取 / 写入申请；拒绝保持未授权，允许后状态更新 | SDK 26 / 29、部分授权与拒绝策略测试通过；实际系统弹窗待验 |
| 2 | 在同一旧版设备中运行 `permission.request("manage_storage")`，并在系统窗口选择允许或拒绝 | 两项均授权才返回 `GRANTED`；拒绝不误报成功，永久拒绝转应用设置后需重查 | 批量权限策略与返回路径编译通过；脚本设备执行待验 |
| 3 | API 30+ 点击文件访问入口 | 使用所有文件访问页，不申请旧版写权限 | SDK 30 / 33 策略测试和 Lint 通过；设备页面待验 |
| 4 | 独立打包应用提示更新，目标设备缺少浏览器 / 安装器，或安装被设备策略拒绝 | 显示错误提示，仍能重试；没有安装授权时不直接打开安装器 | 8 项 JVM 启动行为测试通过；实际厂商组件与打包应用待验 |
| 5 | 在 API 26 和 API 27+ 切换浅色 / 深色主题 | 不使用当前系统缺少的资源属性，导航图标可辨，页面继续使用公共主题 | 资源继承与导航栏测试、AAPT 编译和 Lint 通过；实际视觉待验 |
| 6 | 对下述最终 APK 运行 `scripts/check_16kb.py`，再加 `--strict` | 普通模式明确依赖兼容模式，严格模式拒绝；版本、ABI、摘要对应同一 APK | 实际普通退出 0、严格退出 1；不代表设备安装或原生加载通过 |

## 最终产物与技术验证

安装包：`build/android-compat-20261117/xscript-debug-0.6.0-compat2.apk`。应用为 `com.xscript.app`，Debug，versionName `0.6.0`、versionCode `12`；minSdk 26、targetSdk 34，包含 ARM64 与 x86_64。大小 91,300,750 字节，SHA-256：

```text
75de0ec7c7ec6c1cb132261ff2a4b3347b4e4e39225e98d7ba8474a4383d0b1b
```

| 检查 | 实际结果 | 证据（本轮产物目录内，除另有说明） |
| --- | --- | --- |
| `XSCRIPT_GRADLE_TASK=:app:testDebugUnitTest bash android/build.sh :app:assembleDebug :app:lintDebug --console=plain --offline` | 357 项 JVM 测试，0 失败 / 错误 / 跳过；Debug 构建成功 | `android-final.log`；测试 XML 在 `android/app/build/test-results/testDebugUnitTest/` |
| Android Lint | 0 错误、110 警告；无 `NewApi` / `InlinedApi`，未添加忽略基线 | `lint-results-debug.xml`、`.txt`、`.html` |
| `python -m pytest scripts/tests/test_android_build_retry.py -q` | 10 项通过，含 6 种 SDK 路径的 Java `Properties.load` 实际读回；有 1 条本机 pytest 缓存目录写入警告，不影响用例执行 | `build-script-tests.log` |
| `python -m unittest scripts/tests/test_apk_compat.py scripts/tests/test_ci_changes.py` | 41 项通过（18 项 APK 报告、23 项 CI 选择规则） | `report-ci-tests.log` |
| `python scripts/dev.py check repo` | 通过；新增文件另外显式检查，无需暂存 | `repo.log`、`delivery-checks.log` |
| CI YAML 与本轮新增文件 | YAML 解析、文档链接与文件规则通过；CI 已接入 Lint / 报告保存，远端未运行 | `.github/workflows/ci.yml`、`delivery-checks.log` |
| 最终 APK 普通 / 严格检查 | 206 个库中 46 个低于 16KB；普通 `compat/PASS`（0），严格 `compat/FAIL`（1，预期）；ZIP 对齐通过 | `compatibility.json`、`compatibility.log`、`compatibility-strict.json`、`compatibility-strict.log` |
| APK 签名校验 | 本机 `apksigner verify --verbose` 通过 | `apksigner.log` |
| APK 重新打包 | 初始增量 APK 留下约 19MB 空洞，删除生成的单个 APK 输出后由 Gradle 重新打包；逐条校验 ZIP 条目内容完全一致 | `apk-repack.log`；最终报告摘要对应重新打包后产物 |

首次全量回归发现旧 `runtimeBatch(String)` 方法签名兼容及主题测试只接受直接继承的两项失败。已保留单参数重载，主题测试改为实际解析资源继承并检查 API 26 / 27 的导航栏行为；失败日志为 `android-first-regression.log`，最终以 `android-final.log` 为准。没有把失败或跳过写成通过。

Lint 剩余警告主要是 Kotlin 扩展建议、静态 Context / View 引用检查、已有 SDK 分支、偏好写入与平台访问建议；仍包含旧 targetSdk、硬件标识和电池优化等既有限制。本轮未通过全面重构或依赖升级清空这些警告，不能将“0 错误”称作没有风险。

## 原生 16KB 调查与下一步

离线核对 1263 个 pip HTTP 缓存对象，其中 22 个 Android wheel 均为当前版本 / 构建号；Gradle 缓存仅发现 Chaquopy 17.0.0、Python target 3.10.19-0。本地没有可直接替换的更新 wheel，这不代表上游没有更新。本轮未改变依赖，也未完成原生 16KB 适配。

| 仍为 4KB 对齐的来源 | ARM64 | x86_64 | 合计 |
| --- | ---: | ---: | ---: |
| NumPy 1.23.3 | 19 | 19 | 38 |
| OpenCV 4.5.1.48 | 1 | 1 | 2 |
| FreeType 2.9.1（Pillow 间接依赖） | 1 | 1 | 2 |
| OpenBLAS / libgfortran / libjpeg / libpng | 0 | 4 | 4 |
| 总计 | 21 | 25 | 46 |

Pillow 11.0.0 自身扩展已对齐，但仍依赖未对齐的 FreeType。完整离线证据在 `native-investigation.md`。后续先核查上游是否提供与 CPython 3.10、目标 ABI / API 匹配的完整 wheel 集合；若需重编，优先保持现有解释器与包版本，在隔离 Linux / NDK 环境重建 ARM64 的 NumPy、OpenCV、FreeType，再覆盖 x86_64 依赖链。当前机器缺少 NDK 和这套重编环境，不能只改 ELF 头或链接声明假装完成。候选包必须先通过严格静态检查，再在 4KB / 16KB Android 系统验证实际导入和图像 / 数值计算。

## 未验证项与恢复

本轮 ADB 设备列表为空，没有安装新 APK、运行脚本或改变设备设置；首轮 Android 14 模拟器结果只属于当时的 APK。本轮未验证旧版权限对话框、系统拒绝后的厂商设置页、ARM64、16KB、折叠屏、后台保活、主题视觉、Release 或独立打包 APK；也未运行远端 CI。

版本号与 Debug 签名沿用现有配置，不能假定可覆盖其他签名的安装；不要通过卸载现有应用丢弃数据。若文件权限拒绝，可再次点击对应入口，永久拒绝时在应用设置手动允许；更新组件不可用时保持提示并允许重试。需要撤回时仅撤回本轮局部补丁，不重置共享工作区，不回退其他未提交功能。未提交、推送、合并、发布，用户验收仍待完成。
