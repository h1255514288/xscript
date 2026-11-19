"""Copy to a device project's __init__.py; see docs/api/VISION.md.

Default: capture one frame and report its size, without saving or acting.
operation: capture | colors | compare | template | ocr.
All targets and regions must come from your own observed device screenshot.
"""

import math
from pathlib import Path

from xscript.android import screen, system


def main():
    params = system.params()
    operation = params.get("operation", "capture")
    if operation not in {"capture", "colors", "compare", "template", "ocr"}:
        raise ValueError("operation must be capture, colors, compare, template or ocr")
    confidence = float(params.get("confidence", 0.9))
    if not math.isfinite(confidence) or not 0 <= confidence <= 1:
        raise ValueError("confidence must be between 0 and 1")
    if operation in {"colors", "compare"} and not params.get("colors"):
        raise ValueError("provide colors copied from your observed screenshot")
    template = None
    if operation == "template":
        relative = params.get("template")
        if not isinstance(relative, str) or not relative:
            raise ValueError("provide template, such as your own res/img/target.png")
        template = Path(system.R.root(relative)).resolve()
        if not template.is_relative_to(Path(system.R.root()).resolve()) or not template.is_file():
            raise ValueError("template must be an existing file in this project")
    engine = params.get("engine", "mlkit")
    if operation == "ocr" and engine not in screen.OCR_ENGINES:
        raise ValueError("unknown OCR engine")
    # Paddle/auto can download models. Opt in explicitly, including on offline setups.
    if operation == "ocr" and engine != "mlkit" and params.get("allow_model_loading") is not True:
        raise ValueError("set allow_model_loading=true after preparing Paddle models")

    print("Current screen size:", screen.size())
    status = screen.capture_status()
    if not status["ok"]:
        print("Capture unavailable:", status["reason"])
        return
    previous_strict = screen.strict_capture(True)
    try:
        if not screen.cache(True):
            raise screen.CaptureError("Could not freeze a screenshot")
        frame = screen.capture_cv()
        if frame is None:
            raise screen.CaptureError("No image data")
        height, width = frame.shape[:2]
        print("Frozen frame (width, height):", width, height)
        rect = params.get("rect")
        if rect is not None:
            if (not isinstance(rect, (list, tuple)) or len(rect) != 4
                    or any(type(value) is not int for value in rect)):
                raise ValueError("rect must be four integers [left, top, right, bottom]")
            left, top, right, bottom = rect
            if not (0 <= left < right <= width and 0 <= top < bottom <= height):
                raise ValueError("rect must be inside this frozen screenshot")
        if operation == "capture":
            if params.get("save_snapshot") is True:
                # This PIL image comes from the frozen cache, unlike capture_to_file.
                image = screen.capture_pil()
                if image is None:
                    raise screen.CaptureError("Could not read the frozen frame")
                try:
                    output = system.R.root("api-vision-snapshot.png")
                    image.save(output)
                    print("Saved frozen frame:", output)
                finally:
                    image.close()
            else:
                print("Capture succeeded; no file was saved")
        elif operation == "colors":
            hits = screen.find_all_colors(params["colors"], rect=rect, sim=confidence,
                                          max_num=10, image=frame)
            print("Color matches:", [(point.x, point.y) for point in hits])
            if not hits:
                print("No color match: check the observed frame, pattern and similarity")
        elif operation == "compare":
            # Every x,y in compare_colors is an absolute position in the full frame.
            print("All absolute color points match:", screen.compare_colors(
                params["colors"], sim=confidence, image=frame))
        elif operation == "template":
            hit = screen.find_image(str(template), rect=rect, confidence=confidence,
                                    image=frame, method="template")
            print("Template match:", hit if hit is not None else "not found")
        else:
            lines = screen.ocr(rect=rect, image=frame, engine=engine, confidence=confidence)
            for line in lines:
                print(line.text, line.confidence, line.rect)
            if not lines:
                print("No OCR result: check image quality, engine and confidence")
    except (screen.CaptureError, OSError, RuntimeError, ValueError) as exc:
        print("Vision check failed:", exc)
        raise
    finally:
        screen.cache(False)
        screen.strict_capture(previous_strict)


main()
