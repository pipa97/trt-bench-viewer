#!/usr/bin/env python3
"""Convert trtexec log (+ optional tegrastats log) into a trt-bench-viewer JSON file.

Zero third-party dependencies (Python 3 stdlib only). Works with any TensorRT model.

Examples:
  # Minimal: trtexec log only
  python3 tools/parse_trtexec.py --trtexec trtexec.log --tag "FP16" --out fp16.json

  # Full: trtexec + tegrastats + accuracy/size metadata
  python3 tools/parse_trtexec.py \
    --trtexec trtexec_int8.log \
    --tegrastats tegrastats_int8.log \
    --tag "INT8_MinMax" \
    --power-mode "15W" \
    --runtime "TensorRT 10.7.0" \
    --size-mb 5.08 \
    --map50 0.99493 \
    --map50-95 0.99342 \
    --out int8_minmax.json

  # Enrich an existing benchmark JSON with trtexec / tegrastats logs
  python3 tools/parse_trtexec.py \
    --base-json eval.json \
    --trtexec trtexec.log \
    --tegrastats tegrastats.log \
    --out eval_enriched.json
"""

from __future__ import annotations

import argparse
import json
import os
import re
from typing import Any, Dict, Optional


def parse_trtexec_log(path: str) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        txt = f.read()

    out: Dict[str, Any] = {}
    m = re.search(r"Throughput:\s*([\d.]+)\s*qps", txt)
    if m:
        out["qps"] = float(m.group(1))

    m = re.search(
        r"Latency:.*?mean\s*=\s*([\d.]+)\s*ms.*?percentile\(95%\)\s*=\s*([\d.]+)\s*ms",
        txt,
    )
    if m:
        out["lat_mean_ms"] = float(m.group(1))
        out["lat_p95_ms"] = float(m.group(2))

    m = re.search(
        r"GPU Compute Time:.*?mean\s*=\s*([\d.]+)\s*ms.*?percentile\(95%\)\s*=\s*([\d.]+)\s*ms",
        txt,
    )
    if m:
        out["gpu_mean_ms"] = float(m.group(1))
        out["gpu_p95_ms"] = float(m.group(2))

    m = re.search(
        r"IExecutionContext creation:\s*CPU\s*\+(\d+),\s*GPU\s*\+(\d+),\s*now:\s*CPU\s*(\d+),\s*GPU\s*(\d+)",
        txt,
    )
    if m:
        out["ctx_gpu_delta_mib"] = int(m.group(2))
        out["ctx_gpu_total_mib"] = int(m.group(4))

    m = re.search(r"Loaded engine size:\s*([\d.]+)\s*MiB", txt)
    if m:
        out["engine_size_mib"] = float(m.group(1))

    return out


def parse_tegrastats_log(path: str) -> Dict[str, Any]:
    rams, gpus, vdd_in, vdd_cg, gpu_t, tj_t = [], [], [], [], [], []
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            m = re.search(r"RAM\s+(\d+)/(\d+)MB", line)
            if m:
                rams.append(int(m.group(1)))
            m = re.search(r"GR3D_FREQ\s+(\d+)%", line)
            if m:
                gpus.append(int(m.group(1)))
            m = re.search(r"VDD_IN\s+(\d+)mW", line)
            if m:
                vdd_in.append(int(m.group(1)) / 1000.0)
            m = re.search(r"VDD_CPU_GPU_CV\s+(\d+)mW", line)
            if m:
                vdd_cg.append(int(m.group(1)) / 1000.0)
            m = re.search(r"gpu@([\d.]+)C", line)
            if m:
                gpu_t.append(float(m.group(1)))
            m = re.search(r"tj@([\d.]+)C", line)
            if m:
                tj_t.append(float(m.group(1)))

    if not rams:
        return {}

    # Average power over active GPU samples when available
    if len(gpus) == len(vdd_in):
        active = [i for i, g in enumerate(gpus) if g >= 50] or list(range(len(vdd_in)))
    else:
        active = list(range(len(vdd_in)))

    res: Dict[str, Any] = {
        "ram_idle_mb": rams[0],
        "ram_peak_mb": max(rams),
        "ram_delta_mb": max(rams) - rams[0],
    }
    if vdd_in and active:
        res["vdd_in_mean_w"] = round(sum(vdd_in[i] for i in active) / len(active), 2)
        res["vdd_in_max_w"] = round(max(vdd_in), 2)
    if vdd_cg and len(vdd_cg) == len(vdd_in) and active:
        res["vdd_cg_mean_w"] = round(sum(vdd_cg[i] for i in active) / len(active), 2)
    if gpu_t:
        res["gpu_temp_max_c"] = max(gpu_t)
    if tj_t:
        res["tj_temp_max_c"] = max(tj_t)
    return res


