# FEATURE-023 续做：更新调度与 OSS 配置校验

日期：2026-11-11。状态：本机开发与验证完成，待业务验收；未部署。接续[首轮交付](FEATURE-023-delivery.md)，本轮聚焦热更新检查节律和存储地址正确性，不改变频道、应用身份、签名或数据库结构。

## 问题与修改

原定时器每 30 分钟唤起异步检查，并按网络完成时间判断间隔：下一轮通常尚未满 30 分钟而被跳过，实际检查可能接近 60 分钟。脚本运行导致的跳过也会写入成功时间并清除旧错误。本轮区分延后、成功与失败，使用短周期唤起和明确截止时间，延后不冒充检查成功；在途检查保持互斥。

原 OSS 配置只检查字段非空，部分非法端口、带查询参数的环境 CDN 地址会被标为就绪；中文 CDN 路径生成的地址也不能被后台探测正确下载。本轮在保存与运行配置中共用严格校验，前端提交前先拦截错误；无效环境配置显示字段标签并使用本地分发。合法 CDN 子路径、中文域名 / 路径与已编码路径按规则生成下载地址。

## 用户入口与验收

| 入口 / 场景 | 预期行为 |
| --- | --- |
| 系统设置 → 备份与存储 → 热更新 OSS | 非法端口、带账号 / 查询 / 片段的 URL、非根 Endpoint、无效路径不发送保存请求；直接 API 保存同样拒绝 |
| 环境配置错误 | `oss.configured=false`、`oss.invalid` 列出无效字段，缺项由 `missing` 另列；测试禁用、打包策略为本地，不回显无效 URL 原文 |
| 合法对象存储与 CDN | HTTP(S)、IPv6、有效端口、IDNA 域名可用；CDN 支持子路径与中文路径，已有百分号编码不重复编码 |
| 包含本次修改的 App | 正常检查保持约 30 分钟节律；启动 / 运行中延后不写成功时间或清除错误，空闲后短期重查；失败后可较快重试，强制检查不重复并发 |

旧保存配置中的非法 URL 仅在读取时遮蔽，不自动改写数据库；管理员需重新填写合法值。环境覆盖仍优先，错误环境值不会悄悄改用数据库值。新版调度逻辑需要重建并安装测试 APK，单独部署后台不会更新已有 App。

域名规范化使用 UTS #46、非过渡模式，避免将 `faß.de` 改成另一个 `fass.de` 域名。后台直接声明 `idna>=3.10,<4`，本机复用原有 3.20，没有升级依赖；部署环境需按现有安装方式安装更新后的声明。CDN 路径编码长度超过 255 字符时拒绝保存。

## 实际验证

证据独立保存于忽略目录 `build/hot-update-followup-20261111/`，不覆盖首轮测试结论。基础 HEAD 为 `eb0e18c57441ee5339c5d821db1cf5db080d6d31`，保留 `feat/webide-node-selector` 工作区已有改动；本轮未提交、推送、合并或生成发布版本。

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| `python scripts/dev.py check python` | 后台 253 总、248 通过、5 跳过、0 失败；MCP 46 全过；mock 的状态、树、上传、运行、日志、PNG 与停止全链路通过 | `python-check.log`、`python-results.json` |
| OSS 目标 | 27 项全过，已包含在后台总数；先复现 8 项失败，再修复；实际 `oss2` + 本机 HTTP 存储 / CDN 验证中文和 `%20` 路径真实读回、不重复编码；包含 `faß` 与末尾 sigma 域名 | `oss-validation-before.log`、`oss-target-tests.log` |
| `python scripts/dev.py check console` | 17 个文件、124 项全过，TypeScript 检查及生产构建通过；包括表单和原始 URL 校验 | `console-check.log` |
| Android JVM | 调度 9 项、下载 9 项、签名清单 3 项，共 21 项全过；实际生产 Kotlin / Java 编译通过；调度修复前复现 3 项失败 | `android-update-tests.log`、`android-update-schedule-summary.json`、JUnit XML |
| 真实 Edge | 49 / 49 断言、8 项布局测量通过、15 张截图、零脚本 / console 异常；合成 API 使用实际 Python 配置处理与 URL 规范化输出，覆盖明暗、390 / 1440 宽度、非法 URL 无请求、合法保存、编码长度与无效环境提示 | `ui-url-review-results.json`、`ui-url-review-manifest.json` |
| 仓库检查 | 10 个入口回归、文件规则、文档与六类生成物通过；另对未跟踪文档 / 新文件补检并核对来源 SHA | `repo-check.log`、`docs-check.log`、`source-manifest.json` |

后台、MCP、控制台和 Android 合计 **439 通过、5 跳过、0 失败**；目标测试不重复计数，浏览器断言、仓库入口与 mock 单列。5 项跳过为 Windows 不适用的 POSIX worker 检查 3 项及未配置独立 PostgreSQL 的检查 2 项。第一轮完整入口曾在 MCP 的 schedule 用例遇到 Windows loopback `WinError10053`：同用例诊断和最终完整入口均通过，MCP 源码 / 断言未改，失败日志保留于 `python-check-before-idna.log` 和 `mcp-failure-diagnostic.log`。

后台使用 Python 3.13.13、OSS SDK 2.19.1、idna 3.20。Android 使用上轮 Gradle 9.3.1 / Android Studio JBR / compileSdk 37 环境，离线排除两项 Chaquopy 依赖安装 / 资产任务并复用已有 Python 资源；这不是完整 APK 构建验证。现有 SQLite / asyncio、前端 `advancedChunks` 弃用及 Gradle / Kotlin 环境提示保留在日志。浏览器只允许本地合成 API 写入；真实云、设备和生产均未访问。

## 后续与未验证范围

真实 Bucket 权限、CDN 回源与真机更新仍按[配置指南](../HOT_UPDATE_OSS.md)和[更新验收](../UPDATE_BUILD_ACCEPTANCE.md)验证。本轮不部署生产，不使用真实 OSS 凭据，不构建、签名或安装 APK。

后续优先处理已复现的服务端缓存损坏恢复与 OSS 请求中的重复远程 HEAD；本轮没有改变这两条路径。启动与更新提交目录仍需要跨运行路径的共同闸门，当前空闲检测不能代替原子互斥；应另做暂存、提交与启动顺序的并发验证。
