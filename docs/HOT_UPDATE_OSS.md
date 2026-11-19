# 打包热更新与阿里云 OSS 使用指南

适用入口：管理后台 → 小程序 / APK 打包 / 系统设置 → 备份与存储。对应[功能交付](features/FEATURE-023-delivery.md)；基础打包参数见 [APK 打包](PACKAGING.md)。本指南描述源码行为，实际服务器是否已部署以交付记录为准。

## 先分清两个版本与两个下载入口

| 项目 | 用途与规则 |
| --- | --- |
| APK 版本号 / `versionCode` | Android 应用安装与覆盖升级；同包名需要同签名，更新包需要更高版本码 |
| 小程序版本 / `version_code` | 包内 Python 工程的热更新；频道跟随后台当前发布版本，重新发布旧版即为代码回滚 |
| 更新清单 | APK 从固定后台 `/pub/update` 获取，使用包内公钥验签，包含频道、工程、代码版本、ZIP 大小与 SHA-256 |
| 热更新 ZIP | OSS 启用且配置完整时优先对象存储 / CDN；未启用、未配好或上传失败时使用后台本地下载 |

OSS 只承载热更新 ZIP，管理后台仍负责鉴权、发布和签名清单。本期 APK 产物下载 / 分享没有切换为 OSS。更改 OSS Bucket、域名或密钥不需要重新打包；更改后台回连地址、频道、内置公钥或应用签名不属于普通存储配置修改。

## 例一：先使用本地分发打通热更新

1. 在隔离后台的系统设置填写 App 可访问的稳定公网服务地址。地址用于 App 获取清单，不填 OSS Bucket 地址；正式使用优先 HTTPS。
2. 在小程序中新建 `demo_update`，上传包含 `__init__.py` 的 v1 并发布。记下小程序、代码版本和频道。
3. 在 APK 打包选择该明确版本，填写自己的包名、App 名称、APK 版本与签名；开启热更新，工程名保持为 `demo_update` 或留空自动采用小程序工程名。
4. 在参数确认核对频道、内置代码版本和独立的 APK `versionCode`。所选历史版本会在首次检查时跟随当前发布版，可能升级或回滚；打包成功本身不会发布代码或 App。
5. 在测试设备安装正确 APK，运行 v1，再上传并发布 v2。App 启动后检查，正常成功后约 30 分钟再次检查；启动 / 运行中延后重查，失败后约 1 分钟可重试。脚本空闲且签名 / 大小 / 摘要都正确才导入，下一次运行使用 v2。调度修复需安装包含[续做修改](features/FEATURE-023-followup.md)的新版 APK。
6. 重新发布 v1 验证代码回滚。故障情况下应保留原工程；具体真机验收见[更新与构建机验收](UPDATE_BUILD_ACCEPTANCE.md)。

## 例二：接入私有 Bucket

在自己的测试账户准备 Bucket、地域 Endpoint，以及可访问指定对象前缀的凭据。测试和热更新上传需要 `PutObject`、`GetObject`；测试对象清理需要 `DeleteObject`。对象权限、Bucket 策略与 RAM 身份均需匹配；不要求把整个 Bucket 改为公共读。

系统设置 → 备份与存储按以下填写后保存：

| 字段 | 示例 / 说明 |
| --- | --- |
| 启用 OSS | 打开；关闭后使用本地分发 |
| Endpoint | `https://oss-cn-hangzhou.aliyuncs.com`，按 Bucket 地域填写，只填服务根地址 |
| Bucket | `my-xscript-bucket`，只填名称 |
| AccessKey ID / Secret | 填测试身份凭据；Secret 不回显，留空保存保留已存值 |
| 对象前缀 | `xscript/hot-update`，不包含 `..` 路径段、反斜杠或空白 |
| CDN / 自定义域名 | 本例留空，使用私有签名下载 |
| 签名有效期 | 例如 `3600` 秒，允许 60–604800 秒；每次更新检查重新生成地址 |

点击“测试已保存配置”。后台会创建随机小对象，按实际签名 URL 下载并比较字节，再尝试删除。只有读回一致才表示此次读写与下载验证通过；清理失败会另显示警告。返回的 `url` 为空，不把已删除测试对象的地址当作可用下载链接。

测试期间不发布小程序或创建 APK；修改表单后须先保存再测试，保存 / 测试期间不会重复发送。读写通过仅证明这次配置和网络，不证明所有更新版本已上传、真实 APK 可用或设备已更新。

之后发布新代码版本。后台会尝试预上传，不可变对象名包含前缀、频道、代码版本和内容摘要；更新检查不会等待云端；预热未完成、失败或进程刚重启时先给出本源下载地址，并由后台限流重试。预热成功后才签发云端地址。

## 例三：使用 CDN 或自定义域名

在私有签名下载已验证的基础上，填写能读取相同对象路径的域名，例如 `https://updates.example.com`，保存后重新测试。该模式直接拼接对象路径，不附加 OSS 签名；域名的源站读取、缓存和访问规则必须配置好。测试会实际从该域名读回探测对象，不能只凭保存成功判断回源正确。

Endpoint 与 CDN 地址只支持 HTTP(S)，不能包含账号、查询参数、片段、空白或反斜杠；显式端口须为 1–65535。Endpoint 不带子路径；CDN 可带合法子路径，例如 `https://updates.example.com/发布/%20/v1`，中文域名 / 路径会编码，已有合法 `%xx` 编码不会重复编码。不要使用 `.` / `..` 路径段或无效百分号序列。

更新清单设置 `Cache-Control: no-store`，避免发布 / 回滚或签名过期后复用旧清单。ZIP 对象名称不可变，可以缓存；不要把 `/pub/update` 当作可长期缓存的静态资源。

## 环境变量与生效配置

