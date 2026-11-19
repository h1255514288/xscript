# FEATURE-027：Android 兼容性改进交付记录

日期：2026-11-11。状态：实现与本机 / 模拟器验证完成，待真机与用户验收。功能范围见 [方案](FEATURE-027-android-compatibility.md)。

## 本次交付

- 系统录屏随捕获尺寸变化切换缓冲，清理旧帧；Android 14 使用同一虚拟显示调整尺寸，三个授权入口统一请求完整显示画面。初始化或调整失败时清理资源并保留既有截图降级通道。
- 权限引导按专用设置页、适用的通用权限页、应用详情、系统设置有限回退；页面缺失或系统拒绝不会直接崩溃，全部失败会提示手动查找。打开设置仍不等于授权成功，脚本权限返回码含义保持。
- `scripts/check_16kb.py` 输出实际 APK 的系统版本门槛、ABI、SHA-256、ZIP / ELF 对齐及兼容模式状态，可用 `--json` 保存报告；CI 已接入报告上传。
- 悬浮球保持完整，直径继续为 43.2dp，相比原 48dp 缩小 10%；尺寸统一为样式 token，未恢复隐藏半球行为。

入口：主应用首页权限行、工程权限引导、独立打包应用引导、既有脚本权限 API；构建检查用法见 [Android 说明](../../android/README.md)。主应用与共享组件编译通过，本轮未另行构建独立打包 APK。

当前分支为 `feat/webide-node-selector`，包含其他任务的未提交改动；本轮保留这些工作。安装包来自当前共享工作区，含本轮及其他既有功能，未提交、推送、合并或发布。

## 产物与环境

本机产物目录：`build/android-compat-20261111/`，受 Git 忽略，不随源码提交。

| 项目 | 实际值 |
| --- | --- |
| 安装包 | `xscript-debug-0.6.0-compat.apk`，Debug |
| 应用身份 | `com.xscript.app`，versionName `0.6.0`，versionCode `12` |
| APK 大小 | 91,490,411 字节 |
| APK SHA-256 | `459d00bfd0b0622a5e8ba8ee61ce97825d6ad38b26df3e73a951e4c53d2c630a` |
| Manifest / ABI | minSdk 26，targetSdk 34；`arm64-v8a`、`x86_64` |
| 静态对齐检查 | ZIP 通过；206 个原生库中 46 个低于 16KB，兼容模式显式启用 |
| 普通 / 严格模式 | `compat/PASS`，退出码 0 / `compat/FAIL`，退出码 1（预期拒绝兼容模式） |
| 本机构建 | Windows，Android Studio JBR，Android SDK，Python 3.10，Gradle wrapper |
| 补充设备 | 雷电模拟器 `emulator-5556`，型号 `25060RK16C`，Android 14 / API 34，4KB 页，ADB 连接 |
| 画面环境 | 720×1280 竖屏、1280×720 横屏，density 320；系统录屏截图 |

已同签名覆盖安装到现有模拟器，未卸载或清除应用数据。本机 Debug 签名不能假定可覆盖其他电脑或正式签名的同包名安装；不要为测试直接卸载现有数据。

## 验收步骤

命令在仓库根目录执行。APK 检查需 SDK 的 `aapt2` / `aapt` 和 `zipalign` 可用。

| 步骤 | 标准 | 操作 | 预期 | 本轮实际结果 |
| --- | --- | --- | --- | --- |
| 1 | AC-04、05 | `python scripts/check_16kb.py build/android-compat-20261111/xscript-debug-0.6.0-compat.apk --json build/android-compat-20261111/compatibility.json` | 显示实际版本、ABI、摘要和不满足原生 16KB 的库；不宣称全设备可用 | 普通模式通过，状态 `compat`，46 / 206 个库需兼容模式 |
| 2 | AC-04 | 对同一 APK 运行 `--strict` | 有依赖兼容模式的库时退出码为 1 | 按预期拒绝，报告 `compatibility-strict.json` |
| 3 | AC-01 | 进入首页“图色权限”，确认系统录屏授权，再切换横屏和竖屏 | 授权期间截图持续可用，实际画面与当前尺寸一致，无旧尺寸缓存 | API 34 模拟器通过；实际 PNG 720×1280 → 1280×720 → 720×1280，全程 `projection`、`lost=false` |
| 4 | AC-01 | 录屏有效时运行 `python scripts/device_screen_smoke.py http://127.0.0.1:60460`（该端口为本机已有 ADB 转发） | PNG / JPEG、缩放与质量参数按接口返回图像 | 8 组参数通过；其他连接环境使用自己的设备地址 |
| 5 | AC-02 | 重启应用进程后检查图色状态；需要录屏时重新授权 | 旧录屏授权失效可见，有效的无障碍 / Root 通道仍按既有策略使用 | 模拟器力停再启动报告 `capture_lost=true`；恢复被模拟器力停关闭的无障碍后，截图来源为 `accessibility` |
| 6 | AC-03 | 进入无障碍、浮窗等权限入口；返回后检查实际权限状态 | 可用设置页打开，返回后按系统真实权限刷新；入口均不可用时有提示 | 路由成功、页面缺失、安全拒绝、全部失败等 8 项 JVM 测试通过；厂商 ROM 的实际页面与拒绝行为待补验 |

