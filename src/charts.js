/* ============================================================================
 * src/charts.js · Pareto Frontier SVG, 3-Tab Decision View & Shared Tooltip
 * ============================================================================ */
(function (TV) {
  "use strict";

  const { METRICS_META } = TV.config;
  const {
    esc, fmt, fmtTick, getModelFamily, getRuntimeKind, getPrecisionKey,
    runtimeGlyphHtml, getShortLabel, getModelColor, powerRank, powerChipClass
  } = TV.parser;
  const { computeDelta } = TV.analytics;

  let tooltipEl = null;

  function getTooltipEl() {
    if (!tooltipEl) tooltipEl = document.getElementById("tooltip");
    return tooltipEl;
  }

  function showTooltip(html, clientX, clientY) {
    const el = getTooltipEl();
    if (!el) return;
    el.innerHTML = html;
    el.classList.add("visible");
    positionTooltip(clientX, clientY);
  }

  function positionTooltip(clientX, clientY) {
    const el = getTooltipEl();
    if (!el) return;
    const pad = 14;
    const rect = el.getBoundingClientRect();
    let left = clientX + pad;
    let top = clientY + pad;
    if (left + rect.width > window.innerWidth - 10) {
      left = Math.max(10, clientX - rect.width - pad);
    }
    if (top + rect.height > window.innerHeight - 10) {
      top = Math.max(10, clientY - rect.height - pad);
    }
    el.style.left = left + "px";
    el.style.top = top + "px";
  }

  function hideTooltip() {
    const el = getTooltipEl();
    if (el) el.classList.remove("visible");
  }

  function initScatterSelectors() {
    const opts = Object.entries(METRICS_META).map(([k, m]) => {
      const arrow = m.dir === "max" ? "↑" : "↓";
      const unit = m.unit ? ` (${m.unit})` : "";
      return `<option value="${k}">${m.label}${unit} ${arrow}</option>`;
    }).join("");
    const sx = document.getElementById("scatter-x");
    const sy = document.getElementById("scatter-y");
    sx.innerHTML = opts;
    sy.innerHTML = opts;
    sx.value = "total_ms";
    sy.value = "map50_95";
  }

  function textVisualWidth(str) {
    let w = 0;
    for (const ch of String(str)) {
      w += ch.charCodeAt(0) > 255 ? 1.8 : 1.0;
    }
    return w;
  }

  function rectOverlapArea(a, b) {
    const ox = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
    const oy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
    return ox * oy;
  }

  function renderScatter(rows, winnerId, baseline, onHover) {
    const xKey = document.getElementById("scatter-x").value;
    const yKey = document.getElementById("scatter-y").value;
    const sizeKey = document.getElementById("scatter-size").value;
    const xMeta = METRICS_META[xKey];
    const yMeta = METRICS_META[yKey];
    const xMaxBetter = xMeta.dir === "max";
    const yMaxBetter = yMeta.dir === "max";

    const wrap = document.getElementById("scatter");
    const legendEl = document.getElementById("scatter-legend");
    const metaHintEl = document.getElementById("scatter-meta-hint");

    const pts = rows.filter(r => r[xKey] !== null && r[yKey] !== null);
    if (pts.length === 0) {
      wrap.innerHTML = `<div class="empty-hint">当前所选指标（${xMeta.label} / ${yMeta.label}）数据不足，请切换坐标轴</div>`;
      legendEl.innerHTML = "";
      metaHintEl.textContent = "";
      return;
    }

    // Compute 2D Pareto frontier
    const paretoIds = new Set();
    for (const a of pts) {
      const dominated = pts.some(b => {
        if (b.id === a.id) return false;
        const xGe = xMaxBetter ? b[xKey] >= a[xKey] : b[xKey] <= a[xKey];
        const yGe = yMaxBetter ? b[yKey] >= a[yKey] : b[yKey] <= a[yKey];
        const xGt = xMaxBetter ? b[xKey] > a[xKey] : b[xKey] < a[xKey];
        const yGt = yMaxBetter ? b[yKey] > a[yKey] : b[yKey] < a[yKey];
        return xGe && yGe && (xGt || yGt);
      });
      if (!dominated) paretoIds.add(a.id);
    }

    // Bubble radius mapping
    const sizeVals = sizeKey !== "none" ? pts.map(p => p[sizeKey]).filter(v => v !== null) : [];
    const hasSizeScale = sizeKey !== "none" && sizeVals.length >= 2;
    const sMin = hasSizeScale ? Math.min(...sizeVals) : 0;
    const sMax = hasSizeScale ? Math.max(...sizeVals) : 1;
    const getRadius = (p) => {
      if (!hasSizeScale || p[sizeKey] === null || sMax - sMin < 1e-9) {
        return p.id === winnerId ? 7.5 : 6;
      }
      const t = (p[sizeKey] - sMin) / (sMax - sMin);
      return 5.5 + t * 6.5;
    };

    const W = 580, H = 304;
    const padL = 62, padR = 28, padT = 26, padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xs = pts.map(p => p[xKey]);
    const ys = pts.map(p => p[yKey]);
    let xMin = Math.min(...xs), xMax = Math.max(...xs);
    let yMin = Math.min(...ys), yMax = Math.max(...ys);
    const xPad = Math.max((xMax - xMin) * 0.18, xMeta.dec >= 4 ? 0.0006 : (Math.abs(xMax) > 10 ? 1.5 : 0.6));
    const yPad = Math.max((yMax - yMin) * 0.24, yMeta.dec >= 4 ? 0.0005 : (Math.abs(yMax) > 10 ? 1.5 : 0.6));

    if (xMin >= 0 && xMeta.dec < 4) xMin = Math.max(0, xMin - xPad); else xMin -= xPad;
    xMax += xPad;
    if (yMin >= 0 && yMeta.dec < 4) yMin = Math.max(0, yMin - yPad); else yMin -= yPad;
    yMax += yPad;

    const sx = v => padL + ((v - xMin) / (xMax - xMin)) * plotW;
    const sy = v => H - padB - ((v - yMin) / (yMax - yMin)) * plotH;

    // Ideal quadrant gradient & dynamic badge
    const gradX1 = xMaxBetter ? "100%" : "0%";
    const gradY1 = yMaxBetter ? "0%" : "100%";
    const gradX2 = xMaxBetter ? "38%" : "62%";
    const gradY2 = yMaxBetter ? "62%" : "38%";
    const arrowChar = xMaxBetter ? (yMaxBetter ? "↗" : "↘") : (yMaxBetter ? "↖" : "↙");
    const idealText = `${arrowChar} ${xMeta.goodWord} · ${yMeta.goodWord}`;
    const idealW = textVisualWidth(idealText) * 6.2 + 12;
    const idealAnchor = xMaxBetter ? "end" : "start";
    const idealX = xMaxBetter ? (W - padR - 8) : (padL + 8);
    const idealY = yMaxBetter ? (padT + 16) : (H - padB - 10);
    const idealBox = {
      x1: xMaxBetter ? idealX - idealW : idealX,
      x2: xMaxBetter ? idealX : idealX + idealW,
      y1: idealY - 12,
      y2: idealY + 4
    };

    const gridLines = [];
    for (let i = 0; i <= 4; i++) {
      const gx = xMin + (xMax - xMin) * (i / 4);
      const gy = yMin + (yMax - yMin) * (i / 4);
      const px = sx(gx), py = sy(gy);
      gridLines.push(`<line x1="${px.toFixed(1)}" y1="${padT}" x2="${px.toFixed(1)}" y2="${H - padB}" stroke="var(--grid-line)" stroke-dasharray="2 4" />`);
      gridLines.push(`<text x="${px.toFixed(1)}" y="${H - padB + 16}" text-anchor="middle" fill="var(--muted)" font-family="var(--mono)" font-size="10">${fmtTick(gx, xKey)}</text>`);
      gridLines.push(`<line x1="${padL}" y1="${py.toFixed(1)}" x2="${W - padR}" y2="${py.toFixed(1)}" stroke="var(--grid-line)" stroke-dasharray="2 4" />`);
      gridLines.push(`<text x="${padL - 8}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" fill="var(--muted)" font-family="var(--mono)" font-size="10">${fmtTick(gy, yKey)}</text>`);
    }

    const paretoPts = pts.filter(p => paretoIds.has(p.id)).sort((a, b) => a[xKey] - b[xKey]);
    const paretoLine = paretoPts.length >= 2
      ? `<polyline fill="none" stroke="var(--nv-green)" stroke-width="1.25" stroke-dasharray="4 4" opacity="0.55" points="${paretoPts.map(p => `${sx(p[xKey]).toFixed(1)},${sy(p[yKey]).toFixed(1)}`).join(" ")}" />`
      : "";

    // Cross-power-mode trajectory arrows
    const uniquePowers = [...new Set(pts.map(p => p.power_mode))];
    const multiPower = uniquePowers.length >= 2;
    const trajSvgs = [];
    const markerDefs = [];
    if (multiPower) {
      const byFamily = new Map();
      pts.forEach(p => {
        const fam = getModelFamily(p);
        if (!byFamily.has(fam)) byFamily.set(fam, []);
        byFamily.get(fam).push(p);
      });
      let mIdx = 0;
      byFamily.forEach((group, fam) => {
        if (group.length < 2) return;
        group.sort((a, b) => powerRank(a.power_mode, rows) - powerRank(b.power_mode, rows));
        const color = getModelColor(group[0]);
        const mid = `arrow-${mIdx++}`;
        markerDefs.push(`
          <marker id="${mid}" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 1 1.5 L 7 4 L 1 6.5 z" fill="${color}" opacity="0.82"></path>
          </marker>
        `);
        for (let i = 0; i < group.length - 1; i++) {
          const p1 = group[i], p2 = group[i + 1];
          const x1 = sx(p1[xKey]), y1 = sy(p1[yKey]);
          const x2 = sx(p2[xKey]), y2 = sy(p2[yKey]);
          const dx = x2 - x1, dy = y2 - y1;
          const dist = Math.hypot(dx, dy);
          if (dist < 14) continue;
          const r1 = getRadius(p1) + 2;
          const r2 = getRadius(p2) + 5;
          const ux = dx / dist, uy = dy / dist;
          trajSvgs.push(`
            <line class="scatter-traj" data-family="${esc(fam)}"
              x1="${(x1 + ux * r1).toFixed(1)}" y1="${(y1 + uy * r1).toFixed(1)}"
              x2="${(x2 - ux * r2).toFixed(1)}" y2="${(y2 - uy * r2).toFixed(1)}"
              stroke="${color}" stroke-width="1.35" stroke-dasharray="3 3" opacity="0.58"
              marker-end="url(#${mid})" />
          `);
        }
      });
    }

    // Label placement with collision avoidance & boundary clamping
    const nodeObjs = pts.map(p => ({
      p,
      cx: sx(p[xKey]),
      cy: sy(p[yKey]),
      r: getRadius(p),
      color: getModelColor(p),
      isW: p.id === winnerId,
      isP: paretoIds.has(p.id),
      label: getShortLabel(p, multiPower),
    }));

    const placementOrder = nodeObjs.slice().sort((a, b) => {
      if (a.isW !== b.isW) return a.isW ? -1 : 1;
      if (a.isP !== b.isP) return a.isP ? -1 : 1;
      return b.p.score - a.p.score;
    });

    const dotBoxes = nodeObjs.map(n => ({
      x1: n.cx - n.r - 6, x2: n.cx + n.r + 6,
      y1: n.cy - n.r - 6, y2: n.cy + n.r + 6,
      id: n.p.id
    }));
    const placedBoxes = [];

    const safeL = padL + 4, safeR = W - padR - 4;
    const safeT = padT + 4, safeB = H - padB - 4;

    placementOrder.forEach(n => {
      const lw = textVisualWidth(n.label) * 6.8 + 10;
      const lh = 15;
      const r = n.r;
      const candidates = [
        { dx: 0,           dy: -(r + 12), anchor: "middle" },
        { dx: r + 9,       dy: 3,         anchor: "start"  },
        { dx: -(r + 9),    dy: 3,         anchor: "end"    },
        { dx: 0,           dy: r + 18,    anchor: "middle" },
        { dx: r + 9,       dy: -(r + 9),  anchor: "start"  },
        { dx: -(r + 9),    dy: -(r + 9),  anchor: "end"    },
        { dx: r + 9,       dy: r + 13,    anchor: "start"  },
        { dx: -(r + 9),    dy: r + 13,    anchor: "end"    },
        { dx: 0,           dy: -(r + 27), anchor: "middle" },
        { dx: 0,           dy: r + 32,    anchor: "middle" },
        { dx: r + 24,      dy: -(r + 14), anchor: "start"  },
        { dx: -(r + 24),   dy: -(r + 14), anchor: "end"    },
        { dx: r + 24,      dy: r + 20,    anchor: "start"  },
        { dx: -(r + 24),   dy: r + 20,    anchor: "end"    },
        { dx: r + 28,      dy: 3,         anchor: "start"  },
        { dx: -(r + 28),   dy: 3,         anchor: "end"    },
      ];

      let best = null;
      for (const c of candidates) {
        let tx = n.cx + c.dx;
        let ty = n.cy + c.dy;
        let x1, x2;
        if (c.anchor === "middle") { x1 = tx - lw / 2; x2 = tx + lw / 2; }
        else if (c.anchor === "start") { x1 = tx; x2 = tx + lw; }
        else { x1 = tx - lw; x2 = tx; }
        let y1 = ty - lh + 3, y2 = ty + 3;

        let outPen = 0;
        if (x1 < safeL) outPen += (safeL - x1) * 35;
        if (x2 > safeR) outPen += (x2 - safeR) * 35;
        if (y1 < safeT) outPen += (safeT - y1) * 35;
        if (y2 > safeB) outPen += (y2 - safeB) * 35;

        let shiftX = 0, shiftY = 0;
        if (x1 < safeL) shiftX = safeL - x1;
        else if (x2 > safeR) shiftX = safeR - x2;
        if (y1 < safeT) shiftY = safeT - y1;
        else if (y2 > safeB) shiftY = safeB - y2;

        x1 += shiftX; x2 += shiftX; tx += shiftX;
        y1 += shiftY; y2 += shiftY; ty += shiftY;

        const box = { x1, x2, y1, y2 };
        let cost = outPen + Math.hypot(c.dx, c.dy) * 0.35;
        for (const pb of placedBoxes) cost += rectOverlapArea(box, pb) * 14;
        for (const db of dotBoxes) cost += rectOverlapArea(box, db) * 16;
        cost += rectOverlapArea(box, idealBox) * 9;

        if (!best || cost < best.cost) {
          best = { cost, tx, ty, anchor: c.anchor, box };
        }
      }
      placedBoxes.push(best.box);
      n.labelPos = best;
    });

    const runtimeKindsPresent = new Set(pts.map(getRuntimeKind));
    const hasCppShapes = runtimeKindsPresent.has("cpp") || runtimeKindsPresent.has("nodnn");

    const dotsSvg = nodeObjs.map(n => {
      const { p, cx, cy, r, color, isW, isP, label, labelPos } = n;
      const kind = getRuntimeKind(p);
      const lcx = (labelPos.box.x1 + labelPos.box.x2) / 2;
      const lcy = (labelPos.box.y1 + labelPos.box.y2) / 2;
      const distToLabel = Math.hypot(lcx - cx, lcy - cy);
      const leader = distToLabel > r + 20
        ? `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${lcx.toFixed(1)}" y2="${lcy.toFixed(1)}" stroke="${color}" stroke-width="0.9" opacity="0.35" />`
        : "";
      const winnerRing = isW
        ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 5).toFixed(1)}" fill="none" stroke="var(--nv-green)" stroke-width="1.25" stroke-dasharray="2.5 2.5" opacity="0.85" />`
        : "";
      const paretoHalo = (!isW && isP)
        ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 3).toFixed(1)}" fill="none" stroke="${color}" stroke-width="1" opacity="0.35" />`
        : "";

      let shapeSvg = "";
      const fillOp = isP ? 0.92 : 0.72;
      if (hasCppShapes && kind === "nodnn") {
        const dr = r * 1.15;
        shapeSvg = `<polygon class="main-dot" points="${cx.toFixed(1)},${(cy - dr).toFixed(1)} ${(cx + dr).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + dr).toFixed(1)} ${(cx - dr).toFixed(1)},${cy.toFixed(1)}"
          fill="${color}" fill-opacity="${fillOp}" stroke="var(--surface)" stroke-width="1.6" />`;
      } else if (hasCppShapes && kind === "cpp") {
        const s = r * 1.62;
        shapeSvg = `<rect class="main-dot" x="${(cx - s / 2).toFixed(1)}" y="${(cy - s / 2).toFixed(1)}" width="${s.toFixed(1)}" height="${s.toFixed(1)}" rx="2.5"
          fill="${color}" fill-opacity="${fillOp}" stroke="var(--surface)" stroke-width="1.6" />`;
      } else {
        shapeSvg = `<circle class="main-dot" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}"
          fill="${color}" fill-opacity="${fillOp}" stroke="var(--surface)" stroke-width="1.6" />`;
      }

      return `
        <g class="scatter-node" data-id="${p.id}">
          ${leader}
          ${winnerRing}
          ${paretoHalo}
          ${shapeSvg}
          <text x="${labelPos.tx.toFixed(1)}" y="${labelPos.ty.toFixed(1)}"
            text-anchor="${labelPos.anchor}"
            fill="${isW ? "var(--text)" : "var(--text-2)"}" font-family="var(--mono)" font-size="10"
            font-weight="${isW ? 600 : 500}"
            style="paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-linejoin:round;">${esc(label)}</text>
        </g>
      `;
    }).join("");

    const xAxisText = `${xMeta.label}${xMeta.unit ? ` (${xMeta.unit})` : ""} ${xMaxBetter ? "→ 越右越优" : "← 越左越优"}`;
    const yAxisText = `${yMeta.label}${yMeta.unit ? ` (${yMeta.unit})` : ""} ${yMaxBetter ? "↑ 越高越优" : "↓ 越低越优"}`;

    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="帕累托前沿散点图">
        <defs>
          <linearGradient id="ideal-quad-grad" x1="${gradX1}" y1="${gradY1}" x2="${gradX2}" y2="${gradY2}">
            <stop offset="0%" stop-color="var(--nv-green)" stop-opacity="0.10" />
            <stop offset="100%" stop-color="var(--nv-green)" stop-opacity="0" />
          </linearGradient>
          ${markerDefs.join("")}
        </defs>
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="url(#ideal-quad-grad)" rx="4" />
        ${gridLines.join("")}
        <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--axis-line)" />
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="var(--axis-line)" />
        <text x="${idealX}" y="${idealY}" text-anchor="${idealAnchor}" fill="var(--nv-green)" opacity="0.80" font-size="10.5" font-weight="500">${esc(idealText)}</text>
        ${paretoLine}
        ${trajSvgs.join("")}
        ${dotsSvg}
        <text x="${(padL + W - padR) / 2}" y="${H - 8}" text-anchor="middle" fill="var(--muted)" font-size="11">${esc(xAxisText)}</text>
        <text x="14" y="${(padT + H - padB) / 2}" text-anchor="middle" fill="var(--muted)" font-size="11" transform="rotate(-90 14 ${(padT + H - padB) / 2})">${esc(yAxisText)}</text>
      </svg>
    `;

    wrap.querySelectorAll(".scatter-node").forEach(el => {
      const id = Number(el.dataset.id);
      const rec = pts.find(r => r.id === id);
      if (!rec) return;
      const buildTip = () => {
        const color = getModelColor(rec);
        const dx = baseline && baseline.id !== rec.id ? computeDelta(rec[xKey], baseline[xKey], xKey) : null;
        const dy = baseline && baseline.id !== rec.id ? computeDelta(rec[yKey], baseline[yKey], yKey) : null;
        const sizeRow = sizeKey !== "none" && rec[sizeKey] !== null
          ? `<div class="tt-row"><span class="tt-k">${METRICS_META[sizeKey].label} (气泡)</span><span class="tt-v">${fmt(rec[sizeKey], sizeKey)} ${METRICS_META[sizeKey].unit}</span></div>`
          : "";
        const badge = rec.id === winnerId ? "综合第一" : (paretoIds.has(rec.id) ? "帕累托前沿" : "被支配");
        return `
          <div class="tt-head">
            ${runtimeGlyphHtml(rec, color)}
            <span>${esc(rec.tag)}</span>
            <span class="chip">${esc(rec.power_mode)}</span>
          </div>
          <div class="tt-row">
            <span class="tt-k">${xMeta.label}</span>
            <span class="tt-v">${fmt(rec[xKey], xKey)}${xMeta.unit ? " " + xMeta.unit : ""}${dx ? ` <span class="tt-${dx.cls === "pos" ? "pos" : (dx.cls === "neg" ? "neg" : "")}">(${dx.text})</span>` : ""}</span>
          </div>
          <div class="tt-row">
            <span class="tt-k">${yMeta.label}</span>
            <span class="tt-v">${fmt(rec[yKey], yKey)}${yMeta.unit ? " " + yMeta.unit : ""}${dy ? ` <span class="tt-${dy.cls === "pos" ? "pos" : (dy.cls === "neg" ? "neg" : "")}">(${dy.text})</span>` : ""}</span>
          </div>
          ${sizeRow}
          <div class="tt-divider"></div>
          <div class="tt-row">
            <span class="tt-k">综合得分 / 状态</span>
            <span class="tt-v">${rec.score.toFixed(1)} · ${badge}</span>
          </div>
        `;
      };
      el.addEventListener("mouseenter", e => {
        onHover(id);
        showTooltip(buildTip(), e.clientX, e.clientY);
      });
      el.addEventListener("mousemove", e => positionTooltip(e.clientX, e.clientY));
      el.addEventListener("mouseleave", () => {
        onHover(null);
        hideTooltip();
      });
    });

    const seenPrec = new Set();
    const famLegend = [];
    const precNames = {
      FP32: "FP32", FP16: "FP16", INT8_Entropy2: "INT8 Entropy2", INT8_MinMax: "INT8 MinMax", INT8: "INT8"
    };
    pts.forEach(p => {
      const pk = getPrecisionKey(p);
      if (!seenPrec.has(pk)) {
        seenPrec.add(pk);
        famLegend.push(`<span class="legend-item"><span class="sq" style="background:${getModelColor(p)}"></span>${esc(precNames[pk] || getShortLabel(p, false))}</span>`);
      }
    });
    if (hasCppShapes) {
      famLegend.push(`<span class="legend-item"><svg class="rt-glyph" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="3.6" fill="var(--muted)"/></svg>PY/ORT</span>`);
      if (runtimeKindsPresent.has("cpp")) famLegend.push(`<span class="legend-item"><svg class="rt-glyph" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.4" fill="var(--muted)"/></svg>C++</span>`);
      if (runtimeKindsPresent.has("nodnn")) famLegend.push(`<span class="legend-item"><svg class="rt-glyph" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1.2 10.8,6 6,10.8 1.2,6" fill="var(--muted)"/></svg>NoDNN</span>`);
    }
    if (multiPower) {
      famLegend.push(`<span class="legend-item"><span style="display:inline-block;width:12px;border-top:1.5px dashed var(--muted)"></span>功耗跃迁</span>`);
    }
    legendEl.innerHTML = famLegend.join("");

    const bubbleHint = hasSizeScale
      ? `气泡 ${METRICS_META[sizeKey].short} (${fmt(sMin, sizeKey)}–${fmt(sMax, sizeKey)} ${METRICS_META[sizeKey].unit})`
      : "固定半径";
    metaHintEl.textContent = `${bubbleHint}`;
  }

  function renderBreakdownTab(container, rows, winnerId, onHover) {
    const items = rows.map(r => {
      const hasGpu = r.trt_gpu_ms !== null && r.infer_ms !== null;
      const hasInfer = r.infer_ms !== null;
      const hasTotal = r.total_ms !== null;
      const hasPrePostSplit = r.pre_ms !== null && r.post_ms !== null;

      if (!hasInfer && !hasTotal && r.trt_gpu_ms === null) return null;

      const pre = hasPrePostSplit ? Math.max(0, r.pre_ms) : 0;
      const post = hasPrePostSplit ? Math.max(0, r.post_ms) : 0;
      const prePost = hasPrePostSplit ? (pre + post) : (hasTotal && hasInfer ? Math.max(0, r.total_ms - r.infer_ms) : 0);

      if (hasGpu) {
        const gpu = Math.max(0, Math.min(r.trt_gpu_ms, r.infer_ms));
        const sched = Math.max(0, r.infer_ms - gpu);
        const total = Math.max(gpu + sched + prePost, hasTotal ? r.total_ms : r.infer_ms, 1e-6);
        const gpuPct = (gpu / total) * 100;
        return { rec: r, mode: "full", splitPP: hasPrePostSplit, gpu, sched, pre, post, prePost, total, gpuPct };
      } else if (hasInfer) {
        const inferRaw = Math.max(0, r.infer_ms);
        const total = Math.max(inferRaw + prePost, hasTotal ? r.total_ms : inferRaw, 1e-6);
        return { rec: r, mode: "fallback", splitPP: hasPrePostSplit, inferRaw, pre, post, prePost, total, gpuPct: null };
      } else if (r.trt_gpu_ms !== null) {
        const gpu = Math.max(0, r.trt_gpu_ms);
        return { rec: r, mode: "gpu_only", splitPP: false, gpu, sched: 0, pre: 0, post: 0, prePost: 0, total: Math.max(gpu, 1e-6), gpuPct: 100 };
      } else {
        const total = Math.max(r.total_ms, 1e-6);
        return { rec: r, mode: "total_only", splitPP: false, inferRaw: total, pre: 0, post: 0, prePost: 0, total, gpuPct: null };
      }
    }).filter(Boolean);

    if (items.length === 0) {
      container.innerHTML = `<div class="empty-hint">当前数据缺少延迟字段（total_ms / infer_ms / gpu_mean_ms）</div>`;
      return;
    }

    items.sort((a, b) => a.total - b.total);
    const maxTotal = Math.max(...items.map(it => it.total), 1e-6);
    const hasFallback = items.some(it => it.mode === "fallback" || it.mode === "total_only");
    const anySplitPP = items.some(it => it.splitPP);

    const legendHtml = `
      <div class="breakdown-legend">
        <span class="legend-item"><span class="sq" style="background:var(--seg-gpu)"></span>GPU 纯计算</span>
        <span class="legend-item"><span class="swatch-hatch"></span>调度 / 同步</span>
        ${anySplitPP
          ? `<span class="legend-item"><span class="sq" style="background:var(--seg-pre)"></span>前处理</span>
             <span class="legend-item"><span class="sq" style="background:var(--seg-post)"></span>后处理</span>`
          : `<span class="legend-item"><span class="sq" style="background:var(--seg-prepost)"></span>前后处理</span>`}
        ${hasFallback ? `<span class="legend-item"><span class="sq" style="background:var(--seg-infer-raw)"></span>推理总计 (未拆解)</span>` : ""}
      </div>
    `;

    const rowsHtml = items.map(it => {
      const r = it.rec;
      const color = getModelColor(r);
      const isW = r.id === winnerId;
      const scale = (it.total / maxTotal) * 100;

      const ppSegs = it.splitPP
        ? `${(it.pre / it.total) * scale > 0.1 ? `<div class="stacked-seg" style="width:${((it.pre / it.total) * scale).toFixed(2)}%;background:var(--seg-pre)"></div>` : ""}
           ${(it.post / it.total) * scale > 0.1 ? `<div class="stacked-seg" style="width:${((it.post / it.total) * scale).toFixed(2)}%;background:var(--seg-post)"></div>` : ""}`
        : `${(it.prePost / it.total) * scale > 0.1 ? `<div class="stacked-seg" style="width:${((it.prePost / it.total) * scale).toFixed(2)}%;background:var(--seg-prepost)"></div>` : ""}`;

      let segsHtml = "";
      if (it.mode === "full" || it.mode === "gpu_only") {
        const wGpu = (it.gpu / it.total) * scale;
        const wSched = (it.sched / it.total) * scale;
        segsHtml = `
          ${wGpu > 0.1 ? `<div class="stacked-seg" style="width:${wGpu.toFixed(2)}%;background:var(--seg-gpu)"></div>` : ""}
          ${wSched > 0.1 ? `<div class="stacked-seg seg-hatch" style="width:${wSched.toFixed(2)}%;"></div>` : ""}
          ${ppSegs}
        `;
      } else {
        const wInf = (it.inferRaw / it.total) * scale;
        segsHtml = `
          ${wInf > 0.1 ? `<div class="stacked-seg" style="width:${wInf.toFixed(2)}%;background:var(--seg-infer-raw)"></div>` : ""}
          ${ppSegs}
        `;
      }

      const gpuBadge = it.gpuPct !== null
        ? `<span class="gpu-share-badge ${it.gpuPct < 45 ? "low" : ""}">GPU ${it.gpuPct.toFixed(0)}%</span>`
        : `<span class="gpu-share-badge">未拆解</span>`;

      return `
        <div class="bar-row" data-id="${r.id}">
          <div class="bar-row-top">
            <div class="bar-row-name">
              ${runtimeGlyphHtml(r, color)}
              <span class="txt${isW ? " is-win" : ""}">${esc(r.tag)}</span>
              <span class="chip ${powerChipClass(r.power_mode)}">${esc(r.power_mode)}</span>
            </div>
            <div class="bar-row-val">
              ${gpuBadge}
              <span>${it.total.toFixed(2)} ms</span>
            </div>
          </div>
          <div class="stacked-track">${segsHtml}</div>
        </div>
      `;
    }).join("");

    container.innerHTML = `${legendHtml}<div class="bars-list">${rowsHtml}</div>`;

    container.querySelectorAll(".bar-row").forEach(el => {
      const id = Number(el.dataset.id);
      const it = items.find(x => x.rec.id === id);
      if (!it) return;
      const r = it.rec;
      const buildTip = () => {
        const color = getModelColor(r);
        const pctStr = v => `${((v / it.total) * 100).toFixed(1)}%`;
        const ppRows = it.splitPP
          ? `<div class="tt-row"><span class="tt-k"><span class="sq" style="background:var(--seg-pre)"></span>前处理 (pre)</span><span class="tt-v">${it.pre.toFixed(2)} ms (${pctStr(it.pre)})</span></div>
             <div class="tt-row"><span class="tt-k"><span class="sq" style="background:var(--seg-post)"></span>后处理 (post)</span><span class="tt-v">${it.post.toFixed(2)} ms (${pctStr(it.post)})</span></div>`
          : `<div class="tt-row"><span class="tt-k"><span class="sq" style="background:var(--seg-prepost)"></span>前后处理</span><span class="tt-v">${it.prePost.toFixed(2)} ms (${pctStr(it.prePost)})</span></div>`;

        let detailRows = "";
        if (it.mode === "full" || it.mode === "gpu_only") {
          detailRows = `
            <div class="tt-row"><span class="tt-k"><span class="sq" style="background:var(--seg-gpu)"></span>GPU 纯计算</span><span class="tt-v">${it.gpu.toFixed(2)} ms (${pctStr(it.gpu)})</span></div>
            <div class="tt-row"><span class="tt-k"><span class="swatch-hatch"></span>调度 / 同步开销</span><span class="tt-v">${it.sched.toFixed(2)} ms (${pctStr(it.sched)})</span></div>
            ${ppRows}
          `;
        } else {
          detailRows = `
            <div class="tt-row"><span class="tt-k"><span class="sq" style="background:var(--seg-infer-raw)"></span>实测 infer</span><span class="tt-v">${it.inferRaw.toFixed(2)} ms (${pctStr(it.inferRaw)})</span></div>
            ${ppRows}
            <div class="tt-note">缺失 trtexec GPU Compute 字段，已降级拆解</div>
          `;
        }
        return `
          <div class="tt-head">
            ${runtimeGlyphHtml(r, color)}
            <span>${esc(r.tag)}</span>
            <span class="chip">${esc(r.power_mode)}</span>
          </div>
          ${detailRows}
          <div class="tt-divider"></div>
          <div class="tt-row"><span class="tt-k">单帧端到端总耗时</span><span class="tt-v">${it.total.toFixed(2)} ms</span></div>
          <div class="tt-note">${esc(r.runtime)}</div>
        `;
      };
      el.addEventListener("mouseenter", e => {
        onHover(id);
        showTooltip(buildTip(), e.clientX, e.clientY);
      });
      el.addEventListener("mousemove", e => positionTooltip(e.clientX, e.clientY));
      el.addEventListener("mouseleave", () => {
        onHover(null);
        hideTooltip();
      });
    });
  }

  function renderDeltaTab(container, rows, winner, baseline, deltaTargetId, onTargetChange, onHover) {
    if (!baseline || rows.length < 2) {
      container.innerHTML = `<div class="empty-hint">需要至少 2 个方案才可绘制相对基线发散对比图</div>`;
      return;
    }

    let target = rows.find(r => String(r.id) === String(deltaTargetId));
    if (!target || target.id === baseline.id) {
      const ranked = rows.slice().sort((a, b) => b.score - a.score);
      target = ranked.find(r => r.id !== baseline.id) || winner;
    }

    const targetOpts = rows
      .filter(r => r.id !== baseline.id)
      .map(r => `<option value="${r.id}" ${r.id === target.id ? "selected" : ""}>${esc(getShortLabel(r, true))}${r.id === winner.id ? " (最优)" : ""}</option>`)
      .join("");

    const hasBothTotal = target.total_ms !== null && baseline.total_ms !== null;
    const latDimKey = hasBothTotal ? "total_ms" : "infer_ms";
    const latDimLabel = hasBothTotal ? "端到端延迟" : "推理延迟";

    const hasBothRam = target.ram_delta_mb !== null && baseline.ram_delta_mb !== null;
    const hasBothVmhwm = target.vmhwm_mb !== null && baseline.vmhwm_mb !== null;
    const hasBothSize = target.size_mb !== null && baseline.size_mb !== null;
    const ramIdentical = hasBothRam && Math.abs(target.ram_delta_mb - baseline.ram_delta_mb) < 1e-6;
    const vmhwmDiffers = hasBothVmhwm && Math.abs(target.vmhwm_mb - baseline.vmhwm_mb) > 5;

    let memDimKey = "size_mb", memDimLabel = "模型体积";
    if (ramIdentical && vmhwmDiffers) {
      memDimKey = "vmhwm_mb";
      memDimLabel = "峰值内存 VmHWM";
    } else if (hasBothRam) {
      memDimKey = "ram_delta_mb";
      memDimLabel = "RAM 增量";
    } else if (hasBothVmhwm) {
      memDimKey = "vmhwm_mb";
      memDimLabel = "峰值内存 VmHWM";
    }
    const extraMemNotes = [];
    if (memDimKey !== "vmhwm_mb" && vmhwmDiffers && Math.abs(baseline.vmhwm_mb) > 1e-9) {
      extraMemNotes.push(`VmHWM ${(((target.vmhwm_mb - baseline.vmhwm_mb) / baseline.vmhwm_mb) * 100).toFixed(1)}%`);
    }
    if (memDimKey !== "size_mb" && hasBothSize && Math.abs(target.size_mb - baseline.size_mb) > 0.05 && Math.abs(baseline.size_mb) > 1e-9) {
      extraMemNotes.push(`体积 ${(((target.size_mb - baseline.size_mb) / baseline.size_mb) * 100).toFixed(1)}%`);
    }
    const extraSizeNote = extraMemNotes.join(" · ");

    const accKey = (target.map50_95 !== null && baseline.map50_95 !== null) ? "map50_95" : "map50";

    const dims = [
      { key: "qps",      label: "吞吐 QPS",     extra: "" },
      { key: latDimKey,  label: latDimLabel,    extra: "" },
      { key: "power_w",  label: "整板功耗",     extra: "" },
      { key: memDimKey,  label: `内存 / 体积 (${memDimLabel})`, extra: extraSizeNote },
      { key: accKey,     label: `精度 Δ${accKey === "map50_95" ? "mAP50-95" : "mAP@0.5"}`, extra: "" },
    ];

    const computed = dims.map(d => {
      const meta = METRICS_META[d.key];
      const tv = target[d.key];
      const bv = baseline[d.key];
      if (tv === null || bv === null || Math.abs(bv) < 1e-9) {
        return { ...d, meta, missing: true, tv, bv };
      }
      const rawPct = ((tv - bv) / Math.abs(bv)) * 100;
      const gainPct = meta.dir === "max" ? rawPct : -rawPct;
      const diff = tv - bv;
      const isAcc = d.key === "map50_95" || d.key === "map50";
      const eps = isAcc ? 1e-6 : 0.05;
      const isZero = isAcc ? Math.abs(diff) < eps : Math.abs(gainPct) < eps;
      const cls = isZero ? "neu" : (gainPct > 0 ? "pos" : "neg");

      let rightText = "";
      if (isAcc) {
        const sign = diff > 0 ? "+" : "";
        rightText = isZero ? "持平 (0.00%)" : `${sign}${diff.toFixed(5)} (${rawPct >= 0 ? "+" : ""}${rawPct.toFixed(2)}%)`;
      } else {
        const sign = rawPct > 0 ? "+" : "";
        const dirTag = isZero ? "持平" : (gainPct > 0 ? "更优" : "退化");
        rightText = `${sign}${rawPct.toFixed(1)}% · ${dirTag}`;
      }

      return { ...d, meta, missing: false, tv, bv, rawPct, gainPct, diff, cls, isAcc, rightText };
    });

    const nonAccGains = computed.filter(c => !c.missing && !c.isAcc).map(c => Math.abs(c.gainPct));
    const scaleMax = Math.max(25, ...nonAccGains.map(v => Math.ceil(v / 10) * 10));

    const headerHtml = `
      <div class="delta-header">
        <span>0% 基准：<strong class="mono">${esc(getShortLabel(baseline, true))}</strong></span>
        <label style="display:inline-flex;align-items:center;gap:5px;">
          <span>对比对象</span>
          <select id="delta-target-select">${targetOpts}</select>
        </label>
      </div>
    `;

    const listHtml = computed.map((c, idx) => {
      if (c.missing) {
        return `
          <div class="delta-item" data-didx="${idx}">
            <div class="delta-item-head">
              <div><span class="delta-dim">${esc(c.label)}</span></div>
              <div class="delta-val neu">基线或对比项缺失此字段</div>
            </div>
            <div class="diverge-track"><div class="diverge-zero"></div></div>
          </div>
        `;
      }
      let halfRatio = c.isAcc
        ? Math.min(1, Math.abs(c.gainPct) / 1.0)
        : Math.min(1, Math.abs(c.gainPct) / scaleMax);
      if (c.cls !== "neu" && halfRatio < 0.04) halfRatio = 0.04;
      const widthPct = halfRatio * 50;
      const leftPct = c.gainPct >= 0 ? 50 : (50 - widthPct);
      const unit = c.meta.unit ? " " + c.meta.unit : "";
      const subCompare = `${fmt(c.bv, c.key)} → ${fmt(c.tv, c.key)}${unit}${c.extra ? ` · ${c.extra}` : ""}`;

      return `
        <div class="delta-item" data-didx="${idx}">
          <div class="delta-item-head">
            <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <span class="delta-dim">${esc(c.label)}</span>
              <span class="delta-sub">${esc(subCompare)}</span>
            </div>
            <div class="delta-val ${c.cls}">${esc(c.rightText)}</div>
          </div>
          <div class="diverge-track">
            <div class="diverge-zero"></div>
            <div class="diverge-bar ${c.cls}" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%;"></div>
          </div>
        </div>
      `;
    }).join("");

    const axisHtml = `
      <div class="diverge-axis">
        <span>← 劣化 (-${scaleMax}%)</span>
        <span>0% 基准</span>
        <span>收益 (+${scaleMax}%) →</span>
      </div>
    `;

    container.innerHTML = `${headerHtml}<div class="delta-list">${listHtml}</div>${axisHtml}`;

    const selEl = document.getElementById("delta-target-select");
    if (selEl) {
      selEl.addEventListener("change", () => onTargetChange(selEl.value));
    }

    container.querySelectorAll(".delta-item").forEach(el => {
      const c = computed[Number(el.dataset.didx)];
      if (!c || c.missing) return;
      const unit = c.meta.unit ? " " + c.meta.unit : "";
      const tipHtml = `
        <div class="tt-head">
          ${runtimeGlyphHtml(target, getModelColor(target))}
          <span>${esc(c.label)}</span>
        </div>
        <div class="tt-row"><span class="tt-k">基准 (${esc(getShortLabel(baseline, true))})</span><span class="tt-v">${fmt(c.bv, c.key)}${unit}</span></div>
        <div class="tt-row"><span class="tt-k">对比 (${esc(getShortLabel(target, true))})</span><span class="tt-v">${fmt(c.tv, c.key)}${unit}</span></div>
        <div class="tt-divider"></div>
        <div class="tt-row"><span class="tt-k">相对变化</span><span class="tt-v tt-${c.cls === "pos" ? "pos" : (c.cls === "neg" ? "neg" : "")}">${esc(c.rightText)}</span></div>
        ${c.isAcc ? `<div class="tt-note">精度柱条已放大刻度（满格 ±1.0%），数值为真实 ΔmAP</div>` : ""}
      `;
      el.addEventListener("mouseenter", e => {
        onHover(target.id);
        showTooltip(tipHtml, e.clientX, e.clientY);
      });
      el.addEventListener("mousemove", e => positionTooltip(e.clientX, e.clientY));
      el.addEventListener("mouseleave", () => {
        onHover(null);
        hideTooltip();
      });
    });
  }

  function renderScoreTab(container, rows, winnerId, onHover) {
    const sorted = rows.slice().sort((a, b) => b.score - a.score);
    const maxScore = Math.max(...sorted.map(r => r.score), 100);

    const rowsHtml = sorted.map(r => {
      const color = getModelColor(r);
      const isW = r.id === winnerId;
      const pct = Math.max(2, (r.score / maxScore) * 100);
      return `
        <div class="bar-row" data-id="${r.id}">
          <div class="bar-row-top">
            <div class="bar-row-name">
              ${runtimeGlyphHtml(r, color)}
              <span class="txt${isW ? " is-win" : ""}">${esc(r.tag)}</span>
              <span class="chip ${powerChipClass(r.power_mode)}">${esc(r.power_mode)}</span>
            </div>
            <div class="bar-row-val">
              <span>${r.score.toFixed(1)}</span>
              <span style="color:var(--muted);font-size:10.5px;">/ 100</span>
            </div>
          </div>
          <div class="score-track">
            <div class="score-fill" style="width:${pct.toFixed(2)}%;background:${isW ? "var(--nv-green)" : color};opacity:${isW ? 1 : 0.65};"></div>
          </div>
        </div>
      `;
    }).join("");

    container.innerHTML = `<div class="bars-list">${rowsHtml}</div>`;

    container.querySelectorAll(".bar-row").forEach(el => {
      const id = Number(el.dataset.id);
      const r = sorted.find(x => x.id === id);
      if (!r) return;
      const buildTip = () => {
        const partsHtml = r.scoreParts.map(p => `
          <div class="tt-row">
            <span class="tt-k">${p.name} (${p.wPct.toFixed(0)}%)</span>
            <span class="tt-v">${p.normScore.toFixed(1)} 分 → +${p.contrib.toFixed(1)}</span>
          </div>
        `).join("");
        return `
          <div class="tt-head">
            ${runtimeGlyphHtml(r, getModelColor(r))}
            <span>${esc(r.tag)}</span>
            <span class="chip">${esc(r.power_mode)}</span>
          </div>
          ${partsHtml}
          <div class="tt-divider"></div>
          <div class="tt-row"><span class="tt-k">加权综合得分</span><span class="tt-v">${r.score.toFixed(1)} / 100</span></div>
        `;
      };
      el.addEventListener("mouseenter", e => {
        onHover(id);
        showTooltip(buildTip(), e.clientX, e.clientY);
      });
      el.addEventListener("mousemove", e => positionTooltip(e.clientX, e.clientY));
      el.addEventListener("mouseleave", () => {
        onHover(null);
        hideTooltip();
      });
    });
  }

  function renderRightPanel(opts) {
    const container = document.getElementById("right-panel");
    if (opts.activeTab === "breakdown") {
      renderBreakdownTab(container, opts.rows, opts.winner.id, opts.onHover);
    } else if (opts.activeTab === "delta") {
      renderDeltaTab(container, opts.rows, opts.winner, opts.baseline, opts.deltaTargetId, opts.onTargetChange, opts.onHover);
    } else {
      renderScoreTab(container, opts.rows, opts.winner.id, opts.onHover);
    }
  }

  TV.charts = {
    initScatterSelectors,
    renderScatter,
    renderRightPanel,
    showTooltip,
    positionTooltip,
    hideTooltip,
  };
})(window.TRTViewer = window.TRTViewer || {});
