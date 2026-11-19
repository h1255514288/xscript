# XScript Python API

适用基线：仓库当前源码，设备 App / 运行时 v0.6.0；分类整理日期 2026-11-11。并行工作区的新工具未集成前，不属于当前 APK 已交付能力。

脚本运行在 XScript 应用内（Chaquopy，Python 3.10，内置 numpy、opencv、pillow、requests、pyyaml）。提供两套 API：

- `xscript.android.*`：原生 API，见下文。
- `ascript.android.*`：AScript 脚本的直接替换层。见 [AScript 兼容](#ascript-兼容)。

第一次写脚本先读 [完整示例与运行方法](API_EXAMPLES.md)，再按下面的分类查接口。本页短片段说明接口用法；完整示例包含全部导入、输入校验、失败处理和清理，源码在 [examples/api](../examples/api/README.md)。

## 分类导航

| 要做什么 | 模块与精确签名 | 使用说明与完整示例 |
| --- | --- | --- |
| 检查 / 申请权限 | [permission](../ide/python-stubs/xscript/android/permission.pyi) | [权限与交互](api/INTERACTION.md)；下文 [permission](#permission) |
| 点击、滑动、按键、输入 | [action](../ide/python-stubs/xscript/android/action.pyi)、[ime](../ide/python-stubs/xscript/android/ime.pyi) | [交互指南](api/INTERACTION.md)；[action](#action)、[ime](#ime) |
| 控件、关系与 XPath | [node](../ide/python-stubs/xscript/android/node.pyi) | [交互指南](api/INTERACTION.md)、[节点工作台](NODE_WORKBENCH.md)；[node](#node) |
| 截图、颜色、模板、OCR | [screen](../ide/python-stubs/xscript/android/screen.pyi) | [视觉指南](api/VISION.md)；[screen](#screen) |
| YOLO 与离线模型 | [yolo](../ide/python-stubs/xscript/android/yolo.pyi)、[models](../ide/python-stubs/xscript/android/models.pyi)、[paddle](../ide/python-stubs/xscript/android/paddle.pyi)、[onnx](../ide/python-stubs/xscript/android/onnx.pyi) | [模型准备、推理与生命周期](api/VISION.md)；[yolo](#yolo目标检测) |
| 自有视觉服务与智能体 | [ai](../ide/python-stubs/xscript/android/ai.pyi)、[agent](../ide/python-stubs/xscript/android/agent.pyi) | [显式启用 AI 示例](api/VISION.md)；下文 AI 识屏 / 智能体 |
| 窗口、对话框、画布 | [ui](../ide/python-stubs/xscript/android/ui.pyi) | [交互指南](api/INTERACTION.md)；[ui](#ui) |
| 按键、通知、节点事件 | [event](../ide/python-stubs/xscript/android/event.pyi) | [有时限的订阅与注销](api/INTERACTION.md)；[event](#event) |
| 资源、设备、参数、存储、运行配置、定时任务 | [system](../ide/python-stubs/xscript/android/system.pyi) | [工程与设备服务](api/SERVICES.md)；[system](#system)、[定时任务](#运行选项与定时任务) |
| 云控消息与依赖管理 | [cloud](../ide/python-stubs/xscript/android/cloud.pyi)、[pip](../ide/python-stubs/xscript/android/pip.pyi) | [服务指南](api/SERVICES.md)；[云控协议](CLOUD.md) |
| 定位、坐标转换、传感器、只读短信 | [location](../ide/python-stubs/xscript/android/location.pyi)、[coords](../ide/python-stubs/xscript/android/coords.pyi)、[sensor](../ide/python-stubs/xscript/android/sensor.pyi)、[sms](../ide/python-stubs/xscript/android/sms.pyi) | [权限、订阅与数据边界](api/SERVICES.md)；[location](#location定位与坐标转换) |
| 在内存图片上做底层处理 | [image](../ide/python-stubs/xscript/android/image.pyi)、[feature](../ide/python-stubs/xscript/android/feature.pyi) | [视觉指南](api/VISION.md)；一般脚本优先使用 `screen` |
| 迁移已有 AScript 工程 | `ascript.android.*` | [模块状态](#模块状态)、[明确未实现](#明确未实现)、[兼容实现说明](ASCRIPT_RECONSTRUCTION.md) |
| 从电脑 / IDE 调用设备 | 设备 HTTP、MCP | [HTTP 分类与完整客户端](api/HTTP.md)、[设备契约](../protocol/openapi.yaml)、[MCP](../ide/mcp-server/README.md) |
| 接入管理后台 | FastAPI 管理 API、云控 WebSocket | [HTTP 指南](api/HTTP.md)、[后台说明](../backend/README.md)；后台 `/api/docs` 与设备端口分开 |

精确签名链接指向从运行时生成的类型存根，包含函数默认值、类方法和再导出接口；不手工维护第二份签名表。`tree` / `xpath` 是节点查询底层实现，一般通过 `node.Selector` 使用，不作为新的设备通道。代码目录中出现的辅助类也不等于推荐脚本入口。

## 通用约定

- 设备示例放进工程 `__init__.py`，在 XScript 内运行；电脑只能直接运行 HTTP 客户端等明确标记为 PC 的例子。普通 Python 安装无法替代 Android 桥接。
- 资源路径用 `system.R.root/res/img/ui`，工程模块用相对导入。运行参数由 `system.params()` 读取；控件条件、模板与采色值先在实际界面观察后提供。
- `Node` 是查询快照；页面变化后重新查找。原生 `find()` 未命中为 `None`，`find_all()` 为 `[]`；兼容层差异见 [AScript 兼容](#ascript-兼容)。
- `action` / `Node` 动作返回成功，只能证明请求已处理；业务结果仍要重新查询确认。`Selector.click/input/scroll` 先排队，在 `find/find_all/exists` 查询时才执行；只读测试不要挂动作。
- 各接口的秒 / 毫秒单位以签名说明为准：查询 `timeout/interval` 为秒，手势 `dur` 为毫秒。超时限制轮询等待，无法中断已开始的设备桥接、OCR 或网络调用。
- 事件、定位、输入法、窗口与截图缓存有生命周期。示例只注销自身订阅，并用 `finally` 释放资源或恢复本例修改的设置。

坐标为当前屏幕方向下的像素。矩形为 `[left, top, right, bottom]`。PC 端自动补全位于 `ide/python-stubs/`。MCP 工具 `get_module_apis` / `search_api` 提供同一份 API 目录（`ide/mcp-server/xscript_mcp/api_catalog.json`，由 `scripts/gen_api_catalog.py` 生成：签名取自 stub，说明、返回类型和类方法写在 `scripts/api_catalog_src.json`；运行时新增或删除公开函数后，要在该文件里登记或列入 `omit`，否则 CI 的 `--check` 失败）。

## 能力状态与兼容边界

文档只描述仓库当前已经存在并可由代码或测试证明的能力。标记为“未实现”的项目不能通过兼容层调用，也不会在示例中虚构替代接口。

| 分类 | 当前状态 | 说明 |
| --- | --- | --- |
| 原生 `xscript.android.*` | 已实现 | 以本页 API 和运行时实现为准，部分能力需要无障碍、Root、截图或悬浮窗权限 |
| `ascript.android.*` 兼容层 | 部分实现 | 已覆盖的模块可直接迁移；差异和限制见本页末尾 |
| HID 硬件通道 | 未实现 | `action.Hid` 当前不是 ESP32/PC 虚拟鼠标通道，不应当作真实 HID 使用 |
| AScript V4 密文脚本 | 未实现 | `--protect` 仅打包 Python 字节码，提高复制门槛，不等同于 V4 加密 |
| 脚本热更新 | 已实现（需配置） | 需要后台更新地址、channel、公钥和版本码；启动时及定期检查，脚本运行中不替换 |
| APK 升级 | 已实现（需配置） | 需要后台公告/更新地址；系统安装器仍需要用户确认，不能静默安装 |

## 运行模式

首页的 **运行模式**（`PUT /settings {"run_mode": ...}`）决定手势和节点操作使用的通道：

| 模式 | 手势 | 节点树 | 截图 |
| --- | --- | --- | --- |
| `auto`（默认） | 无障碍，回退到 root | 无障碍，回退到 root | 无障碍，回退到 root `screencap` |
| `accessibility` | 仅无障碍 | 无障碍 | 无障碍 |
| `root` | 通过 `su` 执行 `input` / `sendevent` | `uiautomator dump` | `screencap` |

无障碍截图为黑屏时，截图引擎会自动切换到 root。MuMu 就是这种情况。MuMu 也没有自带 `uiautomator`，所以在 MuMu 上 root 模式没有节点树。

## permission

```python
from xscript.android import permission

if not permission.has(permission.ACCESSIBILITY_SERVICE):
    print("请开启 XScript 无障碍服务后重试")
# 交互式申请：permission.request(permission.READ_SMS, timeout=30)
```

`has(key)` / `is_granted(key)` 返回布尔值；`request(key, timeout=60)` 返回 `GRANTED=1`、`DENIED=0`、`TIMEOUT=-1` 或 `UNSUPPORTED=-2`。不要用 `bool(request(...))` 判断授权，因为负值也为真。无障碍、悬浮窗等设置权限会打开设置页后返回 `DENIED`，用户返回后应重新检查 `has()`；不会自动替用户授权。`ensure()` 返回布尔值，`list_all()` 查询声明与实际状态。完整交互流程见 [权限示例](api/INTERACTION.md)。

文件读写的 `MANAGE_EXTERNAL_STORAGE`（`manage_storage`）按系统版本处理：Android 8–10 检查并申请旧版文件读取和写入运行时权限；Android 11 及以上检查所有文件访问授权并打开相应设置页。旧版永久拒绝后也可能转到应用设置，返回后需重新检查。`STORAGE` / `storage` 仍仅代表 `READ_EXTERNAL_STORAGE`，不会自动包含写入权限。

## action

```python
from xscript.android import action

action.click(540, 1200)              # 也接受 Point / (x, y) / 含 center_x、center_y 的字典
action.long_click(540, 1200, dur=800)
action.swipe(100, 1500, 100, 500, dur=300)
action.path([(100, 100), (300, 300), (500, 100)], dur=500)
action.gesture([                      # 多指手势，各笔画并行执行
    {"points": [(300, 800), (300, 400)], "duration": 400},
    {"points": [(700, 800), (700, 400)], "duration": 400},
])
action.input("hello")                # 向获得焦点的输入框（或第一个可编辑输入框）设置文本
action.Touch.down(500, 500); action.Touch.move(500, 900); action.Touch.up(500, 900)
action.Key.back(); action.Key.home(); action.Key.recents(); action.Key.notifications()
action.Key.code(66)                  # 原始 keyevent（root）
```

## node

```python
from xscript.android import node

n = node.Selector().text("搜索").find(timeout=5)       # Node 或 None
if n:
    n.click()
    n.set_text("wifi")

node.Selector().id("com.android.settings:id/search").clickable().find()
node.Selector().text_contains("网络").find_all()
node.Selector().regex().text("^Wi.?Fi$").exists()
node.Selector().text("Network").parent(1).child(1).find()   # 直接父节点的第一个子节点
node.Selector().type("EditText").input("abc").find()       # 查询时输入到第一个匹配项
node.Selector().text("加载中").wait_gone(timeout=10)
```

过滤条件：`text`、`text_contains`、`text_matches`、`id`、`desc`、`desc_contains`、`type`、`hint`、`package`、`class_path`、`path`、`depth`、`child_count`、`filter(fn)`。布尔过滤条件：`clickable`、`long_clickable`、`editable`、`enabled`、`visible`、`checkable`、`checked`、`focusable`、`focused`、`scrollable`、`selected`。节点关系：`parent`、`child`、`brother`、`descendant`。`within(node)` 限定普通字段查询的子树；当前 XPath 查询不应用此 scope，需要在 XPath 表达式内限定路径或条件。

带 `timeout` 的 `find`/`find_all`/`exists`/`wait_gone` 默认每 0.25 秒重查一次，可用 `interval=` 调整（如 `wait_gone(timeout=10, interval=1)`）；最后一次等待按剩余时间截短，但正在执行的设备查询可能使总耗时超过 `timeout`。`parent()` 是所有祖先，`parent(1)` 是直接父节点；`child(1)` 是第一个子节点，`child(-1)` 是最后一个；关系序号不是从 0 开始。

`Selector(mode=0)` 在精简树中搜索（与 `GET /ui-tree?mode=0` 相同）。`mode=1` 在完整树中搜索。

`Selector(xpath=...)` 接受 XPath 1.0 表达式。之后链式调用的过滤条件会进一步缩小 XPath 的结果。

```python
node.Selector(xpath="//TextView[@text='开发者']").find()
node.Selector(xpath="//*[contains(@text,'网络') and @clickable='true']").find_all()
node.Selector(xpath="(//Button)[last()]").click().find()
node.Selector(xpath="//*[@text='WLAN']/following-sibling::Switch[1]").find()
node.Selector(xpath="//LinearLayout[.//Switch[@checked='true']]").find_all()
```

- 路径：`/`、`//`、`.`、`..`、`*`，以及轴 `child`、`descendant(-or-self)`、`parent`、`ancestor(-or-self)`、`self`、`following-sibling`、`preceding-sibling`。名称测试可匹配短类名（`TextView`）或完整类名。
- 谓词：`[2]`、`[last()]`、`[position()<3]`、`= != < <= > >=`、`and` / `or` / `not()`、作为存在性测试的嵌套路径、`(expr)[n]` 分组，以及 `|` 并集。
- 函数：`text()`、`contains`、`starts-with`、`ends-with`、`matches`（Python 正则 search）、`string-length`、`normalize-space`、`concat`、`count`、`position`、`last`。
- 属性：`text`、`resource-id` / `id`、`content-desc` / `desc`、`class` / `type`、`package`、`hint`、`bounds`（`[l,t][r,b]`）、`index`（在兄弟节点中的序号，从 0 开始）、`depth`、`child-count`，以及各标志位（`clickable`、`checked`、`enabled` 等），取值为 `"true"` / `"false"`。

`Node` 字段：`path`、`id`、`text`、`desc`、`type`、`rect`、`clickable`、`editable`、`enabled`、`left`/`top`/`right`/`bottom`、`width`/`height`，以及 `center_x`/`center_y`。

## ime

`ime` 面向当前获得焦点的输入框；与 `Node.set_text()` 的节点替换方式不同。`status()` / `is_active()` 检查 XScript 输入法，`switch()` 请求切换，`restore()` 恢复切换前的输入法；无 Root 时需要用户在系统界面启用并选中。

```python
from xscript.android import ime

if ime.is_active():
    print("输入法已就绪；确认焦点后可调用 commit / set_text")
else:
    print("请启用并选中 XScript 输入法")
```

`commit(text)` 在光标处插入，`set_text(text)` 替换整个输入框，`delete(before=1, after=0)`、`clear()`、`enter()`、`key(code)` 操作当前焦点；未激活时抛 `ImeNotActive`，返回 `False` 时也不能当作输入成功。带唯一节点校验与恢复的完整流程见 [交互指南](api/INTERACTION.md)。

## screen

```python
from xscript.android import action, screen, ui

screen.capture()                     # 设备上的 PNG 路径
img = screen.capture_cv()            # BGR numpy 数组（可传入 rect）
screen.capture_pil([0, 0, 540, 960])
w, h = screen.size()   # 整个屏幕（含状态栏和导航栏），与截图、点击坐标一致；随横竖屏变化

screen.get_color(100, 200)           # '#rrggbb'
screen.compare_colors("100,200,#ff0000|120,200,#00ff00-101010", sim=0.9)
p = screen.find_colors("#ff0000|20,0,#00ff00", rect=[0, 0, 1080, 1200])   # Point(x, y) 或 None
screen.find_all_colors("#ff0000", max_num=10)
screen.find_colors("#1a66e0", color_space="hsv")               # 屏幕变暗 / 夜间模式也能找到
screen.find_colors("#1a66e0", color_space="lab", tolerance=6)  # 按人眼色差（ΔE）找
screen.count_color("#1a66e0|#2a70e8", rect=[0, 0, 1080, 400])  # 区域内匹配的像素数
screen.find_color_blobs("#e03c1a", min_area=200)                # 色块：[{rect, center_x, center_y, area, fill}]，大的在前
screen.dominant_colors(rect=[0, 0, 1080, 400], k=3)             # 主色：[{color: '#rrggbb', rgb, ratio}]

hit = screen.find_image("res/img/btn.png", confidence=0.85)
# {'result': (cx, cy), 'rect': [l, t, r, b], 'center_x': .., 'center_y': .., 'confidence': .., 'index': 0,
#  'quad': [[x, y] × 4], 'angle': 0.0, 'scale': 1.0, 'method': 'template'}
screen.find_all_images(["a.png", "b.png"], maxcnt=5, scale_range=[0.8, 1.2])
screen.find_image("res/img/banner.png", method="auto")      # 先模板匹配，找不到再用特征点（可缩放、旋转）
screen.find_image("res/img/banner.png", method="feature")   # 只用特征点：hit["angle"]、hit["scale"]、hit["quad"]
screen.find_image("res/img/page.png", rect=[0, 0, 1080, 300], method="hash")   # 这块区域是不是这张图
screen.wait_image("res/img/btn.png", timeout=10)            # 等到图片出现 → hit 或 None
screen.image_state("res/img/claim.png")                     # "enabled" 正常颜色 / "disabled" 变灰或变色 / None 不在屏幕上
hit = screen.wait_enabled("res/img/claim.png", timeout=30)  # 等「领取」按钮从灰色变亮
if hit:
    action.click(hit["center_x"], hit["center_y"])

st = screen.capture_status()         # {'ok': True, 'source': 'projection', 'lost': False, 'reason': ''}
if not st["ok"]:                     # 长时间运行前先检查：不能截图时提示用户，而不是一路找不到
    ui.toast(st["reason"])           # 例如「截图失败：系统录屏授权已失效……请……重新授权」
    raise SystemExit

screen.strict_capture(True)          # 可选：截图失败时直接报错，而不是让找图一直返回空
try:
    screen.find_image("res/img/ok.png")
except screen.CaptureError as e:     # RuntimeError 的子类，消息里写着怎么修
    ui.toast(str(e))

with_cache = screen.cache(True)      # 冻结一帧，供多次查找使用
screen.cache(False)

for r in screen.ocr(rect=[0, 0, 1080, 400]):
    print(r.text, r.confidence, r.rect, r.center_x, r.center_y)   # 也可用 r["text"]
screen.ocr_find(r"^确定$")
screen.ocr_wait("登录", timeout=10)                # 默认每 0.3 秒识别一次，interval= 可调
screen.ocr_click("同意")
```

颜色模式要区分操作：`find_colors` / `find_all_colors` 会先将各项坐标减去第一点，按相对位置搜索，因此可以传工作台导出的同帧绝对点列表；也可将第一项写成裸色 `#rrggbb`（坐标为 0,0），后续才直接是相对锚点的偏移。`compare_colors` 的每一项 `x,y,#rrggbb` 始终是绝对坐标。可选的 `-rrggbb` 设置每通道容差（仅 `color_space="rgb"`）；完整示例见 [视觉指南](api/VISION.md)。

颜色空间：`compare_colors`、`find_colors`、`find_all_colors`、`count_color` 都有 `color_space` 和 `tolerance` 参数，默认 `"rgb"`，行为和以前一样。`find_colors` 原有的 `space` 参数仍是结果之间的最小距离（AScript），颜色空间用 `color_space`。

| color_space | tolerance | 不传 tolerance 时由 `sim` 换算（sim=0.9） | 适合 | 全屏耗时（模拟器，1080×2400） |
|---|---|---|---|---|
| `"rgb"`（默认） | 每通道 ±（整数，或 `(dr, dg, db)`） | ±25 | 颜色固定的界面 | 1 点约 1.5ms |
| `"hsv"` | `(dh 度, ds, dv)`，色相首尾相接，S/V 为 0–255；灰色（饱和度很低）时不看色相 | `(10, 60, 80)` | 亮度会变：变暗、夜间模式、渐变按钮 | 约 3ms |
| `"lab"` | ΔE（CIE76，约 2.3 人眼刚能分辨） | 12 | 按人眼色差找，误匹配最少 | 约 9ms |

`find_color_blobs(color, rect=None, sim=0.9, color_space="hsv", tolerance=None, min_area=50, max_num=0)` 用连通域找色块，`color` 可用 `|` 连接多个颜色，`fill` 为面积占外接矩形的比例（1.0 为实心矩形）；全屏约 5ms。`dominant_colors(rect=None, k=3)` 在 Lab 空间用 k-means 取主色（区域抽样到约 2 万像素，随机种子固定，结果稳定）；全屏约 13ms。

截图状态：`capture_status()` 返回 `ok`（现在能否截图）、`source`（将使用的方式：`projection` 系统录屏、`accessibility` 无障碍截图、`root`，不能截图时为空）、`lost`（系统录屏授权在重启或被系统收回后失效）和 `reason`（不能截图时该怎么做）。截图失败时找图找色只会返回空结果，所以长时间运行的脚本最好在开头检查一次。

截图失败时的行为：默认和以前一样，`capture()` / `capture_cv()` / `capture_bitmap()` 返回 `None`，`find_*` / `ocr*` 返回 `None` / `False` / `[]`，脚本不会因此中断；同时在日志里写一次原因和修法（每次截图恢复后重新计数）。**变化**：以前只有截图权限失效或没有可用方式时才写这条日志，现在原因不明（例如锁屏、安全页面禁止截图）时也会写一条，`screen.capture()` 和 OCR 截屏失败也会写。想让脚本在截图失败时立刻停下，调用 `screen.strict_capture(True)`：之后上面这些调用在截不到屏幕时抛出 `screen.CaptureError`（`RuntimeError` 的子类，消息就是修法）；传入图片的调用（`find_image(..., image=img)` 等）不受影响。这个开关默认关闭，每次运行开始时都会恢复为关闭，返回值是之前的设置。不想改代码时，可以在手机上小程序详情页的运行选项里打开 **截图失败时停止脚本**（或 HTTP `PUT /projects/<名称>/config {"strict_capture": true}`）：之后每次运行开始时自动打开严格模式，日志里会写一行「xscript: 截图失败时停止脚本（运行选项已开启）」；代码里再调用 `screen.strict_capture(False)` 仍然可以关掉。

按钮状态：`image_state(template, rect=None, confidence=0.9, image=None)` 先按灰度形状找图，再比较找到的区域和模板的颜色（同 `rgb=True` 的色度校验）。模板请从按钮可用（彩色）时截取。`wait_enabled` 和 `wait_image` 跟 `ocr_wait` 一样每 `interval` 秒（默认 0.3）看一次，超时时最后再看一次。

模板匹配默认使用灰度，`rgb=True` 时使用 H+S，并对每个候选结果再做两项校验：灰度形状要达到同样的 `confidence`，颜色（Lab 的 a/b 色度，与亮度无关）的平均差不能超过 `max(8, (1 - confidence) × 150)`（0.9 时为 15）。所以 `rgb=True` 能区分彩色图标和它的灰色（不可用）版本或换了色相的版本，屏幕变暗时仍能找到。透明 PNG 像素会被屏蔽。`scale_range` 先在按对数间隔（约 12%）取值的缩放比例上粗搜，再在最佳几个候选附近细搜比例（精确到模板长边约 1 像素），所以落在两个粗搜步长之间的比例（如 0.8 倍）也能以高置信度找到，并保留最佳结果。大模板会经过由粗到精的匹配流程。模板可以是路径（相对路径基于项目解析）、numpy 数组，或二者组成的列表。

`method` 选择找图方式（不传时和以前一样：模板匹配，给了 `scale_range` 就是多尺度）：

| method | 做法 | 适合 | 设备耗时（模拟器，1080×2400） |
|---|---|---|---|
| `None` / `"template"` | 模板匹配（灰度 NCC），`scale_range` 时多尺度 | 按钮、图标，和截图时大小一致 | 9–70ms |
| `"multiscale"` | 模板匹配，`scale_range` 默认 0.5–2.0 | 不同分辨率的设备 | 50–180ms |
| `"feature"` | ORB 特征点，不行再 SIFT，MAGSAC 拟合单应矩阵，再把找到的区域变换回模板大小用 NCC 打分 | 被缩放、旋转的有纹理目标（卡片、横幅、带文字的大块） | 约 15ms（ORB）/ 80ms（SIFT） |
| `"auto"` | 先模板匹配，没找到的模板再用特征点 | 推荐：大小、角度可能变化时 | 命中同模板；缩放/旋转时 60–125ms |
| `"hash"` | 比较 `rect` 区域与模板的 dHash（不滑动搜索） | 判断“当前是不是这个界面” | 约 1ms |

特征点结果的 `confidence` 和模板匹配一样是 NCC 分数，所以阈值含义不变；另外带 `quad`（模板四个角在屏幕上的位置，从左上角顺时针）、`angle`（度，逆时针为正）、`scale`、`inliers`，`method` 为 `"feature:orb"` 或 `"feature:sift"`。特征点需要纹理：纯色小图标几乎没有特征点，`"feature"` 会直接返回 None（约 1ms），所以推荐用 `"auto"`。`"feature"` 每个模板最多返回 1 个结果。

OCR 引擎：

- `mlkit`（默认）：Google ML Kit（中文和拉丁文），内置。首次调用会加载模型，约 1 秒。
- `paddle`：基于 ONNX Runtime 的 PP-OCRv5。识别小号中文更准，并且能在 ML Kit 无法工作的模拟器上运行。模型（约 22 MB）在首次使用时下载，来源为 ModelScope，Hugging Face 作为备用，并会校验固定的 SHA-256 哈希值。`paddle_v4` 使用 PP-OCRv4。
- `paddle_v6t` / `paddle_v6s`：PP-OCRv6 tiny（约 6 MB）/ small（约 31 MB），官方 ONNX 导出，同样首次使用时下载并校验 SHA-256。字典来自识别模型的 `inference.yml`，下载后另存为 `keys.txt`。检测后处理用 v6 自己的参数（thresh 0.2、box_thresh 0.4、unclip 1.4），可以用 `paddle.engine("v6t", thresh=...)` 覆盖。v6 没有方向分类模型，倒置 180° 的文字行请用 `paddle`。
- `auto`：用 PP-OCRv6 tiny。模型下载或加载失败（离线、没有 onnxruntime）时退回 ML Kit，只提示一次。

合成手机界面测试集上的结果（32 屏、614 行、5614 字，中英文混排，含深色、彩色卡片和低对比度；“退化”指 JPEG q35 加 0.6 倍缩小、模糊或噪声）。耗时是 Apple Silicon Mac 上的 arm64-v8a 模拟器（4 核，4 线程）识别整屏 1080×2400 的中位数：

| 引擎 | 字准确率 | 整行全对 | 退化后字准确率 | 退化后整行全对 | 中位耗时 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `mlkit` | 96.1% | 72.2% | — | — | 47 ms |
| `paddle`（v5） | 99.6% | 97.7% | 98.2% | 91.0% | 347 ms |
| `paddle_v6t` | 99.9% | 99.2% | 99.8% | 98.1% | 138 ms |
| `paddle_v6s` | 99.95% | 99.5% | 99.9% | 99.4% | 378 ms |

建议：需要 PaddleOCR 时用 `paddle_v6t`（比 v5 快约 2.5 倍、错字更少）；小字、模糊画面要求更高时用 `paddle_v6s`。为了兼容，`paddle` 仍指 PP-OCRv5，默认引擎仍是 `mlkit`。

```python
screen.set_ocr_engine("paddle_v6t")              # 所有 ocr* 调用的默认引擎
screen.ocr(engine="auto", confidence=0.6)        # 或按次指定
```

离线设备：把文件放到 `models.directory()/paddle/<版本>/`（例如用 `adb push`，或 `PUT /models/paddle/v5/<file>`）。v5 用原文件名；v6（`v6t` / `v6s`）是 `det.onnx`、`rec.onnx`、`rec.yml`，见 `models.PADDLE`。

### AI 识屏（`screen.ai_find` / `screen.ai_ask`）

接任意 OpenAI 兼容的 `/chat/completions` 视觉模型（通义千问 Qwen-VL、GPT-4o、本地 vLLM / Ollama 等）。密钥由使用者自备，可在脚本里传入，或设置环境变量 `XSCRIPT_AI_BASE_URL` / `XSCRIPT_AI_KEY` / `XSCRIPT_AI_MODEL`；本模块不会把密钥写到磁盘，`ai.status()` 也不返回密钥。

```python
from xscript.android import ai, screen
ai.config()  # 从 XSCRIPT_AI_BASE_URL / XSCRIPT_AI_MODEL / XSCRIPT_AI_KEY 读取自有服务配置
hit = screen.ai_find("红色的关闭按钮")        # {'text', 'rect', 'center_x', 'center_y', 'confidence'} 或 None
screen.ai_click("同意并继续", timeout=10)
screen.ai_ask("当前是不是登录页？只回答是或否")   # 返回文本
screen.ai_find_all("商品卡片", rect=[0, 300, 1080, 1800], limit=10)
```

截图会按 `image_tokens`（默认 1024，单位 32×32 块）缩放后以 JPEG data URL 上传，只发送 `rect` 范围内的像素。模型返回的框默认按上传图像素解析，`coords="norm1000"`（Qwen2-VL 风格 0–1000）、`"ratio"`（0–1）、`"auto"` 可选；结果会映射回屏幕坐标。回复里的 ```json 代码块、`<think>` 段和多余文字会被忽略。失败时抛 `ai.AiError`（`status` 为 HTTP 状态码或 None）。AScript 的 `asai`（`/vision/locate`、`/vision/ask` 协议）保持不变。

### AI 智能体（`agent.run`）

给一个目标，模型自己看屏幕、决定下一步、执行，直到完成。每一步截一张图，连同目标和最近几步发给 `ai.config()` 选定的模型，模型回复一个 JSON 动作。

```python
from xscript.android import ai, agent
ai.config()  # 需要先配置自有服务；dry_run 仍会发送截图并产生模型请求
res = agent.run("检查当前测试页面", max_steps=3, timeout=30, dry_run=True)
print(res.status, res.message)        # done / failed / max_steps / timeout / aborted
for s in res.steps:                    # 每一步：step、action、reason、ok、error
    print(s)

a = agent.Agent("检查当前测试页面", max_steps=3, timeout=30, dry_run=True)
# 在悬浮窗按钮或另一个线程里：a.stop() 或 agent.stop_all()
a.run()
```

- **动作白名单：** 默认只允许 `click`、`long_click`、`swipe`、`back`、`wait`；`input`、`home`、`recents` 要在 `actions=` 里显式放开（`agent.ACTIONS` 为全部）。`done` / `fail` 始终可用。只有白名单里的动作会写进提示；模型返回白名单外的动作一律拒绝，不会执行。
- **安全检查：** 坐标必须是数字且落在截图范围内（按 `ai.config` 的 `coords` 换算，再映射回屏幕；`rect=` 只截取并操作该区域）；`input` 文本限 500 字；`wait` 最长 10 秒。被拒绝的一步会写进下一轮的历史，让模型自己纠正；连续 `max_invalid`（默认 3）次无效回复就以 `failed` 结束。
- **限制与停止：** `max_steps`（默认 20，最多 200）限制步骤 / 模型请求次数，不是金额上限；费用取决于模型计价、图像和文本大小。`timeout`（默认 300 秒）在步骤间检查，不能中断已经开始的 HTTP 请求；单次请求另受 `ai.config(timeout=...)` 控制。`stop()` / `stop_all()` 请求停止后，当前模型回复的动作不会执行；`wait` 和步间等待会被打断。`dry_run=True` 不执行动作，仍发送截图并调用模型。
- **日志与调试：** 默认每一步打印一行 `[agent] 2/15 {"action": "back"} ok (关闭弹窗)`，`log=False` 关闭；`on_step=` 回调拿到每一步的记录；`dry_run=True` 只问模型不执行动作。401 / 403 等请求错误直接抛 `ai.AiError`，5xx 和 429 计为一次无效回复后重试。

## yolo（目标检测）

```python
from xscript.android import yolo, models, screen, system

model = yolo.load(system.R.res("best.onnx"))            # 或 models.path("best.onnx")
for d in model.detect(conf=0.5):                         # 当前屏幕；可传 image=、rect=、classes=
    print(d.label, d.confidence, d.rect, d.center_x, d.center_y)
hit = model.find("按钮")                                  # 某一类别中最佳的检测结果
if hit:
    hit.click()
screen.detect("res/best.onnx", conf=0.5)                 # 一次性调用形式
```

- **模型：** Ultralytics YOLOv5 / v8 / v11 检测模型的 ONNX 格式导出，以及端到端导出（[N, 6] 输出：v10、`nms=True`）。类别名称和输入尺寸取自 Ultralytics 写入的模型元数据。否则需传入 `names=`（列表、`{id: name}` 或 `data.yaml` 路径）和 `imgsz=`。
- **从标注到模型：** 在标注工具中导出数据集，然后执行 `yolo detect train data=data.yaml model=yolo11n.pt imgsz=640`，再执行 `yolo export model=runs/detect/train/weights/best.pt format=onnx imgsz=640`。把 `best.onnx` 放到项目的 `res/` 中，或用 MCP 的 `upload_model` 工具上传。
- **速度：** 首次调用之后，YOLO11n 在 640 输入尺寸下于 MuMu（arm64，6 核）上每帧约 135 ms。`accel="nnapi"` 会尝试使用 Android NNAPI，失败时回退到 CPU。
- **自定义模型：** `xscript.android.onnx.load(path)` 返回原始会话（`run(tensor)`、`run_argmax`、`inputs`、`outputs`、`metadata`），适用于任意 float32 ONNX 模型。

## pip（运行时安装包）

```python
from xscript.android import pip
pip.install("schedule", "pymysql==1.1.1")
pip.list(); pip.uninstall("schedule")
```

项目中的 `requirements.txt` 会在 `__init__.py` 运行前自动安装。只安装缺失的包，所以只有首次运行需要联网。

- **纯 Python 包：** 来自 PyPI 的 wheel（`py3-none-any`），清华镜像作为备用，也可通过 `index_url=` 指定。
- **含 C 扩展的包：** 只能来自 Chaquopy 的 Android 索引（约 140 个包，包括 pandas、scipy、lxml、cryptography、cffi 和 pycryptodome）。其共享库会自动加载。
- **仅提供源码的包：** 无法在手机上构建。
- **内置包：** APK 自带的包（numpy、opencv、pillow、requests、pyyaml、packaging）永远不会被替换。Pillow 是 11.0.0；为兼容旧脚本，`Image.ANTIALIAS`、`ImageDraw.textsize()`、`font.getsize()` 等 Pillow 10 删掉的写法仍然可用。
- **存放位置：** 包存放在应用私有存储中，应用更新后仍会保留。HTTP：`GET /packages`、`POST /packages`。MCP：`pip_install`、`pip_list`、`pip_uninstall`。

## cloud（云控）

```python
from xscript.android import cloud, system
cloud.send({"gold": 180})                 # 本设备的看板数据

@cloud.on_message
def on_msg(data):
    print(data)

system.params()                           # 云控 app_run "param"
```

命令集、通信协议和参考服务端见 [CLOUD.md](CLOUD.md)。

## location（定位与坐标转换）

定位订阅与 AScript 共用同一套实现（`request` / `get_last` / `close` / `mock`），手机给出的坐标是 WGS84。
在国内，高德、腾讯地图用 GCJ-02，百度用 BD-09。下面这些转换函数是纯 Python，不需要设备，参数和返回值都是 `(lon, lat)`（度）：

```python
from xscript.android import location

loc = location.get_last()                      # 最近 WGS84 位置或 None；需先有订阅/定位结果
if loc is not None:
    lon, lat = loc.getLongitude(), loc.getLatitude()
    print(location.from_wgs84(lon, lat))        # → GCJ-02（默认，高德 / 腾讯）
    print(location.from_wgs84(lon, lat, "bd09"))  # → BD-09（百度）
location.to_wgs84(116.404, 39.915, "bd09")     # 百度坐标 → WGS84
location.convert(116.404, 39.915, "gcj02", "bd09")
```

- `convert(lon, lat, from_type, to_type)`：任意两种之间转换。`to_wgs84` / `from_wgs84` 是它的简写。
- 两两直接转换：`wgs84_to_gcj02`、`gcj02_to_wgs84`、`gcj02_to_bd09`、`bd09_to_gcj02`、`wgs84_to_bd09`、`bd09_to_wgs84`。
- 类型名不区分大小写，也接受别名：`gps`；`gcj` / `amap` / `gaode` / `tencent`；`bd09ll` / `baidu`（`coord_type(name)` 返回规范名）。无法识别时抛 `ValueError`。
- 中国境外 GCJ-02 与 WGS84 相同，原样返回。GCJ-02 → WGS84 用迭代反解，国内误差远小于 1 米。
- `ascript.android.location` 中有同名函数，行为相同。

## system

```python
from xscript.android import system

system.open("com.android.settings"); system.open("设置")
system.current_app()                 # {'packageName': .., 'activity': ..}
system.wait_for_package("com.tencent.mm", timeout=30)
system.stop_app("com.example")       # root
r = system.shell("dumpsys battery")  # ShellResult(code, out, err, ok)
system.device(); system.battery(); system.memory()
system.clipboard_set("x"); system.clipboard_get()
system.KeyValue.save("k", 1); system.KeyValue.get("k", 0)
system.R.img("btn.png")              # <project>/res/img/btn.png
system.toast("hi"); system.vibrate(200); system.speak("完成")
system.exit()
system.reboot(delay=5)               # 结束本次运行，5 秒后重新启动项目
```

### 运行选项与定时任务

每个项目有两个运行选项，也以开关形式显示在应用内的项目页面上（小程序列表 → 项目）：

- **开机自启**（`Config.set_auto_run`）：设备开机后，待无障碍或 root 就绪（最多 60 秒）即启动该项目。每台设备只能有一个开机项目，所以在一个项目上开启会清除上一个项目的该设置。
- **停止后重新运行**（`Config.set_stop_re_run`）：项目退出或崩溃 3 秒后重新启动。从应用、悬浮按钮、HTTP 或 MCP 发起的停止不会触发它。连续 5 次均在 10 秒内退出后，会暂停重新运行，直到下次手动启动。

```python
from xscript.android import system

system.Config.set_auto_run(True)            # 当前运行的项目；或 project="name"
system.Config.set_stop_re_run(True)
system.Config.get()                         # {'project', 'auto_run', 'stop_re_run', 'boot_project'}

system.Schedule.daily("08:30", weekdays=[1, 2, 3, 4, 5])   # 1 = 周一
system.Schedule.every(30, window="08:00-23:00")            # window 可跨越午夜
from datetime import datetime, timedelta
created = system.Schedule.once(datetime.now() + timedelta(minutes=10))  # 返回任务 dict
sid = created["id"]
system.Schedule.list()                                     # project="*" 表示所有项目
system.Schedule.update(sid, enabled=False)
system.Schedule.remove(sid)
```

定时任务使用设备本地时间。

- **触发：** 定时任务通过 AlarmManager 触发。Android 12+ 上的精确闹钟需要授予 闹钟和提醒 权限。未授权时回退到非精确闹钟，Doze 可能将其延迟数分钟，项目页面会显示一行警告。
- **间隔网格：** 间隔型定时任务从创建时刻起保持固定的时间网格，因此某次闹钟延迟不会让后续运行往后推。
- **错过的运行：** 错过超过 10 分钟的运行（设备关机、应用被强行停止）会被跳过并记录日志。
- **同一时间只运行一个脚本：** 使用 `if_running="skip"`（默认）时，定时任务发现有其他脚本正在运行，会记录一次跳过。`if_running="restart"` 会停止正在运行的脚本并启动本项目。
- **屏幕：** `wake=True` 会先点亮屏幕。
- **重启与清理：** 设备重启、时间变更和应用更新后，闹钟会重新设置。删除项目会删除其定时任务并清除其运行选项。

## event

```python
from xscript.android import event

@event.on_key(event.KEYCODE_VOLUME_UP)
def vol(e):
    if e.action == "down":
        print("volume up")

@event.on_notification(package="com.tencent.mm")
def wx(e):
    print(e.title, e.text, e.time)
    e.send()                             # 打开该通知

@event.on_touch("click")
def tap(e):
    print(e.x, e.y, e.package, e.text)

t = event.wait("toast", timeout=10)      # Event 或 None
token = event.on("a11y", lambda e: print(e.event_name, e.package))
event.off(vol); event.off(wx); event.off(tap); event.off(token)  # 注销本例处理函数
# 长期订阅可用 event.loop()；完整示例使用有时限等待并在 finally 中注销
```

| 类型 | 来源 | 字段 |
| --- | --- | --- |
| `key` | 无障碍按键过滤 | `key_code`、`action`（`down` / `up`）、`repeat`、`long_press` |
| `touch` | 视图点击 / 长按 / 滚动 | `action`、`x`、`y`（视图中心）、`rect`、`package`、`class`、`text` |
| `notification` | 通知使用权，否则为无障碍 | `package`、`title`、`text`、`sub_text`、`big_text`、`time`、`key`、`id`、`tag`、`source`、`send()` |
| `toast` | 无障碍 | `package`、`text` |
| `a11y` | 除内容变化外的所有无障碍事件（设置 `mask` 可更改） | `event_type`、`event_name`、`package`、`class`、`text`、`desc` |

- **过滤：** `on()` / `wait()` 上的关键字过滤条件可按字段精确匹配、按是否在列表中匹配，或用可调用对象匹配。
- **线程：** 处理函数在一个守护线程上逐个执行，因此只注册处理函数的脚本必须自行保持存活（`event.loop()` 或循环）。
- **按键：** 按键事件只被观察，不会被消费。只有在脚本监听时才开启按键过滤。
- **通知：** 完整的通知数据需要 **通知使用权**（首页 → 通知使用权）。未授权时，通知来自无障碍，只包含包名和文本。
- **作用范围：** 事件属于本次运行，运行结束时停止。

## ui

```python
from xscript.android import ui

ui.toast("hi")
if ui.confirm("继续?"):
    name = ui.prompt("名字", value="xs")
choice = ui.select(["A", "B", "C"])

win = ui.Window("<button onclick=\"xscript.call('go', '1')\">Go</button>", width="80vw", height="30vh")

@win.on("go")
def go(value):
    print("clicked", value)

win.show(wait=True)                  # 阻塞直到关闭；js 中调用 xscript.close()

c = ui.Canvas(); c.show()
c.rect(100, 100, 400, 300, label="hit"); c.cross(540, 960); c.clear()
ui.show_image("/sdcard/a.png")
ui.float_show(); ui.float_hide()     # 悬浮窗：本次运行里强制显示 / 隐藏（设置“关闭”或应用在前台时也显示）
ui.float_show(x=-1, y=-1, dim=0.8)   # 位置与透明度同 AScript FloatWindow.show：-1 右 / 下边缘，0 左 / 上边缘，0–1 屏幕比例，正数像素；始终贴边
def on_click(menu_id):
    print("菜单点击：", menu_id)

ui.float_add_menu("rec", "/sdcard/rec.png", on_click, remove_system=False)  # 悬浮窗面板加按钮；回调另开线程执行，同 id 替换，运行结束清除；图标须先准备
```

`ui.Window` 的 HTML 可以调用 `window.xscript.call(key, value)`。AScript 页面使用别名 `window.airscript.call`，同样可用。

绘图画布是全屏覆盖层，触摸会穿透它。在 Android 12+ 上，若其他应用的可穿透覆盖层不透明度高于 0.8，其下方的触摸会被丢弃。该规则同样会拦截无障碍手势和 `input tap` 注入的点击。因此 XScript 以 0.8 的不透明度绘制画布。自定义覆盖层也必须遵守同样的限制。出现该问题时，logcat 中会有 `Untrusted touch due to occlusion by com.xscript.app`。

## AScript 兼容

`ascript.android.*` 对应 ascript-tip 1.3.0，即 MIT 许可的 API 包。已覆盖接口的源码工程可保留原导入方式迁移，先核对下列差异和未实现项。通过 **小程序列表 → 导入 → 从 AScript 导入** 导入（`/sdcard/airscript/model`，需要 root），或从 zip 导入（`PUT /projects/<name>/zip`），或通过 MCP 的 `upload_directory` 导入。

已支持：`action`（click / swipe / slide / Touch / Key / Path / gesture / Ime / catch_click）、`node.Selector`（AScript 方法名、`xpath=`、`on_event`）、`node.WebSelector` / `WebNode`（WebWindow 网页控件）、`screen`（capture、bitmap 辅助函数、Colors / FindColors / CompareColors / FindBlock / FindImages / Ocr / CodeScanner / Eraser 以及 GP 任务流水线）、`system`（Device、R、KeyValue、Clipboard、Config、Notification.listen、reboot、shell、open 等）、`event`（KeyEvent / TouchEvent / NotificationEvent）、`ui`（WebWindow、Dialog、Loger、FloatWindow、ImageWindow、Canvas）、`media` 和 `data`。

### 模块状态

| AScript 模块 | 状态 | 边界 |
| --- | --- | --- |
| `action` | 部分实现 | 手势、按键、输入、Ime 可用；`action.Hid` 不是硬件 HID 通道 |
| `node` | 已实现 | `Selector`、`Node`、`WebSelector` / `WebNode`；网页控件只作用于脚本自己的 `WebWindow` |
| `screen` | 部分实现 | 截图、找色、找图、OCR、YOLO（ONNX）、GP 本地任务可用；NCNN 模型和二进制点阵字库需转换 |
| `system` | 已实现 | `reboot` 是重启项目进程，不是重启设备 |
| `event` | 已实现 | 需要无障碍；通知详情优先用通知使用权，否则回退到无障碍事件 |
| `ui` | 已实现 | 悬浮窗、对话框、网页窗口、画布；需要悬浮窗权限 |
| `media` | 部分实现 | 音量、震动、TTS、录音、邮件草稿可用；`AliTts` 不实现 |
| `data` | 已实现 | `KeyValue` 持久化 |
| `sensor` / `location` / `sms` / `bluetooth` | 已实现（按设备权限） | 传感器、定位订阅与模拟定位、只读短信、经典蓝牙 / BLE |
| `shizuku` | 已实现（替代路径） | 映射到 XScript 的 Root shell / 手势，不依赖 Shizuku 服务本身 |
| `vlm.asai` | 已实现（需配置） | 只连接用户显式配置且兼容 `/vision/locate`、`/vision/ask` 的服务，不内置密钥或服务 |
| `plug` | 部分实现 | 内置 YOLO 插件和外部 APK/JAR/DEX 反射加载可用；没有 AScript 插件服务器 |
| `cloud_control` | 部分实现 | 可连接 XScript 云控；`connect_to_as` 不可用 |

### 明确未实现

以下功能没有实现，也不会伪装成成功。调用通常抛出 `NotImplementedError` 或打印一次性警告；迁移时按最后一列替代。

| 未实现项 | 原因 | 替代方案 |
| --- | --- | --- |
| `action.Hid` 硬件通道 | 当前没有 ESP32 / 主机端 HID 协议与设备管理 | 使用 `action.click` / `swipe` 等无障碍或 Root 手势；不要把它当真实 HID |
| AScript V4 密文脚本 | 未实现 V4 运行时的解密与校验 | 导入源码或普通字节码工程；`--protect` 只做字节码保护 |
| NCNN 模型文件（`.param` / `.bin`） | 运行时使用 ONNX Runtime | 用 Ultralytics 导出同一模型的 ONNX |
| AScript 图色助手的二进制 `font.t` | 文件格式未公开 | 用 `MatrixFont` 重新制作 JSON 字库，`Ocr.matrix` / `OcrX` 可直接使用 |
| 云端 GP 插件（`type` 含「云端」） | 没有 AScript 插件服务器 | 用 `gp.register_task` 映射到本地实现，或改用本地 GP 任务 |
| 内置 YOLO 以外的 `plug.load` / `plug.inject` / `load_module_dynamically` | 插件分发与注入机制不同 | 用 `xscript.android.pip` 安装 Python 包，或用 `plug.load_apk` 加载自有 Java 插件 |
| `cloud_control.connect_to_as` | AScript 官方云服务不可用 | 用 `connect_to_ws` 连接自建后台（见 [CLOUD.md](CLOUD.md)） |
| `media.AliTts` | 依赖 AScript 的在线语音服务 | 用 `media.talk()` 调用系统 TTS |

行为差异：

- **OCR：** `Ocr.mlkitocr_v2` 使用 ML Kit。`paddleocr` / `paddleocr_v2` / `paddleocr_v3`，以及在 `Ocr.set_engine(Ocr.MODE_PADDLE_V5)` 之后调用的 `find` / `find_all`，使用 PP-OCRv5。`tess` 映射到 ML Kit。结果为 `OcrResult` 对象，支持属性访问（`.text`、`.rect`、`.center_x`、`.region_position`）和字典访问（`r["text"]`、`r.get(...)`）。
- **点阵字库：** `Ocr.matrix(font_lib, rect=None, region=0.9, image=None)` 返回识别出的文字（无则 `None`），`Ocr.matrix_detail(...)` 返回 `{"text", "chars": [{text, rect, center_x, center_y, confidence}], "lines"}`；`OcrX(font_lib, rect, region)` 是同样功能的 GP 任务，`OcrX.find_all(...)` 返回逐字列表。识别时先按字库的「墨色」规则二值化（颜色 `"RRGGBB-DDDDDD"`，或灰度阈值），再逐字模板匹配（底层是 `CvFontLib`），`region` 是相似度。字库是 XScript 的 JSON 文件（习惯放 `res/font.t`），用 `MatrixFont` 制作：

  ```python
  from ascript.android.screen import MatrixFont, Ocr, capture
  from ascript.android.system import R

  font = MatrixFont(colors=["FAC828-282828"])      # 字的颜色 ± 偏差；或 MatrixFont(threshold=128, invert=False)
  img = capture()
  font.add("1", img, rect=[100, 500, 112, 520])    # 框住单个字，自动裁到字的笔画
  font.add("2", img, rect=[116, 500, 128, 520])
  font.save(R.res("font.t"))
  print(Ocr.matrix(R.res("font.t"), rect=[90, 490, 340, 530]))
  ```

  AScript 图色助手生成的 `font.t` 是未公开的二进制格式，读不了，会报错并提示用 `MatrixFont` 重做。
- **GP 图色流水线：** `gp.run(path)` 读取图色工具导出的 JSON `.gp`、目录或 ZIP 里的 `data.gp`（只做声明式解释，不执行包内代码）；没有 `data.gp` 的旧版 Python 导出包与 AScript 一样导入并调用 `gp(cv_img)`，`allow_python=False` 可拒绝。`data.params` 里可以写字面量、任务常量（如 `Canny.RETR_TREE`）和 `R.img / R.res / R.ui / R.root / R.sd` 路径（图色工具导出模板图时就是这种写法），其他表达式一律报错。工程里自己写的图色插件（继承 `GPTask`）在 `build.as` 的 `gp` 数组里登记后（`{"id": ".user.MyPlug", "des": "…"}`，与 AScript 相同），任务 id 写 `.user.MyPlug` 即可在流水线里使用；只会导入当前运行工程里已登记的模块。

  ```python
  # build.as: {"gp": [{"id": ".tasks.Brightness", "des": "亮度过滤"}]}
  from ascript.android.screen.gp import GPStack
  GPStack.run_json([
      {"id": "ascript.android.screen.gp_tasks.Crop", "data": {"params": "0, 300, 1080, 900"}},
      {"id": ".tasks.Brightness", "data": {"params": "threshold=200"}},
      {"id": "ascript.android.screen.gp_tasks.CvFontLib",
       "data": {"params": "[R.img('0.png'), R.img('1.png')], ['0', '1']"}},
  ])
  ```

- **网页控件（`WebSelector` / `WebNode`）：** 在已 `show()` 的 `WebWindow` 里按 `tag` / `text` / `value` / `attr` 查找 DOM 元素，`child` / `brother` / `parent` 按 AScript 的序号规则取关系元素（`1` 第一个、`-1` 倒数第一个、`1.3` 第 1 到 3 个、`brother(0.1)` / `(-0.1)` 下一个 / 上一个），`click()` / `long_click()` / `input(val)` 作用在找到的元素上。字符串精确匹配，`"/正则/"` 按 JS 正则匹配；`text` 只保留最内层的匹配元素（父元素的文本包含子元素，不重复返回）。`input` 用原生 setter 赋值并触发 `input` / `change`，React / Vue 表单也能收到。`WebNode` 有 `tag_name`、`text`、`value`、`attributes`、`bounds`（相对网页窗口的设备像素）。查询在页面里通过 JS 桥执行，只作用于脚本自己的 WebWindow，不能操作其他 App 里的网页（那些请用无障碍 `Selector`）。

  ```python
  from ascript.android.node import WebSelector
  from ascript.android.ui import WebWindow
  from ascript.android.system import R

  w = WebWindow(R.ui("login.html")); w.show()
  WebSelector(w).attr("id", "user").input("tom").find()
  WebSelector(w).tag("button").text("/登录/").click().find()
  items = WebSelector(w).attr("id", "list").child().find_all()
  ```
- **YOLO：** `screen.YoLov5(path=...)` 和 `plug.load("yolov5" | "Yolov8Ncnn" | "Yolov11Ncnn")` 运行 ONNX 检测器，并返回 AScript 的结果结构。AScript 自带的是 NCNN 模型（`.param` / `.bin`）；请把同一份权重导出为 ONNX（`format=onnx`），再让 `load()` 指向 `.onnx` 文件。类别名称取自模型、同目录下的 `data.yaml` 或 `classes.txt`，或 `nc`。
- **云控：** `cloud_control.connect_to_ws / send / close`、`system.channel` 和 `system.Control.send` 使用 XScript 的云控连接。启动参数也会像 AScript 一样设置到 `builtins` 上。`R.get_card()` 返回打包应用的卡密。
- **模板匹配：** `FindImages.find` / `find_all` 默认使用置信度为 0.9 的模板匹配。`method="smart"`（或 `"auto"`）先模板匹配、找不到再用特征点；`find_sift` / `find_all_sift`、`method="sift"`、`ascv.find_all_sift` / `find_surf` 先用 ORB/SIFT 特征点（可缩放、旋转），模板太平没有特征点时回退为模板匹配。结果采用 AScript 的字典结构（`result`、`rect`、`center_x`、`center_y`、`confidence`）。
- **截图：** `capture()` 与 AScript 一样返回 android `Bitmap`。`capture_cv` 返回 BGR numpy 数组。
- **事件：** `NotificationEvent` 事件携带的是纯数据，因此 `event.raw` 为 `None`。`Selector.on_event` 收到的对象提供 `getEventType()`、`getPackageName()`、`getClassName()` 和 `getText()`。
- **`system.reboot(ms)`：** 在新的脚本进程中重启项目，不会重启设备。
- **`sms`、`sensor`、`location`：** 短信（只读）、传感器、定位订阅与最近位置；`location.mock.start(lon, lat, accuracy=5.0, interval=1000, coord_type="bd09")` / `stop()` / `status()` 做系统模拟定位（需在开发者选项里把应用设为「模拟位置信息应用」，有 Root 时自动授予；bd09/gcj02 自动转 WGS84，另有 `location.to_wgs84()` / `from_wgs84()` / `convert()` 等转换函数，见上文 location 一节）。
- **`media.recode(path, time=None)`：** 麦克风录音到文件（.m4a/.aac/.mp4、.amr/.3gp、.ogg/.opus）；`time` 毫秒，省略则后台录制、`media.stop_recode()` 结束；需要录音权限，只能在前台录。**`media.send_email(to, subject, body, cc=None)`：** 打开邮件 App 并预填草稿。
- **`bluetooth`：** `scan(timeout, ble=False)`、`bonded()`、经典蓝牙 `connect(address)`（默认 SPP）读写、BLE `ble_connect(address)` 的 `read/write/notify`；首次使用时申请蓝牙权限。
- **`plug.load_apk(path)` / `load_apk_dir(dir)`：** 用 DexClassLoader 加载应用自己存储里的 .apk/.jar/.dex，`load_class(name).new(...)`、`call`、`call_static`、`get/set` 反射调用。
  插件用到的库（Kotlin 标准库、AndroidX 等）请打包在插件自己的 dex 里。正式版 APK 经过 R8 精简，宿主里的这些库只保留了 XScript 自己用到的类和方法，插件不能依赖它们。

未实现项的完整列表、原因和替代方案见本节开头的[明确未实现](#明确未实现)。不要只按模块名推测兼容性；以本页表格、stub 和运行时实现为准。

## 开发者工具（脚本 IDE / 图色 / 标注 / 投屏）

在电脑浏览器中打开 `http://<ip>:<port>/tools/`。页面由应用直接提供，无需安装任何东西。脚本 IDE 的用法见[使用手册](使用手册.md#脚本-ide)，它用到的工程与文件接口见下文“工程与文件”。

**图色工具** 基于冻结的快照工作，所以所有数值都对应同一帧。滚动滚轮缩放，按住空格键平移。

- **取色：** 点击图片添加取色点。面板会生成 `x,y,#RRGGBB|...`，每个点可带可选的偏色值，例如 `-#101010`。可复制现成的 `FindColors.find(...)` 或 `CompareColors.compare(...)` 代码。
- **框选区域：** 拖动以框选区域。可复制为 `rect`，或以 PNG 模板保存到项目中（`res/img/...`）。
- **测试：** 测试按钮可运行多点找色、比色（逐点显示期望值与实际值）、找图（以选中区域为模板）和 OCR。它们使用与脚本相同的引擎，匹配结果会绘制在图片上。

**标注工具** 在手机上构建 YOLO 数据集。文件位于 `<external files>/datasets/<name>/`。

- **添加图片：** 用 截图加入 添加当前屏幕，或上传 PNG / JPEG 文件。
- **画框：** 拖动即可用当前类别画框。点击框可选中，拖动可移动，按 Delete 删除。按键 1–9 切换类别；A 和 D 切换到上一张和下一张图片。修改会自动保存。
- **导出：** 导出 YOLO 会下载 `images/{train,val}`、`labels/{train,val}`（`cls cx cy w h`，已归一化）和 `data.yaml`。已标注图片中每第 5 张划入 val。

**投屏** 显示实时 MJPEG 视频流（`GET /screen/stream?fps=&scale=&quality=`，最多两个观看者）。

- **控制：** 在画面上的点击和拖动会转换为手机上的点击和滑动。
- **帧率：** 取决于截图来源。root `screencap` 约 2 fps；授予图色权限（MediaProjection）后会快得多。

MCP 服务端为 AI 编程提供同样的检查能力：先调用 `take_snapshot`，再调用 `vision_test(snapshot_id, op, ...)`、`crop_template` 和 `export_dataset`。`vision_test` 的 op 与脚本 API 对应：`pixel`、`find_colors`、`compare_colors`、`count_color`、`find_color_blobs`、`dominant_colors`、`find_image`（`method`）、`ocr`（`engine`）、`yolo`；颜色类 op 接受 `color_space`（rgb / hsv / lab）和 `tolerance`，含义与 `screen` 模块相同。

## 设备 HTTP 与 eval

分类、配对、请求与响应处理的完整例子见 [HTTP 指南](api/HTTP.md)，完整接口约定见 [protocol/openapi.yaml](../protocol/openapi.yaml)。`POST /eval` 在独立的 `:eval` 进程中运行代码，默认超时 8 秒，最长 15 秒，JSON 字段为 `timeout_ms`。同一时间只运行一个代码片段。超时会杀掉该进程，因此之前片段留下的状态会丢失；片段崩溃不会影响应用。把结果赋值给 `_result`：

```python
_result = __import__("xscript.android.screen", fromlist=["x"]).size()
```

eval 用于一次性探测。循环请放在项目的 `__init__.py` 中。

### 工程与文件（网页 IDE 使用）

| 接口 | 说明 | 错误 |
|---|---|---|
| `POST /projects/<name>` | 新建工程（带模板 `__init__.py` 入口）。工程名须以字母或下划线开头，只含字母（含中文）、数字、下划线 | 400 名称非法；409 已存在 |
| `GET /projects/<name>/files` | 文件列表 `files`，以及文件夹列表 `dirs`（含空文件夹） | |
| `PUT /projects/<name>/files` | 写入文件（覆盖）。带 `"create": true` 时只新建、不覆盖；中间文件夹自动创建 | 400 路径非法；404 工程不存在（仅 create）；409 已存在（仅 create） |
| `POST /projects/<name>/move` | 重命名/移动文件或文件夹 `{"from": "a.py", "to": "lib/a.py"}`；原子重命名，缺少的上级文件夹自动创建，不覆盖 | 400 路径非法、与原路径相同、移动入口、文件夹移入自身；404 工程或原路径不存在；409 目标已存在 |
| `POST /projects/<name>/dir` | 新建文件夹 `{"path": "lib/sub"}` | 400 路径非法；404 工程不存在；409 已存在 |
| `DELETE /projects/<name>/file?path=` | 删除一个文件或一个**空**文件夹。不能删除入口 `__init__.py` / `__init__.pyc` | 400 入口或路径非法；404 不存在；409 文件夹非空 |
| `DELETE /projects/<name>/file?path=&recursive=1` | 删除文件夹及其中所有内容，返回 `{"ok": true, "deleted": 删除的文件数}`；文件夹里的符号链接只删链接本身，不会跟进去；对单个文件等同于普通删除 | 400 入口或路径非法；404 不存在 |

路径一律相对于工程目录，使用 `/` 分隔；拒绝 `..`、`.`、空段和绝对路径，设备端还会再做一次规范化路径检查，确保不会越出工程目录。错误响应为 `{"error": "..."}`。

**行为变化（v0.2.1 之后）**：以前重复 `POST /projects/<name>` 返回 200，现在返回 409；以前删除不存在的文件返回 200 + `{"ok": false}`，现在返回 404；以前 `DELETE /file` 会递归删除整个文件夹，现在只删单个文件或空文件夹；以前可以删除 `__init__.py`，现在返回 400。依赖旧行为的外部脚本需要调整。不带 `create` 的 `PUT /files` 仍然覆盖写入，和以前一样。

**配对与权限：** 设备 HTTP 默认启用配对。原生客户端发送 `Authorization: Bearer <配对码>` 或 `X-XScript-Token`；浏览器通过 `/pair` 获得 `xs_pair` Cookie。未配对的 `/status` 只有有限识别字段，其他受保护接口返回 401；设置为开放模式后省略配对码。Host / Origin 校验和 JSON `Content-Type` 要求仍有效。后台云控使用独立的设备密钥、用户 / API 令牌与角色权限，不能拿设备配对码代替。接口可读写工程并执行代码，连接方式与错误处理见 [HTTP 指南](api/HTTP.md)。