第 5 步用于描述已执行的生命周期验证，不建议在有未保存工程或正在运行脚本时力停应用。系统主动撤销录屏的真实回调、API 26–33 显示监听路径及不同 ROM 的手工权限流程仍需补验。

## 技术验证结果

| 验证项与命令 | 结果 | 证据（本机产物目录内，除另有说明） |
| --- | --- | --- |
| `XSCRIPT_GRADLE_TASK=:app:testDebugUnitTest bash android/build.sh :app:assembleDebug --console=plain --offline` | Debug 构建成功；342 项 JVM 测试，0 失败 / 错误 / 跳过。含 8 项缓冲生命周期、8 项权限路由测试 | `android-full-final.log`；原始测试 XML 在 `android/app/build/test-results/testDebugUnitTest/` |
| `python -m unittest discover -s scripts/tests -p test_apk_compat.py` | 18 项通过；覆盖真实枚举解析、ELF32 / 64、损坏输入、缺工具和退出状态等 | 对应测试源码 `scripts/tests/test_apk_compat.py` |
| `python -m unittest scripts/tests/test_ci_changes.py scripts/tests/test_android_build_retry.py` | 23 项通过 | 本轮本机命令结果 |
| `python scripts/dev.py check repo` | 通过 | `repo.log`；新增未跟踪文件另作显式检查 |
| 新增文档链接 / 文件检查、`git diff --check` | 通过 | `delivery-checks.log`；不通过暂存新文件改变检查范围 |
| CI YAML 本机解析 | 通过；远端 CI 未执行 | `.github/workflows/ci.yml` |
| 普通 / 严格 APK 报告 | 退出码分别为 0 / 1，严格拒绝为预期结果 | `compatibility.json`、`compatibility.log`、`compatibility-strict.json`、`compatibility-strict.log` |
| 模拟器截图与旋转 | 通过，状态尺寸与实际 PNG 一致；已目视核对画面 | `screen-smoke.log`、`rotation-results.json`、`projection-portrait.png`、`projection-landscape.png`、`projection-restored.png` |
| 模拟器重启与截图降级 | 已验证重启后的失效状态；恢复无障碍后截图可用 | `restart-results.json` |

首次全量 JVM 回归发现悬浮球尺寸 / 提示样式的两处规范问题，已通过统一尺寸 token 和 `UiKit.toast` 修复；失败日志保留为 `android-full.log`，最终结果以 `android-full-final.log` 为准。

## 已知限制与恢复

- 这份 APK 不支持 API 26 以下或仅有 32 位运行环境的 Android 设备。静态检查不代表所有 Android 8.0 以上手机可用。
- 46 个内嵌原生库仍需系统 16KB 兼容模式，未升级或重编 Chaquopy / NumPy / OpenCV 等依赖。未验证 ARM64 真机、实际 16KB 系统及相应原生模块运行。
- 无实体手机；API 26–33 实际显示变化监听、较新系统、折叠屏、厂商权限页拒绝、后台保活与耗电均未实测。本轮未构建 Release 或独立打包 APK，未运行远端 CI。
- 尝试用模拟器 `PROJECT_MEDIA` app-op 模拟系统撤销，但原值就是 `ignore`，未触发实际撤销；不计作系统撤销验证通过。重启测试是力停 / 重启，不替代真实系统撤销测试。
- 已恢复模拟器原来的自动旋转设置 `0`、方向 `0`、`PROJECT_MEDIA=ignore`，收起通知栏并回到桌面。雷电力停曾同时关闭无障碍，已恢复本来启用的 XScript 无障碍服务。未创建或执行工程脚本，原有 demo 工程保留。
- 当前模拟器无活动系统录屏，`capture_lost=true`，无障碍截图可用；首页图色行可显示“已失效，点此重新授权”。这是重启测试后的真实状态，需要系统录屏时点该行重新授权。
- 本轮没有修改应用身份、签名、设备 HTTP 契约或脚本公开返回码。失败时可重新进入系统权限页检查授权；录屏失效可重新授权。需要撤回代码时仅撤回本轮局部补丁，保留共享工作区其他未提交内容。

后续顺序：先根据报告评估原生库的 16KB 升级 / 重编方案，再扩展系统版本模拟器覆盖，最后补真机 ROM、ARM64、16KB、后台与折叠屏验证。业务验收结果仍为待验收，未将自动测试或模拟器通过记为用户验收。
