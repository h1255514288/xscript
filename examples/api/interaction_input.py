"""Unique editable-node input; copy into a device project's __init__.py.

Requires observed target_id and input_text; allow_input=true enables mutation.
method='node' uses set_text; method='ime' requires XScript IME already selected.
"""

from xscript.android import ime, node, screen, system


def main():
    params = system.params()
    target_id = params.get("target_id")
    text = params.get("input_text")
    method = params.get("method", "node")
    if not isinstance(target_id, str) or not target_id:
        raise ValueError("请从实际节点树提供 target_id")
    if not isinstance(text, str):
        raise ValueError("请提供字符串 input_text；空字符串表示清空")
    if method not in ("node", "ime"):
        raise ValueError("method 只能是 node 或 ime")
    print("屏幕尺寸：", screen.size())
    if system.status().get("channel") not in ("accessibility", "root"):
        raise RuntimeError("节点通道未就绪，请开启无障碍或配置 Root")
    selector = node.Selector(0).id(target_id).editable()
    if params.get("target_package"):
        selector.package(str(params["target_package"]))
    hits = selector.find_all(timeout=5, interval=0.25)
    if len(hits) != 1:
        print("未输入：可编辑目标应唯一，实际匹配", len(hits))
        return
    if params.get("allow_input") is not True:
        print("目标已唯一定位；只读预览。输入时请显式传入 allow_input=true")
        return

    if method == "node":
        ok = hits[0].set_text(text)
    else:
        # Do not change the user's keyboard automatically. Select XScript IME
        # and focus the observed field before running this branch.
        state = ime.status()
        if not state.get("selected") or not state.get("active"):
            raise RuntimeError("请先选中 XScript 输入法，并手动聚焦实际目标输入框后重试")
        if not hits[0].focused:
            raise RuntimeError("实际目标节点没有焦点；未向其他输入框写入")
        try:
            ok = ime.set_text(text)
        except ime.ImeNotActive as error:
            raise RuntimeError("输入连接已失效，请重新聚焦目标输入框") from error
    if not ok:
        raise RuntimeError("输入接口返回 False；请检查页面是否变化、目标是否可编辑")
    # A new tree avoids treating a stale Node object as a read-back result.
    fresh = selector.find_all(timeout=0)
    print("输入接口返回 True；重新读取后匹配数：", len(fresh))
    if len(fresh) == 1:
        print("读回文字与输入一致：", fresh[0].text == text)
    print("某些密码/自绘输入框不公开文字；请人工检查，不要把接口返回值当作提交成功")


main()
