"""Observe volume-up events for a bounded time; optional self-owned HTML UI.

Copy into a device project's __init__.py. No target-app actions are issued.
duration: 1..60 seconds; show_window: JSON boolean, default true.
"""

import math
import threading

from xscript.android import event, permission, system, ui


def main():
    params = system.params()
    duration = float(params.get("duration", 10))
    if not math.isfinite(duration) or not 1 <= duration <= 60:
        raise ValueError("duration 必须为 1 到 60 秒")
    if not permission.has(permission.ACCESSIBILITY_SERVICE):
        raise RuntimeError("音量键监听需要无障碍服务，请先在 XScript 首页开启后重试")

    finished = threading.Event()
    presses = []
    window = None

    def on_volume(ev):
        presses.append(ev.get("key_code"))
        print("观察到音量上键按下；按键不会被本示例消费")

    token = event.on(event.KEY, on_volume, key_code=event.KEYCODE_VOLUME_UP, action="down")
    try:
        if params.get("show_window", True) is True and ui.can_overlay():
            window = ui.Window(
                '<html><body><p>现在可以按音量上键。</p>'
                '<button onclick="xscript.call(\'finish\', \'\')">结束示例</button>'
                '</body></html>',
                width="80vw", height="25vh",
            )

            @window.on("finish")
            def finish(_value):
                finished.set()

            window.show()
        else:
            print("未显示示例窗口；无悬浮窗权限时仍可监听按键，等待到期自动结束")
        print("请在", duration, "秒内按音量上键；系统音量可能随之改变")
        stopped = finished.wait(duration)
        print("窗口按钮结束：", stopped, "；观察到按键次数：", len(presses))
    finally:
        try:
            event.off(token)
        finally:
            if window is not None:
                window.close()
        print("已注销本例监听并关闭本例窗口")


main()
