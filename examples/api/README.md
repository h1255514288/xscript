# API 完整示例

这些文件是可复制的教程入口，不是已在你设备上验收的业务脚本。分类、参数、预期和失败处理见 [API 示例索引](../../docs/API_EXAMPLES.md)，精确接口见 [API 参考](../../docs/API.md)。

## 怎样运行

设备示例：新建独立 XScript 测试工程，选一个 `.py` 文件完整复制为 `__init__.py`。不要把整个目录当成一个可同时运行的工程，也不要在普通电脑 Python 中运行设备桥接代码。

直接用手机 / Web IDE 运行时，在示例 `main()` 内把 `params = system.params()` 的右侧换成自己的 Python 字典；云控 `app_run.param` 则自动进入 `system.params()`。具体方法与布尔写法见 [运行参数](../../docs/API_EXAMPLES.md#运行参数怎样传入)。坐标、颜色、控件条件、模板、模型均使用自己实际观察 / 准备的数据。

| 文件 | 运行位置 | 说明 |
| --- | --- | --- |
| [services_local.py](services_local.py) | XScript Android | 本地环境、资源、依赖与可选持久化计数 |
| [interaction_node_query.py](interaction_node_query.py) | XScript Android | 只读节点定位与唯一匹配后的显式点击 |
| [interaction_input.py](interaction_input.py) | XScript Android | 唯一字段输入、IME 激活与焦点校验 |
| [interaction_events_ui.py](interaction_events_ui.py) | XScript Android | 有时限事件监听和自有 HTML 窗口 |
| [vision_snapshot.py](vision_snapshot.py) | XScript Android | 同帧截图、颜色、模板与 OCR |
| [vision_model.py](vision_model.py) | XScript Android | 自有 ONNX 模型和可选 `.npy` 输入 |
| [vision_ai.py](vision_ai.py) | XScript Android | 显式启用的自有 AI 服务，agent 仅 dry_run |
| [services_cloud.py](services_cloud.py) | XScript Android | 共享云连接检查、可选发送与有界监听 |
| [services_device.py](services_device.py) | XScript Android | 权限检查、显式启用的定位 / 光照 / 只读短信 |
| [http_probe.py](http_probe.py) | 电脑 Python 3.10+ | 配对、状态、只读 eval 与可选节点计数 |

动作、发送消息、安装 / 下载、录音等不是只读行为，按各指南明确启用。AI 的 dry_run 仍发送截图并可能收费；HTTP 的配对码与 AI 密钥不写进代码或 URL。

示例不包含真实设备数据、模型权重、业务模板或依赖目录。生成的测试截图 / 录音、持久计数的清理方式在指南中说明；不要将这些产物提交仓库。本轮自动检查范围与未验证项见 [文档交付记录](../../docs/features/API-DOCS-20261111.md)。
