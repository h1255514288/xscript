# 自动化平台机制调研与 XScript 演进候选

证据截至：**2026-11-10**。范围：手机事件自动化、移动脚本、UI 自动化测试、桌面 RPA 与 API 工作流。本文用于选择小型可验收增量，不作为产品性能、价格或采购结论。

本稿复用本轮和前轮已经读取的官方产品页、文档正文及项目维护仓库；没有安装竞品、执行第三方代码或对竞品进行设备实测。资料按证据深度区分为具体 API/操作文档、项目 README、官网能力声明和待核实项。官网列出一项能力不等于已经核实其运行条件、跨平台一致性或效果。本文不比较营销识别率，不把混淆、字节码保护或网页宣传写成不可逆加密保证，不复述可能变化的价格。

## 1. 先核对 XScript 已有基础

以下主要依据当前仓库 Android 运行时、设备 Web 工具、桌面流程与后台代码。不能据此推断 Android、iOS 和 Windows 的能力完全相同；AScript 同名接口也不表示与其官方实现完全兼容。

| 方向 | 已有基础与边界 | 研究时需要区分的增量 |
| --- | --- | --- |
| 脚本与流程 | Python、部分 AScript 兼容；可视流程、DSL/Python 编译、子流程、重试、等待、异常分支、trace 与源码映射 | 业务用例集、参数集、失败分类和结果关联，不重建 JS/Lua 运行时或基础流程引擎 |
| 节点 | 控件树、组合属性、正则/XPath、节点工作台、选择器代码、只读测试与发送到画布 | 可携带节点快照、回放、选择器稳定性证据和跨入口体验 |
| 图色 | 冻结/上传快照、跨快照模板、裁剪到 `res/img`、取色点与偏色、选区、多点找色/比色、逐点诊断、模板、透明 mask、多尺度/特征匹配、OCR/YOLO 与代码生成；JSON `.gp`、目录/ZIP 的 `data.gp`、资源路径和工程注册 `GPTask` 已支持可复用流水线 | 统一资产索引与引用检查、跨截图采样校准、预期结果断言和冻结截图批量回归；不把参数化图色封装写成完全缺失 |
| 字库 | `MatrixFont.add/save`、`Ocr.matrix`/`matrix_detail`、图片字库与 GP 任务 | 本轮查看的工具中未找到完整可视点阵制作入口；适合复用现有运行时补制作与验证流程 |
| 编辑与调试 | Web IDE、桌面编辑、补全、运行日志、断点、调用栈、变量与失败简单节点重试 | 备份恢复、不同入口一致性和诊断资料组织，不把断点调试列为从零建设项 |
| 分发与后台 | 独立 Android APK、名称/图标/签名、卡密、云控、脚本更新/回滚、构建任务与 MCP | 构建/运行能力清单、依赖预检、阶段进度和失败恢复说明 |
| 运行条件 | 无障碍/Root/截图等权限和运行模式有明确边界；HID 硬件通道未实现；ONNX 不等于 NCNN 原文件兼容；没有 AScript 官方插件服务器 | 按设备和入口显示实际能力，禁止用兼容名称隐去限制 |

