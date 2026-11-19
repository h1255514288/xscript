# FEATURE-023 交付：打包热更新与 OSS

日期：2026-11-11。状态：本机开发与验证完成，待业务验收；未部署。需求和边界见[功能说明](FEATURE-023-hot-update-oss.md)，完整配置及故障处理见[使用指南](../HOT_UPDATE_OSS.md)。

## 用户入口与行为

1. 管理后台 → 系统设置 → 备份与存储 → 热更新 OSS：填写配置，保存后点击“测试已保存配置”；查看写入、实际下载内容校验与临时对象清理结果。环境字段会标明覆盖来源，未保存输入不会当作已经测试。
2. 管理后台 → APK 打包：选择小程序版本，填写应用身份，在功能与签名启用热更新；确认页核对频道、内置代码版本、工程名、独立 APK 版本码及本地 / OSS / CDN 分发策略。OSS 凭据仅留在后台。
3. 小程序发布新版本：上传并发布、显式发布和 AI 保存发布均触发预上传；预上传失败仍保持发布和本地分发。没有调用收费 AI 服务验证本期代码。
4. 包含本次修改的新版 APK：首选 OSS / CDN 失败或内容校验不符时，从原后台本地地址重试一次；仍失败则保留原工程和已装代码版本。脚本运行时不切换工程，成功后下次运行生效。

## 实际验证

基础 HEAD 为 `eb0e18c57441ee5339c5d821db1cf5db080d6d31`，分支 `feat/webide-node-selector`。本轮交付为工作区源码，未提交、合并或部署；没有生成新的发布版本或 APK。日志、截图与来源 SHA 清单位于忽略目录 `build/hot-update-oss-20261111/`。

| 检查 | 实际结果与范围 | 证据 |
| --- | --- | --- |
| `python scripts/dev.py check python` | 后台 239 通过、5 跳过；MCP 46 全过；mock 的状态、树、上传、运行、日志、PNG、停止全链路通过 | `python-check.log`、`python-results.json` |
| 实际 OSS SDK | `oss2==2.19.1` 对本机 HTTP 模拟存储的 PUT / HEAD / 签名 GET / DELETE 和不可变对象复用 2 项通过，已包含在后台总数；无真实云请求 | `oss-sdk-tests.log`、`backend/tests/test_oss_sdk.py` |
| `python scripts/dev.py check console` | 16 个测试文件、106 项全过；TypeScript 检查及生产构建通过。包含打包表单 20 项、OSS 设置 11 项 | `console-check.log` |
| Android 目标 JVM | 实际生产 Kotlin / Java 与测试编译通过；`UpdateDownloadTest` 9 项、`UpdateManifestTest` 3 项全过 | `android-update-tests.log`、`hot-update-verification.json`、两份 JUnit XML |
| 真实 Edge | 103 / 103 断言通过，15 项尺寸 / 状态测量、30 张截图、零脚本 / console 错误；合成 API 下验证明暗主题、1440 / 1280 / 768 / 390 宽度及保存 / 测试 / 打包交互 | `ui-verification-results.json`、`ui-evidence-manifest.json` |
| `python scripts/dev.py check repo` | 入口回归 10 项、文件与文档规则、六类生成物检查通过；新增文档另做未跟踪文件补检 | `repo-check.log`、`docs-check.log` |

以上后台、MCP、控制台与 Android 合计 **403 项通过、5 项跳过、0 失败**，不重复计入目标测试；浏览器断言、仓库入口回归和 mock 链路单列。5 项跳过为 Windows 不适用的 POSIX worker 进程检查 3 项，以及未配置独立 PostgreSQL 的检查 2 项。现有 SQLite ResourceWarning、asyncio 慢任务提示、前端 `advancedChunks` 弃用和 Gradle / Kotlin 环境提示保留在日志中。

后台使用 `.venv` Python 3.13.13；仅在本地安装项目已声明的 OSS SDK，未更改依赖声明或锁文件。Android 使用 Gradle 9.3.1、Android Studio JBR、compileSdk 37，离线排除 `installDebugPythonRequirements` / `generateDebugPythonRequirementsAssets` 并复用已有 Python 生成资源；该结果不等于完整 APK 构建、签名或安装通过。浏览器仅允许本地合成设置 / 探测写入，未触达真实后台或设备，自启服务已清理。独立核对确认 Android 与 UI 证据 SHA 对应当前源码。

## 验收步骤与预期

1. 在隔离后台按[配置指南](../HOT_UPDATE_OSS.md)保存测试 Bucket，测试后应分别显示写入、下载内容校验和清理；修改未保存时不能测试，刷新保留修改。覆盖环境字段应只读，Secret 保存成功后清空且不回显。
2. 打包时开启热更新，确认频道、内置代码版本、APK 版本码与分发策略；工程名不匹配应在创建前拦截。历史版本应提示跟随当前发布版，不能将策略摘要当作连通性证明。
3. 安装包含本次客户端修改的测试 APK，发布 v2，空闲时应完成验签和校验，下一次运行使用 v2；在脚本运行中不替换工程。
4. 在测试环境阻断 OSS / CDN 或返回错误内容，应回退原后台一次并重新校验；两路都失败保留旧工程。重新发布 v1 应按当前发布版完成回滚。

## 限制与下一步

本轮没有提供或使用真实 OSS 凭据，没有访问生产、测试真实 Bucket / CDN 或修改服务器配置。APK 文件的下载与分发继续走已有后台链路；本期 OSS 对接范围是热更新 ZIP。不能把 SDK 本地模拟、浏览器或 JVM 通过写为云存储 / 真机通过。

旧 App 无须改变接口即可继续从 `url` 更新；新增的客户端故障回退需要重建并安装新版 APK。下一步按顺序在隔离后台验证测试 Bucket 的 RAM 读写删、CDN 回源和签名时效；使用现有包名与签名构建测试 APK，在设备完成两版代码发布、故障回退和回滚；再依据验收结果准备生产升级与回退方案。保留当前签名、包名与数据，不通过卸载清理处理失败。
