/* ============================================================================
 * src/app.js · State Management, Dashboard Rendering & Event Wiring
 * ============================================================================ */
(function (TV) {
  "use strict";

  const { PRESETS, METRICS_META, TABLE_COLS, DEMO_DUAL_POWER, DEMO_MATRIX_15W } = TV.config;
  const {
    esc, fmt, getModelFamily, getRuntimeKind, runtimeGlyphHtml,
    getModelColor, resetColorCache, powerRank, powerChipClass,
    parseCSV, ingestItems
  } = TV.parser;
  const {
    scoreRows, pickBaseline, computeDelta, computeInsights,
    buildMarkdown, buildCSV
  } = TV.analytics;
  const {
    initScatterSelectors, renderScatter, renderRightPanel, hideTooltip
  } = TV.charts;

  const state = {
    records: [],
    sortKey: "score",
    sortDir: "desc",
    weights: { ...PRESETS.balanced },
    activePowerMode: "ALL",
    activeRightTab: "breakdown", // 'breakdown' | 'delta' | 'score'
    deltaTargetId: "",
    hoveredId: null,
  };

  let toastTimer = null;

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  function getPowerModes() {
    const modes = [...new Set(state.records.map(r => r.power_mode))];
    modes.sort((a, b) => powerRank(a, state.records) - powerRank(b, state.records));
    return modes;
  }

  function getFiltered() {
    if (!state.activePowerMode || state.activePowerMode === "ALL") return state.records.slice();
    return state.records.filter(r => r.power_mode === state.activePowerMode);
  }

  function refreshSelectors() {
    const modes = getPowerModes();
    if (state.activePowerMode !== "ALL" && !modes.includes(state.activePowerMode)) {
      state.activePowerMode = "ALL";
    }

    const seg = document.getElementById("power-segmented");
    const btnItems = [{ val: "ALL", label: "全部", count: state.records.length }]
      .concat(modes.map(m => ({
        val: m,
        label: m,
        count: state.records.filter(r => r.power_mode === m).length
      })));
    seg.innerHTML = btnItems.map(item => `
      <button type="button" data-power="${esc(item.val)}" class="${state.activePowerMode === item.val ? "active nv-active" : ""}">
        ${esc(item.label)}<span class="seg-count">${item.count}</span>
      </button>
    `).join("");
    seg.querySelectorAll("button").forEach(btn => {
      btn.addEventListener("click", () => {
        state.activePowerMode = btn.dataset.power;
        refreshSelectors();
        render();
      });
    });

    const bs = document.getElementById("baseline-select");
    const prevBs = bs.value;
    const list = getFiltered();
    bs.innerHTML = `<option value="">自动（FP16 / FP32 首项）</option>` +
      list.map(r => `<option value="${r.id}">${esc(r.tag)} [${esc(r.power_mode)}]</option>`).join("");
    if (list.some(r => String(r.id) === prevBs)) bs.value = prevBs;
    else bs.value = "";
  }

  function setHoverHighlight(id) {
    if (state.hoveredId === id) return;
    state.hoveredId = id;
    const hasHover = id !== null && id !== undefined;
    const targetRec = hasHover ? state.records.find(r => r.id === id) : null;
    const targetFamily = targetRec ? getModelFamily(targetRec) : null;

    document.querySelectorAll("#scatter .scatter-node").forEach(el => {
      const nid = Number(el.dataset.id);
      el.classList.toggle("is-hovered", hasHover && nid === id);
      el.classList.toggle("is-dimmed", hasHover && nid !== id);
    });
    document.querySelectorAll("#scatter .scatter-traj").forEach(el => {
      const fam = el.dataset.family;
      el.classList.toggle("is-hovered", hasHover && fam === targetFamily);
      el.classList.toggle("is-dimmed", hasHover && fam !== targetFamily);
    });
    document.querySelectorAll("#right-panel .bar-row").forEach(el => {
      const nid = Number(el.dataset.id);
      el.classList.toggle("is-hovered", hasHover && nid === id);
      el.classList.toggle("is-dimmed", hasHover && nid !== id);
    });
    document.querySelectorAll("#data-table tbody tr").forEach(el => {
      const nid = Number(el.dataset.id);
      el.classList.toggle("is-hovered", hasHover && nid === id);
      el.classList.toggle("is-dimmed", hasHover && nid !== id);
    });
    const wb = document.getElementById("winner-banner");
    if (wb) {
      const wid = Number(wb.dataset.winnerId);
      wb.classList.toggle("is-hovered", hasHover && wid === id);
    }
  }

  function renderWinner(rows, winner, baseline) {
    const el = document.getElementById("winner-banner");
    el.dataset.winnerId = winner.id;
    const color = getModelColor(winner);
    const isSelfBaseline = baseline && baseline.id === winner.id;

    const hasMultiRt = new Set(rows.map(getRuntimeKind)).size >= 2;
    const candidateKeys = hasMultiRt
      ? ["total_ms", "vmhwm_mb", "qps", "map50_95", "power_w", "size_mb", "infer_ms", "map50"]
      : ["qps", "total_ms", "map50_95", "size_mb", "power_w", "infer_ms", "vmhwm_mb", "map50"];

    const picked = [];
    for (const k of candidateKeys) {
      if (picked.length >= 5) break;
      if (winner[k] !== null) {
        if (k === "map50" && picked.includes("map50_95")) continue;
        picked.push(k);
      }
    }

    const kpiHtml = picked.map(k => {
      const meta = METRICS_META[k];
      const valText = `${fmt(winner[k], k)}${meta.unit ? `<span class="kpi-unit">${meta.unit}</span>` : ""}`;
      let deltaBadge = `<span class="kpi-delta neu">—</span>`;
      if (isSelfBaseline) {
        deltaBadge = `<span class="kpi-delta neu">当前基线</span>`;
      } else if (baseline && baseline[k] !== null) {
        const d = computeDelta(winner[k], baseline[k], k);
        if (d) deltaBadge = `<span class="kpi-delta ${d.cls}">${d.text} 较基线</span>`;
      } else if (baseline) {
        deltaBadge = `<span class="kpi-delta neu">基线缺失</span>`;
      }
      return `
        <div class="kpi-box">
          <div class="kpi-label">${meta.label}</div>
          <div class="kpi-val">${valText}</div>
          ${deltaBadge}
        </div>
      `;
    }).join("");

    el.innerHTML = `
      <div class="winner-info">
        <div class="winner-kicker">
          <span class="winner-tag-pill"><span class="pill-dot" aria-hidden="true"></span>推荐方案</span>
          <span class="winner-score">综合得分 <strong>${winner.score.toFixed(1)}</strong> / 100</span>
        </div>
        <div class="winner-title-row">
          ${runtimeGlyphHtml(winner, color)}
          <span class="winner-name">${esc(winner.tag)}</span>
          <span class="chip ${powerChipClass(winner.power_mode)}">${esc(winner.power_mode)}</span>
        </div>
        <div class="winner-meta">
          ${esc(winner.runtime)} · 基线 <span class="mono">${baseline ? esc(baseline.tag) : "—"}</span>${baseline ? ` (${esc(baseline.power_mode)})` : ""}
        </div>
      </div>
      <div class="winner-kpis">${kpiHtml}</div>
    `;
  }

  function renderInsights(insights) {
    const strip = document.getElementById("insights-strip");
    if (!insights.length) {
      strip.classList.add("hidden");
      strip.innerHTML = "";
      return;
    }
    strip.classList.remove("hidden");
    strip.innerHTML = insights.map(ins => `
      <div class="insight-card">
        <div class="insight-head">
          <span class="insight-title">
            <span class="insight-dot" style="background:${ins.color}"></span>
            ${esc(ins.title)}
          </span>
          <span class="insight-badge">${esc(ins.badge)}</span>
        </div>
        <div class="insight-body">${ins.html}</div>
      </div>
    `).join("");
  }

  function renderTable(rows, winnerId) {
    document.getElementById("row-count").textContent = `${rows.length} 条记录 · 点击表头排序`;
    const bestMap = {};
    TABLE_COLS.forEach(c => {
      if (c.key === "tag") return;
      const vals = rows.map(r => r[c.key]).filter(v => v !== null);
      if (!vals.length) return;
      const dir = METRICS_META[c.key]?.dir || "max";
      bestMap[c.key] = dir === "max" ? Math.max(...vals) : Math.min(...vals);
    });

    const sorted = rows.slice().sort((a, b) => {
      if (state.sortKey === "tag") return state.sortDir === "asc" ? a.tag.localeCompare(b.tag) : b.tag.localeCompare(a.tag);
      const av = a[state.sortKey], bv = b[state.sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return state.sortDir === "asc" ? av - bv : bv - av;
    });

    const tbl = document.getElementById("data-table");
    tbl.innerHTML = `
      <thead>
        <tr>
          ${TABLE_COLS.map(c => `<th data-sort="${c.key}">${c.label}${state.sortKey === c.key ? (state.sortDir === "asc" ? " ↑" : " ↓") : ""}</th>`).join("")}
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${sorted.map(r => {
          const color = getModelColor(r);
          return `
            <tr data-id="${r.id}" class="${r.id === winnerId ? "is-winner" : ""}">
              <td>
                <span class="row-name-cell">
                  ${runtimeGlyphHtml(r, color)}
                  <span class="row-tag">${esc(r.tag)}</span>
                  <span class="chip ${powerChipClass(r.power_mode)}">${esc(r.power_mode)}</span>
                </span>
              </td>
              ${TABLE_COLS.slice(1).map(c => {
                const v = r[c.key];
                const isBest = v !== null && bestMap[c.key] !== undefined && Math.abs(v - bestMap[c.key]) < 1e-9;
                return `<td class="${isBest ? "best" : ""}">${fmt(v, c.key)}</td>`;
              }).join("")}
              <td><button class="del-btn" data-del="${r.id}">移除</button></td>
            </tr>
          `;
        }).join("")}
      </tbody>
    `;

    tbl.querySelectorAll("th[data-sort]").forEach(th => {
      th.addEventListener("click", () => {
        const k = th.dataset.sort;
        if (state.sortKey === k) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else { state.sortKey = k; state.sortDir = METRICS_META[k]?.dir === "min" ? "asc" : "desc"; }
        render();
      });
    });

    tbl.querySelectorAll("tbody tr").forEach(tr => {
      const id = Number(tr.dataset.id);
      tr.addEventListener("mouseenter", () => setHoverHighlight(id));
      tr.addEventListener("mouseleave", () => setHoverHighlight(null));
    });

    tbl.querySelectorAll("button[data-del]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const id = Number(btn.dataset.del);
        state.records = state.records.filter(r => r.id !== id);
        setHoverHighlight(null);
        refreshSelectors();
        render();
      });
    });
  }

  function render() {
    const hasData = state.records.length > 0;
    document.getElementById("empty-stage").classList.toggle("hidden", hasData);
    document.getElementById("dashboard").classList.toggle("hidden", !hasData);
    document.getElementById("demo-switcher").classList.toggle("hidden", !hasData);
    document.getElementById("import-more-btn").classList.toggle("hidden", !hasData);
    document.getElementById("copy-md-btn").classList.toggle("hidden", !hasData);
    document.getElementById("export-csv-btn").classList.toggle("hidden", !hasData);
    document.getElementById("clear-btn").classList.toggle("hidden", !hasData);

    const badge = document.getElementById("status-badge");
    badge.classList.toggle("hidden", !hasData);
    if (!hasData) return;

    const rows = getFiltered();
    badge.textContent = `${rows.length}/${state.records.length} runs`;
    if (rows.length === 0) return;

    scoreRows(rows, state.weights);
    const ranked = rows.slice().sort((a, b) => b.score - a.score);
    const winner = ranked[0];
    const baselineId = document.getElementById("baseline-select").value;
    const baseline = pickBaseline(rows, baselineId);
    const insights = computeInsights(rows, state.records, winner, baseline);

    renderWinner(rows, winner, baseline);
    renderScatter(rows, winner.id, baseline, setHoverHighlight);
    renderRightPanel({
      activeTab: state.activeRightTab,
      rows,
      winner,
      baseline,
      deltaTargetId: state.deltaTargetId,
      onTargetChange: (val) => { state.deltaTargetId = val; render(); },
      onHover: setHoverHighlight,
    });
    renderInsights(insights);
    renderTable(rows, winner.id);
  }

  async function handleFiles(fileList) {
    let added = 0, skipped = 0;
    for (const file of fileList) {
      try {
        const text = await file.text();
        let items = [];
        if (file.name.toLowerCase().endsWith(".csv")) {
          items = parseCSV(text);
        } else {
          const parsed = JSON.parse(text);
          items = Array.isArray(parsed) ? parsed : [parsed];
        }
        const n = ingestItems(state.records, items, file.name);
        if (n > 0) added += n;
        else skipped++;
      } catch (_) {
        skipped++;
      }
    }
    if (added > 0) {
      showToast(`已载入 ${added} 条记录${skipped ? `（跳过 ${skipped} 个无效文件）` : ""} · 共 ${state.records.length} 条`);
    } else {
      showToast(`未识别到有效基准数据（跳过 ${skipped} 个文件）`);
    }
    refreshSelectors();
    render();
  }

  function loadDemoData(kind = "dualpower") {
    state.records = [];
    resetColorCache();
    state.activePowerMode = "ALL";
    state.deltaTargetId = "";
    const isMatrix = kind === "matrix15w";
    const src = isMatrix ? DEMO_MATRIX_15W : DEMO_DUAL_POWER;
    ingestItems(state.records, src, isMatrix ? "demo_15w_matrix.json" : "demo_dual_power.json");
    refreshSelectors();
    render();
    showToast(isMatrix
      ? "已载入 15W 全栈矩阵示例（ORT / PY TRT / C++ blobFromImage / C++ NoDNN，共 8 条）"
      : "已载入 Jetson Orin Nano 双功耗档示例（15W + MAXN_SUPER，共 8 条）");
  }

  async function copyTextSafe(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  }

  function updateRangeTrack(input) {
    const pct = ((Number(input.value) - Number(input.min || 0)) / (Number(input.max || 100) - Number(input.min || 0))) * 100;
    input.style.background = `linear-gradient(to right, var(--nv-green) 0%, var(--nv-green) ${pct}%, var(--line-strong) ${pct}%, var(--line-strong) 100%)`;
  }

  function syncSliders() {
    [["w-acc", "acc"], ["w-lat", "lat"], ["w-mem", "mem"], ["w-pwr", "pwr"], ["w-size", "size"]].forEach(([id, k]) => {
      const inp = document.getElementById(id);
      inp.value = state.weights[k];
      document.getElementById(id + "-val").textContent = state.weights[k];
      updateRangeTrack(inp);
    });
  }

  function init() {
    const fileInput = document.getElementById("file-input");
    const dropzone = document.getElementById("dropzone");
    const dragOverlay = document.getElementById("drag-overlay");

    document.getElementById("pick-btn").addEventListener("click", e => { e.stopPropagation(); fileInput.click(); });
    document.getElementById("demo-matrix-btn").addEventListener("click", e => { e.stopPropagation(); loadDemoData("matrix15w"); });
    document.getElementById("demo-btn").addEventListener("click", e => { e.stopPropagation(); loadDemoData("dualpower"); });
    document.getElementById("demo-switcher").addEventListener("change", e => {
      if (e.target.value) {
        loadDemoData(e.target.value);
        e.target.value = "";
      }
    });
    document.getElementById("import-more-btn").addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("click", e => { if (e.target.tagName !== "BUTTON") fileInput.click(); });

    fileInput.addEventListener("change", () => {
      if (fileInput.files.length) handleFiles(fileInput.files);
      fileInput.value = "";
    });

    // Global drag & drop support
    let dragDepth = 0;
    window.addEventListener("dragenter", e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      if (state.records.length > 0) dragOverlay.classList.remove("hidden");
      else dropzone.classList.add("dragover");
    });
    window.addEventListener("dragover", e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
      e.preventDefault();
    });
    window.addEventListener("dragleave", e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        dragOverlay.classList.add("hidden");
        dropzone.classList.remove("dragover");
      }
    });
    window.addEventListener("drop", e => {
      e.preventDefault();
      dragDepth = 0;
      dragOverlay.classList.add("hidden");
      dropzone.classList.remove("dragover");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        handleFiles(e.dataTransfer.files);
      }
    });

    // Presets
    document.querySelectorAll(".preset-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".preset-btn").forEach(b => b.classList.remove("active", "nv-active"));
        btn.classList.add("active", "nv-active");
        state.weights = { ...PRESETS[btn.dataset.preset] };
        syncSliders();
        render();
      });
    });

    // Weight drawer toggle
    const weightToggleBtn = document.getElementById("weight-toggle-btn");
    const weightsDrawer = document.getElementById("weights-drawer");
    weightToggleBtn.addEventListener("click", () => {
      const open = weightsDrawer.classList.toggle("hidden") === false;
      weightToggleBtn.classList.toggle("open", open);
      weightToggleBtn.setAttribute("aria-expanded", String(open));
    });

    // Sliders
    [["w-acc", "acc"], ["w-lat", "lat"], ["w-mem", "mem"], ["w-pwr", "pwr"], ["w-size", "size"]].forEach(([id, k]) => {
      const inp = document.getElementById(id);
      inp.addEventListener("input", e => {
        state.weights[k] = Number(e.target.value);
        document.getElementById(id + "-val").textContent = state.weights[k];
        updateRangeTrack(inp);
        document.querySelectorAll(".preset-btn").forEach(b => b.classList.remove("active", "nv-active"));
        render();
      });
    });

    // Right 3-Tab switch
    document.querySelectorAll("#right-tabs .tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        state.activeRightTab = btn.dataset.tab;
        document.querySelectorAll("#right-tabs .tab-btn").forEach(b => {
          const isAct = b === btn;
          b.classList.toggle("active", isAct);
          b.setAttribute("aria-selected", String(isAct));
        });
        hideTooltip();
        render();
      });
    });

    // Selectors
    document.getElementById("baseline-select").addEventListener("change", render);
    document.getElementById("scatter-x").addEventListener("change", render);
    document.getElementById("scatter-y").addEventListener("change", render);
    document.getElementById("scatter-size").addEventListener("change", render);

    // Topbar actions
    document.getElementById("clear-btn").addEventListener("click", () => {
      state.records = [];
      state.activePowerMode = "ALL";
      state.deltaTargetId = "";
      setHoverHighlight(null);
      hideTooltip();
      render();
      showToast("已清空全部数据");
    });

    document.getElementById("copy-md-btn").addEventListener("click", async () => {
      const baselineId = document.getElementById("baseline-select").value;
      const md = buildMarkdown(getFiltered(), state.records, state.weights, baselineId);
      const ok = await copyTextSafe(md);
      showToast(ok ? "已复制 Markdown 表格与工程诊断到剪贴板" : "复制失败，请检查剪贴板权限");
    });

    document.getElementById("export-csv-btn").addEventListener("click", () => {
      const csv = buildCSV(getFiltered(), state.weights);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "trt_bench_comparison.csv";
      a.click();
      URL.revokeObjectURL(a.href);
      showToast("已导出 trt_bench_comparison.csv");
    });

    // Theme toggle
    const themeBtn = document.getElementById("theme-btn");
    function applyTheme(light) {
      document.documentElement.classList.toggle("light", light);
      const label = light ? "切换深色模式" : "切换浅色模式";
      themeBtn.title = label;
      themeBtn.setAttribute("aria-label", label);
      const sunIcon = themeBtn.querySelector(".theme-icon-sun");
      const moonIcon = themeBtn.querySelector(".theme-icon-moon");
      if (sunIcon) sunIcon.classList.toggle("hidden", light);
      if (moonIcon) moonIcon.classList.toggle("hidden", !light);
      try { localStorage.setItem("trt_bench_theme", light ? "light" : "dark"); } catch (_) {}
    }
    try {
      if (localStorage.getItem("trt_bench_theme") === "light") applyTheme(true);
    } catch (_) {}
    themeBtn.addEventListener("click", () => {
      applyTheme(!document.documentElement.classList.contains("light"));
    });

    initScatterSelectors();
    syncSliders();
  }

  TV.app = { state, init, render, loadDemoData, handleFiles };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window.TRTViewer = window.TRTViewer || {});
