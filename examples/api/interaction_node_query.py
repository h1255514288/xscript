"""Copy into a device project's __init__.py; see docs/api/INTERACTION.md.

Requires an observed target_id, target_text or target_desc launch parameter.
Read-only unless allow_click is the JSON boolean true.
"""

import math

from xscript.android import node, screen, system


def main():
    params = system.params()
    keys = [key for key in ("target_id", "target_text", "target_desc") if params.get(key)]
    if len(keys) != 1:
        raise ValueError("请从实际节点树提供且仅提供 target_id / target_text / target_desc 之一")
    mode = params.get("mode", 0)
    if isinstance(mode, bool) or mode not in (0, 1):
        raise ValueError("mode 必须为 0（简单树）或 1（完整树）")
    timeout = float(params.get("timeout", 5))
    if not math.isfinite(timeout) or not 0 <= timeout <= 30:
        raise ValueError("timeout 必须为 0 到 30 秒")
    print("屏幕尺寸：", screen.size())
    channel = system.status().get("channel")
    if channel not in ("accessibility", "root"):
        raise RuntimeError("节点通道未就绪，请在 XScript 首页开启无障碍或配置 Root 后重试")

    selector = node.Selector(mode)
    key = keys[0]
    value = params[key]
    if not isinstance(value, str):
        raise ValueError("节点条件必须为字符串")
    selector = getattr(selector, {"target_id": "id", "target_text": "text", "target_desc": "desc"}[key])(value)
    if params.get("target_package"):
        selector.package(str(params["target_package"]))
    hits = selector.find_all(timeout=timeout, interval=0.25)
    print("匹配数量：", len(hits))
    for hit in hits:
        print(hit.to_dict())
    if len(hits) != 1:
        print("未操作：需要唯一命中；请重新观察页面并补充实际条件")
        return
    if params.get("allow_click") is not True:
        print("只读检查完成。确需在测试页面点击时传入 allow_click=true")
        return
    if not hits[0].click():
        raise RuntimeError("点击返回 False，请检查通道、页面是否变化及遮挡窗口")
    print("点击接口返回 True；请重新观察页面，确认实际业务结果")


main()
