"""One local Qwen3-ASR session per process. UTF-8 JSON lines on stdio only."""

import argparse
import base64
import ctypes as c
import json
import os
import sys
import time
from contextlib import contextmanager
from pathlib import Path


# transcribe.cpp 0.6.0, include/transcribe.h. Recheck field order as well as
# size/alignment before accepting another revision of the native library.
ABI_COMMIT = b"fcdf11c"
DEVICES = {
    "fast": "NVIDIA GeForce RTX 4070 Laptop GPU",
    "game": "Intel(R) RaptorLake-S Mobile Graphics Controller",
}
RATE = 16_000
MAX_PCM = 30 * RATE * 2
MAX_LINE = 4 * ((MAX_PCM + 2) // 3) + 4096
P, S, I, B = c.c_void_p, c.c_char_p, c.c_int, c.c_bool
U, D, Z = c.c_uint64, c.c_uint32, c.c_size_t


class WorkerError(Exception):
    """Only fixed, non-sensitive diagnostics may be sent to the caller."""


class Arguments(argparse.ArgumentParser):
    def error(self, message):
        raise WorkerError("需要 --mode fast|game、--model 模型绝对路径和 --lib 动态库绝对路径。")


def arguments():
    parser = Arguments(add_help=False, allow_abbrev=False)
    parser.add_argument("--mode", choices=DEVICES, default="fast")
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--lib", type=Path, required=True)
    args = parser.parse_args()
    for path, label in ((args.model, "模型"), (args.lib, "动态库")):
        if not path.is_absolute() or len(path.drive) != 2 or not path.is_file():
            raise WorkerError(f"{label}文件不存在或不是本地绝对路径。")
    return args


def bind(lib, name, result, *params):
    func = getattr(lib, name)
    func.argtypes, func.restype = params, result
    return func


def lower_priority():
    kernel = c.WinDLL("kernel32")
    process = bind(kernel, "GetCurrentProcess", P)()
    if not bind(kernel, "SetPriorityClass", I, P, D)(process, 0x4000):  # BELOW_NORMAL
        raise WorkerError("无法降低识别进程优先级。")
    os.environ["OPENBLAS_NUM_THREADS"] = "1"


@contextmanager
def open_model(args):
    lib = c.CDLL(str(args.lib))

    def fn(name, result, *params):
        return bind(lib, "transcribe_" + name, result, *params)

    native = hasattr(lib, "qvoice_stream_feed")
    if fn("version_commit", S)() != (b'fcdf11ce-qvoice' if native else ABI_COMMIT):
        raise WorkerError("识别库版本不匹配，请检查 transcribe.dll。")

    def init(index, name, fields):
        struct = type(name, (c.Structure,), {"_fields_": fields})
        if (c.sizeof(struct) != fn("abi_struct_size", Z, I)(index)
                or c.alignment(struct) != fn("abi_struct_align", Z, I)(index)):
            raise WorkerError("识别库数据结构不兼容。")
        value = struct()
        fn(name + "_init", None, P)(c.byref(value))
        return value

    config = init(15, "backend_init_params", [("size", U), ("folder", S), ("allowed", D)])
    load = init(0, "model_load_params", [
        ("size", U), ("backend", I), ("device", P), ("no_mmap", B), ("metadata", B)])
    settings = init(1, "session_params", [("size", U), ("threads", I), ("kv", I), ("ctx", I)])
    params = init(2, "run_params", [
        ("size", U), ("task", I), ("timestamps", I), ("pnc", I), ("itn", I), ("diarize", I),
        ("language", S), ("target", S), ("special", B), ("family", P), ("drafts", I),
        ("vocab", P), ("n_vocab", I), ("prompt", S), ("prefix", S), ("style", I)])
    device = init(13, "device_info", [
        ("size", U), ("name", S), ("description", S), ("kind", S), ("id", S),
        ("total", U), ("free", U), ("type", I), ("uuid", S)])

    config.folder = str(args.lib.parent).encode("utf-8")
    config.allowed = 1 | 4  # CPU helpers + Vulkan only; never auto-select the model device.
    if (fn("init_backends_ex", I, P)(c.byref(config))
            or fn("allowed_backends", D)() != config.allowed):
        raise WorkerError("无法初始化 Vulkan，请检查显卡驱动和 ggml 依赖库。")

    expected = DEVICES[args.mode]
    get_info = fn("device_get_info", I, P, P)

    def matches(handle):
        return (handle and not get_info(handle, c.byref(device)) and device.kind == b"vulkan"
                and device.description == expected.encode("utf-8"))

    load.backend = 3  # TRANSCRIBE_BACKEND_VULKAN
    for index in range(fn("device_count", I)()):
        handle = fn("device_get", P, I)(index)
        if matches(handle):
            load.device = handle
            break
    else:
        raise WorkerError(f"找不到指定的 Vulkan 设备：{expected}。")

    settings.threads = 4 if args.mode == "fast" else 2
    # Keep the default null language and prompt: detect language for each clip.
    run = fn("run", I, P, P, I, P)
    full_text = fn("full_text", S, P)
    release = fn("session_free", None, P)
    session = P()
    status = fn("open", I, S, P, P, c.POINTER(P))(
        str(args.model).encode("utf-8"), c.byref(load), c.byref(settings), c.byref(session))
    if status or not session:
        raise WorkerError("模型加载失败，请检查模型文件及可用显存或内存。")
    try:
        model = fn("get_model", P, P)(session)
        actual = model and fn("model_device", P, P)(model)
        if actual != load.device or not matches(actual):
            raise WorkerError("模型未加载在指定显卡上，已停止识别。")

        if native:
            feed = bind(lib, 'qvoice_stream_feed', I, P, P, I, B, P)
            reset = bind(lib, 'qvoice_stream_reset', I, P)
            stats = bind(lib, 'qvoice_stream_stats', I, P, P, I)
        new_segment = True

        def transcribe(pcm, op='offline'):
            nonlocal new_segment
            cached = None
            if native and op in ('preview', 'final'):
                if new_segment and reset(session):
                    raise WorkerError('无法初始化流式识别。')
                new_segment = op == 'final'
                code = feed(session, pcm.ctypes.data if len(pcm) else None, len(pcm),
                            new_segment, c.byref(params))
                if code and (new_segment or code not in (18,19)):
                    reset(session)
                    new_segment = True
                    raise WorkerError('分段识别失败，请重新录音。')
                counters = (I * 6)()
                if not stats(session, counters, 6):
                    cached = list(counters)
            elif run(session, pcm.ctypes.data, len(pcm), c.byref(params)):
                raise WorkerError("本地识别失败，请缩短音频或重新加载模型。")
            text = full_text(session)
            if text is None:
                raise WorkerError("无法读取识别结果。")
            return text.decode("utf-8").strip(), cached

        yield device.description.decode("utf-8"), transcribe, native
    finally:
        release(session)


def recognize(line, np, transcribe, native):
    request_id = None
    try:
        data = json.loads(line.decode("utf-8"))
        if not isinstance(data, dict) or type(data.get("id")) is not int:
            raise WorkerError("请求需要整数 id。")
        request_id = data["id"]
        if not isinstance(data.get("pcm"), str):
            raise WorkerError("缺少 Base64 音频。")
        raw = base64.b64decode(data["pcm"], validate=True)
        op = data.get('op','offline') if native else 'offline'
        if op not in ('offline','preview','final'):
            raise WorkerError('识别操作不正确。')
        if (not raw and op != 'final') or len(raw) % 2 or len(raw) > MAX_PCM or (
                raw.startswith(b"RIFF") and raw[8:12] == b"WAVE"):
            raise WorkerError("请提供 30 秒以内的 16 kHz 单声道 PCM16LE 裸音频。")
        pcm = np.frombuffer(raw, dtype="<i2").astype(np.float32)
        pcm *= 1.0 / 32768
        if op == 'offline' and len(pcm) < RATE // 2:
            pcm = np.pad(pcm, (0, RATE // 2 - len(pcm)))
        start = time.perf_counter()
        text, cached = transcribe(pcm, op)
        return {"id": request_id, "text": text, "ms": round((time.perf_counter() - start) * 1000), "cached":cached}
    except WorkerError as exc:
        error = str(exc)
    except (ValueError, RecursionError):
        error = "请求不是有效的 UTF-8 JSON 或 Base64 音频。"
    except Exception:
        error = "本地识别失败。"
    return {"id": request_id, "error": error}


def main(output):
    def send(message):
        output.write((json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8"))
        output.flush()

    try:
        args = arguments()
        lower_priority()
        import numpy as np

        with os.add_dll_directory(str(args.lib.parent)), open_model(args) as (device, transcribe, native):
            # Compile Vulkan pipelines once, before the first live preview.
            transcribe(np.zeros(RATE, dtype=np.float32))
            send({"ready": True, "device": device, "mode": args.mode, "native":native})
            stream = sys.stdin.buffer
            while line := stream.readline(MAX_LINE + 1):
                if len(line) > MAX_LINE:
                    while line and not line.endswith(b"\n"):
                        line = stream.readline(MAX_LINE + 1)
                    send({"id": None, "error": "请求过大，每段语音最多 30 秒。"})
                else:
                    send(recognize(line, np, transcribe, native))
                del line
        return 0
    except WorkerError as exc:
        error = str(exc)
    except ImportError:
        error = "当前 Python 缺少可用的 NumPy。"
    except (AttributeError, OSError):
        error = "无法加载本地识别库，请检查依赖及版本。"
    except Exception:
        error = "本地识别进程异常。"
    send({"error": error})
    return 1


if __name__ == "__main__":
    # Reserve a private duplicate of stdout for the protocol. Third-party DLLs
    # may log file paths, GPU diagnostics and other data to either CRT stream.
    with os.fdopen(os.dup(1), "wb") as protocol, open(os.devnull, "wb") as null:
        os.dup2(null.fileno(), 1)
        os.dup2(null.fileno(), 2)
        sys.exit(main(protocol))
