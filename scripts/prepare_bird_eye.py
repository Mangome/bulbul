# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = [
#   "torch==2.10.0", "torchvision==0.25.0", "ultralytics==8.4.43",
#   "onnx==1.20.1", "numpy<2.4", "opencv-python<5", "setuptools<81",
# ]
# ///
"""Run with uv run scripts/prepare_bird_eye.py to install the optional local model.

Source: https://huggingface.co/synthet/eye-pose-v0 (AGPL-3.0).
Review the model card and CUB-200-2011 terms before redistribution.
"""

import argparse
import hashlib
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from urllib.request import urlopen

REVISION = "3025db2b961e2e0c611bcb7d13f179a5d5d085f2"
SHA256 = "ec9e4b80a93eb6e2b21633e2ff2df30c49faa1eb7919dd24345c7dc295b2d1be"
URL = f"https://huggingface.co/synthet/eye-pose-v0/resolve/{REVISION}/eye_pose_v0.pt"


def model_dir():
    if sys.platform == "win32":
        base = Path(os.environ["APPDATA"])
    elif sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share"))
    return base / "com.bulbul.app/bulbul/models"


class StoredModule:
    """Inert container for recovering tensors without unpickling live model code."""


def parameters(module, prefix=""):
    for source in (module._parameters, module._buffers):
        for name, value in source.items():
            if value is not None:
                yield prefix + name, value.detach()
    for name, child in module._modules.items():
        if child is not None:
            yield from parameters(child, prefix + name + ".")


def convert(src, target):
    import torch
    import onnx
    from ultralytics.nn.tasks import PoseModel

    torch.set_num_threads(4)
    names = torch.serialization.get_unsafe_globals_in_checkpoint(src)
    with torch.serialization.safe_globals([(StoredModule, key) for key in names]):
        checkpoint = torch.load(src, weights_only=True, map_location="cpu")
    model = PoseModel("yolo11n-pose.yaml", ch=3, nc=1, data_kpt_shape=[6, 3], verbose=False)
    model.load_state_dict(dict(parameters(checkpoint.get("ema") or checkpoint["model"])))
    model.eval().fuse(verbose=False)
    head = model.model[-1]
    head.export, head.format = True, "onnx"
    image = torch.zeros(1, 3, 416, 416)
    with torch.no_grad():
        if tuple(model(image).shape) != (1, 23, 3549):
            raise ValueError("Unexpected model output")
        torch.onnx.export(model, image, str(target), opset_version=17, dynamo=False,
                          input_names=["images"], output_names=["output0"])
    onnx.checker.check_model(str(target))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=model_dir())
    args = parser.parse_args()
    folder = args.output_dir.resolve()
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / "bird_eye_416.onnx"
    if dest.exists():
        parser.error(f"Already installed at {dest}")
    with TemporaryDirectory(dir=folder) as tmp:
        os.environ.update(YOLO_CONFIG_DIR=tmp, MPLCONFIGDIR=tmp, YOLO_OFFLINE="true",
                          YOLO_AUTOINSTALL="false")
        src = Path(tmp) / "eye_pose_v0.pt"
        with urlopen(URL, timeout=120) as response:
            data = response.read(6_000_000)
        if hashlib.sha256(data).hexdigest() != SHA256:
            raise ValueError("Checkpoint checksum mismatch")
        src.write_bytes(data)
        output = Path(tmp) / dest.name
        convert(src, output)
        output.rename(dest)
    print(f"Installed {dest}")


if __name__ == "__main__":
    main()
