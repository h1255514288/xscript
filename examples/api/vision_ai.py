"""Opt-in vision request / agent preview. Disabled by default; never performs UI actions.

Device environment: XSCRIPT_AI_BASE_URL, XSCRIPT_AI_MODEL, XSCRIPT_AI_KEY if required.
Parameters: enable_ai=true, mode=ask|find|agent, and nonempty prompt.
Every enabled request uploads screenshot pixels to your configured service and can cost money.
"""

import os

from xscript.android import agent, ai, screen, system


def main():
    params = system.params()
    if params.get("enable_ai") is not True:
        print("AI disabled: set enable_ai=true only after choosing a service and screenshot")
        return
    mode = params.get("mode", "ask")
    if mode not in {"ask", "find", "agent"}:
        raise ValueError("mode must be ask, find or agent")
    prompt = params.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("provide your own question, target description or preview goal")
    if not os.environ.get("XSCRIPT_AI_BASE_URL") or not os.environ.get("XSCRIPT_AI_MODEL"):
        raise ValueError("configure XSCRIPT_AI_BASE_URL and XSCRIPT_AI_MODEL on the device")
    status = screen.capture_status()
    print("Current screen size:", screen.size())
    if not status["ok"]:
        print("Capture unavailable:", status["reason"])
        return
    previous_strict = screen.strict_capture(True)
    preview = None
    try:
        ai.config(timeout=20)
        if mode == "ask":
            print("Model answer:", screen.ai_ask(prompt))
        elif mode == "find":
            hit = screen.ai_find(prompt)
            print("Model candidate:", hit if hit is not None else "not found")
        else:
            # dry_run skips actions, but still captures and sends requests, up to 3 here.
            preview = agent.Agent(prompt, max_steps=3, timeout=45, settle=0,
                                  dry_run=True, log=True)
            result = preview.run()
            print("Preview ended:", result.status, result.message)
            print("Preview steps:", len(result.steps))
    except ai.AiError as exc:
        print("AI request failed; HTTP status:", exc.status)
        raise
    finally:
        if preview is not None:
            preview.stop()
        ai.reset()
        screen.strict_capture(previous_strict)


main()
