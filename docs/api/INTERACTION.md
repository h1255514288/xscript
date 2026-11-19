# 交互、节点、权限与脚本界面

本指南覆盖 `xscript.android.action`、`node`、`permission`、`ime`、`event`、`ui`。脚本运行在 Android 的 XScript 工程中；新建工程后，把下文链接的某一个完整 `.py` 文件复制为 `__init__.py`。手机 / IDE 启动时填写本地 Python 配置字典；云控启动可传 JSON 参数，具体见 [运行参数怎样传入](../API_EXAMPLES.md#运行参数怎样传入)。不要在电脑 Python 里直接调用设备桥接，也不要把带等待的完整示例放进 `/eval`。

返回 [API 总览](../API.md) · [场景示例索引](../API_EXAMPLES.md) · [节点工作台](../NODE_WORKBENCH.md)

## 按任务选择接口

| 任务 | 首选接口 | 前置条件 / 结果 |
| --- | --- | --- |
| 查询设备控件 | `node.Selector(...).find / find_all` | 无障碍或可用 Root 节点通道；分别返回 `Node / None`、`list[Node]` |
| 点击一个已确认控件 | 查询后调用 `Node.click()` | 节点动作失败时可能回退到中心坐标；返回 `True` 不代表业务完成 |
| 输入已确认字段 | `Node.set_text(text)` | 节点可编辑；返回 `bool`，可重新查询读回公开文字 |
| 坐标手势 / 系统键 | `action.click / swipe / gesture / Key` | 坐标来自当前截图；手势需要可用无障碍或 Root 通道 |
| 光标插入 / 清除 / 编辑器动作 | `ime.commit / set_text / delete / enter` | XScript 输入法已选中，而且目标输入连接激活 |
| 查询 / 请求权限 | `permission.has / request / ensure` | 请求可能显示系统界面；特殊权限仍须用户手动授权 |
| 监听按键 / 通知 / toast | `event.on / wait` | 对应权限就绪；处理函数在后台线程，脚本需保持存活 |
| 脚本内对话框 / HTML / 调试画布 | `ui.confirm / Window / Canvas` | 对话框与覆盖窗口需要悬浮窗权限；完成后关闭自己创建的对象 |

## 先观察，再定位

用节点工作台实际获取树与截图，再把真实 `id`、`text` 或 `desc` 放进运行参数。坐标使用当前方向的屏幕像素，先调用 `screen.size()`；不要把另一台手机或另一方向的坐标直接复用。

`system.status()` 的 `channel` 为 `accessibility` 或 `root` 时才有相应通道可用。Root 模式不等于所有设备都带可工作的 `uiautomator`；通道存在也不保证当前页面公开节点。空结果时先检查权限、页面、树模式和系统安全界面，再调整选择器。

## 节点查询与动作

### 查询、匹配与关系

| 调用 | 默认值 / 返回 | 使用要点 |
| --- | --- | --- |
| `node.dump(mode=0)` | 含 `roots` 的字典 | 用来观察节点树；桥接无数据时可能只有空 `roots` |
| `node.Selector(mode=0, xpath=None)` | 可链式修改的选择器 | `0` 简单树、`1` 完整树；获取与查询应使用相同模式 |
| `.find(timeout=5, interval=0.25)` | 首个 `Node` 或 `None` | 默认会等待；需要确认唯一性时用 `find_all` |
| `.find_all(timeout=0, limit=0, interval=0.25)` | 节点列表，无匹配为 `[]` | 默认只查一次；`limit=0` 不截断，`limit=1` 无法证明唯一 |
| `.exists(timeout=0, interval=0.25)` | `bool` | 是否有结果；请在没有排队动作的选择器上调用 |
| `.wait_gone(timeout=10, interval=0.25)` | 消失为 `True`，到期仍在为 `False` | 等待目标不再匹配；不是等待任意后台任务完成 |
| `.copy()` | 独立选择器副本 | 原选择器是可变对象；复用查询基线时先复制 |
| `.within(n)` / `n.find(selector)` | 普通字段子树查询 | `within` 返回副本，将普通字段查询限制在指定节点结构路径下；XPath 查询不应用此范围 |

`timeout` 限制轮询等待，间隔按剩余时间截短；它不会中断正在进行的设备桥接查询，所以总耗时可能超过该值。用有限正数 `interval`，不要用零间隔反复拉取树。

原生字符串默认精确匹配。`.text_contains(value)` 匹配普通子串；`.text_matches(pattern)` 或 `.regex().text(pattern).regex(False)` 使用 Python 正则完整匹配。关闭正则后，后面的字符串条件恢复精确匹配；非法正则会报错，不会自动当作普通文字。

可组合的字段有 `id`、`text`、`desc`、`type`、`hint`、`package`、`class_path`、`path`、`depth`、`child_count`；布尔条件如 `.editable()`、`.enabled(False)`、`.clickable()`。自定义 `.filter(fn)` 的入参是原始节点字典，不是 `Node` 对象。

关系按当前匹配集合继续查找，后续过滤应用到关系结果：

| 关系 | 含义 |
| --- | --- |
| `.parent()` / `.parent(1)` | 全部祖先 / 直接父节点 |
| `.child()` / `.child(1)` / `.child(-1)` | 所有直接子节点 / 第一个 / 最后一个；关系序号从 `1` 开始 |
| `.brother()` | 其他兄弟节点 |
| `.brother(0.1)` / `.brother(-0.1)` | 下一个 / 上一个兄弟节点 |
| `.descendant()` | 当前集合的后代 |

`Selector(xpath=...)` 的结果可以继续 `.parent(1)`、`.child(1)` 与字段过滤。当前 XPath 分支不应用 `.within(n)` 或 `n.find(selector)` 设置的子树范围；需要限定时，应把目标祖先 / 范围直接写进 XPath 表达式，不能依赖这两个调用缩小结果。结构路径可能因页面变化失效，优先使用稳定 `id`，必要时叠加实际包名、文字或描述。

### 动作何时执行

`n.click()`、`n.long_click()`、`n.set_text(text)`、`n.scroll(forward=True)` 立即对已找到的 `Node` 执行动作。`Node.click` / `long_click` 可能回退到节点中心坐标；请在页面变化后重新查询，不复用旧快照。

选择器上的 `.click()`、`.long_click()`、`.input(text)`、`.scroll()` 则只是排队，直到 `.find()` 或 `.find_all()` 时执行。`.find()` 作用于第一个命中，`.find_all()` 作用于返回的多个命中。`.exists()` 内部也调用 `.find()`，因此带排队动作的选择器不适合只读检查。需要确认唯一性时，先用不带动作的 `find_all()`，再检查数量并调用结果对象的方法。

### 完整示例一：只读定位与显式点击

文件：[interaction_node_query.py](../../examples/api/interaction_node_query.py)。默认只打印节点；没有真实条件时直接报错。

| 运行参数 | 类型 / 默认值 | 含义 |
| --- | --- | --- |
| `target_id` / `target_text` / `target_desc` | 三选一字符串，必填 | 从实际节点工作台复制；不提供默认目标 |
| `target_package` | 可选字符串 | 实际包名，用来缩小查询范围 |
| `mode` | `0` 或 `1`，默认 `0` | 查询树模式 |
| `timeout` | `0..30` 秒，默认 `5` | 等待首次出现匹配结果 |
| `allow_click` | JSON 布尔，默认不点击 | 只有真正的 `true` 才启用一次点击，字符串 `"true"` 不启用 |

验收步骤：

1. 打开测试页面，获取实际树；将一个真实 `id`、文字或描述填到对应运行参数。
2. 先不传 `allow_click` 运行。预期打印屏幕尺寸、匹配数、节点属性；零匹配与多匹配均不点击。
3. 只有唯一命中且确需测试动作时，传入 `allow_click: true` 再运行。
4. 预期报告点击接口结果；重新获取页面，人工确认动作造成的真实结果。

无匹配时检查页面和简单 / 完整树，多匹配时补充 `target_package` 或改用更稳定字段；节点通道不就绪时先处理无障碍 / Root。脚本不创建持久数据或监听，无需额外清理。

## 权限检查与申请

`permission` 提供 Android 运行时权限和特殊授权入口；本模块重导出当前兼容层的同一实现，不会绕过系统授权。

| 接口 / 常量 | 返回与约定 |
| --- | --- |
| `has(key)` / `is_granted(key)` | `bool`；未知或未声明的权限为 `False` |
| `request(key, timeout=60)` | 整数结果码；`timeout` 为 `(0, 600]` 的有限秒数 |
| `ensure(key, timeout=60)` | 已拥有或本次申请得到授权才为 `True` |
| `list_all()` | 当前桥接报告的权限列表，不表示列表中的权限均已授权 |
| `GRANTED / DENIED / TIMEOUT / UNSUPPORTED` | 分别为 `1 / 0 / -1 / -2`；必须比较常量，不能用整数真值判断 |

常用键：`ACCESSIBILITY_SERVICE`、`OVERLAY`、`NOTIFICATION_LISTENER`、`CAMERA`、`RECORD_AUDIO`、`LOCATION`、`READ_SMS`、`BLUETOOTH_CONNECT` / `BLUETOOTH_SCAN`。具体设备与 Android 版本可能不支持某项授权。

以下完整片段只在用户运行它时打开悬浮窗授权页：

```python
from xscript.android import permission

if permission.has(permission.OVERLAY):
    print("已有悬浮窗权限")
else:
    code = permission.request(permission.OVERLAY, timeout=5)
    if code == permission.GRANTED:
        print("本次申请已授权")
    elif code == permission.DENIED:
        print("尚未授权；若已打开系统设置，请手动开启后重新运行检查")
    elif code == permission.TIMEOUT:
        print("申请等待超时，请检查手机上的系统提示")
    else:
        print("当前环境不支持此项授权")
```

无障碍、悬浮窗、通知使用权等特殊权限通常只打开设置页并返回 `DENIED`，不会阻塞到用户设置完成。应让用户处理后再次 `has()`，不要把“设置页已打开”视为授权成功。

`MANAGE_EXTERNAL_STORAGE`（`manage_storage`）在 Android 8–10 使用旧版读取和写入两项运行时权限，两项均获准才算可读写；在 Android 11 及以上使用所有文件访问设置。旧系统永久拒绝后会引导到应用设置，返回后同样需重新检查。`STORAGE`（`storage`）只表示旧版读取权限，语义保持不变。授权并不取消系统对其他应用私有目录等位置的访问限制。

## 文本输入与输入法

优先对唯一可编辑节点使用 `Node.set_text`。`action.input(text)` 设置已获得焦点的输入框，某些通道还可能寻找第一个可编辑字段；它不接受 `target_id`，因此不能保证替代节点定位后的指定字段写入。

| 输入法调用 | 含义 / 返回 |
| --- | --- |
| `ime.status()` | `id`、`enabled`、`selected`、`active`、`previous` 字典；无主进程连接时返回未激活状态 |
| `ime.is_active()` | 是否有可用的输入连接；只选中输入法还不够 |
| `ime.switch()` | 当前已切换成功为 `True`；`False` 表示需用户通过系统选择器 / 设置处理 |
| `ime.restore()` | 尝试恢复此前输入法，成功为 `True` |
| `ime.commit(text)` / `ime.set_text(text)` | 光标处插入 / 替换当前字段全文，成功为 `True` |
| `ime.delete(before=1, after=0)` / `clear()` | 删除光标前后字符 / 清空字段 |
| `ime.enter()` / `ime.key(code)` | 编辑器的搜索 / 发送 / 前往动作，或发送按键码 |

输入连接不存在或失效时，编辑调用会抛 `ime.ImeNotActive`；`ime.enter()` 可能触发搜索、发送或提交，使用前确认目标字段。新示例不调用它。

完整文件：[interaction_input.py](../../examples/api/interaction_input.py)。参数：

| 参数 | 说明 |
| --- | --- |
| `target_id` | 实际观察到的可编辑字段 ID，必填 |
| `input_text` | 必填字符串；空字符串表示清空，示例不打印内容 |
| `target_package` | 可选实际包名 |
| `method` | 默认 `"node"`，或 `"ime"` |
| `allow_input` | 只有 JSON 布尔 `true` 才写入；默认只读 |

操作：先在测试输入框做只读定位，确认唯一后加 `allow_input: true`。`method="node"` 用节点动作写入；`method="ime"` 须先手动选中 XScript 输入法并聚焦该真实目标，脚本会检查节点的 `focused` 和输入法 `active`。零 / 多匹配、焦点不符和输入连接失效均停止写入。

预期：报告输入接口结果，并重新取树比较公开的文字是否一致；密码或自绘输入框不一定公开文字，读回不一致需人工检查。示例不切换键盘、不提交表单、不保存输入文本，测试后自行清空测试字段即可。

确需由脚本切换输入法时，应记录 `ime.status()["selected"]`，仅在本次确实切换成功且原先未选中时，在 `finally` 中调用 `ime.restore()`，检查其返回值；非 Root 环境可能仍需用户参与。不要在只读探测里自动更换键盘。

## 坐标、手势与按键

`action.click(x, y=None, dur=20)` 支持 `(x, y)`、带 `.x/.y` 的点对象，或包含 `center_x/center_y`（也可为 `x/y`）的字典；不直接接受原生 `Node`，节点应使用 `n.click()`，或显式传入 `n.center_x, n.center_y`。`dur` 以毫秒计。`long_click(..., dur=800)` 是同一点击调用的长时版本。`swipe(x1, y1, x2, y2, dur=300)`、`path(points, dur=300)`、`gesture(strokes)` 均返回手势桥接是否接受的布尔结果。

`gesture` 的每笔格式为 `{"points": [(x, y), ...], "start": 0, "duration": 300}`；起始偏移与时长都是毫秒，多笔可并行。实际坐标须来自本次截图；按下后未收到业务反馈时先重新观察，不重复盲点。

`Touch.down / move / up` 是单指低层触摸流，应按 down → move → up 配对。一般点击或滑动优先使用高层接口。`Key.back / home / recents / notifications / quick_settings` 等调用系统动作；`Key.code(code)` 发送原始 keyevent，需要 Root。`action.sleep(seconds)` 的单位则是秒。

## 事件与 UI 的有界生命周期

| 接口 | 返回 / 生命周期 |
| --- | --- |
| `event.on(kind, fn, **filters)` | 返回 token；`event.off(token)` 注销本次监听 |
| `event.on_key(...)` 等装饰器 | 返回装饰后的原函数，可用 `event.off(fn)` 注销 |
| `event.wait(kind, timeout=...)` | 下一条匹配的 `Event` 或超时 `None`；请显式提供秒数 |
| `event.status()` | 已订阅类型、无障碍附着状态、通知使用权等 |
| `ui.can_overlay()` | `bool`；先检查再创建窗口 |
| `ui.confirm / prompt / select` | 等待用户；分别返回布尔 / 字符串或 `None` / 选择值或 `None` |
| `ui.Window(...).show()` | 显示 HTML；`.wait(timeout)` 可限时等待关闭，`.close()` 关闭 |
| `ui.Canvas().show()` | 触摸穿透画布；`rect / cross / text` 等绘制，`.clear()` 清内容，`.close()` 关闭 |

事件种类包括 `KEY`、`TOUCH`、`NOTIFICATION`、`TOAST`、`ACCESSIBILITY`、`CLOUD`、`FLOAT`。过滤值可为精确值、候选集合或判断函数。处理函数在后台线程上逐个运行，保持短小；耗时工作交给自己的受控任务，并安排结束条件。

按键、触摸、toast、无障碍事件需要无障碍服务；Root 手势通道不能替代事件监听权限。通知优先使用通知使用权，未授权时可能降级成无障碍通知事件，字段更少。用 `ev.get("title")` 等访问可选字段；`ev.send()` 会打开通知，不属于只读观察。

对话框 API 没有 Python 侧超时参数，不能给 `ui.confirm(..., timeout=5)`；需要限时界面时用 `Window.show()`、显式等待与 `finally close()`。不要在要求几秒返回的 `/eval` 中打开阻塞对话框，也不要用没有退出条件的循环维持示例。

完整文件：[interaction_events_ui.py](../../examples/api/interaction_events_ui.py)。传入 `duration`（1–60 秒，默认 10）与可选 `show_window`（布尔，默认 `true`）。

1. 开启无障碍服务；有悬浮窗权限时显示本例自己的 HTML 窗口，没有时仅监听按键。
2. 运行脚本，在时限内按音量上键。预期日志计数增加；监听不会消费按键，系统音量也可能变化。
3. 点击本例的“结束示例”按钮，或等待到期。预期打印结束原因和计数。
4. `finally` 注销本例 token 并关闭本例窗口。没有无障碍权限时直接提示；不读取通知内容，不操作其他 App 控件。

画布可用于框出刚获取的节点 `left/top/right/bottom`；窗口和画布仅属于当前运行。Android 12+ 的触摸遮挡规则仍可能影响目标 App，出现“接口成功但点击无反应”时检查悬浮窗遮挡，并重新观察设备。

## 验证范围与源码

本文和三份示例按当前运行时源码核对，示例通过 Python 3.10 语法检查；没有在真实设备执行。本机静态检查或模拟桥接检查不能替代目标 ROM、权限、焦点和业务动作验收。

- [节点与选择器实现](../../android/python-runtime/xscript/android/node.py)
- [手势与系统键](../../android/python-runtime/xscript/android/action.py)
- [权限实现](../../android/python-runtime/ascript/android/system/permission.py)
- [输入法实现](../../android/python-runtime/xscript/android/ime.py)
- [事件注册与等待](../../android/python-runtime/xscript/android/event.py)
- [脚本窗口与画布](../../android/python-runtime/xscript/android/ui.py)
