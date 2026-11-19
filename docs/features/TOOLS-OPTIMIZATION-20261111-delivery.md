# 2026-11-11：图色与节点工具优化交付

状态：实现与主机验证完成，待用户验收。当前分支 `feat/webide-node-selector`，基础 `eb0e18c` 后的本地未提交改动，版本保持 `0.6.0`。本轮未提交、推送、合并或发布。

## 范围与入口

| 入口 | 本轮变化 |
| --- | --- |
| 图色工具 → 识别资产 | [FEATURE-017](FEATURE-017-vision-assets.md) 四类配置和来源图片的本地保存、导入导出、重开 |
| 图色工具 → 跨截图偏色校准 | [FEATURE-018](FEATURE-018-color-calibration.md) 按同坐标比较两图 RGB、预览建议偏色、应用与撤销 |
| 多点找色 / 比色 → 颜色点 | [FEATURE-020](FEATURE-020-color-workbench.md) 修改坐标重新取色；找色基准点与相对偏移 |
| 节点工作台 | [FEATURE-021](FEATURE-021-node-inspector.md) 层级导航、重叠候选、本快照匹配预览 |

参考公开资料和本仓库能力确定增量；[参考依据](../research/TOOLS_REFERENCES-20261111.md) 区分已核实事实与产品交互目标。

另外修复四个识别插件调参后仍保留旧完成结果的问题：区域、相似度、方向、间隔、模式、OCR 等参数改变会立即清除旧结果和叠加，不把晚响应写回；即使参数改回原值，也不能恢复之前请求的绿色命中。配置输入节点保持不变，不因清结果而丢失输入焦点。

## 源码预览

使用已有本机 Node 22+ 环境。设备地址替换为 XScript 开发者地址，仅需要时通过环境变量设置配对码：

```powershell
$env:XSCRIPT_TOKEN = Read-Host '设备配对码（设备关闭配对时无需设置）'
node scripts/preview_nodes.cjs --vision --device http://127.0.0.1:9860
```

打开 `http://127.0.0.1:19860/tools/ui/color.html`；节点入口为同地址 `/tools/ui/nodes.html`。不带 `--vision` 时仍为原节点预览模式。图色模式支持截图 / 临时上传、识别测试及明确操作的模板裁剪保存；保存模板会写入所选工程。预览不会转发工程运行、删除或任意文件保存。终端 Ctrl+C 结束，清理配对码可执行 `Remove-Item Env:XSCRIPT_TOKEN -ErrorAction SilentlyContinue`。

源码预览和当前 APK 是不同交付物；旧 APK 没有本轮新入口。对本地资产执行打开 / 校准 / 编辑时不自动运行脚本或上传图片，测试与保存模板按界面明确操作。

## 验收步骤

1. 载入自己的测试图，编辑已有颜色点坐标，取消一次再确认；检查实际 RGB、保留偏色和生成代码。
2. 在找色中更换基准，核对相对偏移，再用两张同尺寸、内容对齐的图进行校准；无效坐标和透明点应拒绝。
3. 保存识别资产，导出、刷新并重开；参数与来源一致，旧识别结果和旧撤销不得覆盖新配置。
4. 获取节点，从截图选择重叠候选，使用父 / 子 / 兄弟导航，确认树、属性及边框同步。
5. 调整节点条件，检查本快照零 / 单 / 多匹配；正则、XPath 和关系采用明确的未预览提示及现有在线测试。
6. 刷新失败、切树模式或等待中改参数，检查旧响应不覆盖；在窄屏和键盘下重复关键入口。

## 实际验证

本机 Windows，Node 24.14.0、Python 3.13.13，Microsoft Edge，OpenCV 4.13.0 / NumPy 2.4.6。沿用已有依赖，无升级。验证命令中的 `PYTHON=D:/python/python.exe`、`CHROME=C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` 使用本机环境；CI 可使用现有受支持浏览器与 Python。

