# trt-bench-viewer

零依赖、纯静态、浏览器本地运行的 **TensorRT / ONNX Runtime 推理引擎硬件遥测对比可视化工具**。
所有 JSON / CSV 解析与图表计算均在用户本地浏览器内存完成，**不上传任何数据到服务器**；支持直接部署到 **GitHub Pages** 在线即用。目前仅在 Jetson Orin Nano 端实测过，其他平台暂未验证。

**在线使用（点击即用）：** https://pipa97.github.io/trt-bench-viewer/

## 核心特性

- **克制的英伟达黑绿界面**：纯中性炭黑底色搭配 NVIDIA Green 单主色，支持深色 / 浅色模式切换，全部指标数字采用等宽数字（`tabular-nums`）对齐。
- **开箱即用的遥测仪表盘**：内置两组实测示例（`15W 全栈矩阵` 与 `15W / MAXN_SUPER 双功耗档`），支持任意时刻拖拽多份 JSON / CSV 追加或覆盖更新。
- **帕累托前沿分析**：自由切换 X/Y 坐标轴与气泡映射（模型体积 / RAM 增量 / 固定半径），自动绘制理想方向提示、帕累托前沿与跨功耗档跃迁轨迹，并用形状区分运行时（圆形 Python / ORT、方形 C++、菱形 C++ NoDNN）。
- **指标拆解（3-Tab 视图）**：
  1. **耗时拆解**：自动拆解 `GPU 纯计算`（主色实色）/ `调度同步`（`45°` 斜线纹理）/ `前处理` / `后处理`（缺 `trt_gpu_ms` 时优雅降级）。
  2. **基线对比**：以选定基准为 `0%` 中轴的双向发散条形图。
  3. **综合得分**：实时响应 5 项权重滑块的加权得分与分项明细。
- **工程诊断与报告导出**：自动输出 **瓶颈定位**（直接按真实耗时占比降序标出最大头分量，缺 `trt_gpu_ms` 时自动降级拆解）、功耗与资源红利、精度保真对比；一键复制 Markdown（附诊断结论）或导出 CSV。

## 使用方式

### 方式 1：在线使用（GitHub Pages）

将仓库推送到 GitHub 后，在仓库 `Settings → Pages → Build and deployment` 选择 `Deploy from a branch`（`main` 分支 `/ (root)`）即可免构建上线。打开 `https://pipa97.github.io/trt-bench-viewer/` 即可在本地浏览器拖入文件分析。

### 方式 2：本地离线使用

1. 直接双击打开 [index.html](./index.html)（无需安装 Python / Node，无需起本地服务器，无需联网）。
2. 将 `samples/15W_matrix/`、`samples/15W/` 或 `samples/MAXN_SUPER/` 下的多份 `.json` **全选拖入页面**，或直接点击示例按钮体验。
3. 顶部切换评估偏好（`均衡 / 速度优先 / 精度优先 / 省电优先`）、展开「微调权重」、筛选功耗档与对比基准。
4. 支持一键 **复制 Markdown** 或 **导出 CSV**。

## 支持的输入格式

### 1. JSON（单条对象或对象数组）

完全兼容 `eval_trt_benchmark.py` 输出，也兼容扁平字段（缺省字段自动忽略）：

```json
{
  "tag": "CPP_NoDNN_INT8_MinMax",
  "power_mode": "15W",
  "runtime": "C++ TRT 10.7.0 (-O3 no opencv_dnn)",
  "model_size_mb": 5.08,
  "vmhwm_mb": 433.4,
  "latency_ms": {
    "pre": { "mean": 3.38 },
    "infer": { "mean": 11.12, "p95": 12.46 },
    "post": { "mean": 0.29 },
    "total": { "mean": 14.79, "p95": 16.30 }
  },
  "map": { "mAP50": 0.99493, "mAP50_95": 0.99342 },
  "deploy_prf_conf045": { "f1": 0.9922 },
  "trtexec": { "qps": 174.264, "gpu_mean_ms": 5.73063 },
  "tegrastats": { "ram_delta_mb": 267, "vdd_in_mean_w": 10.65, "tj_temp_max_c": 51.125 }
}
```

### 2. CSV

首行为列名，支持：`tag, power_mode, runtime, size_mb, map50, map50_95, f1, pre_ms, infer_ms, post_ms, total_ms, qps, trt_gpu_ms, vmhwm_mb, ram_delta_mb, power_w, temp_c`。

## 可选工具：`tools/parse_trtexec.py`

零依赖（仅 Python 标准库），把任意 `trtexec` 日志（+ 可选 `tegrastats` 日志和精度指标）一键转成可直接拖入页面的 JSON：

```bash
# 最简：仅解析 trtexec 日志
python3 tools/parse_trtexec.py --trtexec trtexec.log --tag "FP16" --out fp16.json

# 完整：叠加 tegrastats 功耗/内存/温度 + 手动精度参数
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
```

## 目录结构

```text
trt-bench-viewer/
├── index.html                  # 入口页面（支持 GitHub Pages 与 file:// 直接双击）
├── styles/
│   └── main.css                # 中性炭黑 / 英伟达绿明暗主题与 8px 栅格布局
├── src/
│   ├── config.js               # 权重预设、指标元数据与两组内置实测示例数据
│   ├── parser.js               # JSON/CSV 解析、归一化、语义色与运行时识别
│   ├── analytics.js            # 综合打分、基线差值、瓶颈定位与 Markdown/CSV 导出
│   ├── charts.js               # 帕累托前沿 SVG、右图 3-Tab 视图与悬浮 Tooltip
│   └── app.js                  # 状态管理、控制条/推荐卡/明细表渲染与事件绑定
├── tools/
│   └── parse_trtexec.py        # 通用 trtexec / tegrastats 日志转 JSON 脚本
├── samples/                    # Jetson Orin Nano 8GB 实测 YOLO11n 硬币模型示例
│   ├── 15W/                    # 15W 巡检档（4 份 JSON）
│   ├── MAXN_SUPER/             # MAXN_SUPER 满血档（4 份 JSON）
│   └── 15W_matrix/             # 15W 全栈运行时矩阵（ORT / PY / C++ / C++ NoDNN，8 份 JSON）
├── .gitignore
├── LICENSE                     # MIT License
└── README.md
```

## License

[MIT](./LICENSE)
