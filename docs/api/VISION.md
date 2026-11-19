# 截图、图色、OCR、模型与 AI

返回 [API 总览](../API.md) · [使用示例导航](../API_EXAMPLES.md)。本文以当前 `xscript.android` 实现为准，示例运行在 Android 工程中；本次完成源码、签名、Python 3.10 语法及主机 fixture 语义检查，没有执行真机识别、模型下载或收费请求。

将所选完整文件复制为工程的 `__init__.py`，按 [运行参数怎样传入](../API_EXAMPLES.md#运行参数怎样传入) 填写本地 Python 配置字典或云控 JSON 参数。

## 按任务选择入口

| 任务 | 优先使用 | 返回值与前置条件 |
| --- | --- | --- |
| 读取截图状态、尺寸 | `screen.capture_status()`、`screen.size()` | 状态字典、`(width, height)`；设备开发服务或脚本环境 |
| 截图 | `screen.capture()` / `capture_cv()` / `capture_pil()` / `capture_bitmap()` | PNG 路径 / BGR ndarray / PIL 图像 / Android Bitmap；截图通道可用 |
| 多次查询同一帧 | `screen.cache(True)`，结束后 `screen.cache(False)` | 开启返回是否成功；冻结帧中的界面不会随手机变化 |
| 找色、比色、色块 | `find_colors`、`find_all_colors`、`compare_colors`、`count_color`、`find_color_blobs`、`dominant_colors` | `Point` / 列表 / 布尔 / 像素数等；参数来自实际截图 |
| 找图、等待图片 | `find_image`、`find_all_images`、`wait_image`、`wait_enabled` | 命中字典 / 列表，未找到为 `None` / `[]`；真实模板已经上传 |
| 文字识别 | `screen.ocr`、`ocr_find`、`ocr_find_all`、`ocr_wait` | `OcrResult` 列表 / 单个结果 / `None`；截图与指定引擎可用 |
| 目标检测 | `yolo.load(...).detect(...)`、`screen.detect(...)` | `Detection` 列表；自己的受支持 ONNX 检测模型 |
| 模型文件管理 | `models.directory/path/installed`、`fetch`、`paddle` | 路径 / 已安装文件 / 下载后的路径；下载入口可能联网 |
| 自定义张量推理 | `onnx.Session` | `run` 返回 `{output_name: ndarray}`；自己的模型及正确的 float32 输入 |
| 自定义 OCR 模型 | `paddle.PaddleOcr` | 指定 det / rec / 可选 cls、字典后识别；一般业务优先用 `screen.ocr` |
| 自然语言识屏 | `ai.config` 后 `screen.ai_find/ai_find_all/ai_ask` | 命中字典 / 列表 / 文本；用户选择的视觉模型服务 |
| 多步智能体 | `agent.Agent` / `agent.run` | `AgentResult`；会逐步截图、请求模型，普通运行还会操作设备 |
| 图像算法扩展 | `image`、`feature` | BGR/RGBA 转换、模板算法、特征点、dHash 等；属于较底层工具 |

能用节点稳定定位时，先看 [交互与节点](INTERACTION.md)。图色适合画布、游戏或节点无法表达的目标。使用前先在 [图色工具](../API.md#开发者工具脚本-ide--图色--标注--投屏) 观察自己的图片和坐标；本地独立识别资产、校准功能是否已集成，以具体工作区交付为准。

## 截图、坐标与失败语义

矩形为 `[left, top, right, bottom]`，坐标随当前屏幕方向变化。先读 `screen.size()`，实际处理数组时再取 `frame.shape[:2]`；旋转后的旧坐标需要重新采集。

`capture_status()` 返回 `ok`、`source`、`lost`、`reason`。状态可用不保证下一次一定拿到画面，例如锁屏或安全页面仍可能阻止截图。默认截图失败时，截图和查找分别返回 `None` / `[]` / `False`；调用 `previous = screen.strict_capture(True)` 后，实际截图失败抛 `screen.CaptureError`，结束时恢复 `screen.strict_capture(previous)`。

`capture_cv()` 返回 BGR，不要直接按 RGB 通道读取。`capture_pil()` 返回 PIL 图像；`capture()` 返回设备上的 PNG 路径，电脑不能直接使用该路径读取文件。显式传 `image=frame` 的图色 / OCR 查询使用该图片；若传入的是已裁剪小图，结果以小图左上角为原点，需要自行加回裁剪偏移。

`cache(True)` 的冻结帧供基于图像数组的截图、找图、找色和 OCR 复用。`capture()` 和 `capture_bitmap()` 直接调用原生截图桥，不能把它们的结果当成已冻结帧的同一张图片。要比较同一时刻的多项特征，获取一次完整 `frame` 并在各查询中显式传 `image=frame`。离开检查阶段必须在 `finally` 清理缓存；等待动态变化前也必须释放缓存，否则只会反复查看旧图。

## 完整示例一：同一帧截图、图色、找图与 OCR

源码：[vision_snapshot.py](../../examples/api/vision_snapshot.py)。将整个文件复制到测试工程的 `__init__.py`。默认只截图并报告尺寸，不保存截图、不点击、不联网加载模型。

| 运行参数 | 预期行为 |
| --- | --- |
| `{}` | 检查截图状态、冻结一帧、打印实际尺寸并退出 |
| `operation="capture"`、`save_snapshot=true` | 将同一冻结帧保存为工程根目录 `api-vision-snapshot.png`，同名文件会覆盖 |
| `operation="colors"`、`colors=<从工作台复制的真实颜色列表>` | 打印最多 10 个匹配点；无匹配时说明未命中 |
| `operation="compare"`、`colors=<真实绝对坐标颜色列表>` | 打印所有点是否在当前固定位置匹配 |
| `operation="template"`、`template=<工程内真实PNG相对路径>` | 在同一帧上找图，打印命中字典或 `not found` |
| `operation="ocr"`、`engine="mlkit"`、`confidence=0.6` | 打印识别文本、置信度与矩形；无结果时明确提示 |
| `operation="ocr"`、`engine="paddle_v6t"`、`allow_model_loading=true` | 明确允许加载模型后识别；缺模型时可能下载，应先准备网络或离线文件 |

可选 `rect` 是真实截图范围内的四个整数；找色、模板和 OCR 使用该区域，比色始终检查完整图上的绝对点。`confidence` 在本示例中作为颜色 `sim` 或图像 / OCR 阈值，范围 0–1，默认 0.9；不同算法的阈值含义并不相同。

验收步骤：

1. 打开可供测试的界面并授权截图，先用空参数运行，确认日志里的实际尺寸。
2. 在工作台冻结同一界面，采集真实颜色或裁剪自己的模板，模板放入该工程 `res/img/`。
3. 按表中单个操作传参运行，核对日志中的点、框或文字。示例本身不点击；找不到就是未命中，不代表接口已经失败。
4. 换一张不含目标的画面重跑，确认得到无匹配；收回截图权限后重跑，确认有可操作的原因提示。
5. 示例无论成功还是抛出 Python 异常，都会释放冻结帧并恢复原来的严格截图设置。默认不生成文件；显式保存后，从工程文件列表删除本例生成的 `api-vision-snapshot.png` 即可清理。

### 找色与比色格式必须区分

`compare_colors` 对每个点都使用绝对坐标，只有所有点满足时原生入口才返回 `True`。

`find_colors` / `find_all_colors` 会将每个坐标减去第一点的坐标，然后在区域内搜索相同的相对结构。因此可以使用两种等价格式：

- 直接复制工作台整组 `x,y,#颜色`，每个点都来自同一张截图的绝对坐标；搜索会把第一点归零。
- 先把所有点减去第一点，第一项写裸颜色 `#颜色`（等价于 `0,0,#颜色`），后续填写相对偏移。

不要把非零的绝对首点与已经归零的后续偏移混在同一列表。`-RRGGBB` / `-#RRGGBB` 表示逐通道容差，只在 RGB 空间生效。`color_space="hsv"` 用于色相 / 饱和度 / 亮度容差，`"lab"` 使用色差；`space` 参数是匹配点之间的最小距离，不是颜色空间。参数详见 [screen 参考](../API.md#screen)。

### 模板、等待和 OCR 的选择

| 入口 / 参数 | 使用时机 | 重要边界 |
| --- | --- | --- |
| `find_image(..., method="template")` | 真实模板与目标尺度接近 | 默认灰度匹配；`rgb=True` 额外区分颜色；无命中为 `None` |
| `method="multiscale"`、`scale_range=[最小比例, 最大比例]` | 模板尺度确实会变化 | 比例必须来自实际场景；范围越大通常耗时越多 |
| `method="feature"` / `"auto"` | 有纹理的目标缩放或旋转 | 扁平小图标可能没有足够特征；不能承诺一定识别 |
| `method="hash"` | 检查指定 `rect` 是否像某张模板 | 不是全屏滑动查找；实际区域和模板要有对应关系 |
| `wait_image(..., timeout=5, interval=0.3)` | 等待新画面出现 | 释放冻结缓存后使用；未出现返回 `None` |
| `image_state` / `wait_enabled` | 形状相同、颜色表示可用 / 不可用 | 模板从可用状态截取；结果为 `enabled` / `disabled` / `None` 或命中字典 |
| `ocr_find(pattern)` / `ocr_find_all(pattern)` | 从识别结果中筛选文字 | `pattern` 是 Python 正则，内部使用 `findall`，可用 `^...$` 限定整行；筛选结果的 `text` 会变成拼接后的匹配部分 |
| `ocr_wait(..., timeout=5, interval=0.3)` | 等待文字出现 | 一次 OCR 耗时、首次模型加载不由轮询间隔保证；不要在短时 eval 中启动长等待 |

`wait_image`、`wait_enabled`、`ocr_wait` 的 `timeout` 限制的是重试等待，不能中断一次已经开始的图像计算、OCR 或模型加载；不要将它解释为精确的硬实时上限。`ocr_click`、`ai_click` 会实际点击，初次验收使用只读查找。

OCR 引擎：`mlkit` 为默认入口；`paddle` 对应 v5，另有 `paddle_v4`、`paddle_v6t`、`paddle_v6s`。`auto` 尝试 v6 tiny，模型无法加载时回退到 ML Kit 并记一条提示。首次加载或下载耗时不等于稳定运行速度，离线设备先准备模型。

## 模型文件：预先准备，明确生命周期

`models.directory()` 是设备共享模型目录，`models.path(...)` 拼接其中的路径；工程资源使用 `system.R.res(...)`。`models.installed()` 列出文件信息，不等于模型可成功推理。

`models.fetch(url, name, sha256=..., timeout=...)` 会下载文件；给出完整预期 SHA-256 可校验内容。`models.paddle("v6t")` 会准备该版本的 det / rec / 字典并返回路径，缺少时联网下载。内置包按 `models.PADDLE` 的文件名与摘要核对，离线拷贝也必须使用对应文件；详情见 [模型管理说明](../API.md#screen)。用户自己的权重、字典与许可需要自行准备，示例不包含模型资产。

### 完整示例二：检查 ONNX 输入输出，再运行自己的张量

源码：[vision_model.py](../../examples/api/vision_model.py)。复制为工程 `__init__.py`，上传自己的 `.onnx` 文件。

1. 仅传 `model=<工程内模型相对路径>`，预期输出模型 `Inputs`、`Outputs`，然后说明没有输入张量；不会自动构造假输入或下载模型。
2. 根据模型契约完成颜色顺序、归一化、维度顺序等预处理，把真实输入保存成 float32 `.npy` 并上传。
3. 加入 `tensor=<工程内.npy相对路径>` 重跑。示例检查单输入、dtype、静态维度，然后打印输出名称、形状和 dtype；动态维度由你的模型契约决定。
4. 传错文件、dtype 或形状时应明确失败。`with onnx.Session(...)` 在正常返回或 Python 异常时关闭自己创建的会话。

`onnx.Session.run()` 接收一个 float32 输入，返回命名输出字典；它不会替你做图像预处理、分类标签映射或检测框解码。`run_first()` 取首个输出，`run_argmax()` 对首个浮点输出的最后一轴取最大项及分数。当前示例不适用于多输入模型。

### YOLO：用冻结图片做一次只读检测

下面也是完整的设备工程入口。先在图色工具用同一模型、同一张静止图片验证；参数中的 `model` 和 `image` 都是自己的工程内相对路径，没有默认模型或识别类别。

```python
from pathlib import Path
from xscript.android import onnx, screen, system, yolo

params = system.params()
root = Path(system.R.root()).resolve()
files = {}
for key in ("model", "image"):
    value = params.get(key)
    if not isinstance(value, str) or not value:
        raise ValueError("请传入工程内的 " + key + " 相对路径")
    file = Path(system.R.root(value)).resolve()
    if not file.is_relative_to(root) or not file.is_file():
        raise ValueError(key + " 文件未上传或不在本工程内")
    files[key] = file
if files["model"].suffix.lower() != ".onnx":
    raise ValueError("YOLO 需要受支持的 ONNX 检测模型")
try:
    frame = screen.imread(str(files["image"]))
    if frame is None:
        raise ValueError("图片无法解码")
    detector = yolo.load(str(files["model"]), names=params.get("names"))
    hits = detector.detect(image=frame, conf=0.5, max_det=20)
    print("检测数量：", len(hits))
    for hit in hits:
        print(hit.label, hit.confidence, hit.rect)
    if not hits:
        print("没有检测结果，请检查模型类别、图片与阈值")
except (onnx.OnnxError, OSError, RuntimeError, ValueError) as exc:
    print("检测失败：", exc)
    raise
```

YOLO 高层入口处理 letterbox、RGB / NCHW、归一化与检测框解码，支持仓库实现的 YOLOv5 / v8 / v11 检测导出和部分端到端检测输出，不支持任意 ONNX 任务。`names=` 可传类别列表、字典或 YAML 路径；省略时尝试模型元数据。`detect()` 无结果为 `[]`，`find(label=...)` 无结果为 `None`，`Detection.click()` 会实际操作设备，示例没有调用它。

`yolo.load()` 和 `onnx.load()` 会缓存对象；`Yolo` / `PaddleOcr` 内部也使用缓存会话。它们没有面向调用者的 `close()`，通常随脚本进程结束释放，运行中复用同一个模型。不要手工关闭 `detector.session` 后再调用缓存入口，否则可能拿到已经关闭的会话；需要显式管理独立会话时，用上面的 `onnx.Session` 示例。

`paddle.PaddleOcr(det, rec, keys=None, cls=None, ...)` 用于已有自定义 det / rec 模型和字典的进阶场景，`ocr(image=..., rect=..., confidence=...)` 返回 `OcrResult` 列表。普通业务用 `screen.ocr(engine=...)`，不要把底层模型构造代码复制成每一帧的新实例。

## 完整示例三：显式开启的 AI 识屏与智能体预览

源码：[vision_ai.py](../../examples/api/vision_ai.py)。默认只输出 `AI disabled`，没有网络请求。复制为工程 `__init__.py` 后：

1. 在设备脚本环境配置自己的 `XSCRIPT_AI_BASE_URL`、`XSCRIPT_AI_MODEL`，需要鉴权时配置 `XSCRIPT_AI_KEY`。base URL 含 API 前缀，例如服务自己的 `/v1`；请求最终到其 `/chat/completions`。电脑上的环境变量不会自动传到手机。
2. 明确允许把当前截图发送给该服务后，传 `enable_ai=true`、`mode="ask"`、`prompt=<你的问题>`。预期只打印模型回答；返回文本不是业务事实的自动证明。
3. 切到 `mode="find"` 并使用来自实际界面的目标描述，预期得到候选框或 `not found`。模型误识别和未命中都可能发生，示例不点击。
4. `mode="agent"` 预览你的目标，最多 3 步，`dry_run=True` 不执行动作；预览结束打印状态。**dry_run 仍会截图、发送请求并可能收费**，未执行动作也意味着画面通常不会按模型计划变化。
5. 错误时会显示 `AiError.status`（HTTP 状态码或 `None`）并结束；finally 停止本例 Agent、清除本次模块配置并恢复严格截图设置。不会清除你在设备环境中设置的变量。

`ai.config()` 本身只保存配置，调用 find / ask / Agent 才发请求；模块不把密钥写入文件，`ai.status()` 也不回显密钥。截图以 JPEG data URL 发给配置的服务；`rect=` 可限制发送范围，返回坐标会映射回原图。`coords="pixel"`、`"norm1000"`、`"ratio"` 要与服务约定一致，`"auto"` 只进行有限推断。

真正执行的 `agent.run` 默认允许点击、长按、滑动、返回和等待；输入、主页、最近任务需要显式动作白名单。`AgentResult.status` 为 `done` / `failed` / `max_steps` / `timeout` / `aborted`，`steps` 是每步记录。`max_steps` 限制请求次数，不是货币金额上限；单次价格、图片与文本大小由服务决定。`timeout` 在步骤之间检查，不能强制中断当前 HTTP 请求，服务请求另受 `ai.config(timeout=...)` 约束。

需要让用户停止时，从 UI 回调或另一个线程调用该实例的 `stop()`，或 `agent.stop_all()`；当前请求返回前仍可能等待，但停止后不会执行它回复的动作。初次验收只做只读查找或 dry_run，再在自己的测试页面验证真实动作和结果。

## 底层扩展与验证边界

`image` 提供颜色解析、图像格式转换和基础匹配；`feature` 提供 `keypoint_count`、`match`、`dhash`、`hash_similarity`。业务脚本优先使用 `screen` 的统一坐标和返回结构，只有已经明确数组布局、算法参数与模型输入时才直接调用底层模块。`CaptureError`、`Point`、`OcrResult` 从 `screen` 也可访问。

三份完整脚本及本页代码块经 Python 3.10 语法检查和实际源码签名核对；另执行 22 个主机 fixture 场景，验证缓存 / 严格模式恢复、冻结帧保存、无结果和异常、默认 AI 禁用、3 步 dry_run、静态 / 动态输入维度和 ONNX 会话关闭。fixture 使用实际图色引擎、Agent 循环和 Session 包装，但替换设备截图桥、模型服务回复和推理后端，禁止网络连接；这不代表真机或真实模型通过。真机验证应记录 App / 脚本版本、分辨率与方向、截图来源、模型 / 字典版本、识别引擎、输入样例、预期和实际结果。
