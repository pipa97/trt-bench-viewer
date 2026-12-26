/* ============================================================================
 * src/config.js · Weight Presets, Metric Metadata & Built-in Demo Datasets
 * ============================================================================ */
(function (TV) {
  "use strict";

  const PRESETS = {
    balanced: { acc: 35, lat: 30, mem: 15, pwr: 10, size: 10 },
    speed:    { acc: 15, lat: 55, mem: 10, pwr: 10, size: 10 },
    accuracy: { acc: 65, lat: 15, mem: 10, pwr: 5,  size: 5  },
    eco:      { acc: 20, lat: 15, mem: 30, pwr: 25, size: 10 },
  };

  const METRICS_META = {
    score:          { label: "综合得分",       short: "综合分",   unit: "",    dir: "max", dec: 1, goodWord: "更高" },
    total_ms:       { label: "端到端 total",   short: "端到端",   unit: "ms",  dir: "min", dec: 2, goodWord: "更快" },
    infer_ms:       { label: "实测 infer",     short: "推理",     unit: "ms",  dir: "min", dec: 2, goodWord: "更快" },
    pre_ms:         { label: "前处理 pre",     short: "前处理",   unit: "ms",  dir: "min", dec: 2, goodWord: "更快" },
    post_ms:        { label: "后处理 post",    short: "后处理",   unit: "ms",  dir: "min", dec: 2, goodWord: "更快" },
    qps:            { label: "trtexec 吞吐",   short: "吞吐",     unit: "qps", dir: "max", dec: 1, goodWord: "更快" },
    trt_gpu_ms:     { label: "GPU Compute",    short: "GPU纯算",  unit: "ms",  dir: "min", dec: 2, goodWord: "更快" },
    vmhwm_mb:       { label: "VmHWM 内存",     short: "内存",     unit: "MB",  dir: "min", dec: 1, goodWord: "更省内存" },
    ram_delta_mb:   { label: "RAM 增量",       short: "RAM",      unit: "MB",  dir: "min", dec: 0, goodWord: "更省RAM" },
    power_w:        { label: "VDD_IN 功耗",    short: "功耗",     unit: "W",   dir: "min", dec: 2, goodWord: "更省电" },
    size_mb:        { label: "模型体积",       short: "体积",     unit: "MB",  dir: "min", dec: 2, goodWord: "更小" },
    map50:          { label: "mAP@0.5",        short: "mAP50",    unit: "",    dir: "max", dec: 5, goodWord: "更准" },
    map50_95:       { label: "mAP@0.5:0.95",   short: "mAP50-95", unit: "",    dir: "max", dec: 5, goodWord: "更准" },
    f1:             { label: "F1 (@0.45)",     short: "F1",       unit: "",    dir: "max", dec: 4, goodWord: "更准" },
    load_warmup_ms: { label: "冷启动/预热",    short: "预热",     unit: "ms",  dir: "min", dec: 1, goodWord: "更快" },
    temp_c:         { label: "tj 峰值温度",    short: "温度",     unit: "°C",  dir: "min", dec: 1, goodWord: "更凉" },
  };

  const TABLE_COLS = [
    { key: "tag",          label: "方案" },
    { key: "score",        label: "综合分" },
    { key: "map50",        label: "mAP@0.5" },
    { key: "map50_95",     label: "mAP50-95" },
    { key: "pre_ms",       label: "pre ms" },
    { key: "infer_ms",     label: "infer ms" },
    { key: "post_ms",      label: "post ms" },
    { key: "total_ms",     label: "total ms" },
    { key: "qps",          label: "qps" },
    { key: "trt_gpu_ms",   label: "GPU ms" },
    { key: "vmhwm_mb",     label: "VmHWM MB" },
    { key: "ram_delta_mb", label: "RAM+ MB" },
    { key: "power_w",      label: "功耗 W" },
    { key: "size_mb",      label: "体积 MB" },
    { key: "temp_c",       label: "tj °C" },
  ];

  const FALLBACK_PALETTE = [
    "#7FA382", "#B58D6E", "#6F8EA3", "#9E95A8",
    "#8E9A7A", "#B29B6B", "#739391", "#A38282"
  ];

  // Real measured Jetson Orin Nano 8GB (YOLO11n) samples across 15W & MAXN_SUPER
  const DEMO_DUAL_POWER = [
    {
      tag: "ORT_FP32_CUDA_15W", backend: "ort", runtime: "ORT 1.20.0 (CUDAExecutionProvider)",
      power_mode: "15W", model_size_mb: 10.09, vmhwm_mb: 917.4, sys_delta_mb: 564.3,
      latency_ms: { pre: { mean: 3.39 }, infer: { mean: 23.97, p95: 30.61 }, post: { mean: 1.79 }, total: { mean: 29.15, p95: 36.74 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99391 },
      deploy_prf_conf045: { f1: 0.99532 }
    },
    {
      tag: "TRT_FP16_15W", backend: "trt", runtime: "TensorRT 10.7.0",
      power_mode: "15W", model_size_mb: 8.28, vmhwm_mb: 679.7, sys_delta_mb: 334.7,
      latency_ms: { pre: { mean: 3.81 }, infer: { mean: 15.01, p95: 15.23 }, post: { mean: 2.08 }, total: { mean: 20.90, p95: 21.38 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99385 },
      deploy_prf_conf045: { f1: 0.99532 },
      trtexec: { qps: 143.208, lat_mean_ms: 7.46944, gpu_mean_ms: 6.9737 },
      tegrastats: { ram_delta_mb: 320, vdd_in_mean_w: 11.97, tj_temp_max_c: 50.406 }
    },
    {
      tag: "TRT_INT8_FP16_Entropy2_15W", backend: "trt", runtime: "TensorRT 10.7.0",
      power_mode: "15W", model_size_mb: 5.08, vmhwm_mb: 674.2, sys_delta_mb: 285.1,
      latency_ms: { pre: { mean: 3.94 }, infer: { mean: 12.63, p95: 12.77 }, post: { mean: 2.18 }, total: { mean: 18.74, p95: 19.33 } },
      map: { mAP50: 0.99476, mAP50_95: 0.99188 },
      deploy_prf_conf045: { f1: 0.99063 },
      trtexec: { qps: 175.672, lat_mean_ms: 6.08883, gpu_mean_ms: 5.6847 },
      tegrastats: { ram_delta_mb: 262, vdd_in_mean_w: 10.66, tj_temp_max_c: 50.812 }
    },
    {
      tag: "TRT_INT8_FP16_MinMax_15W", backend: "trt", runtime: "TensorRT 10.7.0",
      power_mode: "15W", model_size_mb: 5.08, vmhwm_mb: 675.6, sys_delta_mb: 280.5,
      latency_ms: { pre: { mean: 3.96 }, infer: { mean: 12.79, p95: 13.04 }, post: { mean: 2.23 }, total: { mean: 18.98, p95: 19.78 } },
      map: { mAP50: 0.99493, mAP50_95: 0.99342 },
      deploy_prf_conf045: { f1: 0.9922 },
      trtexec: { qps: 174.264, lat_mean_ms: 6.12903, gpu_mean_ms: 5.73063 },
      tegrastats: { ram_delta_mb: 267, vdd_in_mean_w: 10.65, tj_temp_max_c: 51.125 }
    },
    {
      tag: "ORT_FP32_CUDA", backend: "ort", runtime: "ORT 1.20.0 (CUDAExecutionProvider)",
      power_mode: "MAXN_SUPER", model_size_mb: 10.09, vmhwm_mb: 916.9, sys_delta_mb: 581.0,
      latency_ms: { pre: { mean: 3.34 }, infer: { mean: 22.84, p95: 25.40 }, post: { mean: 1.82 }, total: { mean: 28.00, p95: 30.79 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99391 },
      deploy_prf_conf045: { f1: 0.99532 }
    },
    {
      tag: "TRT_FP16", backend: "trt", runtime: "TensorRT 10.7.0",
      power_mode: "MAXN_SUPER", model_size_mb: 8.28, vmhwm_mb: 683.3, sys_delta_mb: 333.4,
      latency_ms: { pre: { mean: 3.90 }, infer: { mean: 15.15, p95: 15.44 }, post: { mean: 2.13 }, total: { mean: 21.17, p95: 21.98 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99385 },
      deploy_prf_conf045: { f1: 0.99532 },
      trtexec: { qps: 232.239, lat_mean_ms: 4.6376, gpu_mean_ms: 4.30112 },
      tegrastats: { ram_delta_mb: 333, vdd_in_mean_w: 17.68, tj_temp_max_c: 54.0 }
    },
    {
      tag: "TRT_INT8_FP16_Entropy2", backend: "trt", runtime: "TensorRT 10.7.0",
      power_mode: "MAXN_SUPER", model_size_mb: 5.08, vmhwm_mb: 677.6, sys_delta_mb: 292.2,
      latency_ms: { pre: { mean: 3.96 }, infer: { mean: 12.66, p95: 12.81 }, post: { mean: 2.19 }, total: { mean: 18.80, p95: 19.43 } },
      map: { mAP50: 0.99476, mAP50_95: 0.99188 },
      deploy_prf_conf045: { f1: 0.99063 },
      trtexec: { qps: 255.66, lat_mean_ms: 4.28145, gpu_mean_ms: 3.90634 },
      tegrastats: { ram_delta_mb: 271, vdd_in_mean_w: 14.08, tj_temp_max_c: 53.5 }
    },
    {
      tag: "TRT_INT8_FP16_MinMax", backend: "trt", runtime: "TensorRT 10.7.0",
      power_mode: "MAXN_SUPER", model_size_mb: 5.08, vmhwm_mb: 673.6, sys_delta_mb: 287.6,
      latency_ms: { pre: { mean: 3.80 }, infer: { mean: 12.61, p95: 12.86 }, post: { mean: 2.10 }, total: { mean: 18.51, p95: 19.19 } },
      map: { mAP50: 0.99493, mAP50_95: 0.99342 },
      deploy_prf_conf045: { f1: 0.9922 },
      trtexec: { qps: 254.402, lat_mean_ms: 4.29367, gpu_mean_ms: 3.92564 },
      tegrastats: { ram_delta_mb: 276, vdd_in_mean_w: 14.00, tj_temp_max_c: 53.812 }
    }
  ];

  // Real measured Jetson Orin Nano 8GB (15W) full runtime matrix: ORT / PY TRT / C++ TRT / C++ NoDNN
  const DEMO_MATRIX_15W = [
    {
      tag: "ORT_FP32_CUDA", backend: "ort", runtime: "ORT 1.20.0 (CUDAExecutionProvider)",
      power_mode: "15W", model_size_mb: 10.09, load_warmup_ms: 1308.7, vmhwm_mb: 917.4, sys_delta_mb: 564.3,
      latency_ms: { pre: { mean: 3.39 }, infer: { mean: 23.97, p95: 30.61 }, post: { mean: 1.79 }, total: { mean: 29.15, p95: 36.74 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99391 }, deploy_prf_conf045: { f1: 0.99532 }
    },
    {
      tag: "PY_TRT_FP16", backend: "trt", runtime: "Python TRT 10.7.0 (ctypes)",
      power_mode: "15W", model_size_mb: 8.28, load_warmup_ms: 422.8, vmhwm_mb: 679.7, sys_delta_mb: 334.7,
      latency_ms: { pre: { mean: 3.81 }, infer: { mean: 15.01, p95: 15.23 }, post: { mean: 2.08 }, total: { mean: 20.90, p95: 21.38 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99385 }, deploy_prf_conf045: { f1: 0.99532 },
      trtexec: { qps: 143.208, lat_mean_ms: 7.46944, gpu_mean_ms: 6.9737 },
      tegrastats: { ram_delta_mb: 320, vdd_in_mean_w: 11.97, tj_temp_max_c: 50.406 }
    },
    {
      tag: "PY_TRT_INT8_Entropy2", backend: "trt", runtime: "Python TRT 10.7.0 (ctypes)",
      power_mode: "15W", model_size_mb: 5.08, load_warmup_ms: 378.3, vmhwm_mb: 674.2, sys_delta_mb: 285.1,
      latency_ms: { pre: { mean: 3.94 }, infer: { mean: 12.63, p95: 12.77 }, post: { mean: 2.18 }, total: { mean: 18.74, p95: 19.33 } },
      map: { mAP50: 0.99476, mAP50_95: 0.99188 }, deploy_prf_conf045: { f1: 0.99063 },
      trtexec: { qps: 175.672, lat_mean_ms: 6.08883, gpu_mean_ms: 5.6847 },
      tegrastats: { ram_delta_mb: 262, vdd_in_mean_w: 10.66, tj_temp_max_c: 50.812 }
    },
    {
      tag: "PY_TRT_INT8_MinMax", backend: "trt", runtime: "Python TRT 10.7.0 (ctypes)",
      power_mode: "15W", model_size_mb: 5.08, load_warmup_ms: 380.3, vmhwm_mb: 675.6, sys_delta_mb: 280.5,
      latency_ms: { pre: { mean: 3.96 }, infer: { mean: 12.79, p95: 13.04 }, post: { mean: 2.23 }, total: { mean: 18.98, p95: 19.78 } },
      map: { mAP50: 0.99493, mAP50_95: 0.99342 }, deploy_prf_conf045: { f1: 0.9922 },
      trtexec: { qps: 174.264, lat_mean_ms: 6.12903, gpu_mean_ms: 5.73063 },
      tegrastats: { ram_delta_mb: 267, vdd_in_mean_w: 10.65, tj_temp_max_c: 51.125 }
    },
    {
      tag: "CPP_TRT_FP16", backend: "trt", runtime: "C++ TRT 10.7.0 (blobFromImage)",
      power_mode: "15W", model_size_mb: 8.28, load_warmup_ms: 376.8, vmhwm_mb: 559.0, sys_delta_mb: 287.4,
      latency_ms: { pre: { mean: 7.16 }, infer: { mean: 14.91, p95: 15.12 }, post: { mean: 0.17 }, total: { mean: 22.25, p95: 22.53 } },
      map: { mAP50: 0.99495, mAP50_95: 0.99385 }, deploy_prf_conf045: { f1: 0.99532 },
      trtexec: { qps: 143.208, lat_mean_ms: 7.46944, gpu_mean_ms: 6.9737 },
      tegrastats: { ram_delta_mb: 320, vdd_in_mean_w: 11.97, tj_temp_max_c: 50.406 }
    },
    {
      tag: "CPP_TRT_INT8_Entropy2", backend: "trt", runtime: "C++ TRT 10.7.0 (blobFromImage)",
      power_mode: "15W", model_size_mb: 5.08, load_warmup_ms: 323.4, vmhwm_mb: 548.0, sys_delta_mb: 237.8,
      latency_ms: { pre: { mean: 7.13 }, infer: { mean: 12.43, p95: 12.70 }, post: { mean: 0.28 }, total: { mean: 19.83, p95: 20.23 } },
      map: { mAP50: 0.99476, mAP50_95: 0.99188 }, deploy_prf_conf045: { f1: 0.99063 },
      trtexec: { qps: 175.672, lat_mean_ms: 6.08883, gpu_mean_ms: 5.6847 },
      tegrastats: { ram_delta_mb: 262, vdd_in_mean_w: 10.66, tj_temp_max_c: 50.812 }
    },
    {
      tag: "CPP_TRT_INT8_MinMax", backend: "trt", runtime: "C++ TRT 10.7.0 (blobFromImage)",
      power_mode: "15W", model_size_mb: 5.08, load_warmup_ms: 326.3, vmhwm_mb: 550.2, sys_delta_mb: 241.3,
      latency_ms: { pre: { mean: 7.13 }, infer: { mean: 12.56, p95: 12.98 }, post: { mean: 0.29 }, total: { mean: 19.98, p95: 20.53 } },
      map: { mAP50: 0.99493, mAP50_95: 0.99342 }, deploy_prf_conf045: { f1: 0.9922 },
      trtexec: { qps: 174.264, lat_mean_ms: 6.12903, gpu_mean_ms: 5.73063 },
      tegrastats: { ram_delta_mb: 267, vdd_in_mean_w: 10.65, tj_temp_max_c: 51.125 }
    },
    {
      tag: "CPP_NoDNN_INT8_MinMax", backend: "trt", runtime: "C++ TRT 10.7.0 (-O3 no opencv_dnn)",
      power_mode: "15W", model_size_mb: 5.08, load_warmup_ms: 317.4, vmhwm_mb: 433.4, sys_delta_mb: 212.7,
      latency_ms: { pre: { mean: 3.38 }, infer: { mean: 11.12, p95: 12.46 }, post: { mean: 0.29 }, total: { mean: 14.79, p95: 16.30 } },
      map: { mAP50: 0.99493, mAP50_95: 0.99342 }, deploy_prf_conf045: { f1: 0.9922 },
      trtexec: { qps: 174.264, lat_mean_ms: 6.12903, gpu_mean_ms: 5.73063 },
      tegrastats: { ram_delta_mb: 267, vdd_in_mean_w: 10.65, tj_temp_max_c: 51.125 }
    }
  ];

  TV.config = {
    PRESETS,
    METRICS_META,
    TABLE_COLS,
    FALLBACK_PALETTE,
    DEMO_DUAL_POWER,
    DEMO_MATRIX_15W,
  };
})(window.TRTViewer = window.TRTViewer || {});
