# android：XScript 手机端

Android 应用，以及它内嵌的 Python 运行时。

| 路径 | 作用 |
| --- | --- |
| `app/` | Kotlin 应用：HTTP 服务（`:9860`）、云控 WebSocket 客户端、卡密校验、无障碍 / root 引擎、截屏、OCR、悬浮窗、Web 工具（`src/main/assets/tools/`） |
| `python-runtime/xscript/` | 设备端 `xscript` 包（Chaquopy 源码目录） |
| `python-runtime/ascript/` | AScript 兼容包 |
| `python-runtime/tests/` | 运行时的 PC 端测试（模拟 bridge，无需手机） |
| `build.sh` | 查找 JDK 17+、Android SDK 和 Python 3.10，然后运行 Gradle |

## 构建

```bash
./android/build.sh                          # 调试版 APK -> android/app/build/outputs/apk/debug/
./android/build.sh :app:testDebugUnitTest   # JVM 单元测试
./android/build.sh :app:lintDebug           # API / 资源 / 权限等静态检查
```

`backend/xscript_pack.py` 同样通过 `build.sh` 构建，并传入 `-Pxscript.pack=<pack.properties>`（见 [docs/PACKAGING.md](../docs/PACKAGING.md)）。

### APK 静态兼容检查

构建后运行（需要 Android SDK 的 `aapt2` / `aapt` 和 `zipalign`）：

```bash
python scripts/check_16kb.py android/app/build/outputs/apk/debug/app-debug.apk --json build/compatibility.json
python scripts/check_16kb.py android/app/build/outputs/apk/debug/app-debug.apk --strict
```

报告从实际 APK 读取最低 / 目标系统版本、原生库 ABI、SHA-256、ZIP 与 ELF 对齐及 `pageSizeCompat` 实际值，包含 Chaquopy 内嵌归档里的原生库。`native` 表示已检查库的原生 16KB 对齐，`compat` 表示部分内嵌库依赖兼容模式，`unsupported` 表示检查不满足，`incomplete` 表示缺工具、文件损坏或证据无法解析。普通模式允许 `native` / `compat`（退出码 0）；严格模式拒绝 `compat`（退出码 1）；检查不完整退出码 2。CI 保存各构建的 JSON 报告。

这些结论仅是静态构建证据，兼容模式仍取决于系统和设备；不能代替实际安装、NumPy / OpenCV / OCR 调用或各 ROM 后台运行验证。当前默认仅包含 ARM64 与 x86_64，不支持仅有 32 位运行环境的设备。兼容性改进范围见 [FEATURE-027](../docs/features/FEATURE-027-android-compatibility.md)。

CI 的 Debug 作业同时执行 Android Lint，并保存 Lint 与 APK 兼容报告。文件权限在 API 26–29 申请实际的读取与写入运行时权限，API 30+ 使用所有文件访问设置；拒绝时首页与工程引导保持未授权状态。安装器或浏览器不可用时，打包应用的更新弹窗会给出错误提示并允许重试。第二轮改进及验证边界见 [后续记录](../docs/features/FEATURE-027-followup.md)。

### 16 KB 模拟器运行验收

Nightly 在 API 34 x86_64 的常规用例中也运行同一探针并保存 `android-emulator-4kb` 报告，另用 Google API 36 的 `google_apis_ps16k` x86_64 镜像检查 NumPy、OpenCV、Pillow/FreeType 和内置 ML Kit OCR。先用 `adb shell getconf PAGE_SIZE` 要求内核页大小为 `16384`，再安装 APK 并运行样例；Python 页大小不一致也判为失败。产物 `android-emulator-16kb` 保存两处页大小、带 APK 摘要和大小的静态检查、Activity 启动报告及脚本执行结果。脚本报告分别记录原生导入耗时、脚本内用时和含 HTTP / 日志轮询的宿主侧用时，不将后者当成纯 Python 启动耗时。**兼容模式下运行通过不等于原生 16 KB 对齐通过。**

本地复验（仅使用空白或可丢弃的 API 36 16 KB AVD；脚本会安装或覆盖其 Debug App）：

```bash
sdkmanager 'system-images;android-36;google_apis_ps16k;x86_64'
# 在 Android Studio Device Manager 用该镜像创建并启动临时 AVD；通过 adb devices 确认序列号。
ANDROID_SERIAL=emulator-5554 APK=android/app/build/outputs/apk/debug/app-debug.apk bash scripts/ci_emulator_16kb.sh
```

