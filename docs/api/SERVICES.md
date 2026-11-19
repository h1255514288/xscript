# 工程、设备与外部服务

返回 [API 分类入口](../API.md) · [示例索引](../API_EXAMPLES.md)。本页面向 XScript Android 设备工程；下列脚本放入工程的 `__init__.py`，从手机或 IDE 运行。项目参数通过 `system.params()` 读取，不要把下文的 JSON 直接粘进 Python。运行环境、权限与兼容范围以 [API 参考](../API.md) 为准。

本地运行请按 [运行参数怎样传入](../API_EXAMPLES.md#运行参数怎样传入) 替换为 Python 配置字典；下文 JSON 对象用于说明配置内容，也可作为云控启动参数。

## 按任务选择入口

| 要完成的任务 | 模块与主要入口 | 前置条件、返回与边界 |
| --- | --- | --- |
| 工程参数、资源、持久化 | `system.params`、`system.R`、`system.KeyValue` | 参数为 dict；资源返回路径，不会自动创建文件；KeyValue 值按 JSON 存储，跨运行保留 |
| 应用与设备状态 | `system.current_app`、`device/battery/memory/status` | 当前应用字典键为 `packageName`、`activity`；不同系统可有缺省值 |
| 自启、退出后重跑、定时 | `system.Config`、`system.Schedule` | 修改设备持久配置；设备本地时间，AlarmManager 受精确闹钟权限与省电影响 |
| 云控收发 | `cloud.connected/send/on_message/off/wait_message` | 使用 App 共享连接；`send` 返回 bool，不能用它证明业务处理完成 |
| Python 依赖 | `pip.installed/list/missing/install_requirements` | 包须适配 Python 3.10 / Android ABI；安装会联网并更改共享安装目录 |
| 地理位置、坐标转换 | `location.request/get_last/close/mock`、`coords.convert` | Android 位置为 WGS84；查询需要定位权限，转换本身为纯 Python |
| 传感器 | `sensor.LightSensor` 等 `.on/.stop` | 硬件可能不存在；回调在守护线程，主脚本须有界等待并清理 |
| 只读短信 | `sms.has_permission/query/get_recent` | 需要 READ_SMS；空列表也可能表示无权限或查询失败；不支持发送、删除 |
| 蓝牙、媒体、Java 插件 | `ascript.android.bluetooth/media/plug` | 目前仅兼容命名空间提供；新 XScript 工程也可显式导入这些已实现模块 |

`location`、`sensor`、`sms` 和兼容命名空间共用实现与注册状态；不应同时在两套命名空间重复订阅。`permission` 的完整授予流程见 [交互与权限](INTERACTION.md)。

## 1. 工程参数、资源与持久化

完整文件：[services_local.py](../../examples/api/services_local.py)。默认只打印资源路径、运行选项、当前项目定时数量和依赖数量，不修改运行配置。

1. 新建工程，把该文件作为 `__init__.py` 上传，直接运行。预期能看到项目路径、通道、当前应用包名及两种依赖计数；示例不打印设备 ID、卡密、云控 URL 或令牌。
2. 以参数 `{"service_action":"counter"}` 运行两次，预期示例专用计数依次增加。KeyValue 不随本次脚本结束清理，不要假定它按工程隔离，键应加自己的命名空间。
3. 以 `{"service_action":"counter","reset_counter":true}` 运行，移除这个示例键；不会清理其他键。

`R.root()` 是项目目录，`R.res()`、`R.img()`、`R.ui()` 分别是 `res/`、`res/img/`、`res/ui/`。一个参数返回一个路径；传多个参数是返回多个并列路径，**不是逐段拼接**：`R.res("a", "b")` 返回两条路径；嵌套路径请写 `R.res("a/b")`。读取前检查文件是否存在：

```python
import json
import os
from xscript.android import system

path = system.R.res("config/settings.json")
if os.path.isfile(path):
    with open(path, encoding="utf-8") as source:
        config = json.load(source)
    print("Configuration loaded:", isinstance(config, dict))
else:
    print("Upload res/config/settings.json before running this example")
```

本例不打印配置内容。JSON 非法会抛 `ValueError`，文件读取错误会抛 `OSError`；不要把读取失败当成空配置后直接执行动作。工程自己的模块用相对导入，如 `from .helper import run`。

### 应用、shell 与生命周期

`system.open(package_or_label)` 启动应用，`browser(url)` 打开浏览器，`stop_app(package)` 需要 Root。目标包名来自实际设备观测，通过参数传入；以下默认仅检查前台，`allow_launch=true` 才启动：

```python
from xscript.android import system

args = system.params()
package = args.get("target_package")
if not isinstance(package, str) or not package.strip():
    raise ValueError("Provide the package observed on your device as target_package")
print("Already foreground:", system.current_app().get("packageName") == package)
if args.get("allow_launch") is True:
    if not system.open(package):
        raise RuntimeError("App launch failed; check the installed package")
    print("Foreground observed:", system.wait_for_package(package, timeout=5))
```

`wait_for_package` 返回 bool，按 0.5 秒轮询；不是严格的硬实时截止。`system.shell(cmd, root=True, timeout=30)` 返回 `ShellResult`，读 `code/out/err/ok`；执行非 Root 命令需显式 `root=False`。不要把不可信参数直接拼成 shell 命令。`system.exit()` 抛 `SystemExit` 结束脚本；`system.reboot(delay=5)` 是结束并在新脚本进程中重跑，单位秒，**不会重启手机**。兼容层 `ascript.android.system.reboot(ms)` 的参数单位为毫秒。

### 运行选项与定时任务

`Config.get()` 返回当前项目选项；`set_auto_run(True)` 会改变设备的开机项目，设备只保留一个开机项目。`set_stop_re_run(True)` 是正常退出/崩溃后重跑，用户手动停止不触发。调试短脚本前不要随手开启这些持久选项。

完整示例仅在 `allow_schedule=true` 时创建一条至少 60 秒后的单次任务，并在 `finally` 只删除自己创建的任务：

```python
import math
import time
from xscript.android import system

args = system.params()
if args.get("allow_schedule") is not True:
    print("Schedules for this project:", len(system.Schedule.list()))
else:
    at = float(args["schedule_at"])  # Unix seconds supplied by the operator.
    if not math.isfinite(at) or at < time.time() + 60:
        raise ValueError("schedule_at must be at least 60 seconds in the future")
    created = system.Schedule.once(at, if_running="skip", wake=False)
    try:
        print("Created:", created["id"])
        updated = system.Schedule.update(created["id"], enabled=False)
        print("Disabled:", updated["enabled"] is False)
    finally:
        print("Removed:", system.Schedule.remove(created["id"]))
```

`once` 也接受 `datetime` 或 `"yyyy-MM-dd HH:mm"`；数字为 Unix **秒**。`daily("HH:mm", weekdays=[1,2,3,4,5])` 的 1 是周一；`every(minutes, window="08:00-23:00")` 的单位是分钟，窗口可跨午夜。新增和更新返回任务 dict，删除返回 bool。`Schedule.clear()` 会删除当前项目全部任务，不能拿它当示例清理。`if_running="restart"` 会停止当前脚本再运行任务，默认使用 `"skip"`。完整设备调度行为见 [运行选项与定时任务](../API.md#运行选项与定时任务)。

## 2. 云控：连接、上报、接收与释放监听

完整文件：[services_cloud.py](../../examples/api/services_cloud.py)。先在 XScript 首页配置自己的后台与设备连接，协议见 [云控说明](../CLOUD.md)。

1. 默认运行只输出 `Cloud connected: True/False`，不发送数据，也不显示含令牌的连接 URL。
2. 确认测试后台已连接，以 `{"allow_send":true,"wait_seconds":5}` 运行，只发送 `{"task":"api-example","status":"ready"}`。
3. 在后台验证这条上报。若后台在等待窗口发送任意消息，示例显示收到消息；不会打印消息内容。这不是对当前上报的关联确认，业务确认需要你在消息里设计请求 ID。
4. 无论发送、等待是否成功，`finally` 都注销本例监听。后台未连接则报告错误，不自动重连或创建新服务。

`cloud.on_message(fn)` 返回监听 token，注销用 `cloud.off(token)`。作为装饰器使用时，装饰后的名字也是 token，不能再当原回调函数调用。`cloud.wait_message(timeout=5)` 返回下一条消息的 data，超时返回 `None`；`None` 也可能是消息本身的空值，不要当作可靠业务状态。

连接属于 App，跨脚本运行保持。`cloud.connect(url, group=None)` 会保存连接地址，`cloud.close()` 会断开并忘记地址；因此示例只注销自己的监听，**不在 finally 调用 close**。`cloud.send()` 的 True 表示客户端发送操作成功，仍须到服务端核验接收与业务处理。

## 3. Python 依赖：检查与显式安装

`pip.installed(include_builtin=True)` 返回 `{规范包名: (版本, "builtin"或"user")}`；`pip.list()` **只列自行安装的包，不含 APK 内置包**，结果是 `[{name, version, location}]`。例如内置 `requests` 可以导入，但未必出现在 `pip.list()`。

以下完整示例把待核对内容放在 `res/requirements-check.txt`，默认只检查；`allow_install=true` 才联网安装。为单纯核对而运行时，不要把缺失包写进项目根 `requirements.txt`，因为运行器可能在脚本启动前自动安装根文件中的缺失项。

```python
import os
from xscript.android import pip, system

path = system.R.res("requirements-check.txt")
if not os.path.isfile(path):
    raise FileNotFoundError("Upload res/requirements-check.txt with your tested requirement pins")
with open(path, encoding="utf-8") as source:
    requirements = pip.parse_requirements(source.read())
try:
    missing = pip.missing(requirements)
    print("Requirements:", len(requirements), "missing or mismatched:", len(missing))
    if missing and system.params().get("allow_install") is True:
        result = pip.install_requirements(path)
        print("Installed:", len(result["installed"]))
        print("Still missing:", len(pip.missing(requirements)))
except (pip.PipError, ValueError) as error:
    print("Dependency check/install failed:", type(error).__name__)
    raise
```

预期：已满足的依赖不重复安装；无法找到 Android ABI / Python 3.10 对应 wheel、网络不可达、版本约束冲突或磁盘不足时安装失败。不要把电脑的虚拟环境、`site-packages` 或任意 Linux wheel 直接复制进项目。`pip.parse_requirements` 只处理需求行，跳过注释、空行和以 `-` 开头的 pip 选项，不等价于完整桌面 pip 文件解析器。

安装目录在 App 内共享，`pip.uninstall(*names)` 会影响其他使用者/项目，不适合作为示例自动清理。正式项目在根 `requirements.txt` 固定验证过的依赖；在隔离测试安装中记录版本、ABI 与实际运行结果。

## 4. 定位、坐标转换、传感器与只读短信

完整文件：[services_device.py](../../examples/api/services_device.py)。默认只检查定位和短信授权，不申请权限、不读取短信或位置。以下可选操作都要求布尔参数 `allow_device_services=true`：

| `service_action` | 其他参数 | 预期与清理 |
| --- | --- | --- |
| `light` | `wait_seconds` 为 (0,10]，默认 5 | 等待一次光照事件，仅打印是否到达；最后 `LightSensor.stop()` |
| `location` | 已授予定位权限、系统定位开启；同上等待时限 | 等待新位置，仅打印是否到达；最后 `location.close()` |
| `sms` | 已授予 READ_SMS | 只查询最多 3 条收件箱短信并输出数量，不记录地址、正文或验证码；无需订阅清理 |

### location 与 coords

`location.get_last()` 返回 `Location` 或 `None`。它是 Android 最近缓存，可能很旧，不能当作“刚刚定位成功”；`getTime()` 是 Unix 毫秒。`getLongitude()/getLatitude()` 分别是经度/纬度，不能交换。订阅形式为 `request(call_back=None, min_time_updata=5000, min_distance_change=0)`；参数名 `updata` 沿用实现，间隔是**毫秒**、最小距离是米，返回值不表示已收到定位。回调中的 `Location` 也可读 `accuracy/provider/speed` 等属性。定位权限缺失可能触发授予流程，拒绝时抛 `PermissionError`；示例预先检查权限避免默认弹窗。

坐标转换是纯 Python，不需要定位或网络。以下只转换参数给出的已知坐标，不主动读取位置：

```python
import math
from xscript.android import coords, system

args = system.params()
lon, lat = float(args["longitude"]), float(args["latitude"])
if not math.isfinite(lon) or not math.isfinite(lat) or not (-180 <= lon <= 180 and -90 <= lat <= 90):
    raise ValueError("Supply finite longitude/latitude in degrees")
converted = coords.convert(lon, lat, args["from_type"], args["to_type"])
print("Conversion returned two values:", len(converted) == 2)
```

输入 `from_type/to_type` 支持 `wgs84`、`gcj02`、`bd09` 及源码列明的别名；返回 `(lon, lat)`。需要写入地图时再使用结果；本例不打印实际坐标。`location` 也重新导出这些转换函数。

`location.mock.start(lon, lat, accuracy=5.0, interval=1000, coord_type="bd09")` 会改变系统模拟位置，不能当成普通转换函数。只有显式测试需要时才使用；在开发者选项选择 XScript 为模拟位置应用（Root 路径可自动授予），并在 `finally` 调用 `location.mock.stop()`。`coord_type` 默认是 **bd09**，与 Android 真定位的 WGS84 不同，必须按来源显式指定。`mock.status()` 返回运行/允许状态；授权或系统不支持时抛 `PermissionError` / `RuntimeError`，不是“模拟成功但无坐标”。

### sensor

支持 `AccelerometerSensor`、`GyroscopeSensor`（事件 `x/y/z`），`LightSensor`、`ProximitySensor`（事件 `value`），以及 `GpsSensor`（位置相关字段）。`on(delay=None)` 是注册装饰器，采样常量为 `DELAY_NORMAL/UI/GAME/FASTEST`，不是毫秒；`GpsSensor.on(min_time=5000, min_distance=0)` 单独使用定位的毫秒/米。各类 `.stop()` 清除该类回调，多个模块订阅同类时应统一生命周期管理。

设备没有硬件时注册会打印不支持并不产生事件；等待超时不等于传感器值为零。回调在守护线程，避免在回调里阻塞、无限等待或高频打印。`GpsSensor` 与 `location.request()` 共用位置订阅，不要同时调用而期待互相独立。

### sms

`sms.query(sms_type=None, address=None, limit=0, order_desc=True, offset=0)` 返回 list；`get_first*()` 无数据返回 `None`。`TYPE_INBOX/SENT/DRAFT` 是 1/2/3；记录的 `date/date_sent` 是 Unix **毫秒**、`read` 为 bool。`limit<=0` 表示全部，示例必须用正上限；`address` 按 SQL LIKE 子串规则匹配，`%/_` 保留通配含义。`get_range(start,end)` 是从 1 开始的闭区间。

先用 `sms.has_permission()` 判断权限。`request_permission()` 可在用户发起的交互流程请求 READ_SMS，之后重新检查；它本身不返回授权 bool。无权限、查询提供者错误、确无记录都可能返回 `[]`；不要把空列表当作已授权或业务判断。短信 API 只有读取，没有发送、删除、修改或自动提取验证码的隐式操作。

## 5. 兼容命名空间中的设备扩展

下列模块没有同名 `xscript.android.bluetooth/media/plug`，请显式导入 `ascript.android` 的已实现入口。这里是使用已有能力，不意味着支持 AScript 官方服务、HID 硬件或任意插件服务器。

### bluetooth：SPP 与 BLE

以下完整最小片段只在参数 `allow_bluetooth=true` 时连接用户已确认的设备；地址来自实际扫描/配对记录，不使用示例硬编码地址。它只做有时限读取，不写设备命令：

```python
from ascript.android import bluetooth
from xscript.android import system

args = system.params()
if args.get("allow_bluetooth") is not True:
    print("Bluetooth example disabled")
else:
    address = args.get("bluetooth_address")
    if not isinstance(address, str) or not address.strip():
        raise ValueError("Provide an address from your observed paired device")
    try:
        with bluetooth.connect(address) as connection:
            data = connection.read(size=64, timeout=2)
            print("Bytes read:", len(data))
    except (PermissionError, bluetooth.BluetoothError) as error:
        print("Bluetooth failed:", type(error).__name__)
        raise
```

`connect(address, uuid=None)` 是经典 RFCOMM/SPP 连接，系统负责可能出现的配对；它没有 Python 层 `timeout` 参数，连接耗时受 Android 系统影响，不适用于短 `/eval`。`scan(timeout=10, ble=False)` 会扫描并请求所需权限，返回设备列表；`enable()` 可能打开系统确认页。BLE 用 `ble_connect(address, timeout=15)`，其 `read(service,char)` 返回 bytes，`write` 需要真实 UUID，`notify(service,char,callback)` 注册回调；结束用 `.close()`，或 `with` 自动关闭。

### media：音量、TTS、录音与邮件草稿

`media.get_volume()` / `get_max_volume()` 读音量；`volume(percent)` 改音量，`brightness(percent)` 改亮度；`talk(text)` 调系统 TTS，`vibrate(time)` 单位毫秒。播放 `play(path)` 返回 Android `MediaPlayer` 或 `None`，使用完成后调用原生 `stop()/release()`；当前实现没有使用传入的 `callback`，不要依赖播放完成回调。

录音函数名是 `recode`（沿用兼容命名）。以下完整片段默认禁用；只有用户在前台明确开启后才录音 1 秒，随后确保停止：

```python
from ascript.android import media
from xscript.android import system

if system.params().get("allow_record") is not True:
    print("Recording disabled")
else:
    try:
        path = media.recode(system.R.root("api-example-recording.m4a"), time=1000)
        print("Recording produced a file:", path is not None)
    finally:
        media.stop_recode()
```

需要 RECORD_AUDIO，且 XScript 保持前台；授权拒绝会抛 `PermissionError`，不支持的扩展名抛 `ValueError`，无音频时可能返回 `None`。本例文件留在工程根目录，由用户听取确认后删除；不要把它上传到仓库。`send_email(to,subject,body,cc=None)` 只是打开预填邮件草稿，用户仍需手动发送。`AliTts` / `AliTtsCosyVoice` 未实现，改用系统 TTS。

### plug：自有 Java 插件

将自己的 Android 兼容 `.apk/.jar/.dex/.zip` 放入工程 `res/plugins/`，用实际文件名和类名传参。以下默认禁用，启用时只加载类，不调用未知插件业务方法：

```python
import os
from ascript.android import plug
from xscript.android import system

args = system.params()
if args.get("allow_plugin") is not True:
    print("Plugin example disabled")
else:
    filename, class_name = args.get("plugin_file"), args.get("plugin_class")
    if not isinstance(filename, str) or os.path.basename(filename) != filename or not filename:
        raise ValueError("plugin_file must be a single file name")
    if not isinstance(class_name, str) or not class_name.strip():
        raise ValueError("Provide your plugin's fully qualified class name")
    path = system.R.res("plugins/" + filename)
    if not os.path.isfile(path):
        raise FileNotFoundError("Upload your plugin under res/plugins/")
    plugin = plug.load_apk(path)
    java_class = plugin.load_class(class_name)
    print("Class loaded:", java_class.name == class_name)
```

`load_apk` 只接受 App 自己存储内的插件路径，返回 `Plugin`；`load_class()` 返回 `JavaClass`，其 `new/call_static/get_static/set_static` 以及实例 `call/get/set` 按插件实际契约使用。插件依赖（含 Kotlin/AndroidX）须打入自己的 dex，不能依赖 R8 可能移除的宿主类。没有公开卸载类加载器接口，相同文件重复加载共享加载器，更新插件后需按运行环境重启再验。

`plug.load("yolov5")` 等只注册内置 YOLO 兼容模块，模型仍须 ONNX；不是 AScript 插件下载服务。`inject`、任意远端插件和 `load_module_dynamically` 不受支持；Python 第三方包走本页 pip，图像模型走 [图色与识别](VISION.md)。

## 验证范围

本页示例按当前源码签名、返回和已有测试核对，新增 Python 文件和代码块进行 Python 3.10 语法检查；没有在本轮连接实体机、读取短信/位置、录音、联网安装、发送云消息或加载插件。语法检查不证明 Android 权限、ROM、硬件、后台业务处理或实际识别成功；按上面的单例操作在自己的测试工程验收。