可在既有部署环境使用以下变量，重启方式沿用[部署说明](部署.md)。凭据放在自己的环境配置中，不写入仓库、APK、脚本参数或共享文档。

```dotenv
XSCRIPT_OSS_ENABLED=true
XSCRIPT_OSS_ENDPOINT=https://oss-cn-hangzhou.aliyuncs.com
XSCRIPT_OSS_BUCKET=my-xscript-bucket
XSCRIPT_OSS_ACCESS_KEY_ID=<自己的测试 AccessKey ID>
XSCRIPT_OSS_ACCESS_KEY_SECRET=<自己的测试 AccessKey Secret>
XSCRIPT_OSS_PREFIX=xscript/hot-update
XSCRIPT_OSS_URL_EXPIRE=3600
# 使用 CDN 时另填 XSCRIPT_OSS_PUBLIC_BASE=https://updates.example.com
```

非空环境字段优先于已保存配置；明确设置 `XSCRIPT_OSS_ENABLED=false` 会覆盖界面保存的开启值。未设置该开关时使用数据库值。设置页显示服务器当前生效配置和受控字段；环境字段在表单中不可编辑，需要在部署配置中修改。Secret 仅显示是否设置，不返回其值。

无效配置通过 `oss.invalid` 字段标签与缺项 `oss.missing` 分开说明；不会显示“配置就绪”或尝试连接，而是使用本地分发。无效环境值不会改用数据库值。旧保存的非法 URL 在读取时显示为空，数据库保持原值，修正后再保存与测试。

## 接口使用示例

沿用后台 Cookie 登录与写入 CSRF 头；下表中的路由均属于管理后台 / 公开更新，不写入设备 HTTP 协议。

| 请求 | 返回与用途 |
| --- | --- |
| `GET /api/settings` | `oss` 给出生效配置、`source_overrides` 字段名、缺项 `missing` 和无效字段 `invalid`；Secret 不返回 |
| `POST /api/settings/oss/test` | 仅 admin，使用已保存生效配置；`checks.write/read/cleanup`、`checked_at` 和可选 `warning` |
| `GET /api/pack/info` | `hot_update.delivery` 为 `local` / `oss` / `cdn`，`oss_enabled/oss_configured` 仅表示策略与配置，不等于连接通过 |
| `GET /pub/update?channel=<频道>&code=<当前代码版本>` | 无更新为 `{"update": false}`；有更新返回签名 `manifest`、`url`、`fallback_url` 和说明 |

连接测试成功响应示意：

```json
{
  "ok": true,
  "url": "",
  "bucket": "my-xscript-bucket",
  "prefix": "xscript/hot-update",
  "checks": {"write": true, "read": true, "cleanup": true},
  "delivery": "oss",
  "checked_at": 1794370000
}
```

`fallback_url` 是后台同源的 `/pub/bundle/<channel>/<code>.zip` 提示。新版 Android 客户端根据已验签的频道 / 代码版本及包内原后台地址自己生成回退路径，不信任响应中的任意回退 URL。自定义客户端也应先验清单，再验证下载的大小与摘要，验证前不要安装工程。

## 故障与恢复

| 现象 | 检查与预期 |
| --- | --- |
| 已启用但缺项 | 在生效配置中补齐 Endpoint / Bucket / 凭据；环境覆盖时修改部署配置；配置不完整继续走本地 |
| 写入失败 | 检查地域、Bucket、身份写权限和网络；错误不显示云 SDK 原始凭据或签名 URL |
| 下载读取 / 内容校验失败 | 检查读权限、签名时效、CDN 回源与对象路径；写入成功不代表 App 能下载 |
| 读写通过但清理失败 | 补 DeleteObject 权限，按服务器日志中的随机探测对象名清理；不把此警告误报为全部通过 |
| OSS 上传成功、设备下载失败 | 新版 App 对首选链路失败或大小 / 摘要不符回退原后台一次；本地也失败时保留旧工程并等待下一次检查 |
| 同时重新发布导致旧本地地址 404 | 本地只服务当前发布版本；保持旧工程，下一轮获取新清单；不放宽到任意历史版本下载 |
| 旧 App 没有下载回退 | 原更新接口仍兼容，但需要重建 / 安装包含新逻辑的 APK 才有客户端回退；不能仅部署后台就宣称已生效 |

实际云权限、CDN、跨网与 ROM 行为须在自己的测试 Bucket 和设备验收。核对真实 APK 的签名、源码版本和后台版本，保留数据库、工程源码和签名私钥备份，再按现有授权安排部署。


## OSS / COS 隔离验收清单

真实云验证仅使用临时后台、测试专用私有 Bucket、每次独立的对象前缀和无生产权限的测试身份。OSS 与 COS 分开执行；阿里云 OSS 的控制台「测试连接」不代表 COS 已测试。COS 使用服务端配置的私有更新存储，实际选项见 [后台配置](../backend/README.md)。

1. 用本地分发先发布包含固定文本输出的测试版本，确认手机能取回并校验 ZIP。再切换到待测对象存储，记录供应商、环境、频道、APK 版本和小程序版本，不记录访问密钥或带签名的 URL。
2. 发布新版本，从同一后台请求更新；确认走私有对象的短时签名下载，取回字节数和 SHA-256 与已验签清单相同，过期或无签名的请求无法直接读私有对象。
3. 仅在隔离环境阻断对象存储下载，保持原后台可达；重试未安装的测试版本，确认 App 只回退一次、后台返回通过同一摘要校验的 ZIP，并且版本更新成功。再验证两条路径均失败时不会替换现有工程。
4. 撤销测试访问权限、清理本次前缀，记录非敏感证据和未通过场景。不得使用生产 Bucket，也不要把签名 URL、真实配置或网络日志提交到仓库。
