/* ISMN reference soil moisture dashboard.
 * LSM mode: selected stations, sm_qaqc at 5 cm and in the root zone.
 * QAQC mode: all stations, every depth, raw + removal reasons + soil T + tests, expert annotations.
 * Author: Hung Le */
(function () {
  "use strict";

  var D = window.ISMN;
  var STATIONS = D.stations || [];
  var BY_ID = {};
  STATIONS.forEach(function (s) { BY_ID[s.id] = s; });
  var BUILT = D.built || {start: "2001-01-01", end: "2025-12-31"};
  var X_RANGE = [BUILT.start, BUILT.end];
  var CORE = ["station_id", "action", "depth_cm", "from", "to", "comment", "reviewer", "date_reviewed"];
  var STORE_KEY = "ismn_dash_new_decisions_v1";
  var FILL = {10: 1, 50: 1, 60: 1, 80: 1, 340: 1};

  // removal reasons (sm_flag), same colours as the sm_qc final pages
  var REASONS = [
    [1, "out of range", "#d62728"], [2, "stuck sensor", "#ff7f0e"], [3, "no valid soil T", "#9467bd"],
    [4, "frozen soil", "#1f77b4"], [6, "sensor shift (period test)", "#8c564b"], [34, "outlier", "#e377c2"],
    [8, "removed by expert", "#e6a800"]
  ];
  var C = {final: "#111111", raw: "rgba(110,120,130,0.55)", fill: "#17a2b8", st: "rgba(149,117,205,0.55)",
           sel: "#1f5fbf", nosel: "#9aa5b1", here: "#d62728", ann: "#f28e2b",
           algo: "rgba(255,160,0,0.13)", frozen: "rgba(31,119,180,0.10)", brk: "#c62828",
           del: "rgba(214,39,40,0.16)", res: "rgba(46,125,50,0.16)", per: "#6a1b9a"};

  // reasons for an annotation (written to the "reason" column)
  var WHY = [
    ["Range", [["out_of_range_low", "Below a plausible minimum"], ["out_of_range_high", "Above a plausible maximum"]]],
    ["Odd behaviour", [["spike", "Spike: jump and return"], ["step_change", "Sudden level shift, no rain"],
      ["flatline", "Stuck / constant value"], ["noise", "Too noisy"], ["implausible_dynamics", "Rise or fall too fast"],
      ["no_response_to_rain", "No response to rain"]]],
    ["Soil and weather", [["frozen_soil", "Frozen soil"], ["snow_influence", "Snow affects the reading"],
      ["saturation_ponding", "Standing water / saturation"], ["dryout_decoupling", "Sensor lost contact with soil (cracks, air gap)"]]],
    ["Sensor or site", [["sensor_failure", "Sensor failure"], ["sensor_change", "Sensor replaced: jump in the record"],
      ["calibration_drift", "Slow drift"], ["maintenance_disturbance", "Site visit / disturbance"]]],
    ["Other", [["good_confirmed", "Data look good"], ["suspect_unknown_cause", "Doubtful, cause unknown"], ["other", "Other (write a comment)"]]]
  ];
  var WHY_NAME = {}; WHY.forEach(function (g) { g[1].forEach(function (o) { WHY_NAME[o[0]] = o[1]; }); });
  var ACTION_TEXT = {DELETE: "Remove these days", RESTORE: "Bring back days removed by the QAQC", SET_PERIOD: "Set the station period",
                     ACCEPT: "Station is fine as it is", EXCLUDE_STATION: "Do not use this station",
                     ADD_DEPTH: "Use this depth", DROP_DEPTH: "Do not use this depth"};

  // plain wording for the reasons written by the pipeline
  var STD_DEPTHS = "5, 10, 15, 20, 30, 50 or 100 cm";
  function plain(t) {
    t = String(t || "").trim();
    var m;
    if (!t) return "";
    if (t === "selected") return "Used";
    if (t === "depth rule not met (< 3 standard depths or none >= 50 cm)") return "Not used: fewer than 3 sensor depths, or no sensor at 50 cm or deeper";
    if (t === "no 5 cm") return "Not used: no sensor at 5 cm";
    if (t === "no soil T at <= 10 cm") return "Not used: no soil temperature at 10 cm or shallower (needed to find frozen soil)";
    if (/^no SM at a standard point depth/.test(t)) return "Not used: no sensor with data at " + STD_DEPTHS + " in 2001–2025";
    if ((m = t.match(/longest period (\d+) year\(s\) < (\d+)/))) return "Not used: only " + m[1] + " year(s) of good data in a row; " + m[2] + " needed";
    if ((m = t.match(/never >= 3 depths with one <= (\d+) cm and one >= (\d+) cm/)))
      return "Not used: never 3 working depths at the same time, with one at " + m[1] + " cm or shallower and one at " + m[2] + " cm or deeper";
    if (/no good warm season/.test(t)) return "Not used: no warm season with enough good data";
    if (t === "excluded by expert review") return "Not used: removed after expert review";
    if (t === "layer thicker than max_layer_thickness_cm") return "Not used: sensor measures a layer thicker than 5 cm";
    if (t === "not one of the standard depths") return "Not used: not at " + STD_DEPTHS;
    if (t === "network excluded (layer sensors)") return "Not used: this network has layer sensors";
    if (t === "second native depth on the same standard depth") return "Not used: second sensor at the same depth";
    if (t === "not selected by the algorithm") return "Not used: not chosen by the automatic QAQC";
    if (t === "dropped by expert") return "Not used: removed after expert review";
    if (t === "no value inside the period") return "Not used: no data in the station period";
    if (t === "station not selected") return "Station not used";
    if (t === "not a soil depth") return "Not used: not a soil depth";
    return t.replace(/^automatic QAQC: /, "Not used: ");
  }

  var state = {mode: "lsm", net: "", q: "", id: null, newDec: loadNew(), selecting: false, mapRev: 0};
  var $ = function (id) { return document.getElementById(id); };

  // ---------- small helpers ----------
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c];
    });
  }
  var REFS = window.ISMN.refs || {ismn: [], net: {}, ack: ""};
  function netRefs(net) {
    var k = Object.keys(REFS.net).filter(function (n) { return n.toLowerCase() === String(net).toLowerCase(); })[0];
    return k ? REFS.net[k] : [];
  }
  function refItem(r) {
    return "<li>" + esc(r.text) + (r.url ? ' <a href="' + esc(r.url) + '" target="_blank" rel="noopener">' +
           esc(r.doi ? "DOI: " + r.doi : "link") + "</a>" : "") + "</li>";
  }
  function drawRefs(s) {
    var nr = netRefs(s.net), ack = REFS.ack && new RegExp("\\b" + s.net.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(REFS.ack);
    var h = "<h3>References for " + esc(s.net) + "</h3>";
    if (nr.length) h += "<ul>" + nr.map(refItem).join("") + "</ul>";
    else h += '<p class="muted">ISMN lists no paper for this network.' + (ack ? " The network asks to be acknowledged (see How to cite)." : "") + "</p>";
    if (REFS.ismn.length) h += "<h3>ISMN</h3><ul>" + refItem(REFS.ismn[0]) + "</ul>";
    $("st-refs").innerHTML = h;
  }
  function citeLines(s) {
    var t = netRefs(s.net).map(function (r) { return "# cite: " + r.text + (r.doi ? " doi:" + r.doi : ""); });
    if (REFS.ismn.length) t.push("# cite (ISMN): " + REFS.ismn[0].text + " doi:" + REFS.ismn[0].doi);
    return t;
  }
  function initCite() {
    $("cite-ismn").innerHTML = REFS.ismn.map(refItem).join("");
    $("cite-ack").textContent = REFS.ack || "";
    $("cite-open").addEventListener("click", function (e) { e.preventDefault(); $("cite").hidden = false; });
    $("cite-close").addEventListener("click", function () { $("cite").hidden = true; });
    $("cite").addEventListener("click", function (e) { if (e.target === $("cite")) $("cite").hidden = true; });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") $("cite").hidden = true; });
  }

  function storeGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* private window */ } }
  function loadNew() { try { return JSON.parse(storeGet(STORE_KEY) || "[]") || []; } catch (e) { return []; } }
  function saveNew() { storeSet(STORE_KEY, JSON.stringify(state.newDec)); updateExportBar(); if (mapReady) { drawMap(); drawList(); } }
  function today() {
    var d = new Date(), p = function (v) { return (v < 10 ? "0" : "") + v; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  function dates(t0, n) {
    var out = new Array(n), d = new Date(t0 + "T00:00:00Z");
    for (var i = 0; i < n; i++) { out[i] = d.toISOString().slice(0, 10); d.setUTCDate(d.getUTCDate() + 1); }
    return out;
  }
  function unrle(r, n) {
    var out = new Array(n), k = 0;
    for (var j = 0; j < r.length; j++) for (var m = 0; m < r[j][1]; m++) out[k++] = r[j][0];
    return out;
  }
  function scale(a, s) { return a.map(function (v) { return v == null ? null : v / s; }); }
  function runs(x, codes, test) {           // [[from, to], ...] where test(code) holds
    var out = [], s = -1;
    for (var i = 0; i <= codes.length; i++) {
      var on = i < codes.length && test(codes[i]);
      if (on && s < 0) s = i;
      if (!on && s >= 0) { out.push([x[s], x[i - 1]]); s = -1; }
    }
    return out;
  }
  function ymax(arrays) {
    var m = 0;
    arrays.forEach(function (a) { a.forEach(function (v) { if (v != null && v > m && v <= 1) m = v; }); });
    return Math.min(1, Math.max(0.5, Math.ceil((m + 0.02) * 10) / 10));
  }
  function loadScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = function () { fail(new Error("cannot load " + src)); };
      document.head.appendChild(s);
    });
  }
  function getData(kind, st) {
    if (D.data[kind][st.id]) return Promise.resolve(D.data[kind][st.id]);
    return loadScript("data/" + kind + "/" + encodeURIComponent(st.file) + ".js").then(function () {
      return D.data[kind][st.id];
    });
  }
  function downloadText(name, text) {
    var b = new Blob([text], {type: "text/csv;charset=utf-8"});
    var a = document.createElement("a");
    a.href = URL.createObjectURL(b); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function csvCell(v) {
    v = v == null ? "" : String(v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function parseCSV(text) {
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.length > 1 || r[0] !== ""; });
  }

  var PLOT_CFG = {displaylogo: false, responsive: true, doubleClick: "reset", modeBarButtons: [["zoom2d", "resetScale2d"]]};

  // ---------- stations shown in the current mode ----------
  function inMode(s) { return state.mode === "lsm" ? s.lsm : true; }
  function filtered() {
    var q = state.q.toLowerCase();
    return STATIONS.filter(function (s) {
      if (!inMode(s)) return false;
      if (state.net && s.net !== state.net) return false;
      if (q && (s.id + " " + s.name).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function isSel(s) { return s.flag === 0; }

  // ---------- map ----------
  function annotated() {
    var a = {}; state.newDec.forEach(function (r) { a[r.station_id] = 1; }); return a;
  }
  function mapView(list) {          // zoom to the stations of the chosen network, else the whole world
    if (!state.net || !list.length) return {lon: [-180, 180], lat: [-60, 85]};
    var lo = list.map(function (s) { return s.lon; }), la = list.map(function (s) { return s.lat; });
    var x0 = Math.min.apply(null, lo), x1 = Math.max.apply(null, lo), y0 = Math.min.apply(null, la), y1 = Math.max.apply(null, la);
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, w = Math.max(8, (x1 - x0) * 1.3), h = Math.max(6, (y1 - y0) * 1.3);
    return {lon: [Math.max(-180, cx - w / 2), Math.min(180, cx + w / 2)], lat: [Math.max(-89, cy - h / 2), Math.min(89, cy + h / 2)]};
  }
  function drawMap() {
    var list = filtered().filter(function (s) { return s.lat != null && s.lon != null; });
    var traces = [];
    function tr(sub, name, color, size, op) {
      return {type: "scattergeo", mode: "markers", name: name,
              lon: sub.map(function (s) { return s.lon; }), lat: sub.map(function (s) { return s.lat; }),
              customdata: sub.map(function (s) { return s.id; }),
              text: sub.map(function (s) {
                return "<b>" + esc(s.name) + "</b> (" + esc(s.net) + ")<br>" +
                       (isSel(s) ? "used " + esc(s.p0) + " to " + esc(s.p1) : esc(plain(s.why)));
              }),
              hovertemplate: "%{text}<extra></extra>",
              marker: {color: color, size: size, opacity: op, line: {width: 0.5, color: "rgba(255,255,255,0.8)"}}};
    }
    var ann = state.mode === "qc" ? annotated() : {};
    if (state.mode === "qc") traces.push(tr(list.filter(function (s) { return !isSel(s) && !ann[s.id]; }), "not selected", C.nosel, 4, 0.7));
    traces.push(tr(list.filter(function (s) { return isSel(s) && !ann[s.id]; }), "selected", C.sel, state.mode === "qc" ? 7 : 6, 0.9));
    if (state.mode === "qc") traces.push(tr(list.filter(function (s) { return ann[s.id]; }), "annotated", C.ann, 8, 1));
    var cur = state.id && BY_ID[state.id];
    if (cur && cur.lat != null && inMode(cur)) {
      var h = tr([cur], "this station", "rgba(0,0,0,0)", 15, 1);
      h.marker.line = {width: 2.5, color: C.here}; h.hoverinfo = "skip"; h.hovertemplate = null;
      traces.push(h);
    }
    var v = mapView(list), rev = state.mode + "|" + state.net + "|" + state.mapRev;   // same rev = keep the user's zoom
    var layout = {
      margin: {l: 0, r: 0, t: 0, b: 0}, showlegend: false, paper_bgcolor: "#fff", uirevision: rev,
      geo: {uirevision: rev, projection: {type: "natural earth"}, resolution: 50, showland: true, landcolor: "#eef1f4",
            showocean: true, oceancolor: "#f8fbfe", showcountries: true, countrycolor: "#c9d0d8",
            coastlinecolor: "#aab4bf", showframe: false, lonaxis: {range: v.lon}, lataxis: {range: v.lat}}
    };
    Plotly.react("map", traces, layout, {displaylogo: false, responsive: true, scrollZoom: true,
                                          modeBarButtons: [["zoomInGeo", "zoomOutGeo"]]});
    var leg = state.mode === "qc"
      ? '<span><i style="background:' + C.sel + '"></i>used</span><span><i style="background:' + C.nosel + '"></i>not used (hover for the reason)</span>' +
        '<span><i style="background:' + C.ann + '"></i>your annotations</span>'
      : '<span><i style="background:' + C.sel + '"></i>selected reference stations</span>';
    $("map-legend").innerHTML = leg;
  }

  // ---------- list ----------
  function drawList() {
    var list = filtered().slice().sort(function (a, b) {
      return a.net < b.net ? -1 : a.net > b.net ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    var nSel = list.filter(isSel).length, ann = state.mode === "qc" ? annotated() : {};
    $("list-count").textContent = list.length + " stations" + (state.mode === "qc" ? " (" + nSel + " used)" : "");
    var html = [];
    list.forEach(function (s) {
      html.push('<div class="row" role="option" data-id="' + esc(s.id) + '" aria-selected="' + (s.id === state.id) + '">' +
                '<span class="dot" style="background:' + (ann[s.id] ? C.ann : isSel(s) ? C.sel : C.nosel) + '"></span>' +
                '<span>' + esc(s.name) + '</span><span class="net">' + esc(s.net) + '</span></div>');
    });
    $("list").innerHTML = html.join("");
  }

  function fillNetworks() {
    var nets = {};
    STATIONS.forEach(function (s) { if (inMode(s)) nets[s.net] = (nets[s.net] || 0) + 1; });
    var keys = Object.keys(nets).sort();
    if (state.net && !nets[state.net]) state.net = "";
    $("f-net").innerHTML = '<option value="">All networks</option>' + keys.map(function (k) {
      return '<option value="' + esc(k) + '"' + (k === state.net ? " selected" : "") + ">" + esc(k) + " (" + nets[k] + ")</option>";
    }).join("");
  }

  // ---------- station header ----------
  function drawHeader(s) {
    $("st-name").textContent = s.name;
    $("st-sub").textContent = s.net + "  ·  " + (s.lat != null ? s.lat.toFixed(3) + ", " + s.lon.toFixed(3) : "") +
                              (s.elev && s.elev !== "NA" ? "  ·  " + s.elev + " m" : "") + "  ·  " + s.id;
    var b = [], rd = reviewDate(s);
    if (state.mode === "qc") b.push(isSel(s) ? '<span class="badge sel">used</span>' : '<span class="badge no">not used</span>');
    if (rd) b.push('<span class="badge">Reviewed: ' + esc(rd) + "</span>");
    if (s.dense) b.push('<span class="badge">dense network</span>');
    $("st-badges").innerHTML = b.join("");
    var f = [];
    function row(k, v) { if (v) f.push("<dt>" + esc(k) + "</dt><dd>" + v + "</dd>"); }
    if (isSel(s)) row("Station period", esc(s.p0 + " to " + s.p1));
    else row("Why not used", esc(plain(s.why)));
    row("Depths used", s.dsel.length ? esc(s.dsel.join(", ")) + " cm" : "");
    row("Depths at the station", s.dall.length ? esc(s.dall.join(", ")) + " cm" : "");
    if (state.mode === "lsm") {
      row("Root zone", s.rz ? "0.1 × " + s.rz[0] + " + 0.3 × " + s.rz[1] + " + 0.6 × " + s.rz[2] + " cm"
                            : "not available (needs three different depths)");
    } else {
      if (s.algo) row("Automatic QAQC proposed", esc(s.algo.status === "candidate"
        ? s.algo.y0 + " to " + s.algo.y1 + ", depths " + s.algo.depths.split(";").join(", ") + " cm"
        : plain(s.algo.why || s.algo.status)));
      row("Expert review", esc(s.review.split(";").join(", ")));
      if (s.nother) row("Other sensors", s.nother + " (not at a standard depth or a layer sensor; raw data only)");
    }
    $("st-facts").innerHTML = f.join("");
    drawRefs(s);
  }

  function reviewDate(s) {
    var t = D.decisions && D.decisions[s.src === "v1" ? "v1" : "global"], best = "";
    (t ? t.rows : []).forEach(function (r) {
      var d = String(r.date_reviewed || "").replace(/^'/, "").slice(0, 10);
      if (r.station_id === s.id && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > best) best = d;
    });
    return best;
  }
  var DAY = 86400000;
  var TICKS = [{dtickrange: [null, 2 * DAY], value: "%d %b %Y"}, {dtickrange: [2 * DAY, 20 * DAY], value: "%d %b"},
               {dtickrange: [20 * DAY, "M11"], value: "%b %Y"}, {dtickrange: ["M11", null], value: "%Y"}];
  function baseLayout(title, yTitle, yTop, extra) {
    var l = {
      margin: {l: 52, r: extra && extra.y2 ? 52 : 14, t: title ? 26 : 8, b: 26},
      title: title ? {text: title, x: 0.01, xanchor: "left", font: {size: 13}} : undefined,
      paper_bgcolor: "#fff", plot_bgcolor: "#fff", showlegend: false, hovermode: "x",
      xaxis: {type: "date", range: X_RANGE.slice(), tickformatstops: TICKS, nticks: 14, ticks: "outside", ticklen: 4,
              gridcolor: "#dde2e8", linecolor: "#c3cad3", hoverformat: "%Y-%m-%d",
              minor: {showgrid: true, gridcolor: "#f1f3f6", ticks: "outside", ticklen: 2}},
      yaxis: {title: {text: yTitle, font: {size: 11}}, range: [0, yTop], fixedrange: true, gridcolor: "#eef1f4",
              zeroline: false, linecolor: "#c3cad3"},
      shapes: []
    };
    if (extra && extra.y2) l.yaxis2 = {overlaying: "y", side: "right", title: {text: "soil T (°C)", font: {size: 11}},
                                       fixedrange: true, showgrid: false, zeroline: true, zerolinecolor: "rgba(31,119,180,0.35)",
                                       tickfont: {color: "#8e7cc3"}};
    return l;
  }

  // ---------- LSM mode ----------
  var lsmCurrent = null;
  function drawLSM(s) {
    $("lsm-view").hidden = false; $("qc-view").hidden = true;
    getData("lsm", s).then(function (d) {
      if (state.id !== s.id || state.mode !== "lsm") return;
      lsmCurrent = {s: s, d: d};
      renderLSM();
    }).catch(function (e) { $("lsm-note").textContent = e.message; });
  }
  function lsmSeries(vals, cls, n, withFill) {
    var v = scale(vals, 1000), c = unrle(cls, n);
    var line = v.map(function (x, i) { return (c[i] === 0 || (withFill && c[i] === 1)) ? x : null; });
    var fill = v.map(function (x, i) { return withFill && c[i] === 1 ? x : null; });
    return {line: line, fill: fill, c: c, v: v};
  }
  function renderLSM() {
    var s = lsmCurrent.s, d = lsmCurrent.d, withFill = $("lsm-fill").checked;
    var x = dates(d.t0, d.n);
    function panel(div, title, vals, cls) {
      var r = lsmSeries(vals, cls, d.n, withFill);
      var top = ymax([r.line]);
      var tr = [{x: x, y: r.line, type: "scatter", mode: "lines", line: {color: C.final, width: 1.3}, name: "QAQC soil moisture",
                 connectgaps: false, hovertemplate: "%{y:.3f} m³/m³<extra></extra>"}];
      if (withFill) tr.push({x: x, y: r.fill, type: "scatter", mode: "markers", name: "gap-filled day",
                             marker: {color: C.fill, size: 4, symbol: "triangle-up"}, hovertemplate: "%{y:.3f} filled<extra></extra>"});
      var l = baseLayout(title, "SM (m³/m³)", top);
      l.showlegend = true; l.legend = {orientation: "h", x: 1, xanchor: "right", y: 1.02, yanchor: "bottom", font: {size: 11}};
      Plotly.react(div, tr, l, PLOT_CFG);
    }
    panel("lsm-surface", "Surface (5 cm)", d.s, d.sc);
    if (d.rz) {
      $("lsm-rz").style.height = "";
      if (!$("lsm-rz").data) $("lsm-rz").innerHTML = "";
      panel("lsm-rz", "Root zone (0.1 × " + d.rzd[0] + " + 0.3 × " + d.rzd[1] + " + 0.6 × " + d.rzd[2] + " cm)", d.rz, d.rzc);
      $("lsm-note").textContent = "Root zone only on days when all three layers have a value. " +
        (withFill ? "A root-zone day counts as gap-filled when any layer is gap-filled." : "Native days only (sm_flag 0 at every layer).");
    } else {
      Plotly.purge("lsm-rz");
      $("lsm-rz").style.height = "auto";
      $("lsm-rz").innerHTML = '<p class="note" style="padding:16px">No root zone: this station does not have three different depths (' +
                              esc(s.dsel.join(", ")) + " cm).</p>";
      $("lsm-note").textContent = withFill ? "" : "Native days only (sm_flag 0).";
    }
    syncX(["lsm-surface", "lsm-rz"]);
  }
  function downloadLSM() {
    if (!lsmCurrent) return;
    var s = lsmCurrent.s, d = lsmCurrent.d, x = dates(d.t0, d.n);
    var sc = unrle(d.sc, d.n), rc = d.rz ? unrle(d.rzc, d.n) : null;
    var t = ["# ISMN reference soil moisture, LSM mode: " + s.id + " (" + s.lat + ", " + s.lon + ")",
             "# sm_qaqc in m3/m3; type: native = observed (sm_flag 0), filled = gap-filled",
             d.rz ? "# root zone = 0.1*" + d.rzd[0] + " cm + 0.3*" + d.rzd[1] + " cm + 0.6*" + d.rzd[2] + " cm, only days with all three layers"
                  : "# no root zone (needs three different depths)",
             "# data: ISMN (https://ismn.earth); please cite the references below"].concat(citeLines(s), [
             "date,sm_5cm,sm_5cm_type" + (d.rz ? ",sm_rootzone,sm_rootzone_type" : "")]);
    var typ = function (c) { return c === 0 ? "native" : c === 1 ? "filled" : ""; };
    for (var i = 0; i < d.n; i++) {
      var a = d.s[i], b = d.rz ? d.rz[i] : null;
      if (a == null && b == null) continue;
      t.push([x[i], a == null ? "" : (a / 1000).toFixed(3), typ(sc[i])].concat(
        d.rz ? [b == null ? "" : (b / 1000).toFixed(3), typ(rc[i])] : []).join(","));
    }
    downloadText(s.file + "_lsm.csv", t.join("\n") + "\n");
  }

  // ---------- QAQC mode ----------
  var qcCurrent = null, qcDivs = [];
  function drawQC(s) {
    $("lsm-view").hidden = true; $("qc-view").hidden = false;
    fillDepthSelect(s);
    drawDecTable();
    if (!s.qc) {
      purgeQC();
      $("qc-panels").innerHTML = '<p class="note">No daily data for this station in ' + esc(X_RANGE[0].slice(0, 4)) + "–" +
                                 esc(X_RANGE[1].slice(0, 4)) + ".</p>";
      return;
    }
    getData("qc", s).then(function (d) {
      if (state.id !== s.id || state.mode !== "qc") return;
      qcCurrent = {s: s, d: d};
      renderQC();
    }).catch(function (e) { $("qc-panels").innerHTML = '<p class="note">' + esc(e.message) + "</p>"; });
  }
  function purgeQC() { qcDivs.forEach(function (id) { try { Plotly.purge(id); } catch (e) {} }); qcDivs = []; }

  function decisionsFor(id) {
    var out = [];
    ["v1", "global"].forEach(function (k) {
      var t = D.decisions && D.decisions[k];
      if (!t) return;
      t.rows.forEach(function (r) { if (r.station_id === id) out.push({table: k, row: r, isNew: false}); });
    });
    state.newDec.forEach(function (r, i) { if (r.station_id === id) out.push({table: r._table, row: r, isNew: true, idx: i}); });
    return out;
  }

  function renderQC() {
    var s = qcCurrent.s, d = qcCurrent.d;
    var x = dates(d.t0, d.n);
    var showRaw = $("qc-raw").checked, showSt = $("qc-st").checked, showFz = $("qc-frozen").checked, showDec = $("qc-dec").checked;
    purgeQC();
    var host = $("qc-panels"); host.innerHTML = "";
    var dec = showDec ? decisionsFor(s.id) : [];
    var algo = s.algo && s.algo.status === "candidate" ? [s.algo.y0 + "-01-01", s.algo.y1 + "-12-31"] : null;

    function decShapes(depth) {
      var sh = [];
      dec.forEach(function (e) {
        var r = e.row, a = r.action, dd = r.depth_cm ? parseFloat(r.depth_cm) : null;
        var dash = e.isNew ? "dash" : "solid";
        if ((a === "DELETE" || a === "RESTORE") && (dd == null || dd === depth)) {
          var f = r.from || s.p0 || X_RANGE[0], t = r.to || s.p1 || X_RANGE[1];
          sh.push({type: "rect", xref: "x", yref: "paper", x0: f, x1: t, y0: 0, y1: 1, layer: "below",
                   fillcolor: a === "DELETE" ? C.del : C.res, line: {width: e.isNew ? 1.5 : 0, dash: dash,
                   color: a === "DELETE" ? "#d62728" : "#2e7d32"}});
        } else if (a === "SET_PERIOD" && r.from && r.to) {
          [r.from, r.to].forEach(function (v) {
            sh.push({type: "line", xref: "x", yref: "paper", x0: v, x1: v, y0: 0, y1: 1,
                     line: {color: C.per, width: 1.5, dash: e.isNew ? "dash" : "dot"}});
          });
        }
      });
      return sh;
    }

    function addPanel(key, head, traces, shapes, top, hasSt) {
      var wrap = document.createElement("div");
      wrap.className = "qcpanel";
      wrap.innerHTML = '<div class="ph">' + head + "</div>";
      var div = document.createElement("div");
      div.className = "plot"; div.id = "qc-p-" + key; div.dataset.depth = key;
      wrap.appendChild(div); host.appendChild(wrap);
      var l = baseLayout(null, "SM (m³/m³)", top, {y2: hasSt});
      l.shapes = shapes;
      l.dragmode = state.selecting ? "select" : "zoom";
      l.selectdirection = "h";
      Plotly.newPlot(div, traces, l, PLOT_CFG);
      qcDivs.push(div.id);
      div.on("plotly_relayout", function (ev) { onSelect(div, ev); });
    }

    var todo = [];   // [depth for sorting, draw function]
    d.depths.forEach(function (q) { todo.push([q.d, function () {
      var raw = scale(q.raw, 1000), f = unrle(q.f, d.n), a = unrle(q.a, d.n), st = scale(q.st, 10);
      var clip = raw.map(function (v) { return v == null ? null : Math.max(0, Math.min(1, v)); });
      var fin = raw.map(function (v, i) { return f[i] === 0 ? v : null; });
      var tr = [];
      if (showRaw) tr.push({x: x, y: clip, type: "scatter", mode: "lines", line: {color: C.raw, width: 0.8}, name: "raw",
                            hovertemplate: "raw %{y:.3f}<extra></extra>"});
      tr.push({x: x, y: fin, type: "scatter", mode: "lines", line: {color: C.final, width: 1.3}, name: "final", connectgaps: false,
               hovertemplate: "final %{y:.3f}<extra></extra>"});
      REASONS.forEach(function (rs) {
        var y = clip.map(function (v, i) { return f[i] === rs[0] ? v : null; });
        if (y.some(function (v) { return v != null; }))
          tr.push({x: x, y: y, type: "scatter", mode: "markers", name: rs[1], marker: {color: rs[2], size: 4, symbol: "x-thin",
                   line: {width: 1.2, color: rs[2]}}, hovertemplate: rs[1] + " %{y:.3f}<extra></extra>"});
      });
      if (q.fill.length) {
        var fy = new Array(d.n).fill(null);
        q.fill.forEach(function (p) { fy[p[0]] = p[1] / 1000; });
        tr.push({x: x, y: fy, type: "scatter", mode: "markers", name: "gap-filled",
                 marker: {color: C.fill, size: 4, symbol: "triangle-up"}, hovertemplate: "filled %{y:.3f}<extra></extra>"});
      }
      var hasSt = showSt && st.some(function (v) { return v != null; });
      if (hasSt) tr.push({x: x, y: st, yaxis: "y2", type: "scatter", mode: "lines", line: {color: C.st, width: 0.9}, name: "soil T",
                          hovertemplate: "soil T %{y:.1f} °C<extra></extra>"});
      var sh = [];
      if (algo) sh.push({type: "rect", xref: "x", yref: "paper", x0: algo[0], x1: algo[1], y0: 0, y1: 1, fillcolor: C.algo, line: {width: 0}, layer: "below"});
      if (showFz) runs(x, a, function (c) { return c === 4; }).forEach(function (r) {
        sh.push({type: "rect", xref: "x", yref: "paper", x0: r[0], x1: r[1], y0: 0, y1: 1, fillcolor: C.frozen, line: {width: 0}, layer: "below"});
      });
      if (isSel(s) && s.p0) [s.p0, s.p1].forEach(function (v) {
        sh.push({type: "line", xref: "x", yref: "paper", x0: v, x1: v, y0: 0, y1: 1, line: {color: "#2e7d32", width: 1.2, dash: "dash"}});
      });
      q.breaks.forEach(function (b) {
        sh.push({type: "line", xref: "x", yref: "paper", x0: b, x1: b, y0: 0, y1: 1, line: {color: C.brk, width: 1.2, dash: "dashdot"}});
      });
      sh = sh.concat(decShapes(q.d));
      var bits = ["<b>" + q.d + " cm</b>"];
      if (q.dc && String(q.dc) !== String(q.d)) bits.push('<span class="muted">sensor at ' + esc(q.dc) + " cm</span>");
      bits.push('<span class="muted">' + esc(plain(q.dstatus || (s.dsel.indexOf(q.d) >= 0 ? "selected" : ""))) + "</span>");
      if (q.homog) bits.push('<span class="muted">trend test: ' + esc(q.homog.class) + (q.homog.change && q.homog.change !== "NA" ? " (change " + esc(q.homog.change) + ")" : "") + "</span>");
      if (q.coup) bits.push('<span class="muted">layer test: ' + esc(q.coup.text || q.coup.status) + "</span>");
      if (q.breaks.length) bits.push('<span class="muted">sensor changes: ' + esc(q.breaks.join(", ")) + "</span>");
      addPanel(String(q.d), bits.join(""), tr, sh, ymax([fin, clip]), hasSt);
    }]); });

    (d.other || []).forEach(function (o, k) { todo.push([(parseFloat(o.from) + parseFloat(o.to)) / 2, function () {
      var raw = scale(o.raw, 1000), st = scale(o.st, 10);
      var clip = raw.map(function (v) { return v == null ? null : Math.max(0, Math.min(1, v)); });
      var tr = [{x: x, y: clip, type: "scatter", mode: "lines", line: {color: "#5f6b78", width: 0.9}, name: "raw",
                 hovertemplate: "raw %{y:.3f}<extra></extra>"}];
      var hasSt = showSt && st.some(function (v) { return v != null; });
      if (hasSt) tr.push({x: x, y: st, yaxis: "y2", type: "scatter", mode: "lines", line: {color: C.st, width: 0.9}, name: "soil T"});
      var lbl = o.from === o.to ? o.from + " cm" : o.from + "–" + o.to + " cm";
      addPanel("o" + k, "<b>" + esc(lbl) + '</b><span class="muted">raw data only. ' + esc(plain(o.why)) + "</span>", tr, [], ymax([clip]), hasSt);
    }]); });
    todo.sort(function (a, b) { return a[0] - b[0]; }).forEach(function (t) { t[1](); });

    var leg = ['<span><i class="sq" style="background:' + C.final + '"></i>final (sm_qaqc)</span>'];
    if (showRaw) leg.push('<span><i class="sq" style="background:' + C.raw + '"></i>raw</span>');
    leg.push('<span><i style="background:' + C.fill + '"></i>gap-filled</span>');
    REASONS.forEach(function (r) { leg.push('<span><i style="background:' + r[2] + '"></i>' + esc(r[1]) + "</span>"); });
    if (showSt) leg.push('<span><i class="sq" style="background:' + C.st + '"></i>soil T</span>');
    leg.push('<span><i class="sq" style="background:rgba(255,160,0,0.35)"></i>algorithm period</span>');
    if (showFz) leg.push('<span><i class="sq" style="background:rgba(31,119,180,0.3)"></i>frozen</span>');
    leg.push('<span style="color:#2e7d32">┆ selected period</span><span style="color:' + C.brk + '">┆ sensor change</span>');
    if (showDec) leg.push('<span><i class="sq" style="background:rgba(214,39,40,0.4)"></i>DELETE</span><span><i class="sq" style="background:rgba(46,125,50,0.4)"></i>RESTORE</span><span style="color:' + C.per + '">┆ SET_PERIOD</span><span class="muted">(dashed = your new rows)</span>');
    $("qc-legend").innerHTML = leg.join("");
    syncX(qcDivs);
  }

  // shared x zoom across the panels of one mode
  var syncBusy = false;
  function syncX(ids) {
    ids.forEach(function (id) {
      var el = $(id);
      if (!el || !el.on) return;
      el._syncGroup = ids;
      if (el._syncBound) return;
      el._syncBound = true;
      el.on("plotly_relayout", function (ev) {
        var group = el._syncGroup || [];
        if (syncBusy) return;
        var upd = null;
        if (ev["xaxis.range[0]"]) upd = {"xaxis.range": [ev["xaxis.range[0]"], ev["xaxis.range[1]"]]};
        else if (ev["xaxis.range"]) upd = {"xaxis.range": ev["xaxis.range"]};
        else if (ev["xaxis.autorange"]) upd = {"xaxis.range": X_RANGE.slice()};
        if (!upd) return;
        syncBusy = true;
        Promise.all(group.filter(function (o) { return o !== id && $(o) && $(o).data; }).map(function (o) {
          return Plotly.relayout(o, upd);
        })).then(function () { syncBusy = false; }, function () { syncBusy = false; });
      });
    });
  }

  // select a period on a chart -> fills the form
  function onSelect(div, ev) {
    if (!state.selecting || !ev || !ev.selections || !ev.selections.length) return;
    var sel = ev.selections[ev.selections.length - 1];
    var f = String(sel.x0 < sel.x1 ? sel.x0 : sel.x1).slice(0, 10), t = String(sel.x0 < sel.x1 ? sel.x1 : sel.x0).slice(0, 10);
    $("a-from").value = f; $("a-to").value = t;
    var key = div.dataset.depth;
    if (/^\d+$/.test(key)) $("a-depth").value = key;
    $("a-msg").textContent = "Period " + f + " to " + t + (/^\d+$/.test(key) ? " at " + key + " cm" : "") + " copied to the form.";
  }
  function setSelecting(on) {
    state.selecting = on;
    $("qc-select").setAttribute("aria-pressed", on ? "true" : "false");
    $("qc-select").textContent = on ? "Selecting: drag across a chart" : "Select a period on a chart";
    qcDivs.forEach(function (id) { Plotly.relayout(id, {dragmode: on ? "select" : "zoom", selections: []}); });
  }

  // ---------- annotations ----------
  function fillDepthSelect(s) {
    var ds = s.dall.length ? s.dall : s.dsel;
    $("a-depth").innerHTML = '<option value="">all depths</option>' + ds.map(function (d) {
      return '<option value="' + d + '">' + d + "</option>";
    }).join("");
  }
  function drawDecTable() {
    var s = BY_ID[state.id];
    var rows = decisionsFor(s.id);
    if (!rows.length) { $("dec-body").innerHTML = '<tr><td colspan="9" class="muted">No annotations for this station yet.</td></tr>'; return; }
    $("dec-body").innerHTML = rows.map(function (e) {
      var r = e.row;
      return '<tr class="' + (e.isNew ? "new" : "") + '"><td>' + (e.isNew ? "yours (not sent)" : "applied") + "</td><td>" + esc(r.action) +
             "</td><td>" + esc(r.depth_cm) + "</td><td>" + esc(r.from) + "</td><td>" + esc(r.to) + "</td><td>" + esc(WHY_NAME[r.reason] || r.reason || "") +
             "</td><td>" + esc(r.comment) +
             "</td><td>" + esc(r.reviewer) + "</td><td>" + (e.isNew ? '<button data-del="' + e.idx + '">remove</button>' : "") + "</td></tr>";
    }).join("");
  }
  function addDecision() {
    var s = BY_ID[state.id]; if (!s) return;
    var a = $("a-action").value, dep = $("a-depth").value, f = $("a-from").value, t = $("a-to").value;
    var msg = "";
    if ((a === "ADD_DEPTH" || a === "DROP_DEPTH") && !dep) msg = a + " needs a depth.";
    else if ((a === "SET_PERIOD" || a === "DELETE") && (!f || !t)) msg = a + " needs both dates (select a period on a chart or type them).";
    else if (f && t && f > t) msg = "From is after To.";
    else if (!$("a-reviewer").value.trim()) msg = "Write your name or initials.";
    else if ($("a-reason").value === "other" && !$("a-comment").value.trim()) msg = "Reason \"Other\": please write a comment.";
    if (msg) { $("a-msg").textContent = msg; return; }
    var row = {station_id: s.id, action: a, depth_cm: (a === "ACCEPT" || a === "EXCLUDE_STATION") ? "" : dep,
               from: (a === "ACCEPT" || a === "EXCLUDE_STATION" || a === "ADD_DEPTH" || a === "DROP_DEPTH") ? "" : f,
               to: (a === "ACCEPT" || a === "EXCLUDE_STATION" || a === "ADD_DEPTH" || a === "DROP_DEPTH") ? "" : t,
               reason: $("a-reason").value, comment: $("a-comment").value.trim(), reviewer: $("a-reviewer").value.trim(), date_reviewed: today(),
               _table: s.src === "v1" ? "v1" : "global"};
    state.newDec.push(row);
    storeSet("ismn_dash_reviewer", row.reviewer);
    saveNew();
    $("a-msg").textContent = "Added. When you are done, press \"Download my annotations\" (bottom of the page) and send the file to the dataset team.";
    $("a-comment").value = "";
    drawDecTable();
    if (qcCurrent && qcCurrent.s.id === s.id) renderQC();
  }
  function updateExportBar() {
    var n = state.newDec.length;
    $("export-bar").hidden = state.mode !== "qc";
    $("new-count").textContent = n ? "You have " + n + " annotation" + (n > 1 ? "s" : "") + " not sent yet" : "No annotations yet";
    $("x-mine").disabled = !n; $("x-export").disabled = !n;
  }
  var MINE = ["station_id", "network", "station", "action", "depth_cm", "from", "to", "reason", "reason_text", "comment", "reviewer", "date_reviewed"];
  function exportMine() {
    var lines = [MINE.join(",")].concat(state.newDec.map(function (r) {
      var s = BY_ID[r.station_id] || {};
      var o = {station_id: r.station_id, network: s.net, station: s.name, reason_text: WHY_NAME[r.reason] || ""};
      return MINE.map(function (c) { return csvCell(o[c] != null ? o[c] : r[c]); }).join(",");
    }));
    downloadText("my_annotations_" + today() + ".csv", lines.join("\n") + "\n");
    $("new-count").textContent = "Downloaded. Send the file to the dataset team.";
  }
  function exportFiles() {
    ["v1", "global"].forEach(function (k) {
      var t = (D.decisions && D.decisions[k]) || {header: [], rows: []};
      var mine = state.newDec.filter(function (r) { return r._table === k; });
      if (!mine.length) return;
      var header = t.header.slice();
      CORE.concat(["reason"]).forEach(function (c) { if (header.indexOf(c) < 0) header.push(c); });
      var rows = t.rows.slice();
      mine.forEach(function (r) {   // after the station's last row, else at the end
        var at = -1;
        rows.forEach(function (o, i) { if (o.station_id === r.station_id) at = i; });
        var copy = {}; CORE.concat(["reason"]).forEach(function (c) { copy[c] = r[c]; });
        if (at < 0) rows.push(copy); else rows.splice(at + 1, 0, copy);
      });
      var lines = [header.map(csvCell).join(",")].concat(rows.map(function (o) {
        return header.map(function (c) { return csvCell(o[c]); }).join(",");
      }));
      downloadText("decisions_" + k + ".csv", lines.join("\n") + "\n");
    });
    $("new-count").textContent = "Downloaded the full tables: decisions_v1.csv (NLDAS-3 domain stations) and decisions_global.csv (all others).";
  }
  function mergeFile(file) {
    var rd = new FileReader();
    rd.onload = function () {
      var rows = parseCSV(String(rd.result));
      if (!rows.length) return;
      var h = rows[0], ix = {}; h.forEach(function (c, i) { ix[c.trim()] = i; });
      if (ix.station_id == null || ix.action == null) { alertMsg("The file needs station_id and action columns."); return; }
      var have = {};
      function key(r) { return CORE.slice(0, 5).map(function (c) { return r[c] || ""; }).join("|"); }
      ["v1", "global"].forEach(function (k) { ((D.decisions && D.decisions[k] && D.decisions[k].rows) || []).forEach(function (r) { have[key(r)] = 1; }); });
      state.newDec.forEach(function (r) { have[key(r)] = 1; });
      var added = 0, skipped = 0;
      rows.slice(1).forEach(function (v) {
        var r = {}; CORE.concat(["reason"]).forEach(function (c) { r[c] = ix[c] != null ? (v[ix[c]] || "").trim() : ""; });
        var s = BY_ID[r.station_id];
        if (!s || !r.action || have[key(r)]) { skipped++; return; }
        r._table = s.src === "v1" ? "v1" : "global"; have[key(r)] = 1;
        state.newDec.push(r); added++;
      });
      saveNew();
      alertMsg("Merged " + added + " rows (" + skipped + " already there or unknown station).");
      if (state.id) { drawDecTable(); if (qcCurrent) renderQC(); }
    };
    rd.readAsText(file);
  }
  function alertMsg(t) { $("a-msg").textContent = t; $("new-count").textContent = t; }

  // ---------- page ----------
  function selectStation(id) {
    if (!BY_ID[id]) return;
    state.id = id;
    var s = BY_ID[id];
    $("empty").hidden = true; $("station").hidden = false;
    drawHeader(s);
    if (state.mode === "lsm") drawLSM(s); else drawQC(s);
    drawList(); drawMap();
    storeSet("ismn_dash_last_" + state.mode, id);
  }
  function setMode(m) {
    state.mode = m;
    $("mode-name").textContent = m === "lsm" ? "LSM mode" : "QAQC mode";
    if (state.selecting) setSelecting(false);
    fillNetworks();
    $("empty-text").textContent = m === "lsm"
      ? "LSM mode shows the selected reference stations only, with the QAQC soil moisture (sm_qaqc) at 5 cm and in the root zone."
      : "QAQC mode shows every station. Blue: used; grey: not used; orange: your annotations. Each depth shows the raw data, what the QAQC removed and why, gap-filled days, soil temperature and the expert decisions.";
    updateExportBar();
    var keep = state.id && inMode(BY_ID[state.id]) ? state.id : storeGet("ismn_dash_last_" + m);
    drawMap(); drawList();
    if (keep && BY_ID[keep] && inMode(BY_ID[keep])) selectStation(keep);
    else { state.id = null; $("station").hidden = true; $("empty").hidden = false; drawMap(); drawList(); }
  }

  var mapReady = false;
  function openMode(m) {
    if (location.hash !== "#" + m) { location.hash = m; return; }   // hashchange calls back
    $("home").hidden = true; $("main").hidden = false;
    $("mode-name").hidden = false; $("go-home").hidden = false;
    if (!mapReady) {
      drawMap();
      $("map").on("plotly_click", function (ev) { var p = ev.points && ev.points[0]; if (p && p.customdata) selectStation(p.customdata); });
      mapReady = true;
    }
    setMode(m);
    window.dispatchEvent(new Event("resize"));
  }
  function goHome() {
    if (location.hash) { history.pushState("", document.title, location.pathname + location.search); }
    if (state.selecting) setSelecting(false);
    $("main").hidden = true; $("home").hidden = false;
    $("mode-name").hidden = true; $("go-home").hidden = true; $("export-bar").hidden = true;
  }
  function fromHash() {
    var h = location.hash.replace("#", "");
    if (h === "lsm" || h === "qc") openMode(h); else goHome();
  }

  function init() {
    $("built").textContent = "Version: " + (BUILT.product || "") + "  ·  Built: " + (BUILT.date || "");
    $("a-reason").innerHTML = WHY.map(function (g) {
      return '<optgroup label="' + esc(g[0]) + '">' + g[1].map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + "</option>"; }).join("") + "</optgroup>";
    }).join("");
    $("a-action").innerHTML = Object.keys(ACTION_TEXT).map(function (k) { return '<option value="' + k + '">' + k + " – " + esc(ACTION_TEXT[k]) + "</option>"; }).join("");
    $("a-reviewer").value = storeGet("ismn_dash_reviewer") || "";
    $("map-global").addEventListener("click", function () { state.net = ""; $("f-net").value = ""; state.mapRev++; drawMap(); drawList(); });
    $("f-net").addEventListener("change", function () { state.net = this.value; drawMap(); drawList(); });
    $("f-search").addEventListener("input", function () { state.q = this.value; drawMap(); drawList(); });
    $("list").addEventListener("click", function (e) { var r = e.target.closest(".row"); if (r) selectStation(r.dataset.id); });

    $("lsm-fill").addEventListener("change", function () { if (lsmCurrent) renderLSM(); });
    $("lsm-csv").addEventListener("click", downloadLSM);
    ["qc-raw", "qc-st", "qc-frozen", "qc-dec"].forEach(function (id) { $(id).addEventListener("change", function () { if (qcCurrent) renderQC(); }); });
    $("qc-select").addEventListener("click", function () { setSelecting(!state.selecting); });
    $("a-add").addEventListener("click", addDecision);
    $("dec-body").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-del]"); if (!b) return;
      state.newDec.splice(parseInt(b.dataset.del, 10), 1); saveNew(); drawDecTable(); if (qcCurrent) renderQC();
    });
    $("x-export").addEventListener("click", exportFiles);
    $("x-mine").addEventListener("click", exportMine);
    $("x-merge").addEventListener("change", function () { if (this.files[0]) mergeFile(this.files[0]); this.value = ""; });
    window.addEventListener("beforeunload", function (e) { if (state.newDec.length && !storeGet(STORE_KEY)) { e.preventDefault(); e.returnValue = ""; } });
    $("hc-lsm").textContent = STATIONS.filter(function (s) { return s.lsm; }).length + " selected stations";
    $("hc-qc").textContent = STATIONS.length + " stations (including " + STATIONS.filter(isSel).length + " selected)";
    document.querySelectorAll(".home-card").forEach(function (b) { b.addEventListener("click", function () { openMode(b.dataset.mode); }); });
    $("go-home").addEventListener("click", goHome);
    initCite();
    window.addEventListener("hashchange", fromHash);
    fromHash();
  }
  init();
})();
