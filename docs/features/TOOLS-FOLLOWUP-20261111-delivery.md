# 2026-11-11：图色与节点工具连续使用修复

状态：实现与主机验证完成，待用户验收。承接[上一轮工具交付](TOOLS-OPTIMIZATION-20261111-delivery.md)，本轮聚焦已有入口的正确性，不增加公共 API、依赖或资产格式。分支 `feat/webide-node-selector`，基础 `eb0e18c` 后的本地未提交改动，版本保持 `0.6.0`；未提交、推送、合并或发布。

## 范围与验收目标

| 用户入口 | 已复现的问题 | 目标行为 |
| --- | --- | --- |
| 图色工具 → 截图库 → 删除 / 清空 | 清空设备缓存也关闭本地资产标签；本地图片仍记住已删除的临时截图 ID | 保留本地标签和配置，失效临时 ID，重新测试时按需确认上传；失败 / 取消保留工作内容 |
| 图色工具 → 关闭全部截图标签 | 逐个关闭后保留的模板来源可能达到 32 张上限，而清理入口隐藏 | 保留模板引用，提供显式清理已关闭来源的入口，清理后可重开 |
| 节点工作台 → 获取节点 / 在线测试 | 未解码或未核对尺寸就把响应标为有效截图，坏图或旋转后可产生错误画框 | 仅在图片有效且尺寸与树一致后显示节点框与结果框；失败说明重新获取，树 / 查询结果仍可使用 |
| 图色工具 → OCR → 正则筛选 | 浏览器正则误拒 Python 合法语法；输入首尾空格被裁掉 | 保留完整输入，按 Python 正则生成和发送，由设备执行并报告错误 |

当前实现复用 XScript 的缓存、截图和 OCR 接口；竞品参考与证据边界仍见[参考核查](../research/TOOLS_REFERENCES-20261111.md)。

## 验收步骤

1. 在当前源码图色页打开本地识别资产，保留其搜索范围及颜色点，执行一次需上传的测试。
2. 在截图库删除该临时图或清空设备缓存。预期本地图片、参数和标签保留，旧结果清除；再次测试需要重新确认上传，取消不会丢失配置。
3. 在 OCR 中输入 `(?i)login`、`(?P<word>login)` 或带首尾空格的筛选式。预期输入、请求及生成代码一致；非法 Python 正则由在线测试报告。
4. 在节点页获取节点并选择控件。预期正常图片有正确边框；设备旋转、截图损坏或截图失败时不出现旧坐标框，页面说明重新获取。
5. 重试获取正确截图，或连续刷新、停止等待。预期操作恢复，旧请求和旧解码结果不会覆盖新页面；失败时仍能从树选择、查看查询列表。

使用入口与本机源码预览见[图色说明](../COLOR_WORKBENCH.md)和[节点说明](../NODE_WORKBENCH.md)。旧 APK 需重新构建才包含本轮修复。

## 验证记录

Windows 本机，Node 24.14.0、Python 3.13.13、Microsoft Edge；沿用已有依赖。以下日志、截图和来源审计均位于忽略目录 `build/tools-followup-20261111/`。

完整 Web IDE 验证命令：

```powershell
$env:PYTHONUTF8 = '1'
$env:PYTHON = 'D:/python/python.exe'
$env:CHROME = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
python scripts/dev.py check webide
```

环境路径替换为本机实际位置。`PYTHONUTF8=1` 保证 Windows 子进程输出与 Node UTF-8 读取一致；最初节点专项未设置时产生乱码断言失败，补齐环境后重验，没有降低断言或改写预期结果。

| 检查 | 实际结果与证据 |
| --- | --- |
| 全量 Web IDE | 602 项：600 通过、2 跳过、0 失败，约 84 秒；`webide-check.log`。真实 Edge 浏览器测试已执行；两项跳过为 Windows 不支持的 POSIX shell 浏览器启动失败模拟 |
| 新增回归 | 已计入全量：图色缓存 10 项、节点截图 12 项、OCR 正则 6 项；均有修复前复现与修复后通过日志，不与全量数量相加 |
| 图色组合 | 新缓存回归与已有资产 / 点编辑 / 校准组合共 29 项通过；`color-cache-regression-final.log`。包含取消 / 失败保留、单删 / 清空、模板来源、迟到上传 / 识别回包及 32 张上限释放 |
| 节点组合 | 原有节点专项 43 项通过，新截图 12 项通过；`node-regression-utf8.log`、`node-screenshot-after.log`。包含损坏图片 / 旋转、正确命中框、改条件 / 停止 / 重置、URL 释放和过期加载 |
| OCR 参数与代码 | `ocr-code-regression.log`：6 项通过；两种 API 风格共 8 段真实生成代码，经实际 Python 包装器与 `image.ocr_filter` 验证，首尾空格、flags、命名组、引号和反斜杠逐字一致；识别输入为 fixture，不宣称 OCR 引擎设备实测 |
| mock 契约 | `/screen` 默认 PNG 修正为与节点树一致的 1080×2400，snapshot / vision 的 1×1 fixture 独立保留；`editor-http.test.cjs` 先红后绿，`mock-screen-before.log` / `mock-screen-after.log`。Python mock 5 项通过，`mock-python.log`，有既有测试 socket 未关闭的 ResourceWarning |
| 仓库与生成物 | `python scripts/dev.py check repo` 通过，10 项、文件规则、67 篇已跟踪文档和六类生成物一致；`repo-check.log` |
| 新文件 / 文档 | `python build/verify_api_docs_final_20261111.py`：100 篇 Markdown（含 33 篇未跟踪）、106 个新增文件规则、10 份 API 示例及 37 个代码块，0 问题；`docs-final.log`。`git diff --check` 通过 |

错误状态的明 / 暗 / 390px 截图 `node-screenshot-error-{light,dark,narrow,narrow-detail}.png` 已目视检查：提示可读、无横向溢出，节点树与获取 / 测试操作可访问。图色缓存与节点解码另经独立只读复核，未发现阻塞问题。

本轮开始前 175 个修改 / 未跟踪文件的 SHA-256 和完整副本保存在 `baseline.json` / `baseline/`。最终 167 个字节不变，8 个为本轮预期改动，无缺失 / 意外修改；另有 6 个新增修改路径，共 14 个交付路径。`source-manifest.json` 和 `followup.patch` 对应本轮增量，`audit_sources.py` 可重新核对。

本轮验证只使用主机、真实浏览器、本地 mock 与合成图片；没有用户设备操作、真机验收、新 APK、手机 Chrome、Qt、Linux / macOS 或当前提交 CI 结果。

## 下一步

继续 [N5 同版本验收包](../plans/NEXT_ITERATION.md#n5统一版本的验收包与回归清单p1n1n4-后)：先固定源码与来源，再按可用环境构建 APK / 桌面 / CLI 并记录摘要、安装条件、恢复和设备验收。新增字库、离线识别回归、按次失败归档保留为后续候选。
