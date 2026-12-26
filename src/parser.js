/* ============================================================================
 * src/parser.js · JSON/CSV Parsing, Normalization, Semantic Colors & Labels
 * ============================================================================ */
(function (TV) {
  "use strict";

  const { METRICS_META, FALLBACK_PALETTE } = TV.config;

  let nextId = 1;
  const familyColorCache = new Map();
  let fallbackColorIdx = 0;

  function num(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function fmt(v, key) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    const d = METRICS_META[key]?.dec ?? 2;
    return Number(v).toFixed(d);
  }

  function fmtTick(v, key) {
    if (!Number.isFinite(v)) return "";
    const d = METRICS_META[key]?.dec ?? 2;
    if (d >= 4) return Number(v).toFixed(4);
    if (d >= 2) return Number(v).toFixed(Math.abs(v) >= 100 ? 0 : 1);
    return Number(v).toFixed(Math.abs(v) >= 50 ? 0 : 1);
  }

  function getModelFamily(rec) {
    let base = String(rec.tag || "").trim();
    const pm = String(rec.power_mode || "").trim();
    if (pm && pm !== "默认") {
      const escapedPm = pm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      base = base.replace(new RegExp(`[\\s_\\-]+${escapedPm}$`, "i"), "");
    }
    base = base.replace(/[\s_\-]+(MAXN_SUPER|MAXN|7W|10W|15W|20W|25W|30W|40W|50W|60W)$/i, "");
    return base || rec.tag;
  }

  function shortPowerMode(pm) {
    if (!pm || pm === "默认") return "";
    if (/^MAXN_SUPER$/i.test(pm)) return "MAXN";
    return pm;
  }

  function getRuntimeKind(rec) {
    const s = `${rec.tag || ""} ${rec.runtime || ""}`.toLowerCase();
    if (s.includes("nodnn") || s.includes("no opencv_dnn") || s.includes("no_dnn")) return "nodnn";
    if (/\bc\+\+\b|\bcpp\b|^cpp_/.test(s)) return "cpp";
    if (/\bort\b|onnxruntime/.test(s)) return "ort";
    return "py";
  }

  function isCppRuntime(rec) {
    const k = getRuntimeKind(rec);
    return k === "cpp" || k === "nodnn";
  }

  function getPrecisionKey(rec) {
    const lower = String(rec.tag || "").toLowerCase();
    if (lower.includes("int8") && lower.includes("minmax")) return "INT8_MinMax";
    if (lower.includes("int8") && lower.includes("entropy")) return "INT8_Entropy2";
    if (lower.includes("int8")) return "INT8";
    if (lower.includes("fp16")) return "FP16";
    if (lower.includes("fp32") || lower.includes("ort")) return "FP32";
    return getModelFamily(rec);
  }

  function runtimeGlyphHtml(rec, color) {
    const kind = getRuntimeKind(rec);
    if (kind === "nodnn") {
      return `<svg class="rt-glyph" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1 11,6 6,11 1,6" fill="${color}" stroke="var(--surface)" stroke-width="0.6"/></svg>`;
    }
    if (kind === "cpp") {
      return `<svg class="rt-glyph" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1.5" fill="${color}"/></svg>`;
    }
    return `<svg class="rt-glyph" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="${color}"/></svg>`;
  }

  function getShortLabel(rec, includePower) {
    const fam = getModelFamily(rec);
    let s = fam
      .replace(/^CPP_NoDNN_INT8_/i, "C++ NoDNN ")
      .replace(/^CPP_NoDNN_/i, "C++ NoDNN ")
      .replace(/^CPP_TRT_INT8_FP16_/i, "C++ INT8 ")
      .replace(/^CPP_TRT_INT8_/i, "C++ INT8 ")
      .replace(/^CPP_TRT_/i, "C++ ")
      .replace(/^PY_TRT_INT8_FP16_/i, "PY INT8 ")
      .replace(/^PY_TRT_INT8_/i, "PY INT8 ")
      .replace(/^PY_TRT_/i, "PY ")
      .replace(/^TRT_INT8_FP16_/i, "INT8 ")
      .replace(/^TRT_INT8_/i, "INT8 ")
      .replace(/^TRT_/i, "")
      .replace(/^ORT_FP32_CUDA$/i, "ORT FP32")
      .replace(/_/g, " ")
      .trim();
    if (s.length > 22) s = s.slice(0, 21) + "…";
    if (includePower) {
      const sp = shortPowerMode(rec.power_mode);
      if (sp) s = `${s} · ${sp}`;
    }
    return s;
  }

  function getModelColor(rec) {
    const fam = getModelFamily(rec);
    if (familyColorCache.has(fam)) return familyColorCache.get(fam);
    const lower = fam.toLowerCase();
    let color = null;
    if (lower.includes("int8") && lower.includes("minmax")) {
      color = "var(--nv-green)";
    } else if (lower.includes("int8") && lower.includes("entropy")) {
      color = "#C49B50";
    } else if (lower.includes("fp32") || (lower.includes("ort") && !lower.includes("fp16") && !lower.includes("int8"))) {
      color = "#8A8A91";
    } else if (lower.includes("fp16") && !lower.includes("int8")) {
      color = "#7094B0";
    } else {
      color = FALLBACK_PALETTE[fallbackColorIdx % FALLBACK_PALETTE.length];
      fallbackColorIdx++;
    }
    familyColorCache.set(fam, color);
    return color;
  }

  function resetColorCache() {
    familyColorCache.clear();
    fallbackColorIdx = 0;
  }

  function powerRank(mode, allRows) {
    const m = String(mode || "").toUpperCase();
    if (m.includes("MAXN_SUPER")) return 1000;
    if (m.includes("MAXN")) return 900;
    const wMatch = m.match(/(\d+(?:\.\d+)?)\s*W/);
    if (wMatch) return Number(wMatch[1]);
    const vals = (allRows || []).filter(r => r.power_mode === mode && r.power_w !== null).map(r => r.power_w);
    if (vals.length) return vals.reduce((a, b) => a + b, 0) / vals.length;
    return 500;
  }

  function powerChipClass(mode) {
    const m = String(mode || "").toUpperCase();
    if (m.includes("MAXN") || /30W|40W|50W|60W/.test(m)) return "power-high";
    if (/\d+W/.test(m)) return "power-low";
    return "";
  }

  function normalizeRecord(raw, sourceName = "import.json") {
    if (!raw || typeof raw !== "object") return null;
    const power = raw.power_mode || raw.powerMode ||
      (sourceName.includes("MAXN_SUPER") ? "MAXN_SUPER" :
      (sourceName.includes("MAXN") ? "MAXN" :
      (sourceName.includes("15W") ? "15W" : "默认")));
    const tag = raw.tag || raw.name || raw.model_name || sourceName.replace(/\.(json|csv)$/i, "");
    const latObj = raw.latency_ms && typeof raw.latency_ms === "object" ? raw.latency_ms : {};
    const mapObj = raw.map || {};
    const prfObj = raw.deploy_prf_conf045 || raw.prf || {};
    const teObj = raw.trtexec || {};
    const tgObj = raw.tegrastats || {};

    const rec = {
      id: nextId++,
      tag: String(tag),
      power_mode: String(power),
      runtime: String(raw.runtime || raw.backend || "-"),
      size_mb: num(raw.model_size_mb ?? raw.size_mb ?? raw.size ?? teObj.engine_size_mib),
      load_warmup_ms: num(raw.load_warmup_ms),
      map50: num(mapObj.mAP50 ?? raw.mAP50 ?? raw.map50),
      map50_95: num(mapObj.mAP50_95 ?? raw.mAP50_95 ?? raw.map50_95),
      f1: num(prfObj.f1 ?? raw.f1),
      pre_ms: num(latObj.pre?.mean ?? raw.pre_ms),
      infer_ms: num(latObj.infer?.mean ?? raw.infer_ms ?? (typeof raw.latency_ms === "number" ? raw.latency_ms : null)),
      post_ms: num(latObj.post?.mean ?? raw.post_ms),
      total_ms: num(latObj.total?.mean ?? raw.total_ms),
      total_p95_ms: num(latObj.total?.p95 ?? raw.total_p95_ms),
      qps: num(teObj.qps ?? raw.qps ?? raw.throughput_qps ?? raw.fps),
      trt_gpu_ms: num(teObj.gpu_mean_ms ?? raw.gpu_mean_ms ?? raw.trt_gpu_ms),
      vmhwm_mb: num(raw.vmhwm_mb ?? raw.memory_mb ?? raw.rss_mb),
      sys_delta_mb: num(raw.sys_delta_mb),
      ram_delta_mb: num(tgObj.ram_delta_mb ?? raw.ram_delta_mb),
      power_w: num(tgObj.vdd_in_mean_w ?? raw.power_w ?? raw.vdd_in_mean_w),
      temp_c: num(tgObj.tj_temp_max_c ?? raw.temp_c),
      score: 0,
      scoreParts: [],
    };
    const hasAny = [
      rec.map50, rec.map50_95, rec.infer_ms, rec.total_ms,
      rec.qps, rec.trt_gpu_ms, rec.vmhwm_mb, rec.size_mb, rec.power_w
    ].some(v => v !== null);
    return hasAny ? rec : null;
  }

  function parseCSVLine(line) {
    const out = [];
    let cur = "", inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function parseCSV(text) {
    const lines = text.trim().split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return [];
    const headers = parseCSVLine(lines[0]);
    return lines.slice(1).map(line => {
      const vals = parseCSVLine(line);
      const obj = {};
      headers.forEach((h, i) => { obj[h] = vals[i]; });
      return obj;
    });
  }

  function ingestItems(records, items, sourceName) {
    let added = 0;
    for (const it of items) {
      const norm = normalizeRecord(it, sourceName);
      if (norm) {
        const dup = records.findIndex(r => r.tag === norm.tag && r.power_mode === norm.power_mode);
        if (dup >= 0) records[dup] = { ...norm, id: records[dup].id };
        else records.push(norm);
        added++;
      }
    }
    return added;
  }

  TV.parser = {
    num,
    esc,
    fmt,
    fmtTick,
    getModelFamily,
    shortPowerMode,
    getRuntimeKind,
    isCppRuntime,
    getPrecisionKey,
    runtimeGlyphHtml,
    getShortLabel,
    getModelColor,
    resetColorCache,
    powerRank,
    powerChipClass,
    normalizeRecord,
    parseCSV,
    ingestItems,
  };
})(window.TRTViewer = window.TRTViewer || {});