仓库依据：[API 与兼容边界](../API.md)、[图色与工具说明](../API.md#开发者工具脚本-ide--图色--标注--投屏)、[节点交付](../features/FEATURE-001-delivery.md)、[图色插件](../../android/app/src/main/assets/tools/plug-colors.js)、[图像插件](../../android/app/src/main/assets/tools/plug-image.js)、[点阵运行时](../../android/python-runtime/ascript/android/screen/matrix.py)、[调试面板](../../desktop/frontend/src/components/DebugPanel.tsx)、[流程记录](../../desktop/frontend/src/flow/runs.ts)、[失败节点重试](../../desktop/frontend/src/flow/step.ts)、[打包入口](../../backend/xscript_pack.py)。

**本轮实现的状态：** 本工作区已有未提交的流程追踪报告实现与导出入口，参见 [前端报告](../../desktop/frontend/src/flow/report.ts) 和 [桌面导出服务](../../desktop/app/xscript_desktop/services/flow_reports.py)。当前产物是 ZIP，组织观察到的最多 200 行 trace、200 条用户日志、可选构建快照及导出时设备证据；不是单 HTML 浏览器查看器，设备日志也是有上限的全局观察，不是完整 `run_id` 隔离归档。粘贴追踪、本地预演另标来源，不附旧设备材料。构建快照对应该设备上编辑器最后一次成功启动，导出不重编当前画布；导出时截图不等于失败瞬间截图。实际测试与未验证范围见 [交付记录](../features/FEATURE-014-delivery.md)，不据此宣称合并、用户验收或发布完成，也不再把“报告导出”写成完全缺失。

## 2. 手机事件与日常自动化

| 平台 | 已核实的机制 | 对 XScript 的借鉴与限制 | 官方来源与证据范围 |
| --- | --- | --- | --- |
| Tasker | 以 Profile 的上下文连接 Task；状态上下文有进入和退出任务，提供 Run Log 排查触发与执行 | 值得借鉴“为什么触发、为什么未触发、进入/退出发生顺序”。XScript 已有事件、定时与运行日志，增量是统一触发解释和状态生命周期；Android 后台限制需在目标设备验证 | [官方用户指南](https://tasker.joaoapps.com/userguide/en/activity_main.html)，已读取指南；未实测系统事件与后台保活 |
| MacroDroid | 触发器、动作、约束组织宏；Action Blocks 复用步骤，模板帮助上手 | 可参考业务模板与运行前条件说明。复用现有子流程、参数与 UI，不另建宏解释器；各触发器权限和系统版本边界未逐项验证 | [官网](https://macrodroid.com/)、[官方 Wiki](https://wiki.macrodroid.com/wiki/)，已读取产品与文档入口，具体设备行为未实测 |
| Automate | 流程以 flow/fiber 组织；部分块区分立即检查与等待状态变化；Failure catch 提供失败块信息，并可组织有限重试 | 可借鉴“取当前值”和“等事件”在画布上的语义区分、失败归属与取消行为。XScript 已有等待/重试，重点是避免隐式无限等待和误解执行生命周期 | [Flow](https://llamalab.com/automate/doc/flow.html)、[Failure catch](https://llamalab.com/automate/doc/block/failure_catch.html)，已读取具体文档；未验证 Android 后台调度 |

这类平台更接近个人设备的事件编排。不能把“支持某触发器”直接推导成“所有 ROM 上都能持续可靠触发”；验收应包含权限拒绝、重启、后台限制和未触发原因。

## 3. 移动脚本平台

### 3.1 触动精灵：开发工具、图色字库与分发边界

触动采用 Lua，围绕设备运行时、IDE、图色/字库工具、开发者平台和独立打包形成开发流程。以下以具体文档为依据；IDE 与小精灵主手册本次读取的更新日期均为 2026-10-30。产品线、平台和引擎版本条件不可省略。

| 机制 | 具体证据与限制 | XScript 已有基础与可借鉴项 |
| --- | --- | --- |
| IDE 与工程 | 脚本编辑、补全、检查、工程分类、远程发送/运行、日志和跨文件断点。取消关联的文件仍在工程，但发送和打包时排除。客户端授权与 Access Key 分开，连接条件因产品而异 | 编辑、调试和工程基础已有。可增加发送/打包前的文件清单与排除原因；不照搬其账号和网络限制 |
| 集成抓色 | 当前 IDE 内置抓色器，支持选区、方向、原始尺寸裁剪、生成代码和测试；“重新取色”可沿用同一坐标采样另一张截图。旧独立抓色器已被官网公告停止维护 | 冻结截图、颜色槽、偏色、选区、测试与代码生成已有。优先补同坐标跨图采样、差异预览和偏色校准 |
| 多点找色 | 基准颜色与参考点相对偏移；`degree` 是颜色精度，`main/list` 是偏色，`max_miss` 是允许不匹配参考点数。多结果 API 还有数量上限和邻近点过滤；部分参数有平台/版本限制。文档提示精度过低会明显影响性能 | 现有比色已区分颜色精度与数量相似度，并有逐点详情。先解释阈值、命中数和耗时；`max_miss` 与比例不能忽略分母、基准点和取整规则直接互换 |
| 字库制作 | 抓图、取色、计算偏色、二值化预览、切分点阵、标注文字、保存和生成代码。工具要求正确原图比例与显示缩放，并列出文字高度限制。识别偏色需与制作时一致，同一字库应只加载一次 | 已有 `MatrixFont` 与字库识别。可补可视制作器和样例验证；使用现有 `xscript-matrix` JSON，不宣称兼容触动字库格式 |
| 控件节点 | `widget.find` 组合 ID、文字、类型、描述、路径等，支持匹配方式和结果序号。该文档为 Android 能力，需无障碍；IDE 手册另列横屏限制。API 警告多个对象会覆盖控件句柄保存位置 | 节点工作台和选择器已存在。参考能力提示、匹配数量和查询依据；不引入其句柄限制，不把 Android 节点能力写成 iOS 通用 |
| 企业电脑插件 | `plugin.json` 声明窗体、界面、主入口与 API；主入口用于电脑端初始化。设备脚本经企业库调用，返回成功标志与结果，可设置等待超时 | 参考插件依赖和错误边界；这与设备端 TSL 插件是两种宿主机制，不应合并成一个“全平台插件”结论 |
| 设备插件 | TSL 加载文档返回加载状态、授权状态、到期时间，并要求先确认授权和加载成功 | XScript 已有部分兼容插件、Python 包和 Java 加载。可先展示能力/依赖状态，无需先建设完整插件市场 |
| 远程运行与授权 | `runLua` 有验证和客户端授权要求，部分产品试用状态不可调用。`checkScriptAuth` 返回脚本类型、授权状态和 ID；`getRunningAccess` 是有调用频率限制的相同设备号运行检查 | 运行接口、运行保护与卡密已有。可细分不能运行的原因；授权轮询不等于本地运行互斥锁，不直接移植商业规则 |
| 独立打包 | 小精灵打包为独立 APK/DEB，运行时与脚本一起分发；名称、图标等可定制。手册要求 `main.lua`、ZIP、大小上限，区分内置库、需打包库与网络插件选项。应用版本和引擎版本不同；iOS 涉及指定越狱产品形态 | Android 独立打包、授权和更新已有。增量是资源/依赖预检、运行时与应用版本清单、构建失败解释；不能把其 iOS 形态当作普通 iOS 分发方案 |

官方来源：

- [开发手册前言](https://helpdoc.touchsprite.com/dev_docs/598.html)、[IDE 使用手册](https://www.touchsprite.com/docs/4967)、[旧抓色器停止维护公告](https://www.touchsprite.com/12752.html)。旧版 [抓色器手册](https://www.touchsprite.com/docs/4955) 仅作历史交互参考。
- [区域多点找色](https://helpdoc.touchsprite.com/dev_docs/17/18.html)、[多结果找色](https://helpdoc.touchsprite.com/dev_docs/17/20.html)。
- [字库制作工具](https://www.touchsprite.com/docs/4961)、[加载点阵字库](https://helpdoc.touchsprite.com/dev_docs/21/3.html)、[字库识别参数](https://helpdoc.touchsprite.com/dev_docs/21/7.html)。
- [控件属性组合查询](https://helpdoc.touchsprite.com/dev_docs/29/4.html)。
- [电脑端插件配置](https://helpdoc.touchsprite.com/dev_docs/2181/359/363.html)、[插件初始化](https://helpdoc.touchsprite.com/dev_docs/2181/359/369.html)、[脚本调用插件 API](https://helpdoc.touchsprite.com/dev_docs/2181/359/368.html)、[设备 TSL 插件状态](https://helpdoc.touchsprite.com/dev_docs/2183/2135/2139/2140.html)。
- [远程运行接口](https://helpdoc.touchsprite.com/dev_docs/2183/437/441/457.html)、[脚本授权状态](https://helpdoc.touchsprite.com/dev_docs/23/4.html)、[运行权限检查](https://helpdoc.touchsprite.com/dev_docs/23/6.html)。
- [小精灵开发者平台手册](https://www.touchsprite.com/docs/4971)、[应用版本与引擎版本的区别](https://www.touchsprite.com/docs/1217)。

### 3.2 懒人精灵：工具与运行时组合，证据按深度使用

本稿使用 `lrappsoft.com` 的官网、文档及官网数据，不使用无关的 `lrapp.net` Lightroom 网站。官网动态内容由数据脚本渲染，文档目录和官网功能声明分别记录，避免把宣传列表当成已经验证的 API 行为。本轮保留资料没有逐一核实图色、节点等 API 参数，因此下表不承诺具体签名、返回值或跨平台一致性。

| 方向 | 本轮可确认的内容 | 证据范围、限制与 XScript 对照 |
| --- | --- | --- |
| 开发工作流 | 官网列出 Lua、Windows/macOS 编辑器、补全、ADB 与运行日志 | 属于官网能力说明；没有实测编辑器、设备连接及不同 OS 一致性。XScript 已有 Python IDE、ADB/网络设备与日志，不因对标更换脚本语言 |
| 图色与识别 | 文档目录列出 Android 图色/无障碍/节点、iOS 系统/节点/OCR/图色；官网还列出字库、OCR、YOLO 等能力 | 目录与官网声明不等同于具体 API 已核实，不推断所有操作免 Root，不将模型来源、资源占用、准确率或各版支持范围补成事实。XScript 已有相应基础，引擎重建不是优先项 |
| 界面 | 存在 Android 动态 UI 文档，官网另列 ImGui 等界面能力 | 不能由动态 UI 文档推导所有 ImGui 组件和打包场景已核实。可借鉴脚本参数表单、资源预览与运行入口连贯性，复用现有 UI 设计器 |
| 运行与分发 | 官网列出云群控、热更新、按设备/时长/模块组织的卡密能力 | 尚未核实完整打包步骤、协议、离线行为和授权失效策略；不将宣传概括为强保护。XScript 已有云控、更新和卡密，优先改善可见性与诊断 |
| 开发交互 | 可作为编辑器、图色工具、UI 和设备运行时如何协作的参考 | 断点、录制、完整独立打包流程未核实，不能写成已确认优势或照抄需求。应在业务样例中验证截图→调参→测试→保存→生成代码→运行的完整路径 |

官方来源：[官网](https://www.lrappsoft.com/home.html)、[文档入口](https://www.lrappsoft.com/lrword/)、[API 目录](https://www.lrappsoft.com/lrword/api/)、[Android 图色](https://www.lrappsoft.com/lrword/api/android/color.html)、[Android 动态 UI](https://www.lrappsoft.com/lrword/api/android/dynamicui.html)、[本轮读取的官网数据脚本](https://www.lrappsoft.com/js/data-render.js?v=4.11.0)。最后一项是官网页面数据来源，不是独立 API 契约。官网关联的 [课程入口](https://www.lrappsoft.com/lrclasschoose.html) 嵌入其 [B 站账号](https://space.bilibili.com/672380816)，本轮未观看教程来补写功能结论。

可落地的候选是把现有工具连成可重复验收流程：同一张冻结截图能保留选区与参数；测试叠加结果与脚本调用使用同一引擎；生成代码的资源路径可解析；保存后重新打开仍能复现结果。是否跨所有入口都存在缺口，需对桌面/Web/设备工具分别验收，不能由一个界面截图概括。

### 3.3 EasyClick：节点/图色工具、配置文件和设备通道

官方身份使用 [ieasyclick.com](https://www.ieasyclick.com/)；本轮检查的 `lazydev.cn` 是个人技术博客，不作为其官网。

| 机制 | 已核实的细节与边界 | XScript 可借鉴项 |
| --- | --- | --- |
| 脚本与工程 | Android 文档描述 JavaScript、IDEA 插件、真机、本地 APK/IEC 打包。NPM/TypeScript 功能有版本条件；文档说明是纯 JS 环境，并非所有 npm 包可用，不能视为 Node.js | 借鉴工程工具组织，不增建 JS 运行时，不把 npm 支持写成 Node 兼容 |
| 节点工具 | 截图点选同步树、属性搜索、组合属性生成代码；可按应用包名与日期保存、载入节点和截图 | 现有节点查询与代码生成已有；节点快照保存、回放和选择器回归值得评估 |
| 图色工具 | 取色、缩放、框选模板/范围、参数测试、自定义代码模板、透明忽略区；`findImageJ`/`findMultiColorJ` 等读取资源目录的 JSON 配置 | 对照现有 GP/CV 和图色插件，补配置资产在保存、重开、测试与代码生成间的一致性；不重复建设找图 API |
| 模型与 OCR | YOLO 文档涉及训练导出 NCNN/ONNX、模型与版本条件；另一个 PP-OCR 文档是 Windows HTTP 实例池服务，配置实例数、CPU、限流和重建池 | 区分手机本地推理和外部 OCR 服务；不把服务端实例池写成手机离线 OCR。XScript ONNX 兼容边界继续明确 |
| 运行通道 | 无障碍、代理、Root、USB-HID、BLE、OTG 的激活/权限/硬件条件不同；官方表区分哪些通道提供节点。截图传输和输入注入可组合，HID 不自动带来截图与节点 | XScript HID 明确未实现，继续作为独立硬件扩展。可先展示“输入/截图/节点”能力矩阵，不能用营销风控描述代替技术效果 |
| 分发与更新 | 工程工具区分普通、云控、调试包；IEC 与 APK 是不同产物。热更新针对 IEC，描述 URL、版本、超时和响应字段。混淆默认关闭，可能增加体积、资源消耗或破坏脚本 | 脚本包更新与 APK 升级在产品内分别说明，复用现有更新/回滚；不把混淆称为不可逆加密 |
| AI 与云控 | 本地 AI 文档/CLI/SKILL 和 MCP 依赖 IDEA 与打开的工程；云控 MCP 是另一入口，使用独立端口和用户密钥。云控文档区分任务、参数、设备和数据，连接受包类型限制 | XScript 已有 MCP 和设备观察能力；参考本地 API 资料、工程入口与运行日志闭环，不另造一个未接现有设备协议的 AI 工具层 |

官方来源：[Android 概览](https://www.ieasyclick.com/docs/)、[NPM/TypeScript](https://www.ieasyclick.com/docs/advance/npmandtypescript)、[节点工具](https://www.ieasyclick.com/docs/funcs/devtools/dev-tools-node)、[图色工具](https://www.ieasyclick.com/docs/funcs/devtools/dev-tools-color)、[图色 JSON API](https://www.ieasyclick.com/docs/funcs/image-api)、[YOLO](https://www.ieasyclick.com/docs/advance/yolov8)、[Windows OCR 服务](https://www.ieasyclick.com/docs/advance/ppocr)、[运行通道选择](https://www.ieasyclick.com/community/how_to_select)、[工程与打包](https://www.ieasyclick.com/docs/funcs/devtools/dev-tools-project)、[脚本热更新](https://www.ieasyclick.com/docs/advance/hot-update)、[混淆边界](https://www.ieasyclick.com/docs/advance/jsobfuscator)、[本地 AI 工具](https://www.ieasyclick.com/docs/advance/android-ai)、[云控 MCP](https://www.ieasyclick.com/docs/ecloud2/ecloud-mcp)、[云控概览](https://www.ieasyclick.com/docs/ecloud2/intro)。

### 3.4 Aiwork / AutoApp：配置驱动工具和多端前置条件

用户确认的官网为 [autoapp.net.cn](http://www.autoapp.net.cn/)，其页面直接链接 [Android 官方语雀目录](https://www.yuque.com/aiwork/nba2pr)。该目录进一步链接 [PC](https://www.yuque.com/aiwork/koue4r) 与 [苹果](https://www.yuque.com/aiwork/dcvhmb) 文档；下载更新页还列出 `aiwork24.com`。本文依此来源链识别文档，不因同名站点推断产品关系。

| 机制 | 已核实的细节与限制 | XScript 对照 |
| --- | --- | --- |
| CV 配置文件 | `opencv.findImagesEx('xxx.cv')` 返回检测数组，`OCREx('xxx.cv')` 返回 OCR 结果，体现配置文件到运行调用的接口 | GP/CV、找图和 OCR 已有；可借鉴保存、标签化、复用与回归验证，不增加另一套引擎 |
| 节点与代理 | 已读取的代理节点示例实际通过 `agent.shell` 执行 `uiautomator dump --compressed`；HID 节点存在目录与更新声明，但未核实底层协议 | 不把文档标题当成可直接移植的通用 HID 节点实现；XScript 现有无障碍/Root 查询边界需保留 |
| 脚本 UI | HUI/H5 的 `window.at` 可运行脚本、调用函数、共享变量与读写配置；另有原生 `activity.loadXML` | 现有 WebWindow、UI 设计器和参数能力可复用，重点看配置与生命周期，不简单照搬桥接接口 |
| 热更新 | 文档区分脚本包和 APK；本地补丁放到指定目录后重启脚本生效，收费包经后台上传并匹配版本码 | 现有更新/回滚已有。可参考安装/更新阶段说明与失败恢复，不把“重启生效”称为运行中无缝替换 |
| 开发工具更新 | 更新页记录自动代码备份、本机 MCP、图色模板标签、首启安装进度、打包时同名补丁替换等 | 这些属于具体测试补丁或版本记录，不统称所有正式版都支持。备份恢复和阶段可见性值得作为小增量 |
| 苹果与 PC | 苹果文档要求客户端、开发者模式、签名 Runner，并列个人证书重签和重启后重新激活条件。已读取 PC 目录主要是 Chrome/JS/DOM/截图/文件/Cookie，不足以证明完整 Windows 控件自动化 | 不把安卓、PC、苹果 API 拼成无条件共用运行时；跨平台扩展分别做能力与前置条件验收 |

官方具体来源：[图像配置 API](https://www.yuque.com/aiwork/nba2pr/kou92qd9ny0a54gs)、[OCR 配置 API](https://www.yuque.com/aiwork/nba2pr/hbpgz6uq5pvgo6lh)、[节点代理示例](https://www.yuque.com/aiwork/nba2pr/wnd9k1ci9a86dvo4)、[HUI/H5 桥接](https://www.yuque.com/aiwork/nba2pr/gtsdivl6l05pb4d2)、[原生 UI](https://www.yuque.com/aiwork/nba2pr/md82na8oeyo2xkzu)、[热更新](https://www.yuque.com/aiwork/nba2pr/umo6ua700m09e2r3)、[下载与更新记录](https://www.yuque.com/aiwork/nba2pr/a204d9d9b4b95a0ee825288d6637573c)、[苹果前置条件](https://www.yuque.com/aiwork/dcvhmb/hhyb3sa33mld7gzu)。

证据保留项：部分授权/热更新说明表格互相矛盾；本稿不复述价格和保护强度。训练教程出现不成立的环境版本及推测措辞，不据此认定训练环境兼容；截图缓存示例包含尝试多个函数签名、仅清空引用的代码，不能作为资源释放保证。断点、实际模型效果与底层 HID 协议未验证。

### 3.5 其他移动脚本平台

| 平台 | 已核实能力与可借鉴机制 | XScript 对照和证据限制 | 官方来源 |
| --- | --- | --- | --- |
| 按键精灵 | 官网介绍录制、图色/OCR 和脚本导出等能力；录制可降低首个脚本的编写门槛 | 现有输入、图色和工程能力复用。若研究录制器，应验收生成脚本可编辑、坐标来源明确、关键步骤可加断言；未深入核实各产品线 API 和打包流程，不采用营销性能数字 | [官网](https://www.anjian.com/)、[手机版入口](http://m.anjian.com/) |
| AutoJs6 | 维护仓库 README 描述 Android JavaScript、录制、布局分析、打包与权限/插件向导 | 可参考安装诊断、布局到代码和权限向导。XScript 无需新增 JS 引擎；目标 Android 版本和动作可用性仍需实测 | [维护仓库](https://github.com/SuperMonster003/AutoJs6)；本次依据 README，未安装 APK |
| AutoX | 项目 README 与 Android JS 自动化方向相关，当前说明偏向备份用途 | 作为生态/迁移参考，不称当前活跃主线，不据名称推断与 AutoJs6 的兼容或维护承诺 | [项目仓库](https://github.com/autox-community/AutoX) |
| Hamibot | 官方仓库描述 Android JS 自动化和脚本市场方向 | 可以参考模板发现与分发入口；详细指南本轮访问被拒，套餐与运行边界未确证，不据此推断云控/打包的具体保证 | [官方仓库](https://github.com/hamibot/hamibot)；指南曾返回 403 |
| AScript | 官方产品方向与 Python 自动化、图色识别和云控相关 | 最重要的是兼容差异可查询。以仓库 API 状态为准，明确 HID、NCNN 原模型、二进制字库、官方插件/云服务边界，不把 XScript 标成完整替代所有实现 | [官网](https://www.ascript.cn/)、[本库兼容说明](../API.md#ascript-兼容) |

## 4. 自动化测试与视觉编排

| 平台 | 具体机制与限制 | 借鉴项及 XScript 已有基础 | 官方来源 |
| --- | --- | --- | --- |
| Airtest | 图像定位、动作、断言和执行报告形成测试流程 | 找图动作已有；重点参考把动作结果变成可断言用例和报告。图像定位仍依赖画面、阈值和测试样例，不作识别率横向结论 | [官方项目](https://github.com/AirtestProject/Airtest)，已读取项目说明；未执行测试 |
| Poco | 通过 UI 层级访问目标，与图像方式互补；部分游戏场景需要接入 SDK | 现有节点树与图像可协同。可参考能力驱动选择定位方式；不要把需目标应用接入的能力承诺为任意 App 无改造可用 | [官方 README](https://github.com/AirtestProject/Poco/blob/master/README.rst) |
| Maestro | YAML 流程、Studio/Inspector 与录制入口；等待命令用于表达页面就绪条件 | 现有 DSL、节点查询和等待可复用。借鉴编辑流程时直接查看定位结果、稳定等待和可复验断言；不因 YAML 简洁新增第二套执行语言 | [官方项目](https://github.com/mobile-dev-inc/maestro)、[等待命令](https://docs.maestro.dev/maestro-flows/flow-control-and-logic/wait-commands) |
| Appium | 驱动分层，平台能力依赖对应驱动与环境 | 可借鉴设备能力与驱动前置条件诊断。XScript 现有协议与平台模块保留，先做能力预检，不为对标引入 WebDriver 全栈；具体驱动未安装验证 | [官方介绍](https://appium.io/docs/en/latest/intro/) |
| Robot Framework | 库实现底层交互，用户关键词和资源文件复用业务步骤；日志/报告、失败用例重跑与结果合并。内置重试支持次数/时限和间隔，但不捕获语法错、超时和致命异常 | 子流程、重试和运行记录已有。可补用例集、参数集、失败重跑和结果关联，不重建关键词引擎 | [用户关键词](https://robotframework.org/robotframework/latest/RobotFrameworkUserGuide.html#creating-user-keywords)、[资源文件](https://robotframework.org/robotframework/latest/RobotFrameworkUserGuide.html#resource-files)、[合并结果](https://robotframework.org/robotframework/latest/RobotFrameworkUserGuide.html#merging-results)、[重试边界](https://robotframework.org/robotframework/latest/libraries/BuiltIn.html#Wait%20Until%20Keyword%20Succeeds) |
| SikuliX | `Pattern` 关联图片、阈值、缩放、mask 与点击偏移。`similar` 范围 0–1；`exact` 文档定义为 0.99，非逐像素相同；偏移相对匹配中心，独立 mask 须同尺寸。`exists` 找不到返回空，`find` 默认抛错；某些等待/重试可无限进行 | 图像引擎已有。可把参数、目标偏移与验证样例保存为识别资产；若加观察事件，需明确停止、取消和资源清理 | [Pattern](https://sikulix-2014.readthedocs.io/en/latest/pattern.html)、[Region](https://sikulix-2014.readthedocs.io/en/latest/region.html) |

## 5. 桌面 RPA、浏览器与 API 工作流

| 平台 | 已核实机制 | 对 XScript 的借鉴与边界 | 官方来源 |
| --- | --- | --- | --- |
| Power Automate Desktop（PAD） | UI 元素和选择器；桌面文档区分 UIA/UIA3 Raw/MSAA；动作错误处理可设置重试次数和间隔，错误面板呈现问题 | 集中元素资产、定位说明和错误策略高适配。Windows UI 技术不能直接充当手机节点后端；已有选择器/重试应先复用 | [UI 元素](https://learn.microsoft.com/en-us/power-automate/desktop-flows/ui-elements)、[错误与重试](https://learn.microsoft.com/en-us/power-automate/desktop-flows/errors) |
| UiPath | Object Repository 按应用、版本、屏幕、元素分层，元素包含 selector/anchor/截图等上下文，可打成 UI 库跨项目复用；Orchestrator 提供队列与事务 | 可借鉴带版本和验证上下文的元素库。业务条目队列适合批量任务，但不同于现有单设备运行锁，需先定义重复处理/取消/恢复语义，不一次建完整企业编排平台 | [元素仓库](https://docs.uipath.com/studio/standalone/latest/user-guide/about-object-repository)、[队列与事务](https://docs.uipath.com/orchestrator/automation-cloud/latest/user-guide/about-queues-and-transactions) |
| 影刀 | 产品正文列出元素/图像库、Python、错误截图、最长执行时间、事件触发、运行监控和调度中心 | 适合参考开发体验和运行证据。已有 Python、图色、日志、定时/云控应复用；产品页声明不等于已核实每种错误截图时机或恢复策略 | [官方产品能力](https://www.yingdao.com/product/)；帮助中心为动态页面，本轮未据其空壳页面推导 API |
| Ui.Vision | 浏览器宏/套件/CLI、宏/图像/CSV 备份导出；经典桌面输入需 RealUser XModules 与未锁定桌面，新浏览器输入层不同；OCR 区分本地 JavaScript、本地 XModule 与云引擎 | 可参考工程依赖可携带和执行环境提示。不能笼统称所有操作都需 XModules，或所有 OCR 都离线且全平台可用 | [手册](https://ui.vision/rpa/docs/)、[XModules](https://ui.vision/rpa/x)、[输入条件](https://ui.vision/rpa/docs/xclick)、[OCR](https://ui.vision/rpa/docs/ocr) |
| n8n | API/连接器与数据工作流；错误工作流可接受失败执行上下文，并关联失败节点、堆栈和重试来源 | 借鉴错误分支、外部 API 与执行关系，适配程度取决于业务。它与设备 UI 自动化是不同类别，不将连接器数量当作手机控制能力 | [HTTP Request](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest)、[错误工作流](https://docs.n8n.io/build/flow-logic/handle-errors-gracefully) |
| UiBot（补充名单） | 旧主站 HTTP 入口本轮重定向到来也官网；若干 HTTPS/文档入口超时。来也当前首页有 APA 等新定位 | 没有足够 UiBot 具体正文证据，本稿不列元素库、队列、重试等未经核实细项；不把当前 APA 文案反填为旧产品行为 | [来也官方入口](https://laiye.com/)，可访问范围有限 |

## 6. 可验收增量与优先级

以下是研究产生的候选，不等于已经安排、实现、通过验收或发布。每项都应先核对对应入口，沿用现有模块和协议；涉及设备行为时依据实际截图、控件树和运行结果验收。

| 优先级 | 候选与参考机制 | 沿用基础、真实增量 | 最小验收 |
| --- | --- | --- | --- |
| P0 | 完成本次诊断包验证/交付：触动/影刀错误反馈、Robot 报告、n8n 执行关系 | 来源、取证时刻、构建快照对应和日志缺口说明已经进入当前并行实现，不重复立项；先完成验证与交付。单 HTML 离线查看、严格 `run_id` 隔离、失败时自动取证分别评估 | 导出结果能说明日志范围与缺口；区分运行构建和当前画布、导出时截图和失败时画面；有源码时定位到节点/行，无证据时明确缺失，不拼造完整成功记录 |
| P0 | 跨截图采色校准：触动重新取色 | 沿用颜色槽、冻结快照和偏色引擎，补相同坐标的多图采样/差异预览 | 同坐标比较不漂移；显示各通道差异与越界点；生成代码和测试参数一致，原始采样可恢复 |
| P1 | 可视点阵制作：触动字库工具、懒人工具链参考 | 沿用 `MatrixFont`、`Ocr.matrix` 与快照，补选字、二值化预览、标注、保存和试识别 | 重开字库结果一致；已知截图输出预期文字；缺字/重复字符/非法点阵有反馈；不静默接受不兼容二进制字库 |
| P1 | 识别资产与参数持久化：UiPath/SikuliX/EasyClick/Aiwork | 沿用 GP/CV、模板、选区、阈值、代码生成，补命名资产、引用与验证样例 | 重开后参数不丢；改名能检查引用；偏移位置可视化；预览、测试与生成代码调用同一资产版本 |
| P1 | 节点快照保存/回放：EasyClick 节点工具 | 沿用树与选择器工作台，保存截图、树、平台/应用/时间信息并明确快照只读 | 断开设备可查看历史树；查询结果可复现；历史快照不能误显示为实时；执行动作仍需当前设备确认目标 |
| P1 | 冻结截图断言用例集：Robot/Airtest/视觉资产 | 沿用 `image=`、图色引擎和现有数据存储，补图片+参数+期望匹配/不匹配与报告；现有 Web/MCP 测试仍在设备运行时执行，历史图片输入不等于已经支持无设备主机运行。主机执行环境与引擎一致性需另验；YOLO 标注数据集不等于此用例集 | 不依赖实时画面，以历史/上传截图可重复批跑；报告误报/漏报/耗时及参数；修改阈值前后可比较，不以营销识别率验收 |
| P1 | 编辑器备份与恢复：Aiwork 补丁记录、工程工具 | 在现有工程/文件机制上补可见备份、比较和恢复，不等同构建产物回滚 | 能查看备份来源和时间；恢复前可预览差异；取消不改文件；失败保留当前文件和可恢复备份 |
| P1 | 能力/依赖预检与阶段反馈：Appium、EasyClick、触动小精灵 | 沿用现有权限状态、运行模式、打包和更新，明确输入/节点/截图/模型/架构等能力 | 缺项能定位引用和处理入口；区分应用/脚本/运行时版本；显示安装/更新阶段与失败后可操作步骤；硬件通道不虚报可用 |
| P2 | 触发解释与状态生命周期：Tasker/MacroDroid/Automate | 沿用事件与定时，统一命中/未命中/约束跳过、进入/退出与停止记录 | 同一业务样例可解释每次触发和跳过；重启、取消、权限拒绝有对应状态；不承诺绕过系统后台限制 |
| P2 | 业务条目队列：UiPath | 现有设备运行锁与云控只是基础，需补条目状态、幂等引用、失败分类、重试/取消/恢复规则 | 一个条目失败不丢其他条目；重复提交有确定行为；重启后可恢复；提交/付款等副作用不因默认重试重复发生 |

不建议仅为对标扩大的事项：第二套 JS/Lua 引擎、完整插件市场、全面 WebDriver 重构、未经业务验证的自动自愈点击，以及把 HID/云服务/模型格式兼容混进一次小功能。若确有需求，分别建有设备、权限、兼容和失败恢复证据的独立增量。

## 7. 未验证项与后续维护

- 所有竞品均未在目标手机、模拟器或桌面上实测；没有识别性能、后台可靠性、长时运行或真实打包结果的横向数据。
- 触动、EasyClick、Aiwork、懒人等产品的授权/硬件/版本条件不得跨产品线拼接；具体选型仍需按目标版本重新核实。
- 懒人断点、录制、完整独立打包流程仍缺具体正文证据；Hamibot 指南受访问限制；UiBot 未得到足够细项证据。后续补证前保留这些限制。
- AutoX 的备份定位、Aiwork 测试补丁记录、触动旧抓色器停维护等时效信息应随来源更新；`latest` 文档会变化，功能实现时应记录实际版本与提交。
- 本稿不判断各项目的开源许可兼容，不复制其代码/资源，不将官网可访问等同允许直接移植实现。需要引入依赖时另行核对对应版本的许可证与维护情况。
- 本稿仅记录研究结论。XScript 的自动测试、设备验收、代码合并与产物发布分别以对应任务和交付记录为准；本稿不替代那些证据。