| 检查 | 实际结果 / 证据 |
| --- | --- |
| `python scripts/dev.py check webide` | 574 项，572 通过、2 跳过、0 失败；约 90 秒。包括真实 Edge、IndexedDB、PNG 解码、IDE 插入与草稿、图色资产 / 校准、生成 Python 对照和新交互；`build/tools-optimization-20261111/webide-check.log` |
| 新图色组合 | 7 项通过；修改点 / 基准 → 校准 → 保存 → 取消打开 → 重开，保留槽位顺序、颜色、偏色和设置，旧撤销失效，离线操作零设备请求；`color-combination.log` |
| 参数结果失效 | 上述组合检查 17 个实际参数 DOM 控件保持焦点、旧完成结果清除，四插件的晚响应与参数改回场景；仅这些识别响应以 fixture 替代，不称设备识别通过 |
| 图色插件最终专项 | 45 项通过，涵盖新点编辑 / 基准及已有恢复、异步与真实 Python/OpenCV 生成代码行为；`color-plugins-final.log` |
| 节点逻辑 / 请求 / 运行时对照 | 26 项通过，含 2105 个匹配超显示上限、短 ID / 类名、缺省状态、稀疏路径 / 多根层级；`node-analysis-tests.log` |
| 节点真实浏览器专项 | 18 项通过，截图重叠与导航、本快照预览不请求设备、定位保留条件、在线测试后旧候选隐藏及既有 IDE 插入 / 草稿；`node-browser-tests.log` |
| 只读语义复核 | 9 组实际生成 Selector 的 Unicode / 转义 / 缺省值与 Python 运行时一致；`review-node-unicode.log` |
| 本机预览路由 | 2 项通过，原节点限制不变；图色模式限定截图 / 测试 / 裁剪，PNG 字节与设备头一致，其他写入被拒；纳入全量 |
| 仓库 / 生成物 | `python scripts/dev.py check repo` 通过：10 项、文件规则、67 篇已跟踪文档及六类生成物一致性；`repo-check.log` |
| 新文件 / 文档补检 | 99 篇文档含 32 篇未跟踪、102 个新增文件全类型、10 份 API Python 文件及 37 个代码块，0 问题；`docs-final.log`。`git diff --check` 通过 |

两项跳过为 Windows 无法执行的 POSIX shell 浏览器启动失败模拟；真实 Edge 测试实际执行。全量通过使用已冻结源码，前置专项结果不相加冒充更多独立用例。

浅 / 深 / 390px 截图已目视检查：`color-workbench-{light,dark,mobile}.png` 与 `node-layout-analysis-{light,dark,narrow,narrow-detail}.png`，均在同一忽略目录中。采样点、基准和偏移、重叠候选、层级与匹配提示可见；窄屏详情与底部操作可访问，无页面横向溢出。

来源审计为 `source-manifest.json`，图色明细 `color-source.json`、节点明细 `node-results.json`。合并前 141 个既有修改 / 未跟踪文件已备份：135 个字节不变，6 个为本轮文档、节点控制器与浏览器回归的预期修改，无缺失或意外变化。两份源工作区与主目录均基于 `eb0e18c`；本轮来源与当前文件逐项记录 SHA-256，保留其他改动和七个原工作区。节点旧 `importEdit` 修复函数与本轮基线完全一致。

自动浏览器使用本机 mock 与合成 PNG / 节点 fixture；IndexedDB 和页面交互真实，部分参数回归替换识别响应。不代表实体机识别、用户业务验收或新版 APK 已安装。未进行本轮 Android 构建、手机 Chrome、Root、Linux/macOS、Qt 图色窗口和当前提交 CI 验证；历史设备结果保留在原功能交付段，不计为本轮通过。

## 恢复与下一步

原独立工作区保留。测试产生的库和资产只在当前浏览器；使用资产导出 / 删除管理自己的条目。终止本机预览可回到原已安装页面，不需数据库迁移。

本轮结束后按 [任务计划](../plans/NEXT_ITERATION.md) 冻结源码与版本，准备同版本验收包，再补齐实际设备与恢复验证。
