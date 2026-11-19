# 悬浮球尺寸调整：交付与验收

2026-11-11。状态：本地代码与模拟器验证完成，待用户验收；未提交、合并或发布。

按用户最终要求，悬浮球保持完整圆形，直径缩小 10%，由 48dp 调整为 43.2dp。半球裁切、位移和相关专项代码已撤回。只有球的固定宽高变化，沿用 3 秒收起、左右吸边、拖动、位置记忆、点击展开与原有透明度；展开面板按钮继续至少 48dp。

## 产物与环境

- 入口：Android 悬浮窗。运行脚本后切到后台，或在首页选择“后台一直显示”。
- 调试安装包：`build/float-size-20261111/xscript-debug-0.6.0-ball90.apk`，已同签名覆盖安装到本地模拟器。
- 版本：`com.xscript.app` / `0.6.0` / versionCode `12`；基础 HEAD `eb0e18c`，包含工作区原有未提交功能。
- APK SHA-256：`9310221547dfe5230fa729e7b7ad4b915600e3d0a762505bdc7a48cdf361c516`。
- 环境：雷电模拟器 `emulator-5556`，Android 14 / API 34，720×1280 竖屏，density 320；悬浮窗权限已授予。
- 本次未卸载或清除应用数据。最终专项未创建工程或运行脚本，结束时设备仍空闲，停靠恢复到本轮起始的右侧。

## 验收步骤

1. 打开 XScript，允许悬浮窗，并选择“后台一直显示”，回到桌面。
2. 等待约 3 秒，应看到完整圆球；直径比旧版缩小 10%，在此模拟器上为 86×86px（旧版 96×96px，像素取整）。
3. 拖到左侧、再拖回右侧：均应完整显示并吸附在安全区边缘。
4. 点击球：应展开完整面板，运行 / 停止、日志、打开、隐藏按钮保持原大小；不操作约 3 秒后恢复完整小球。

## 实际验证

| 检查 | 结果 | 本机证据 |
| --- | --- | --- |
| `android/build.sh --tests com.xscript.app.ui.FloatLogicTest :app:assembleDebug --console=plain --offline`（入口任务设为 `:app:testDebugUnitTest`） | 32 项 JVM 用例通过，Debug APK 构建成功 | `build/float-size-20261111/android-build.log` |
| `python -m unittest discover -s scripts/tests -p test_device_scripts.py` | 8 项通过；保留既有 `device_ui_try_e2e.py` 文件关闭警告 | 本次终端结果 |
| 当前 APK 的实际模拟器专项 | 20 项通过：完整球尺寸、左右安全区与贴边、拖动换边、点按展开、四个按钮仍至少 48dp | `build/float-size-20261111/device.log`、`device-results.json` |
| 左右圆球截图人工核对 | 完整圆形，未裁掉半球 | `build/float-size-20261111/ball_left.png`、`ball_right.png` |
| `python scripts/dev.py check repo` | 通过；新增交付文档另行人工核对（该入口仅扫描已跟踪文档） | `build/float-size-20261111/repo.log` |

真机、横屏、系统大字体尚未专项复验。JVM 位置与状态机回归不能代替这些设备场景，用户业务验收尚待完成。恢复原尺寸只需将球尺寸系数改回 1 并重新构建，无数据迁移。