`EXPECTED_PAGE_SIZE=4096` 可在可丢弃的 4 KB 模拟器运行同一探针；用 `-Pxscript.appIdSuffix=.perf` 构建隔离 APK 时，同时设置 `PKG=com.xscript.app.perf` 和独立的 `REPORT_DIR`，不要覆盖用户正在使用的 App。若 9860 已被占用，设置 `DEVICE_PORT` 为测试 App 页面实际显示的端口；探针验证端口对应应用 ID，不向其他 App 写测试工程。两种环境应分别留报告。

已有开发连接时也可独立运行 `python scripts/device_native_e2e.py http://127.0.0.1:19860 --json build/native-runtime.json`。它不清空历史日志、不覆盖已有工程，且拒绝在已有脚本运行时启动。OCR 识别的是测试生成的固定文字图片，无需截屏授权。这个用例不覆盖 ARM64 真机、厂商后台策略或真实屏幕 OCR。

### 原生 16 KB wheel 候选验收

默认构建仍使用锁定的 CPython 3.10 和 Chaquopy 依赖，不接入未经验证的自制 wheel。替换前，在隔离 Linux / Android NDK 构建中记录源码提交、工具链、补丁和两个 ABI 的产物哈希。优先处理 NumPy、OpenCV 和 FreeType，以及它们实际链接的原生依赖，不修改 ELF 字段来绕过检查。

```bash
# 先保存当前双 ABI 安装包的基线；保留兼容模式的 APK 在此步可正常生成报告。
python scripts/check_16kb.py path/to/baseline-universal.apk --json build/native-apk-baseline.json
python scripts/audit_android_wheels.py path/to/android-wheels/*.whl \
  --baseline-apk-report build/native-apk-baseline.json --json build/native-wheel-audit.json
# 用候选 wheel 重新构建后，对实际产物执行严格检查。
python scripts/check_16kb.py path/to/rebuilt-universal.apk --strict --json build/native-apk-audit.json
```

在 PowerShell 中可用 `$wheels = (Get-ChildItem path/to/android-wheels -Filter '*.whl' -File).FullName` 收集路径，然后将 `@wheels` 作为脚本的 wheel 参数。

审计只接收 Android 单 ABI 原生 wheel。单独运行时只检查传入的文件；加 `--baseline-apk-report` 后，还会按 **ABI 和归档内完整路径** 核对基线 APK 每个未对齐 ELF 是否有唯一、已对齐的候选。JSON 的 `baseline_coverage` 记录基线 APK 的 SHA-256，以及缺失、多份候选、仍未对齐或不归 wheel 管理的库。替换实现若有意移除或移动某个库，不能靠名称猜测通过，须检查重新构建的 APK 和运行证据。

退出 `0` 表示所检查的 wheel 已对齐，且提供基线时覆盖所有缺口；`1` 表示库仍未对齐或覆盖不完整；`2` 表示架构不符、文件损坏或证据不可用（含单 ABI 基线）。这个结果不验证 wheel 依赖解析、链接或补丁兼容性。最终安装包须通过严格检查，并在 4 KB 与 16 KB 运行；x86_64 结果不能替代 ARM64。ARM64 新装、同签名更高版本覆盖和退后台后的脚本运行单独留证。未达标前不移除 `pageSizeCompat`。

### 正式版签名

主应用从 Git 忽略目录中的 `keys/release.properties` 读取签名配置，也可通过
`-Pxscript.signingFile=/absolute/path/release.properties` 指定文件：

```properties
storeFile=xscript-release.p12
storePassword=<密钥库密码>
keyAlias=xscript-release
keyPassword=<私钥密码>
```

`storeFile` 相对于配置文件所在目录解析。构建正式版：

```bash
XSCRIPT_GRADLE_TASK=:app:assembleRelease ./android/build.sh
```

未提供签名配置时，Release 构建输出未签名 APK，不能直接安装或发布。
请安全备份密钥库和密码，后续版本必须使用同一签名才能覆盖升级；不要将它们提交到 Git 或上传到 Release。
正式签名与 Debug 签名不同，从 Debug 版切换需要先卸载，卸载会清除应用数据，请先导出项目。
Debug 包用的是每台电脑各自的 `~/.android/debug.keystore`，换一台电脑打的 Debug 包同样不能覆盖安装（`INSTALL_FAILED_UPDATE_INCOMPATIBLE`）。全新安装后要先在 App 里授予通知权限，HTTP 服务才会启动。

## 运行时测试

```bash
PYTHONPATH=android/python-runtime:android/python-runtime/tests \
  .venv-rt/bin/python -m unittest discover -s android/python-runtime/tests
```

修改 `python-runtime/` 后，请用 `python3 scripts/gen_stubs.py` 重新生成 IDE 存根。

设备 HTTP 接口约定是 `protocol/openapi.yaml`。IDE 工具和云控中转都依赖它，所以要与 `app/src/main/java/com/xscript/app/http/ApiRouter.kt` 保持同步。
