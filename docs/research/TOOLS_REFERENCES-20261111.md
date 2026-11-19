# 图色与节点工具参考核查

日期：2026-11-11。范围：[图色采样点编辑与基准点](../features/FEATURE-020-color-workbench.md)、[节点层级导航与快照预览](../features/FEATURE-021-node-inspector.md)。本轮只读取公开页面，没有安装竞品或执行第三方代码；参考工作方式，使用 XScript 现有运行时和设备接口实现。

## 懒人精灵：基准色、偏移点与调参闭环

来源为 [官网](https://www.lrappsoft.com/home.html)、[官方 Android 图色文档](https://www.lrappsoft.com/lrword/api/android/color.html) 及 [官网数据脚本](https://www.lrappsoft.com/js/data-render.js?v=4.11.0)。正文与官网声明分别使用，不将能力宣传视为界面操作或效果实测。

官方图色正文可确认 `cmpColorEx(mul_color, sim)` 对指定坐标的多个点比色，支持逐点偏色；`findMultiColor(x1,y1,x2,y2,first_color,offset_color,dir,sim)` 则区分搜索区域、基准颜色、偏移点、偏色、相似度与查找方向。`sim` 为 0–1；找色成功返回坐标，失败返回 `-1,-1`。文档中该产品的方向编号为 0 左上、1 中心、2 右下、3 左下、4 右上。

XScript 已有冻结截图、区域、九槽取色、多点找色 / 比色、逐点结果和代码生成。本轮补充已有点坐标编辑、从当前图重采色、明确基准点和相对偏移；同时纳入[识别资产保存与重开](../features/FEATURE-017-vision-assets.md)、[同坐标跨图偏色校准](../features/FEATURE-018-color-calibration.md)，使同一配置可以调参、测试、保存和生成代码。

这里只借鉴特征可编辑、参数可复现的方式。XScript 保留原有 Python API、特征串、方向编码、相似度与偏色语义，不移植竞品的 Lua 签名或返回值。官网声明区域找图、多点比色、字库识别，但本轮资料不能证明其最新抓色器布局、快捷键或识别效果；这些不写成已确认对标结果。

## Auto.js Pro：布局分析的交互思路与证据边界

[原维护者仓库 README](https://github.com/hyb1996/Auto.js) 指定官网 `pro.autojs.org` 与其 `/docs`，并明确从 Pro 起不再开源。本轮正常读取了该 README，但未取得可核对的当前 Pro 布局分析正文。

当前环境中，[官网](https://pro.autojs.org/)的证书链校验失败；仅为匿名查看公开信息，临时读取了未验证 TLS 的根页，内容为暂停对外服务的整改公告。官方 `/docs/` 及旧文档候选路径返回 404，另一个文档域名无法解析。因此本轮不宣称已核实最新 Pro 的具体面板、快捷键或操作行为，也不以 AutoJs6、AutoX 或历史 Auto.js 4 的能力代替 Pro 证据。

节点工具参考布局分析的一般交互思路：选中画面中的控件、查看层级和属性、组织定位条件、确认匹配范围，再生成现有脚本代码。XScript 原有三栏工作台、搜索、父级路径、精确 / 包含 / Python 正则、XPath、关系定位、在线只读测试和 IDE 插入继续复用。本轮增量是显式父 / 子 / 兄弟导航、重叠位置候选切换，以及冻结树上的条件命中数和歧义说明。

本地预览只评估已支持且与运行时一致的条件；Python 正则、XPath 或关系链不直接用浏览器规则猜测。快照命中不能证明设备当前状态或长期唯一性；预览检查整份冻结树，不能把折叠、搜索或显示行数当作查询范围。生成的仍是 XScript Python，不增加 Auto.js JavaScript 兼容层，也不复制 Pro 专有实现。

## 验证资料

公开资料的 URL、状态、错误及正文摘录保存在本机忽略目录 `build/tools-optimization-20261111/`，主要文件为 `reference-fetch.json`、`autojs-fetch.json`、`lr-color.html`、`aj-original-readme.md` 和 `aj-site.html`。这些是本轮来源核查记录，不代表竞品实机验证。XScript 的实际行为、自动测试及未验范围见[本轮交付](../features/TOOLS-OPTIMIZATION-20261111-delivery.md)。
