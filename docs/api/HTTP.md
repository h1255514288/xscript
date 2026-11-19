# 设备 HTTP、后台 API 与 MCP

返回 [API 分类](../API.md) · [完整示例索引](../API_EXAMPLES.md)。本页客户端运行在电脑 Python 3.10+，与在手机工程中导入 `xscript.android.*` 的示例区分。

## 先选择正确的接口

| 接口 | 地址 / 契约 | 身份与用途 |
| --- | --- | --- |
| 设备 HTTP | 手机显示的开发者地址，通常为 9860；[OpenAPI](../../protocol/openapi.yaml) | 设备配对码 / 浏览器 Cookie；节点、截图、eval、工程和运行 |
| 管理后台 API | 自建后台地址，开发默认 8765；运行中的 `/api/docs`、`/api/openapi.json` | 用户会话或后台 API 令牌；用户、设备、任务、版本、打包与审计 |
| 云控 WebSocket | 自建后台 `/ws`；[云控协议](../CLOUD.md) | 设备密钥建立连接；由后台角色权限控制命令下发 |
| MCP | [MCP 服务说明](../../ide/mcp-server/README.md) | MCP 客户端通过已有设备客户端连接；工具签名以实际工具目录为准 |

不要把后台路由添加到设备 OpenAPI，也不要把设备配对码当成后台令牌。并行工作区的流程 CLI、快照和报告不改变这些接口的归属。

## 设备接口分类

以下是入口索引，完整路径、方法、请求与响应以 OpenAPI 为准。

| 分类 | 入口举例 | 使用顺序 / 失败处理 |
| --- | --- | --- |
| 连接与能力 | `GET /status`、`GET/PUT /settings`、`/pair` | 先配对再读完整状态；运行模式决定节点和手势通道 |
| 节点与画面 | `GET /ui-tree?mode=0`、`GET /screen`、`GET /screen/stream` | 先观察；截图与树可能不同帧；无权限检查服务 / 截图授权 |
| 工程与资源 | `/projects`、`/projects/{name}/files`、`/projects/{name}/zip` | 明确工程名和相对路径；写入会覆盖，`create=true` 才拒绝覆盖 |
| 运行与日志 | `/projects/{name}/run`、`/projects/{name}/stop`、`/logs` | 修改运行中工程前先停止；不要把 HTTP 请求完成当作业务执行成功 |
| 短代码探测 | `POST /eval` | `_result` 返回值，JSON 中 `timeout_ms` 为毫秒；不在此运行长循环 |
| 调试 | `/debug/connect`、`/debug/request`、`/debug/messages` | 按 [调试说明](../DEBUGGING.md) 建立调试会话，处理断连和游标 |
| 依赖与模型 | `/packages`、`/models/...` | 安装、上传和下载属于显式操作；确认 ABI、模型与资源完整性 |
| 冻结快照与识别 | `/tools/snapshots`、`/tools/snapshots/{id}`、`/tools/vision` | 由工具采集快照，再查询 / 裁剪；每次操作关联同一快照 |

设备端口在 9860 占用时会尝试 9861–9869，以 App 实际显示为准。USB 可使用 `adb -s <已确认序列号> forward tcp:19860 tcp:<设备端口>`，电脑访问 `http://127.0.0.1:19860`。下面的示例不建立或修改 ADB 转发。

## 配对与错误

默认启用配对，原生客户端用 `Authorization: Bearer <配对码>`，也支持 `X-XScript-Token`。浏览器先访问设备 `/pair`，获得 HttpOnly、SameSite=Strict 的 `xs_pair` Cookie。未配对 `/status` 只提供用于识别设备的有限字段，缺少 `channel` 不等于设备没有通道。

