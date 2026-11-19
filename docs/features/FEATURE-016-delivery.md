# FEATURE-016：节点快照与离线查询交付

## 主目录集成复验（2026-11-11）

本功能已从 `build/worktrees/node-snapshot` 逐项纳入主目录，与追踪报告、运行预检和既有 CLI 共同合并；原工作区与既有改动保留。当前分支 `feat/webide-node-selector`，基础 `eb0e18c`，桌面版本仍为 `0.6.0`。入口为侧栏“节点快照”（Ctrl/⌘+7），快照可保存后断开设备重开及离线查询。

本轮验证与交付状态统一见 [桌面组合交付](DESKTOP-INTEGRATION-20261111-delivery.md)。下文为原独立工作区的历史记录，模拟器、浏览器和对话框结果不视为本轮重新执行。当前主目录仍未提交、推送、合并或发布；本轮无实体机业务验收。

本轮实际通过：前端全量 924 项、组合 61 项，另有 1 项 Windows POSIX mode 跳过；三服务 Python 同步专项 174 项、既有异步断言 4 项通过。真实 Qt 同窗 mock 链路验证采集、跨页 dirty 与关窗保护、取消保存、实际文件保存、断开后重开 / 查询 / 代码生成且无额外设备 HTTP；真实 FileSaver / FileOpener 在 GUI 线程排队，但文件选择返回值替换。详细证据与未验范围见总交付。

## 原工作区记录（2026-11-10）

日期：2026-11-10；状态：本期实现完成，待用户验收。需求及范围见[功能说明](FEATURE-016-node-snapshot.md)。

## 版本与入口

分支`codex/node-snapshot`，基础`eb0e18c`加本轮未提交改动，目录`E:\Xscript\build\worktrees\node-snapshot`。桌面版本声明沿用0.6.0；未提交、推送、合并或发布安装包，其他工作区保留。旧安装包没有新增入口。

按[桌面开发说明](../../desktop/README.md)准备依赖，在本工作区执行`npm --prefix desktop/frontend run build`，以配置好桌面依赖的Python从`desktop/app`运行`python -m xscript_desktop --data-dir <独立测试目录>`。进入侧栏“节点快照”（Ctrl/⌘+7）；采集使用顶部当前在线设备，打开文件与离线查询不要求设备。

## 验收步骤

| 步骤 | 操作 | 预期 | 用户验收 |
| --- | --- | --- | --- |
| 1 | 连接设备，保留完整树与附带截图，点击采集节点快照 | 显示冻结来源、树分辨率、运行模式及分别采集的时间；可以浏览节点、从图中选点 | 待验收 |
| 2 | 保存到`.xscript-nodes.json`，断开设备，再打开该文件 | 不访问设备；仍可浏览树、选节点、查看原属性及复制代码 | 待验收 |
| 3 | 添加文字/ID/可点击等条件，点击查询快照 | 条件同时满足，显示真实匹配数；改条件后旧查询结果失效。短ID、短类名按运行时匹配 | 待验收 |
| 4 | 选取一个节点，复制节点代码与组合查询代码 | 保留原path，完整树代码使用`Selector(1)`；提示需要在设备上另行验证 | 待验收 |
| 5 | 用精简树、取消附图或打开尺寸不同的快照 | 解释精简树缺项/无截图；尺寸不同不叠加区域、不从截图选点 | 待验收 |
| 6 | 未保存时切换页面再回来；取消保存/替换或打开坏文件 | 内容保留；替换前可取消；失败后保留原快照及未保存状态，关闭应用提示未保存内容 | 待验收 |

## 文件与接口

文件格式标识`xscript-node-snapshot`、`version:1`。字段为`capturedAt`、白名单`source`、含`mode/width/height/roots/startedAt/finishedAt`的`tree`，以及`null`或含PNG base64、尺寸与独立起止时间的`screenshot`；可有`screenshotError`。设备已知合法节点属性及未知JSON属性保留，缺字段不会补成实际已上报。

桌面RPC：`nodeSnapshot.capture({id,mode:0|1=1,includeScreenshot:true})`返回快照；`nodeSnapshot.save({snapshot})`返回`{saved,path?,bytes?}`；`nodeSnapshot.open({})`返回`{opened,snapshot?,path?}`。路径由原生对话框选择；取消分别返回`{saved:false}`/`{opened:false}`。错误沿用设备`device.*`，文件校验/大小/IO为`nodeSnapshot.invalid/too_large/io`。设备HTTP、数据库与公共Python接口均未变化。

树限1MiB、10000节点、64层；PNG限1MiB、1600万像素；整体JSON限3MiB，低于桥接请求4MiB。读取先检查文件大小，PNG检查结构、CRC、解压上限和实际解码。保存只写对话框所选`.xscript-nodes.json`路径，原子替换，不自动追加后缀而覆盖邻近文件。截图失败保留树；树无效则不继续抓图。单次设备status、树和截图读取各限5秒，不自动配对、授权或切模式。

