/* ============================================================================
 * src/analytics.js · Scoring, Baseline Deltas, Auto Insights & Export Builders
 * ============================================================================ */
(function (TV) {
  "use strict";

  const { METRICS_META, TABLE_COLS } = TV.config;
  const {
    esc, fmt, getModelFamily, getRuntimeKind,
    getPrecisionKey, getShortLabel, powerRank
  } = TV.parser;

  function normSeries(rows, key, higherIsBetter) {
    const vals = rows.map(r => r[key]).filter(v => v !== null);
    if (vals.length === 0) return null;
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min;
    return (v) => {
      if (v === null) return 0.5;
      if (span < 1e-9) return 1.0;
      return higherIsBetter ? (v - min) / span : (max - v) / span;
    };
  }

  function scoreRows(rows, weights) {
    const accKey = rows.some(r => r.map50_95 !== null) ? "map50_95" : (rows.some(r => r.map50 !== null) ? "map50" : "f1");
    const latKey = rows.some(r => r.total_ms !== null) ? "total_ms" : (rows.some(r => r.infer_ms !== null) ? "infer_ms" : (rows.some(r => r.trt_gpu_ms !== null) ? "trt_gpu_ms" : "qps"));
    const memKey = rows.some(r => r.vmhwm_mb !== null) ? "vmhwm_mb" : "ram_delta_mb";

    const dims = [
      { name: "精度",      key: accKey,    fn: normSeries(rows, accKey, true),              w: weights.acc },
      { name: "延迟/速度", key: latKey,    fn: normSeries(rows, latKey, latKey === "qps"),  w: weights.lat },
      { name: "内存/显存", key: memKey,    fn: normSeries(rows, memKey, false),             w: weights.mem },
      { name: "功耗",      key: "power_w", fn: normSeries(rows, "power_w", false),          w: weights.pwr },
      { name: "模型体积",  key: "size_mb", fn: normSeries(rows, "size_mb", false),          w: weights.size },
    ];

    rows.forEach(r => {
      let sum = 0, wsum = 0;
      const parts = [];
      dims.forEach(d => {
        const val = r[d.key];
        if (d.fn && d.w > 0 && val !== null) {
          const normScore = d.fn(val) * 100;
          sum += normScore * d.w;
          wsum += d.w;
          parts.push({ name: d.name, key: d.key, val, normScore, w: d.w });
        }
      });
      r.score = wsum > 0 ? (sum / wsum) : 0;
      r.scoreParts = parts.map(p => ({
        ...p,
        contrib: wsum > 0 ? (p.normScore * p.w) / wsum : 0,
        wPct: wsum > 0 ? (p.w / wsum) * 100 : 0,
      }));
    });
  }

  function pickBaseline(rows, selectedId) {
    if (selectedId) {
      const hit = rows.find(r => String(r.id) === String(selectedId));
      if (hit) return hit;
    }
    return rows.find(r => /fp16/i.test(r.tag) && !/int8/i.test(r.tag))
      || rows.find(r => /fp32/i.test(r.tag))
      || rows[0];
  }

  function computeDelta(val, base, key) {
    if (val === null || base === null) return null;
    const meta = METRICS_META[key];
    const higherBetter = meta?.dir === "max";
    const diff = val - base;

    if (key === "map50" || key === "map50_95" || key === "f1") {
      const eps = 1e-6;
      const cls = Math.abs(diff) < eps ? "neu" : ((diff > 0) === higherBetter ? "pos" : "neg");
      const sign = diff > 0 ? "+" : "";
      const dec = key === "f1" ? 4 : 5;
      return {
        text: Math.abs(diff) < eps ? "持平" : `${sign}${diff.toFixed(dec)}`,
        pct: Math.abs(base) > 1e-9 ? (diff / Math.abs(base)) * 100 : 0,
        gainPct: Math.abs(base) > 1e-9 ? ((higherBetter ? diff : -diff) / Math.abs(base)) * 100 : 0,
        cls
      };
    }

    if (Math.abs(base) < 1e-9) return null;
    const pct = (diff / Math.abs(base)) * 100;
    const gainPct = higherBetter ? pct : -pct;
    const cls = Math.abs(pct) < 0.05 ? "neu" : (gainPct > 0 ? "pos" : "neg");
    const sign = pct > 0 ? "+" : "";
    return {
      text: Math.abs(pct) < 0.05 ? "0.0%" : `${sign}${pct.toFixed(1)}%`,
      pct,
      gainPct,
      cls
    };
  }

  function computeInsights(filteredRows, allRows, winner, baseline) {
    const insights = [];
    if (!filteredRows.length || !winner) return insights;

    // 1. Bottleneck Localization (largest latency component, no prescriptive advice)
    const buildLatencyParts = (rec) => {
      if (!rec) return null;
      const hasGpu = rec.trt_gpu_ms !== null && (rec.infer_ms !== null || rec.total_ms !== null);
      const hasInfer = rec.infer_ms !== null;
      const hasTotal = rec.total_ms !== null;
      const hasSplitPP = rec.pre_ms !== null && rec.post_ms !== null;

      const parts = [];
      let isFallback = false;

      if (hasGpu) {
        const cap = hasInfer ? rec.infer_ms : rec.total_ms;
        const gpu = Math.max(0, Math.min(rec.trt_gpu_ms, cap));
        parts.push({ key: "gpu", label: "GPU 纯算", ms: gpu });
        if (hasInfer) {
          const sched = Math.max(0, rec.infer_ms - gpu);
          parts.push({ key: "sched", label: "调度同步", ms: sched });
        }
        if (hasSplitPP) {
          parts.push({ key: "pre", label: "前处理", ms: Math.max(0, rec.pre_ms) });
          parts.push({ key: "post", label: "后处理", ms: Math.max(0, rec.post_ms) });
        } else if (hasTotal && hasInfer) {
          parts.push({ key: "prepost", label: "前后处理", ms: Math.max(0, rec.total_ms - rec.infer_ms) });
        }
      } else if (hasInfer) {
        isFallback = true;
        parts.push({ key: "infer", label: "推理 (未拆解 GPU)", ms: Math.max(0, rec.infer_ms) });
        if (hasSplitPP) {
          parts.push({ key: "pre", label: "前处理", ms: Math.max(0, rec.pre_ms) });
          parts.push({ key: "post", label: "后处理", ms: Math.max(0, rec.post_ms) });
        } else if (hasTotal) {
          parts.push({ key: "prepost", label: "前后处理", ms: Math.max(0, rec.total_ms - rec.infer_ms) });
        }
      } else {
        return null;
      }

      const validParts = parts.filter(p => p.ms > 0.005);
      if (validParts.length < 2) return null;

      const sumMs = validParts.reduce((acc, p) => acc + p.ms, 0);
      const denom = Math.max(sumMs, hasTotal ? rec.total_ms : 0, 1e-6);
      validParts.sort((a, b) => b.ms - a.ms);
      return { rec, parts: validParts, denom, isFallback };
    };

    const ranked = filteredRows.slice().sort((a, b) => b.score - a.score);
    let bData = buildLatencyParts(winner);
    if (!bData) {
      for (const r of ranked) {
        const cand = buildLatencyParts(r);
        if (cand) { bData = cand; break; }
      }
    }

    if (bData) {
      const { rec: bRec, parts, denom } = bData;
      const top = parts[0];
      const topPct = (top.ms / denom) * 100;
      const rest = parts.slice(1);

      const dotColor = top.key === "gpu"
        ? "var(--nv-green)"
        : (top.key === "infer" ? "var(--neu)" : "var(--amber)");
      const hlClass = top.key === "gpu"
        ? "hl-pos"
        : (top.key === "infer" ? "hl-num" : "hl-amber");

      const restHtml = rest.map(p => {
        const pct = (p.ms / denom) * 100;
        return `${esc(p.label)} <span class="hl-num">${p.ms.toFixed(2)} ms</span>（${pct.toFixed(1)}%）`;
      }).join("、");
      const restMd = rest.map(p => {
        const pct = (p.ms / denom) * 100;
        return `${p.label} ${p.ms.toFixed(2)} ms（${pct.toFixed(1)}%）`;
      }).join("、");

      insights.push({
        id: "bottleneck",
        color: dotColor,
        title: "瓶颈定位",
        badge: `${top.label.replace(" (未拆解 GPU)", "")} ${topPct.toFixed(1)}%`,
        html: `<strong>${esc(getShortLabel(bRec, false))}</strong> 耗时大头为 <span class="${hlClass}">${esc(top.label)} ${topPct.toFixed(1)}%</span>（<span class="hl-num">${top.ms.toFixed(2)} / ${denom.toFixed(2)} ms</span>），其余为 ${restHtml}。`,
        markdown: `**瓶颈定位**：${bRec.tag} [${bRec.power_mode}] 耗时大头为 **${top.label} ${topPct.toFixed(1)}%**（${top.ms.toFixed(2)} / ${denom.toFixed(2)} ms），其余为 ${restMd}。`
      });
    }

    // 2. Power, Memory & Runtime Dividend (multi-power-mode & PY-vs-C++ matrix)
    let ref = baseline;
    if (!ref || ref.id === winner.id) {
      ref = filteredRows.find(r => r.id !== winner.id && /fp16/i.test(r.tag) && !/int8/i.test(r.tag))
        || filteredRows.find(r => r.id !== winner.id && /fp32/i.test(r.tag))
        || filteredRows.find(r => r.id !== winner.id);
    }

    if (ref && ref.id !== winner.id) {
      const chunksHtml = [];
      const chunksMd = [];
      let badgeTxt = "";

      if (winner.total_ms !== null && ref.total_ms !== null && ref.total_ms > 0) {
        const pct = ((ref.total_ms - winner.total_ms) / ref.total_ms) * 100;
        if (Math.abs(pct) >= 1.0) {
          chunksHtml.push(`端到端耗时 <span class="${pct >= 0 ? "hl-pos" : "hl-amber"}">${pct >= 0 ? "-" : "+"}${Math.abs(pct).toFixed(1)}%</span>`);
          chunksMd.push(`端到端耗时 **${pct >= 0 ? "-" : "+"}${Math.abs(pct).toFixed(1)}%**`);
          badgeTxt = `${pct >= 0 ? "-" : "+"}${Math.abs(pct).toFixed(1)}% E2E`;
        }
      }
      if (winner.qps !== null && ref.qps !== null && ref.qps > 0) {
        const pct = ((winner.qps - ref.qps) / ref.qps) * 100;
        if (Math.abs(pct) >= 0.5) {
          const sign = pct >= 0 ? "+" : "";
          chunksHtml.push(`吞吐 <span class="${pct >= 0 ? "hl-pos" : "hl-amber"}">${sign}${pct.toFixed(1)}%</span>`);
          chunksMd.push(`吞吐 **${sign}${pct.toFixed(1)}%**`);
          if (!badgeTxt) badgeTxt = `${sign}${pct.toFixed(1)}% QPS`;
        }
      }
      if (winner.vmhwm_mb !== null && ref.vmhwm_mb !== null && ref.vmhwm_mb > 0) {
        const saveVm = ref.vmhwm_mb - winner.vmhwm_mb;
        const pctVm = (saveVm / ref.vmhwm_mb) * 100;
        if (saveVm > 20) {
          chunksHtml.push(`VmHWM 省 <span class="hl-pos">${saveVm.toFixed(0)} MB (-${pctVm.toFixed(1)}%)</span>`);
          chunksMd.push(`VmHWM 省 **${saveVm.toFixed(0)} MB (-${pctVm.toFixed(1)}%)**`);
        }
      }
      if (winner.power_w !== null && ref.power_w !== null && ref.power_w > 0) {
        const diffW = ref.power_w - winner.power_w;
        const pctW = (diffW / ref.power_w) * 100;
        if (Math.abs(diffW) >= 0.05) {
          const verb = diffW > 0 ? "降" : "升";
          chunksHtml.push(`功耗${verb} <span class="${diffW > 0 ? "hl-pos" : "hl-amber"}">${Math.abs(diffW).toFixed(2)}W (${Math.abs(pctW).toFixed(1)}%)</span>`);
          chunksMd.push(`功耗${verb} **${Math.abs(diffW).toFixed(2)}W (${Math.abs(pctW).toFixed(1)}%)**`);
        }
      }
      if (winner.ram_delta_mb !== null && ref.ram_delta_mb !== null) {
        const saveRam = ref.ram_delta_mb - winner.ram_delta_mb;
        if (saveRam > 5) {
          chunksHtml.push(`RAM 省 <span class="hl-num">${saveRam.toFixed(0)} MB</span>`);
          chunksMd.push(`RAM 省 **${saveRam.toFixed(0)} MB**`);
        }
      }
      if (winner.size_mb !== null && ref.size_mb !== null && ref.size_mb > 0) {
        const saveSz = ref.size_mb - winner.size_mb;
        const savePct = (saveSz / ref.size_mb) * 100;
        if (saveSz > 0.05) {
          chunksHtml.push(`体积减 <span class="hl-num">${saveSz.toFixed(2)} MB (${savePct.toFixed(0)}%)</span>`);
          chunksMd.push(`体积减 **${saveSz.toFixed(2)} MB (${savePct.toFixed(0)}%)**`);
        }
      }

      // Extra Insight A: Cross-power-mode speedup comparison
      let extraHtml = "", extraMd = "";
      const allModes = [...new Set(allRows.map(r => r.power_mode))].sort((a, b) => powerRank(a, allRows) - powerRank(b, allRows));
      if (allModes.length >= 2) {
        const lowMode = allModes[0];
        const highMode = allModes[allModes.length - 1];
        const winFam = getModelFamily(winner);
        const refFam = getModelFamily(ref);
        if (winFam !== refFam) {
          const wLow = allRows.find(r => r.power_mode === lowMode && getModelFamily(r) === winFam && r.qps !== null);
          const rLow = allRows.find(r => r.power_mode === lowMode && getModelFamily(r) === refFam && r.qps !== null);
          const wHigh = allRows.find(r => r.power_mode === highMode && getModelFamily(r) === winFam && r.qps !== null);
          const rHigh = allRows.find(r => r.power_mode === highMode && getModelFamily(r) === refFam && r.qps !== null);
          if (wLow && rLow && wHigh && rHigh && rLow.qps > 0 && rHigh.qps > 0) {
            const lowGain = ((wLow.qps - rLow.qps) / rLow.qps) * 100;
            const highGain = ((wHigh.qps - rHigh.qps) / rHigh.qps) * 100;
            if (lowGain > highGain + 1.0) {
              extraHtml = `；在 <span class="hl-num">${esc(lowMode)}</span> 受限档相对加速比达 <span class="hl-pos">+${lowGain.toFixed(1)}%</span>（高于 ${esc(highMode)} 的 +${highGain.toFixed(1)}%），功耗墙下量化红利更显著`;
              extraMd = `；在 ${lowMode} 功耗受限档相对加速比达 **+${lowGain.toFixed(1)}%**（高于 ${highMode} 的 +${highGain.toFixed(1)}%），功耗墙下红利更显著`;
            }
          }
        }
      }

      // Extra Insight B: Same-precision C++ NoDNN vs blobFromImage preprocessing & memory contrast
      if (!extraHtml && getRuntimeKind(winner) === "nodnn") {
        const samePrecBlob = filteredRows.find(r => r.id !== winner.id && getRuntimeKind(r) === "cpp" && getPrecisionKey(r) === getPrecisionKey(winner) && r.pre_ms !== null);
        if (samePrecBlob && winner.pre_ms !== null && samePrecBlob.pre_ms > winner.pre_ms * 1.2) {
          const preCut = ((samePrecBlob.pre_ms - winner.pre_ms) / samePrecBlob.pre_ms) * 100;
          const vmCut = (samePrecBlob.vmhwm_mb !== null && winner.vmhwm_mb !== null) ? (samePrecBlob.vmhwm_mb - winner.vmhwm_mb) : null;
          extraHtml = `；去除 <span class="hl-num">opencv_dnn</span> 后前处理从 <span class="hl-num">${samePrecBlob.pre_ms.toFixed(2)}</span> 降至 <span class="hl-pos">${winner.pre_ms.toFixed(2)} ms (-${preCut.toFixed(0)}%)</span>${vmCut && vmCut > 10 ? `，进程内存再省 <span class="hl-pos">${vmCut.toFixed(0)} MB</span>` : ""}`;
          extraMd = `；去除 opencv_dnn 后前处理从 ${samePrecBlob.pre_ms.toFixed(2)} 降至 **${winner.pre_ms.toFixed(2)} ms (-${preCut.toFixed(0)}%)**${vmCut && vmCut > 10 ? `，VmHWM 再省 **${vmCut.toFixed(0)} MB**` : ""}`;
        }
      }

      if (chunksHtml.length > 0) {
        insights.push({
          id: "dividend",
          color: "var(--pos)",
          title: "功耗与资源红利",
          badge: badgeTxt || "vs 基线",
          html: `相比 <strong>${esc(getShortLabel(ref, true))}</strong>，最优方案实现 ${chunksHtml.join("、")}${extraHtml}。`,
          markdown: `**功耗与资源红利**：相比 ${ref.tag} [${ref.power_mode}]，${winner.tag} 实现 ${chunksMd.join("、")}${extraMd}。`
        });
      }
    }

    // 3. Accuracy Fidelity & INT8 Calibration Comparison
    const accKey = filteredRows.some(r => r.map50_95 !== null) ? "map50_95" : (filteredRows.some(r => r.map50 !== null) ? "map50" : null);
    if (accKey) {
      const fpRef = filteredRows.find(r => /fp32/i.test(r.tag) && r[accKey] !== null)
        || filteredRows.find(r => /fp16/i.test(r.tag) && !/int8/i.test(r.tag) && r[accKey] !== null)
        || filteredRows.filter(r => r[accKey] !== null).sort((a, b) => b[accKey] - a[accKey])[0];

      if (fpRef && winner[accKey] !== null) {
        const d50 = (winner.map50 !== null && fpRef.map50 !== null) ? (winner.map50 - fpRef.map50) : null;
        const d95 = (winner.map50_95 !== null && fpRef.map50_95 !== null) ? (winner.map50_95 - fpRef.map50_95) : null;

        const partsHtml = [];
        const partsMd = [];
        if (d50 !== null) {
          partsHtml.push(`ΔmAP@0.5 <span class="hl-num">${d50 >= 0 ? "+" : ""}${d50.toFixed(5)}</span>`);
          partsMd.push(`ΔmAP@0.5 **${d50 >= 0 ? "+" : ""}${d50.toFixed(5)}**`);
        }
        if (d95 !== null) {
          partsHtml.push(`ΔmAP50-95 <span class="hl-num">${d95 >= 0 ? "+" : ""}${d95.toFixed(5)}</span>`);
          partsMd.push(`ΔmAP@0.5:0.95 **${d95 >= 0 ? "+" : ""}${d95.toFixed(5)}**`);
        }

        const int8ByPrec = new Map();
        filteredRows.forEach(r => {
          if (/int8/i.test(r.tag) && r[accKey] !== null) {
            const pk = getPrecisionKey(r);
            if (!int8ByPrec.has(pk)) int8ByPrec.set(pk, r);
          }
        });
        let calibHtml = "", calibMd = "";
        if (int8ByPrec.size >= 2) {
          const cands = [...int8ByPrec.entries()].map(([pk, r]) => ({
            pk,
            rec: r,
            loss: Math.max(0, fpRef[accKey] - r[accKey])
          })).sort((a, b) => a.loss - b.loss);
          const bestCal = cands[0];
          const worstCal = cands[cands.length - 1];
          if (worstCal.loss > bestCal.loss + 1e-6) {
            const ratio = bestCal.loss > 1e-7 ? (worstCal.loss / bestCal.loss) : null;
            const bestName = bestCal.pk.replace(/_/g, " ");
            const worstName = worstCal.pk.replace(/_/g, " ");
            if (ratio && ratio >= 1.2) {
              calibHtml = `；多校准策略对比中，<strong>${esc(bestName)}</strong> 掉点仅为 <strong>${esc(worstName)}</strong> 的 <span class="hl-pos">1/${ratio.toFixed(1)}</span>（损失小 <span class="hl-pos">${ratio.toFixed(1)}×</span>）`;
              calibMd = `；INT8 校准对比中，**${bestName}** 精度损失比 ${worstName} 小 **${ratio.toFixed(1)}×**`;
            } else {
              calibHtml = `；多校准策略中 <strong>${esc(bestName)}</strong> 保真度更优`;
              calibMd = `；INT8 校准对比中 **${bestName}** 保真度更优`;
            }
          }
        }

        const badgeVal = d95 !== null ? `${d95 >= 0 ? "+" : ""}${d95.toFixed(4)}` : (d50 !== null ? `${d50 >= 0 ? "+" : ""}${d50.toFixed(4)}` : "mAP");
        insights.push({
          id: "accuracy",
          color: "var(--neu)",
          title: "精度保真",
          badge: `Δ ${badgeVal}`,
          html: `相对高精度基准 <strong>${esc(getShortLabel(fpRef, false))}</strong>，最优方案 ${partsHtml.join("、")}${calibHtml}。`,
          markdown: `**精度保真**：相对高精度基准 ${fpRef.tag}，${winner.tag} ${partsMd.join("、")}${calibMd}。`
        });
      }
    }

    return insights;
  }

  function buildMarkdown(filteredRows, allRows, weights, baselineId) {
    const rows = filteredRows.slice();
    scoreRows(rows, weights);
    rows.sort((a, b) => b.score - a.score);
    const winner = rows[0];
    const baseline = pickBaseline(rows, baselineId);
    const insights = computeInsights(rows, allRows, winner, baseline);

    const head = "| " + TABLE_COLS.map(c => c.label).join(" | ") + " |";
    const sep = "| " + TABLE_COLS.map((_, i) => i === 0 ? ":---" : "---:").join(" | ") + " |";
    const body = rows.map(r => "| " + TABLE_COLS.map(c => c.key === "tag" ? `${r.tag} (${r.power_mode})` : fmt(r[c.key], c.key)).join(" | ") + " |").join("\n");

    let md = [head, sep, body].join("\n");
    if (insights.length > 0) {
      md += "\n\n### 工程诊断\n" + insights.map(ins => `- ${ins.markdown}`).join("\n");
    }
    return md;
  }

  function buildCSV(filteredRows, weights) {
    const rows = filteredRows.slice();
    scoreRows(rows, weights);
    rows.sort((a, b) => b.score - a.score);
    const csvCell = v => {
      if (v === null || v === undefined) return "";
      const s = String(v);
      return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ["tag", "power_mode", ...TABLE_COLS.slice(1).map(c => c.key)].join(",");
    const body = rows.map(r => [r.tag, r.power_mode, ...TABLE_COLS.slice(1).map(c => r[c.key] ?? "")].map(csvCell).join(",")).join("\n");
    return head + "\n" + body;
  }

  TV.analytics = {
    normSeries,
    scoreRows,
    pickBaseline,
    computeDelta,
    computeInsights,
    buildMarkdown,
    buildCSV,
  };
})(window.TRTViewer = window.TRTViewer || {});