| 响应 | 含义与下一步 |
| --- | --- |
| 401 | 受保护接口缺少正确配对码；从 App 获取当前配对码并更新客户端 |
| 403 | Host 或 Origin 不符合策略；使用 IP 字面量或 localhost，网页须同源 |
| 408 | eval 超时并重启独立进程；此前片段里的状态丢失，不自动重试带动作代码 |
| 415 | JSON 请求没有 `Content-Type: application/json` |
| 429 | 可能是配对错误达到限流，或流 / 服务并发上限；先停重复请求再核对原因 |
| 400 / 404 / 409 | 分别按接口检查参数、资源不存在和冲突；如工程重名、目录非空、调试占用 |
| 503 | 对应设备能力不可用时检查通道、授权与服务状态；具体错误看响应 |

关闭配对的兼容开放模式仍保留 Host / Origin 与 Content-Type 校验，不提供跨站 CORS 放行。配对只负责访问控制；凭据不放进 URL、截图、日志或示例文件。

## 完整 PC 示例

源码：[http_probe.py](../../examples/api/http_probe.py)。只用标准库，不安装额外包。默认查询状态并通过 eval 计算 `1 + 1`；`--tree` 额外读取节点树且只打印数量，不点击、不改工程、不打印节点正文。

Windows PowerShell，地址替换为 App 实际地址或已建立的转发：

```powershell
$env:XSCRIPT_DEVICE_URL = Read-Host '输入设备开发者地址或转发地址'
$env:XSCRIPT_TOKEN = Read-Host '输入配对码（关闭配对时留空）'
python examples/api/http_probe.py
python examples/api/http_probe.py --tree
Remove-Item Env:XSCRIPT_TOKEN
Remove-Item Env:XSCRIPT_DEVICE_URL
```

Linux / macOS，在 Bash 中运行（下面的 `read -p/-s` 不是 zsh 语法），交互输入不会写入 shell 命令历史：

```bash
read -r -p '设备开发者地址: ' XSCRIPT_DEVICE_URL
read -r -s -p '配对码（关闭配对时留空）: ' XSCRIPT_TOKEN
export XSCRIPT_DEVICE_URL XSCRIPT_TOKEN
python3 examples/api/http_probe.py --tree
unset XSCRIPT_TOKEN XSCRIPT_DEVICE_URL
```

预期显示连接 / 配对成功和 `Read-only eval result: 2`；带 `--tree` 时显示节点数量。未授权、地址错误、设备断连、返回非 JSON、eval 的 `ok=false` 或结果不符时以非零退出，不把错误当成空结果继续执行。客户端禁用重定向和继承代理，适合直连设备或本地转发；传输超时设为 35 秒，为设备 eval 冷启动最多 15 秒及执行留出余量，但不是排队加执行的总截止时间。

`POST /eval` 成功的 HTTP 200 不代表代码一定成功，仍要检查 `ok`；`result` 本身始终是字符串。数字、列表、字典等一般编码成 JSON，例如 `_result = 1 + 1` 对应 `{"ok":true,"result":"2"}`，本例因此可再次 `json.loads`。但 `_result` 为字符串时原样返回，`None` 返回空字符串；无法 JSON 编码的对象会回退到 `str()`。通用客户端须按约定的结果类型处理，不能无条件做第二次 JSON 解码，也不要对服务端文本调用 Python `eval()`。独立 `:eval` 进程同一时间只执行一个片段，默认 8 秒、范围 200–15000 毫秒，超时会杀掉该进程。

## 后台接入

按 [后台说明](../../backend/README.md) 启动自建后台后，访问该服务的 `/api/docs`，查看当前运行版本的路由、模型和认证要求。管理 API 用后台账号会话或分配的 API 令牌；浏览器写请求还遵循现有 CSRF 规则。设备密钥、构建机令牌和 API 令牌各有用途，不能相互替换。打包、热更新和 OSS 的完整流程见 [验收手册](../UPDATE_BUILD_ACCEPTANCE.md)。

每次 eval 的普通变量作用域重新创建，导入模块的缓存 / 状态可能随进程存续；进程因超时重启后，这些状态也丢失。不要依赖前一次片段里的普通变量，也不要把长期资源交给短 eval 管理。

本次验证使用主机 mock 服务覆盖该客户端，未向用户设备发送请求，也未部署后台或调用真实云服务。
