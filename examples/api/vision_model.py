"""Inspect your own ONNX model; optionally run your own prepared float32 .npy input.

Copy to a device project's __init__.py. Required parameter: model.
Optional parameter: tensor. No model downloads or screen actions are performed.
"""

from pathlib import Path

import numpy as np

from xscript.android import onnx, system


def project_file(value, label):
    if not isinstance(value, str) or not value:
        raise ValueError("provide the project-relative %s file" % label)
    file = Path(system.R.root(value)).resolve()
    if not file.is_relative_to(Path(system.R.root()).resolve()) or not file.is_file():
        raise ValueError("%s must exist inside this project" % label)
    return file


def main():
    params = system.params()
    model = project_file(params.get("model"), "model")
    if model.suffix.lower() != ".onnx":
        raise ValueError("use an ONNX model; NCNN .param/.bin files cannot be loaded")
    tensor_file = project_file(params["tensor"], "tensor") if params.get("tensor") else None
    if tensor_file is not None and tensor_file.suffix.lower() != ".npy":
        raise ValueError("tensor must use the .npy format")
    if not onnx.available():
        raise RuntimeError("ONNX backend unavailable: run on XScript or install onnxruntime on your PC")
    try:
        # Own the Session directly. with closes it on return and ordinary Python exceptions.
        with onnx.Session(str(model), threads=2) as session:
            print("Inputs:", session.inputs)
            print("Outputs:", session.outputs)
            if tensor_file is None:
                print("Metadata only: no inference input was supplied")
                return
            if len(session.inputs) != 1:
                raise ValueError("this example supports a single model input")
            tensor = np.load(str(tensor_file), allow_pickle=False)
            if not isinstance(tensor, np.ndarray):
                if hasattr(tensor, "close"):
                    tensor.close()
                raise ValueError("tensor must be a single .npy array")
            if tensor.dtype != np.float32:
                raise ValueError("tensor must be a float32 .npy array prepared for this model")
            expected = session.inputs[0]["shape"]
            if len(expected) != tensor.ndim or any(
                    size > 0 and size != actual for size, actual in zip(expected, tensor.shape)):
                raise ValueError("tensor shape does not match the model input")
            outputs = session.run(tensor, input_name=session.inputs[0]["name"])
            for name, value in outputs.items():
                print(name, "shape=", value.shape, "dtype=", value.dtype)
    except (onnx.OnnxError, OSError, RuntimeError, ValueError) as exc:
        print("Model check failed:", exc)
        raise


main()
