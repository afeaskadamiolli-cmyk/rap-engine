"""Measure signal onsets at the default Windows audio output using WASAPI loopback."""

import argparse
import ctypes as c
import math
import struct
import time
from contextlib import ExitStack
from uuid import UUID


PTR = c.c_void_p
UINT = c.c_uint32
HRESULT = c.c_long
OLE = c.WinDLL("ole32")
CLSID_ENUMERATOR = "BCDE0395-E52F-467C-8E3D-C4579291692E"
IID_ENUMERATOR = "A95664D2-9614-4F35-A746-DE8DB63617E6"
IID_AUDIO_CLIENT = "1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"
IID_CAPTURE_CLIENT = "C8ADBD64-E71E-48A0-A4DE-185C395CD317"

OLE.CoCreateInstance.argtypes = (PTR, PTR, UINT, PTR, c.POINTER(PTR))
OLE.CoInitialize.argtypes = (PTR,)
OLE.CoTaskMemFree.argtypes = (PTR,)


def guid(value):
    return c.create_string_buffer(UUID(value).bytes_le)


def checked(result, operation):
    if result < 0:
        raise OSError(f"{operation} failed with HRESULT 0x{result & 0xffffffff:08x}")


def method(pointer, offset, result, *argtypes):
    table = c.cast(pointer, c.POINTER(c.POINTER(PTR))).contents
    call = c.WINFUNCTYPE(result, PTR, *argtypes)(table[offset])
    return lambda *args: call(pointer, *args)


def output_interface(stack):
    checked(OLE.CoInitialize(None), "CoInitialize")
    stack.callback(OLE.CoUninitialize)
    enumerator = PTR()
    checked(OLE.CoCreateInstance(guid(CLSID_ENUMERATOR), None, 1,
                                  guid(IID_ENUMERATOR), c.byref(enumerator)), "CoCreateInstance")
    stack.callback(method(enumerator, 2, UINT))
    endpoint = PTR()
    get_default = method(enumerator, 4, HRESULT, c.c_int, c.c_int, c.POINTER(PTR))
    checked(get_default(0, 1, c.byref(endpoint)), "GetDefaultAudioEndpoint")
    stack.callback(method(endpoint, 2, UINT))
    client = PTR()
    activate = method(endpoint, 3, HRESULT, PTR, UINT, PTR, c.POINTER(PTR))
    checked(activate(guid(IID_AUDIO_CLIENT), 23, None, c.byref(client)), "Activate IAudioClient")
    stack.callback(method(client, 2, UINT))
    fmt = PTR()
    checked(method(client, 8, HRESULT, c.POINTER(PTR))(c.byref(fmt)), "GetMixFormat")
    stack.callback(OLE.CoTaskMemFree, fmt)
    return client, fmt


def detect(seconds, threshold):
    with ExitStack() as stack:
        client, fmt = output_interface(stack)
        tag, channels, rate, _, alignment, bits = struct.unpack("<HHIIHH", c.string_at(fmt, 16))
        if tag == 0xFFFE:
            tag = struct.unpack("<I", c.string_at(fmt.value + 24, 4))[0]
        if (tag, bits) == (3, 32):
            samples = struct.Struct("<" + "f" * channels)
            peak_scale = 1.0
        elif (tag, bits) == (1, 16):
            samples = struct.Struct("<" + "h" * channels)
            peak_scale = 32768.0
        elif (tag, bits) == (1, 32):
            samples = struct.Struct("<" + "i" * channels)
            peak_scale = 2147483648.0
        else:
            raise ValueError(f"Unsupported device format tag={tag}, bits={bits}")
        if samples.size != alignment:
            raise ValueError(f"Unexpected device frame alignment {alignment}")
        if seconds == 0:
            print(f"Default output accessible, {rate} Hz, {channels} channels, {bits} bit.", flush=True)
            return

        init = method(client, 3, HRESULT, c.c_int, UINT, c.c_int64, c.c_int64, PTR, PTR)
        checked(init(0, 0x20000, 1_000_000, 0, fmt, None), "Initialize loopback")
        capture = PTR()
        get_service = method(client, 14, HRESULT, PTR, c.POINTER(PTR))
        checked(get_service(guid(IID_CAPTURE_CLIENT), c.byref(capture)), "GetService IAudioCaptureClient")
        stack.callback(method(capture, 2, UINT))
        buffer = method(capture, 3, HRESULT, c.POINTER(PTR), c.POINTER(UINT), c.POINTER(UINT),
                        c.POINTER(c.c_uint64), c.POINTER(c.c_uint64))
        release = method(capture, 4, HRESULT, UINT)
        next_size = method(capture, 5, HRESULT, c.POINTER(UINT))
        checked(method(client, 10, HRESULT)(), "Start")
        stack.callback(method(client, 11, HRESULT))
        print(f"READY {rate} {channels} {bits}", flush=True)
        deadline = time.monotonic() + seconds
        last_signal = float("-inf")
        full_scale_threshold = peak_scale * threshold
        while time.monotonic() < deadline:
            packets = UINT()
            checked(next_size(c.byref(packets)), "GetNextPacketSize")
            if not packets.value:
                time.sleep(0.005)
                continue
            data, frames, flags, device_frame, timestamp = PTR(), UINT(), UINT(), c.c_uint64(), c.c_uint64()
            checked(buffer(c.byref(data), c.byref(frames), c.byref(flags),
                           c.byref(device_frame), c.byref(timestamp)), "GetBuffer")
            try:
                if flags.value & 0x2:
                    continue
                if flags.value & 0x4:
                    print("TIMESTAMP_ERROR", flush=True)
                    continue
                packet = c.string_at(data, frames.value * alignment)
                for offset, frame in enumerate(samples.iter_unpack(packet)):
                    if max(map(abs, frame)) < full_scale_threshold:
                        continue
                    signal = timestamp.value / 10_000_000 + offset / rate
                    if signal - last_signal > 0.055:
                        print(f"ONSET {signal:.6f}", flush=True)
                    last_signal = signal
            finally:
                checked(release(frames.value), "ReleaseBuffer")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", default=0, type=float, help="0 probes the device without starting capture")
    parser.add_argument("--threshold", default=0.04, type=float)
    args = parser.parse_args()
    if not math.isfinite(args.seconds) or args.seconds < 0 or not 0 < args.threshold < 1:
        parser.error("seconds must be finite and nonnegative, and threshold must be between 0 and 1")
    detect(args.seconds, args.threshold)