def _set_if(dst: Dict[str, Any], key: str, value: Optional[Any]) -> None:
    if value is not None:
        dst[key] = value


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Convert trtexec / tegrastats logs into trt-bench-viewer JSON"
    )
    parser.add_argument("--base-json", help="Optional existing benchmark JSON to merge into")
    parser.add_argument("--trtexec", help="Path to trtexec stdout/stderr log file")
    parser.add_argument("--tegrastats", help="Path to tegrastats log file")
    parser.add_argument("--tag", help="Scheme name shown in viewer")
    parser.add_argument("--power-mode", help="Power mode label, e.g. 15W / MAXN_SUPER")
    parser.add_argument("--runtime", help="Runtime description, e.g. 'TensorRT 10.7.0'")
    parser.add_argument("--size-mb", type=float, help="Model or engine file size in MiB")
    parser.add_argument("--engine", help="Optional model/engine file path to auto-read size")
    parser.add_argument("--vmhwm-mb", type=float, help="Process peak RSS (VmHWM) in MiB")
    parser.add_argument("--infer-ms", type=float, help="Mean inference latency in ms")
    parser.add_argument("--total-ms", type=float, help="Mean end-to-end latency in ms")
    parser.add_argument("--map50", type=float, help="mAP@0.5 (0~1)")
    parser.add_argument("--map50-95", type=float, help="mAP@0.5:0.95 (0~1)")
    parser.add_argument("--f1", type=float, help="F1 score (0~1)")
    parser.add_argument("--out", required=True, help="Output JSON path")
    args = parser.parse_args()

    record: Dict[str, Any] = {}
    if args.base_json:
        with open(args.base_json, "r", encoding="utf-8") as f:
            record = json.load(f)

    _set_if(record, "tag", args.tag)
    _set_if(record, "power_mode", args.power_mode)
    _set_if(record, "runtime", args.runtime)
    _set_if(record, "vmhwm_mb", args.vmhwm_mb)

    if args.size_mb is not None:
        record["model_size_mb"] = round(args.size_mb, 2)
    elif args.engine and os.path.isfile(args.engine):
        record["model_size_mb"] = round(os.path.getsize(args.engine) / (1024.0 * 1024.0), 2)

    if args.infer_ms is not None or args.total_ms is not None:
        lat = record.setdefault("latency_ms", {})
        if args.infer_ms is not None:
            lat.setdefault("infer", {})["mean"] = args.infer_ms
        if args.total_ms is not None:
            lat.setdefault("total", {})["mean"] = args.total_ms

    if args.map50 is not None or args.map50_95 is not None:
        mp = record.setdefault("map", {})
        _set_if(mp, "mAP50", args.map50)
        _set_if(mp, "mAP50_95", args.map50_95)

    if args.f1 is not None:
        record.setdefault("deploy_prf_conf045", {})["f1"] = args.f1

    if args.trtexec:
        te = parse_trtexec_log(args.trtexec)
        if te:
            record["trtexec"] = te
            if "model_size_mb" not in record and "engine_size_mib" in te:
                record["model_size_mb"] = te["engine_size_mib"]

    if args.tegrastats:
        tg = parse_tegrastats_log(args.tegrastats)
        if tg:
            record["tegrastats"] = tg

    if not record.get("tag"):
        record["tag"] = os.path.splitext(os.path.basename(args.out))[0]

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(record, f, indent=2, ensure_ascii=False)
    print(f"Wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