## 实际验证

| 检查 | 结果与范围 |
| --- | --- |
| `npm test -- --no-fsModuleCache`（desktop/frontend） | 626 passed / 63文件；新增15项页面和19项离线查询测试，含simple/full共50组真实Python运行时与生成码差分；既有节点工具、流程及桌面回归通过 |
| `npm run build`（desktop/frontend） | 通过，包含tsc类型检查；最终main-DUJBpTlE.js、main-BgIGAhXM.css。既有qwebchannel非module脚本构建提示仍存在 |
| Python文件/RPC专项 | 84 passed；文件往返、非法格式/PNG、限额、白名单、取消、超时、只读HTTP及FileOpener选择回调。Python 3.13.13，缺pytest异步/超时/Qt插件，显式移除required_plugins/addopts；3个环境配置warnings，不是Qt全量测试通过 |
| `python scripts/dev.py check repo` | 通过：10开发入口测试、tracked文件、文档及六类生成一致性；新增文件另补检 |
| 新文件补检与`git diff --check` | 通过：变更及新增共29个文件、4份Markdown链接，0问题；并行总规划文档链接另检通过，构建及设备证据未纳入提交 |
| 浏览器＋真实后端/模拟器 | 通过：Edge 156加载最终生产资源，替换QWebChannel传输连接真实内存AppContext dispatcher和emulator-5556。完整树174节点、PNG720×1280、保存234416字节；实际XScript文字匹配1节点，移除client后重开/查询仍匹配1节点且设备HTTP为0。取消保存无文件，取消打开保留内容，缓存状态未改 |
| 明暗主题与窄窗口 | 通过：1440及430宽度无页面横向溢出，consoleErrors为空；高亮为透明叠加，原截图文字可读。长树与属性面板使用滚动，不要求全部内容同屏 |
| Qt FileOpener队列回调 | 通过：offscreen Qt GUI线程完成选择/取消的替换回调；没有WebEngine，不是原生对话框人工交互或Qt整壳验收 |

Python复现：本工作区设置`PYTHONPATH=desktop/app`后执行`python -m pytest -c desktop/app/pyproject.toml -o required_plugins= -o addopts= desktop/app/tests/test_node_snapshots.py -q`。FileOpener测试替换了系统选择函数，不代表人工操作过原生文件对话框。

本轮实际修复并回归：设备完整树存在负值元数据（如maxTextLength=-1）及屏外裁切后反向矩形，保存时按原始值保留；非正面积不叠加。完整树生成`Selector(1)`，不丢失模式；控制字符的Python字符串有效。全量测试曾暴露既有设备选择用例只等待列表、未等待选择effect的竞态，调整为等待实际选择值，保留原断言；复跑全量通过。Windows测试仅复用解释器选择、UTF-8及CRLF兼容修复，未带入其他工作区CLI、报告或预检实现。

模拟器环境：emulator-5556，Android 14 / SDK 34，XScript 0.6.0，720×1280竖屏，无障碍截图与输入通道、auto运行模式，ADB本机转发连接。预观察与采集分别只发送`GET /status`、`GET /ui-tree`、`GET /screen`各一次。保存与打开的原生对话框被替换回调，仅选本工作区build目录内文件；未运行流程、设备动作、申请权限、上传工程或配对。自建tcp:55836已删除，ADB转发列表恢复为空。

本地证据在本工作区`build/snapshot-verification/`，不纳入提交：`browser-verification.json`记录最终`passed=true`，`file-opener-verification.json`记录Qt GUI线程回调；`snapshot-light-desktop-viewport.png`、`snapshot-dark-desktop-viewport.png`、`snapshot-offline-selected-narrow-viewport.png`为界面截图。最终生产index SHA256为`21d4a93a2b5d9b9207c75f791314b95e6802eb3293f98fbea73b1b7a0e25da6c`。

## 限制与恢复

查询支持id/text/desc/type/path/clickable的精确与文字包含，不执行用户输入的Python、XPath、关系查询或动作。精简树可能缺节点；缺属性显示未上报，运行时缺字符串按空串、缺clickable按false匹配的规则另行解释。生成代码保存树模式，但冻结结果不能保证当前设备仍匹配，也不能保证可点击。

截图和树不是原子同帧；尺寸相同仍不能证明界面未变化。已有设备`GET /status`可能后台重探Root，本客户端不额外探测或申请权限。来源status只保留白名单，快照本身仍可能含屏幕文字和截图内容；由用户手动决定保存位置，不自动上传或归档。

无数据库迁移、新依赖或公共API破坏。可停止使用新页，继续用屏幕页在线节点工具；快照为用户保存文件，可自行删除。实体机ROM、Root专用路径、Qt整壳、原生文件对话框人工交互、安装器尚未验证。自动测试通过不代表用户业务验收通过。
