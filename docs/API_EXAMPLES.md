# API 完整示例与场景索引

示例用于 XScript 工程的 `__init__.py`。新工程使用 `xscript.android`；迁移已有 AScript 工程时保留原导入，再核对 [兼容边界](API.md#ascript-兼容)。参数和返回值见 [API 参考](API.md)。

## 分类与完整示例

每个链接的 Python 文件都是独立入口；设备示例只选一个复制到测试工程的 `__init__.py`，不需要导入同目录的其他示例。普通电脑 Python 只运行最后一行的 HTTP 示例。

| 类别 / 指南 | 完整文件 | 默认行为与可选操作 |
| --- | --- | --- |
| [工程与设备服务](api/SERVICES.md) | [services_local.py](../examples/api/services_local.py) | 本地状态、资源、依赖与运行选项检查；显式选择示例计数器才写 KeyValue |
| [节点与交互](api/INTERACTION.md) | [interaction_node_query.py](../examples/api/interaction_node_query.py) | 用实际节点条件只读查询；唯一命中且 `allow_click=true` 才点击 |
| [文本输入与输入法](api/INTERACTION.md) | [interaction_input.py](../examples/api/interaction_input.py) | 定位唯一输入框；`allow_input=true` 才写入，IME 分支核对焦点 |
| [事件、权限与窗口](api/INTERACTION.md) | [interaction_events_ui.py](../examples/api/interaction_events_ui.py) | 有时限观察音量键、可选显示自己的窗口，结束注销与关闭 |
| [截图与图色 / OCR](api/VISION.md) | [vision_snapshot.py](../examples/api/vision_snapshot.py) | 冻结一帧并打印尺寸；显式选择保存、找色、比色、找图或 OCR |
| [自有 ONNX 模型](api/VISION.md) | [vision_model.py](../examples/api/vision_model.py) | 检查已上传模型输入输出；传自己的 float32 `.npy` 才推理 |
| [AI 与智能体预览](api/VISION.md) | [vision_ai.py](../examples/api/vision_ai.py) | 默认不请求；启用后调用自己的服务，agent 始终 dry_run，仍可能收费 |
| [云控消息](api/SERVICES.md) | [services_cloud.py](../examples/api/services_cloud.py) | 默认仅检查共享连接；`allow_send=true` 才发送一次并可限时监听 |
| [定位、传感器、短信](api/SERVICES.md) | [services_device.py](../examples/api/services_device.py) | 默认只查权限；显式启用后进行一种有界、只读操作，不打印敏感内容 |
| [电脑 HTTP 集成](api/HTTP.md) | [http_probe.py](../examples/api/http_probe.py) | PC 标准库客户端：配对、状态、只读 eval，可选节点计数 |

指南还提供权限申请、资源读取、定时任务、自有 YOLO 检测、坐标转换，以及兼容入口中蓝牙、媒体和 Java 插件的完整片段。所有目标、模板、颜色与地址由使用者实际观察后提供，不包含业务设备数据、模型、密钥或默认点击目标。

## 从零运行一个示例

1. 按 [十分钟上手](十分钟上手.md) 连接设备并打开 Web IDE；新建独立测试工程，保留原业务工程。
2. 先选 `services_local.py`，将全部内容复制成新工程的 `__init__.py`，保存并运行。预期打印通道、资源路径、运行选项和依赖数量，不修改配置。
3. 再选需要的示例，准备真实资源、条件和权限。模板放工程 `res/img/`，模型和张量上传到指南约定的工程相对路径；缺输入时示例会明确失败。
4. 按下节设置本地参数，先运行只读路径。节点操作使用与观察时一致的简单 / 完整树，图色操作记录分辨率、方向与截图来源。
5. 只有需要的测试动作才开启对应布尔开关。重新观察业务结果，不能只根据接口返回 True 判断完成。
6. 测试后停止工程、关闭本例窗口并删除自己生成的测试文件 / 计数器。各脚本的订阅、缓存、模型会话清理见具体指南。

## 运行参数怎样传入

`system.params()` 读取本次启动参数；现有云控 `app_run` 的 `param` 对象会传入，没有时为 `{}`。通过后台部署 / 运行入口传参时按 [云控协议](CLOUD.md) 使用对应字段。

**直接从手机 / Web IDE 运行：** 不假定界面有任意 JSON 参数表单。找到所选文件 `main()` 中的 `params = system.params()`（部分短片段叫 `args`），把右侧换成自己的 **Python 字典**。例如节点例先写：

```python
params = {
    "target_id": "",  # 从实际节点树复制到这里；留空会明确拒绝执行
    "timeout": 5,
    "allow_click": False,
}
```

填入真实 ID 后运行；`allow_click` 为 `False` 时不点击。Python 使用 `True/False/None`，JSON 才用 `true/false/null`，不要混用。指南表格中的键值表示待填配置，不是可以直接整行粘贴的 Python 代码。

需要让云控参数覆盖本地默认值时，使用完整的两行：

```python
params = {"timeout": 5, "allow_click": False}
params.update(system.params())  # 前面需已导入 from xscript.android import system
```

设备 `POST /projects/{name}/run` 当前只启动该工程，不读取任意 JSON 参数体；不要发送 `{"params": ...}` 并假定它已注入脚本。HTTP 示例另用电脑的环境变量，详见 [HTTP 指南](api/HTTP.md)。

## 失败处理与验收记录

| 现象 | 检查与下一步 |
| --- | --- |
| 缺权限 / 节点通道未就绪 | 在手机处理无障碍、截图、悬浮窗或该服务权限，然后重新检查；打开设置不等于已授予 |
| 节点无匹配 / 多匹配 | 重新获取实际树，核对模式、条件与包名；不盲点、不重复提交动作 |
| 无截图 / 图色无结果 | 区分截图失败与真实未命中；检查模板上传、方向、区域、引擎和模型 |
| 等待超时 | 超时不是空值成功；设备查询、推理或冷启动耗时可能超出轮询等待预算 |
| 云发送 False / HTTP 200 但 eval 失败 | 检查连接与响应 `ok/error`；发送已接受不代表业务已完成 |
| 模型 / 依赖不支持 | 确认 Python 3.10、Android ABI、模型输入输出与文件格式；PC 安装成功不能替代设备验证 |

本轮进行了 Python 3.10 语法、主机 fixture 和 HTTP mock 验证；未在用户设备运行这些新例子，也未下载模型、安装依赖或发送收费请求。验收时记录示例文件、App / 脚本版本、设备与系统、通道与权限、输入资源、预期和实际结果。下一轮任务见 [集成与验收计划](plans/NEXT_ITERATION.md)。

## 常用模块最小参考

以下保留常用模块的简短用法；需要完整输入校验与清理时，使用上表对应文件。

## action：操作已经确认的节点

从节点工作台获取实际文字，通过工程运行参数传入 `target_text`。以下代码只在唯一命中时点击；没有参数或多匹配时停止并打印原因。

```python
from xscript.android import action, node, system

target = system.params().get("target_text")
if not target:
    raise ValueError("请传入实际观察到的 target_text")
hits = node.Selector(0).text(target).find_all(timeout=0)
if len(hits) != 1:
    raise RuntimeError("目标应唯一，实际匹配 %d 个" % len(hits))
hits[0].click()
action.sleep(0.2)
print("已点击目标，后续应重新观察页面确认结果")
```

常见失败：节点通道未就绪、文字重复、页面变化或目标被窗口遮挡。匹配成功不能代替业务结果确认。需要全树布局节点时，获取和查询都使用模式 `1`。

## node：观察节点并验证定位

```python
from xscript.android import node

print(node.dump(0))
```

在 [节点工作台](NODE_WORKBENCH.md) 点选控件，先在线测试再复制查询。原生字符串默认精确匹配，正则使用 `.regex().text(".*目标.*").regex(False)`，目标替换为实际需要的文字。普通文本中的 `+`、`(` 需要转义或使用精确匹配。

常见失败：简单树没有布局节点；正则不合法；多匹配时 `.find()` 仅返回第一项。AScript 兼容层字符串默认是正则，空 `find_all()` 返回 `None`，原生 API 返回空列表。AScript `Node.path` 是类路径、`Node.node_path` 是结构路径；原生 `Node.path` 是结构路径。

## screen：检查权限后保存截图

```python
from xscript.android import screen, system

print("屏幕尺寸：", screen.size())
status = screen.capture_status()
if status["ok"]:
    screen.strict_capture(True)
    print("截图文件：", screen.capture(system.R.root("latest.png")))
else:
    print("需要处理：", status["reason"])
```

常见失败：录屏授权失效、锁屏、安全页面禁止截图。找图前把真实模板放入工程 `res/img/`，不要引用没有上传的图片。OCR 首次加载可能较慢；图色接口见 [API 参考](API.md)。

## system：工程资源与持久化

```python
from xscript.android import system

key = "api_examples.runs"
runs = int(system.KeyValue.get(key, 0)) + 1
system.KeyValue.save(key, runs)
print("示例运行次数：", runs)
print("工程资源目录：", system.R.res())
```

`KeyValue` 跨运行保留，测试结束可用 `system.KeyValue.remove(key)` 清理本例的值。工程模块使用相对导入，如 `from .helper import run`。兼容层 `reboot` 重启工程进程，不是手机重启。

## ui：检查悬浮窗权限

```python
from xscript.android import ui

if ui.can_overlay():
    ui.toast("XScript 示例已启动")
else:
    print("请在手机设置中允许 XScript 显示悬浮窗")
```

交互式表单可使用 `ui.prompt`、`ui.confirm`，会等待用户选择；不要在要求立即返回的探测请求中打开它们。脚本退出后，所属窗口随运行时清理。

## cloud：检查连接并上报结果

```python
from xscript.android import cloud

if cloud.connected():
    print("上报成功：", cloud.send({"task": "api-example", "status": "ready"}))
else:
    print("云控未连接，请先在 XScript 首页配置自己的后台")
```

连接沿用首页配置，令牌不写入示例。`send()` 为 False 不能视为服务端已收到。响应消息使用 `cloud.on_message` 或有超时的 `cloud.wait_message(timeout=5)`；服务端规则见 [云控](CLOUD.md)。

## pip：检查工程依赖

```python
from xscript.android import pip

packages = pip.list()
print("用户安装包数量：", len(packages))  # 含内置包的清单使用 pip.installed()
print([p["name"] for p in packages])
```

第三方包在工程 `requirements.txt` 声明并固定验证过的版本；首次启动会联网安装缺少的包。也可在导入 `system` 后使用 `pip.install_requirements(system.R.root("requirements.txt"))`。原生包须有适配当前 Android ABI 的 Chaquopy wheel，电脑安装成功不能代替手机验证。不要提交 `site-packages` 或虚拟环境。

## 验证与扩展

先在目标设备运行需要的单个示例，记录设备、通道、权限和结果。点击示例先在测试页面执行。控件和权限随环境变化，没有设备实测的示例不能称为业务验收通过。

`test_ascript_compat.py` 对选择器迁移、HID 降级警告、未支持插件、官方云入口和 NCNN 转换要求做回归；设备控制、图色和权限另有运行时测试。后续 API 变化同步本文件与 [扩展规范](EXTENDING.md)。
