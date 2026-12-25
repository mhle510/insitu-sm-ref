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
           sel: "#1f5fbf", nosel: "#5f6b78", here: "#d62728", ann: "#f28e2b",
           algo: "rgba(255,160,0,0.13)", frozen: "rgba(31,119,180,0.10)", brk: "#c62828",
           del: "rgba(214,39,40,0.16)", res: "rgba(46,125,50,0.16)", per: "#6a1b9a"};

  // reasons for an annotation (written to the "reason" column)
  // reasons for an annotation: cause and condition codes of Siad (2026), Table 4
  var WHY = [
    ["Series", [["spike", "Spike"], ["break", "Break"], ["stuck_plateau", "Plateau / stuck value"], ["noise", "Excess noise"],
                ["below_sensor_limit", "Below sensor limit"], ["above_porosity", "Above porosity"]]],
    ["Context", [["rise_without_rain", "Rise without rain"], ["rain_without_response", "Rain without response"],
                 ["depth_order", "Depth sequence (depth order)"]]],
    ["Condition", [["frozen_soil", "Frozen / near-frozen soil"], ["snow", "Snow"], ["settling", "Settling after installation"],
                   ["maintenance", "Maintenance / site disturbance"]]],
    ["Review", [["drift", "Suspected drift / calibration shift"], ["representativeness", "Limited representativeness"]]]
  ];
  var WHY_NAME = {}; WHY.forEach(function (g) { g[1].forEach(function (o) { WHY_NAME[o[0]] = o[1]; }); });
  var ACTIONS = [["ACCEPT", "Accept"], ["DELETE", "Delete"], ["RESTORE", "Restore"], ["SET_PERIOD", "Set period"],
                 ["ADD_DEPTH", "Add depth"], ["DROP_DEPTH", "Drop depth"], ["EXCLUDE_STATION", "Exclude station"], ["NOTE", "Add note"]];
  var ACTION_NAME = {}; ACTIONS.forEach(function (a) { ACTION_NAME[a[0]] = a[1]; });
  var NEEDS_REASON = {DELETE: 1, RESTORE: 1, SET_PERIOD: 1, DROP_DEPTH: 1, EXCLUDE_STATION: 1};

  // plain wording for the reasons written by the pipeline
  var STD_DEPTHS = "5, 10, 15, 20, 30, 50 or 100 cm";
  function plain(t) {
    t = String(t || "").trim();
    var m, AQ = "Not selected by the autonomous QAQC (Stage 2): ";
    if (!t) return "";
    if (t === "selected") return "Selected";
    if (t === "depth rule not met (< 3 standard depths or none >= 50 cm)") return "Not used: fewer than 3 standard depths, or none at 50 cm or deeper";
    if (t === "no 5 cm") return "Not used: no point sensor at 5 cm";
    if (t === "no soil T at <= 10 cm") return "Not used: no soil temperature at 10 cm or shallower (needed for Soil T QC and Frozen soil)";
    if (/^no SM at a standard point depth/.test(t)) return "Not used: no point sensor with data at a standard depth (" + STD_DEPTHS + ")";
    if ((m = t.match(/longest period (\d+) year\(s\) < (\d+)/))) return AQ + "longest consistent period " + m[1] + " year(s), " + m[2] + " needed";
    if ((m = t.match(/never >= 3 depths with one <= (\d+) cm and one >= (\d+) cm/)))
      return AQ + "never 3 depths at the same time with one at " + m[1] + " cm or shallower and one at " + m[2] + " cm or deeper";
    if (/no good warm season/.test(t)) return AQ + "no warm season with enough data";
    if (t === "excluded by expert review") return "Excluded by expert review (Stage 4)";
    if (t === "layer thicker than max_layer_thickness_cm") return "Layer sensor: raw data only";
    if (t === "not one of the standard depths") return "Point sensor, not at a standard depth: raw data only";
    if (t === "network excluded (layer sensors)") return "Layer sensor network: raw data only";
    if (t === "second native depth on the same standard depth") return "Second sensor at the same standard depth: raw data only";
    if (t === "not selected by the algorithm") return "Not selected by the autonomous QAQC (Stage 2)";
    if (t === "dropped by expert") return "Dropped by expert review (Stage 4)";
    if (t === "no value inside the period") return "No data in the final selected period";
    if (t === "station not selected") return "Station not selected";
    if (t === "not a soil depth") return "Not a soil depth: raw data only";
    return t.replace(/^automatic QAQC: /, AQ);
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
  function netFullName(net) {      // "Deutscher Wetterdienst (DWD)" from the ISMN acknowledgement text
    var e = net.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var m = (REFS.ack || "").match(new RegExp("(?:[:,]|\\band\\b)\\s*([^,:;()]+?)\\s*\\(" + e + "\\)"));
    var t = m ? m[1].trim().replace(/^and\s+/, "") : "";
    if (!t || t.toLowerCase() === net.toLowerCase()) return net;
    return t.charAt(0).toUpperCase() + t.slice(1) + " (" + net + ")";
  }
  function drawRefs(s) {
    var nr = netRefs(s.net), ack = REFS.ack && new RegExp("\\b" + s.net.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(REFS.ack);
    var h = "<h3>References for " + esc(s.net) + "</h3>";
    if (nr.length) h += "<ul>" + nr.map(refItem).join("") + "</ul>";
    else h += '<p class="muted">ISMN lists no publication for this network.' +
              (ack ? " Please acknowledge " + esc(netFullName(s.net)) + " and its operators when you use these data." : "") + "</p>";
    if (REFS.ismn.length) h += "<h3>ISMN</h3><ul>" + refItem(REFS.ismn[0]) + "</ul>";
    $("st-refs").innerHTML = h;
  }
  function citeLines(s) {
    var t = netRefs(s.net).map(function (r) { return "# cite: " + r.text + (r.doi ? " doi:" + r.doi : ""); });
    if (REFS.ismn.length) t.push("# cite (ISMN): " + REFS.ismn[0].text + " doi:" + REFS.ismn[0].doi);
    return t;
  }
  function initCite() {
    $("cite-ismn").innerHTML = REFS.ismn.length ? refItem(REFS.ismn[0]) : "";   // Dorigo et al. (2021)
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
  // ---------- map ----------
  // background: Simple (country borders) or Topographic (OpenTopoMap, see-through); country borders and names on top;
  // the elevation line uses AWS Terrain Tiles (Terrarium); a list click zooms to the station
  var DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
  var TOPO_ATTR = 'Map data: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | ' +
                  'Map style: © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)';
  var MAPST = {bg: "simple", op: 0.4, focus: null};
  // global view: about 315 degrees of longitude across the map (zoom = log2(map width / 512), checked on screen)
  function mapZoomGlobal() { return Math.max(0, Math.log2(($("map").clientWidth || 440) / 512)); }
  function mapZoomWorld() { return Math.max(0, Math.log2(($("map").clientWidth || 440) / 300)); }
  function mapView(list) {          // the whole world centred on CONUS (no network chosen), or the stations of the chosen network
    if (!state.net || !list.length) return {center: {lon: -96, lat: 30}, zoom: mapZoomGlobal()};
    var la = list.map(function (s) { return s.lat; }), lx = lonSpan(list.map(function (s) { return s.lon; }));
    return fitBox(lx[0], lx[1], Math.min.apply(null, la), Math.max.apply(null, la), 1.4);
  }
  // shortest longitude range holding all stations: it may cross the date line (e.g. SOILSCAPE: US and New Zealand),
  // then the east end is given as lon + 360 so the map centres over the Pacific
  function lonSpan(lons) {
    var a = lons.slice().sort(function (p, q) { return p - q; }), n = a.length, gap = a[0] + 360 - a[n - 1], i0 = -1;
    for (var i = 0; i < n - 1; i++) if (a[i + 1] - a[i] > gap) { gap = a[i + 1] - a[i]; i0 = i; }
    return i0 < 0 ? [a[0], a[n - 1]] : [a[i0 + 1], a[i0] + 360];
  }
  function fitBox(x0, x1, y0, y1, pad) {   // centre and zoom that fit a lon/lat box in the map (Web Mercator)
    var W = ($("map").clientWidth || 440), H = ($("map").clientHeight || 320);
    function my(lat) { var r = Math.max(-85, Math.min(85, lat)) * Math.PI / 180; return Math.log(Math.tan(Math.PI / 4 + r / 2)); }
    var dx = Math.max(x1 - x0, 1) * pad, dy = Math.max(my(y1) - my(y0), 0.02) * pad;
    var zx = Math.log2(W * 360 / (512 * dx)), zy = Math.log2(H * 2 * Math.PI / (512 * dy));   // MapLibre: world = 512 px at zoom 0
    var cy = Math.atan(Math.sinh((my(y0) + my(y1)) / 2)) * 180 / Math.PI;
    var cx = (x0 + x1) / 2; if (cx > 180) cx -= 360;
    return {center: {lon: cx, lat: cy}, zoom: Math.max(0, Math.min(12, Math.min(zx, zy)))};
  }
  // country names: shown when the country is big enough for the zoom (area >= 4e6 km2 / f^2, f = zoom factor
  // relative to the world view); none on the world view; countries under 1000 km2 never
  var CN_KEYS = Object.keys(window.ISMN_COUNTRIES || {});
  function labelText(zoom) {
    var f = Math.pow(2, zoom - mapZoomWorld()), CN = window.ISMN_COUNTRIES || {};
    return CN_KEYS.map(function (k) { var a = CN[k][1]; return f >= 1.8 && a >= 1000 && a >= 4e6 / (f * f) ? CN[k][0] : ""; });
  }
  var lastLabelZ = null;
  function updateLabels() {
    var g = $("map")._fullLayout && $("map")._fullLayout.map; if (!g) return;
    var z = Math.round(g.zoom * 4) / 4;
    if (z === lastLabelZ) return;
    lastLabelZ = z;
    Plotly.restyle("map", {text: [labelText(z)]}, [0]).catch(function () {});
  }
  function drawMap() {
    var list = filtered().filter(function (s) { return s.lat != null && s.lon != null; });
    var v = mapView(list);
    var traces = [{type: "scattermap", mode: "text", name: "countries", hoverinfo: "skip",
                   lon: CN_KEYS.map(function (k) { return window.ISMN_COUNTRIES[k][2]; }),
                   lat: CN_KEYS.map(function (k) { return window.ISMN_COUNTRIES[k][3]; }),
                   text: labelText(v.zoom), textfont: {size: 11, color: "#3e4852"}}];
    function tr(sub, name, color, size, op) {
      return {type: "scattermap", mode: "markers", name: name,
              lon: sub.map(function (s) { return s.lon; }), lat: sub.map(function (s) { return s.lat; }),
              customdata: sub.map(function (s) { return s.id; }),
              text: sub.map(function (s) {
                return "<b>" + esc(s.name) + "</b> (" + esc(s.net) + ")<br>" + (s.elev != null && s.elev !== "" ? "elevation " + esc(s.elev) + " m<br>" : "") +
                       (isSel(s) ? "selected " + esc(s.p0) + " to " + esc(s.p1) : esc(plain(s.why)));
              }),
              hovertemplate: "%{text}<extra></extra>", marker: {color: color, size: size, opacity: op}};
    }
    function ring(t, color, extra) {      // a halo under the dots (tile maps have no marker outline)
      var r = JSON.parse(JSON.stringify(t)); r.marker = {color: color, size: t.marker.size + extra, opacity: 1};
      r.hoverinfo = "skip"; delete r.hovertemplate; return r;
    }
    var cur = state.id && BY_ID[state.id];
    if (cur && cur.lat != null && inMode(cur)) traces.push(ring(tr([cur], "this station", C.here, 8, 1), C.here, 8));
    var ann = state.mode === "qc" ? annotated() : {};
    var groups = [];
    if (state.mode === "qc") groups.push(tr(list.filter(function (s) { return !isSel(s) && !ann[s.id]; }), "not selected", C.nosel, 6, 0.9));
    groups.push(tr(list.filter(function (s) { return isSel(s) && !ann[s.id]; }), "selected", C.sel, state.mode === "qc" ? 8 : 7, 0.95));
    if (state.mode === "qc") groups.push(tr(list.filter(function (s) { return ann[s.id]; }), "annotated", C.ann, 9, 1));
    groups.forEach(function (g) { traces.push(ring(g, "#ffffff", 2.5)); traces.push(g); });
    var layers = [];
    if (MAPST.bg === "topo") layers.push({sourcetype: "raster", below: "traces", opacity: 1 - MAPST.op, sourceattribution: TOPO_ATTR,
      source: ["https://a.tile.opentopomap.org/{z}/{x}/{y}.png", "https://b.tile.opentopomap.org/{z}/{x}/{y}.png",
               "https://c.tile.opentopomap.org/{z}/{x}/{y}.png"]});
    // states and provinces (admin level 1), lighter than the country borders, under them
    if (window.ISMN_ADMIN1_50) layers.push({sourcetype: "geojson", source: window.ISMN_ADMIN1_50, type: "line", below: "traces",
                 color: "#8a949e", line: {width: 0.5}, opacity: 0.8, maxzoom: 4});
    if (window.ISMN_ADMIN1_10) layers.push({sourcetype: "geojson", source: window.ISMN_ADMIN1_10, type: "line", below: "traces",
                 color: "#8a949e", line: {width: 0.5}, opacity: 0.8, minzoom: 4});
    layers.push({sourcetype: "geojson", source: window.ISMN_BORDERS, type: "line", below: "traces",
                 color: "#4a5560", line: {width: 0.8}, opacity: 0.8});
    var rev = state.mode + "|" + state.net + "|" + state.mapRev;
    var layout = {
      margin: {l: 0, r: 0, t: 0, b: 0}, showlegend: false, paper_bgcolor: "#fff", uirevision: rev, dragmode: "pan",
      map: {uirevision: rev, style: "white-bg", layers: layers, center: v.center, zoom: v.zoom}
    };
    lastLabelZ = null;
    Plotly.react("map", traces, layout, {displaylogo: false, responsive: true, scrollZoom: true,
                                          modeBarButtons: [["zoomInMap", "zoomOutMap", "resetViewMap"]]})
      .catch(function () {})                  // a tile that fails to load (no internet) must not stop the page
      .then(function () {
        bindMap();
        var m = mapObj(), f = MAPST.focus;     // a list click: move the map to the station; later redraws keep this view
        MAPST.focus = null;
        if (m && f) m.jumpTo({center: [f.lon, f.lat], zoom: Math.max(8, m.getZoom())}, {originalEvent: {}});   // counted as a user move, so it is kept
      });
    var leg = state.mode === "qc"
      ? '<span><i style="background:' + C.sel + '"></i>selected</span><span><i style="background:' + C.nosel + '"></i>not selected (hover for the reason)</span>' +
        '<span><i style="background:' + C.ann + '"></i>your annotations</span>'
      : '<span><i style="background:' + C.sel + '"></i>selected reference stations</span>';
    $("map-legend").innerHTML = leg;
  }

  // ---------- elevation (AWS Terrain Tiles, Terrarium PNG: e = r*256 + g + b/256 - 32768 m) ----------
  var DEM_ATTR = 'Elevation: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">' +
                 "Terrain Tiles (Mapzen, AWS Open Data; USGS SRTM, GMTED2010, 3DEP, ETOPO1 and others)</a>";
  function mapObj() { var g = $("map")._fullLayout; return g && g.map && g.map._subplot && g.map._subplot.map; }
  function bindMap() {
    var m = mapObj(); if (!m) return;
    if (!m.isStyleLoaded()) {          // try again shortly (waiting for "idle" can take long while tiles load)
      if (!m._ismnWait) { m._ismnWait = true; setTimeout(function () { m._ismnWait = false; bindMap(); }, 200); }
      return;
    }
    try { m.dragRotate.disable(); m.touchZoomRotate.disableRotation(); } catch (e) {}   // keep the map flat, north up
    if (!m._ismnBound) {
      m._ismnBound = true;
      m.on("moveend", function () { updateLabels(); updateElev(); });
      m.on("move", updateScale);
      m.on("mousemove", function (e) { cursorElev(e.lngLat); });
      m.on("mouseout", function () { cursorElev(null); });
    }
    updateElev(); updateScale();
  }
  // ---------- scale bars: 1, 9 and 36 km (grid sizes); only bars 12 to 200 px long, at most two (the longest)
  var SCALE_KM = [1, 9, 36], SCALE_PX = [12, 200];
  function updateScale() {
    var m = mapObj(), box = $("m-scale"); if (!m || !box) return;
    var lat = m.getCenter().lat, mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * Math.pow(2, m.getZoom()));
    var bars = SCALE_KM.map(function (k) { return [k, k * 1000 / mpp]; })
                       .filter(function (b) { return b[1] >= SCALE_PX[0] && b[1] <= SCALE_PX[1]; }).slice(-2);
    box.innerHTML = bars.reverse().map(function (b) {
      return '<span class="sb"><i style="width:' + b[1].toFixed(1) + 'px"></i><b>' + b[0] + " km</b></span>";
    }).join("");
  }
  var demCache = {};
  function demTile(z, x, y) {
    var k = z + "/" + x + "/" + y;
    if (!demCache[k]) demCache[k] = new Promise(function (ok) {
      var img = new Image(); img.crossOrigin = "anonymous";
      img.onload = function () {
        try {
          var c = document.createElement("canvas"); c.width = c.height = 256;
          var g = c.getContext("2d"); g.drawImage(img, 0, 0);
          var d = g.getImageData(0, 0, 256, 256).data, e = new Float32Array(65536);
          for (var i = 0; i < 65536; i++) e[i] = d[4 * i] * 256 + d[4 * i + 1] + d[4 * i + 2] / 256 - 32768;
          ok(e);
        } catch (err) { ok(null); }
      };
      img.onerror = function () { ok(null); };
      img.src = DEM_URL.replace("{z}", z).replace("{x}", x).replace("{y}", y);
    });
    return demCache[k];
  }
  function tileXY(lon, lat, z) {    // fractional tile coordinates (Web Mercator)
    var n = Math.pow(2, z), r = Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180;
    return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n];
  }
  function elevOn() { return MAPST.bg === "topo"; }
  var elevView = "", elevCur = "", elevTok = 0;
  function showElev() {
    $("m-elev").innerHTML = elevOn() ? (elevView || "Elevation in view: loading…") + (elevCur ? " · at cursor: " + elevCur : "") + "<br>" + DEM_ATTR : "";
  }
  function fmtM(v) { return Math.round(v).toLocaleString("en-US") + " m"; }
  function updateElev() {
    if (!elevOn()) { showElev(); return; }
    var m = mapObj(); if (!m) return;
    var b = m.getBounds(), w = Math.max(-180, b.getWest()), e = Math.min(180, b.getEast()), s = b.getSouth(), n = b.getNorth();
    var z = Math.max(0, Math.min(10, Math.round(m.getZoom())));
    var t0, t1;
    for (;;) { t0 = tileXY(w, n, z); t1 = tileXY(e, s, z); if ((Math.floor(t1[0]) - Math.floor(t0[0]) + 1) * (Math.floor(t1[1]) - Math.floor(t0[1]) + 1) <= 16 || z === 0) break; z--; }
    var tok = ++elevTok, jobs = [], N = Math.pow(2, z);
    for (var tx = Math.floor(t0[0]); tx <= Math.floor(t1[0]); tx++)
      for (var ty = Math.max(0, Math.floor(t0[1])); ty <= Math.min(N - 1, Math.floor(t1[1])); ty++)
        jobs.push([tx, ty, demTile(z, ((tx % N) + N) % N, ty)]);
    Promise.all(jobs.map(function (j) { return j[2]; })).then(function (tiles) {
      if (tok !== elevTok) return;
      var lo = Infinity, hi = -Infinity;
      tiles.forEach(function (d, i) {
        if (!d) return;
        var tx = jobs[i][0], ty = jobs[i][1];
        for (var py = 0; py < 256; py += 2) {
          var fy = (ty + py / 256 - t0[1]) / (t1[1] - t0[1]); if (fy < 0 || fy > 1) continue;
          for (var px = 0; px < 256; px += 2) {
            var fx = (tx + px / 256 - t0[0]) / (t1[0] - t0[0]); if (fx < 0 || fx > 1) continue;
            var v = d[py * 256 + px]; if (v < lo) lo = v; if (v > hi) hi = v;
          }
        }
      });
      elevView = isFinite(lo) ? "Elevation in view: " + fmtM(lo) + " to " + fmtM(hi) + (lo < 0 ? " (below 0 m: sea floor)" : "")
                              : "Elevation in view: not available (no internet?)";
      showElev();
    });
  }
  function cursorElev(ll) {
    if (!elevOn() || !ll) { elevCur = ""; showElev(); return; }
    var m = mapObj(), z = Math.max(0, Math.min(12, Math.round(m.getZoom()) + 1)), t = tileXY(ll.lng, ll.lat, z), N = Math.pow(2, z);
    var tx = Math.floor(t[0]), ty = Math.floor(t[1]);
    if (ty < 0 || ty >= N) return;
    demTile(z, ((tx % N) + N) % N, ty).then(function (d) {
      if (!d) return;
      elevCur = fmtM(d[Math.min(255, Math.floor((t[1] - ty) * 256)) * 256 + Math.min(255, Math.floor((t[0] - tx) * 256))]);
      showElev();
    });
  }

  // ---------- list ----------
  function drawList() {
    var list = filtered().slice().sort(function (a, b) {
      return a.net < b.net ? -1 : a.net > b.net ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    var nSel = list.filter(isSel).length, ann = state.mode === "qc" ? annotated() : {};
    $("list-count").textContent = list.length + " stations" + (state.mode === "qc" ? " (" + nSel + " selected)" : "");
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
    if (state.mode === "qc") b.push(isSel(s) ? '<span class="badge sel">selected</span>' : '<span class="badge no">not selected</span>');
    if (rd) b.push('<span class="badge">Reviewed: ' + esc(rd) + "</span>");
    if (s.dense) b.push('<span class="badge">dense network</span>');
    $("st-badges").innerHTML = b.join("");
    var f = [];
    function row(k, v) { if (v) f.push("<dt>" + esc(k) + "</dt><dd>" + v + "</dd>"); }
    if (isSel(s)) row("Final selected period", esc(s.p0 + " to " + s.p1));
    else row("Why not selected", esc(plain(s.why)));
    row("Final selected depths", s.dsel.length ? esc(s.dsel.join(", ")) + " cm" : "");
    row("Depths at the station", s.dall.length ? esc(s.dall.join(", ")) + " cm" : "");
    if (state.mode === "lsm") {
      row("Root zone", s.rz ? "0.1 × " + s.rz[0] + " + 0.3 × " + s.rz[1] + " + 0.6 × " + s.rz[2] + " cm"
                            : "not available (needs three different depths)");
    } else {
      if (s.algo) row("Autonomous selected period", esc(s.algo.status === "candidate"
        ? s.algo.y0 + " to " + s.algo.y1 + ", depths " + s.algo.depths.split(";").join(", ") + " cm"
        : (plain(s.algo.why || s.algo.status) === plain(s.why) ? "none (see Why not selected)" : plain(s.algo.why || s.algo.status))));
      row("Expert review (Stage 4)", esc(s.review.split(";").map(function (a) { return ACTION_NAME[a.trim()] || a; }).join(", ")));
      if (s.nother) row("Other sensors", s.nother + " (layer sensors or point sensors not at a standard depth; raw data only)");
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
  // one hover point per day, carrying every value of that exact date (other traces do not hover)
  function dayHover(x, text, y, yaxis) {
    return {x: x, y: x.map(function () { return y; }), text: text, yaxis: yaxis || "y", type: "scatter", mode: "markers",
            marker: {size: 6, color: "rgba(0,0,0,0)"}, showlegend: false, name: "day",
            hovertemplate: "%{text}<extra></extra>", hoverlabel: {bgcolor: "#fff", bordercolor: "#9aa5b1", font: {color: "#1f2933", size: 12}}};
  }
  function noHover(tr) { tr.forEach(function (t) { t.hoverinfo = "skip"; delete t.hovertemplate; }); return tr; }
  function f3(v) { return v == null ? "none" : v.toFixed(3); }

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
      noHover(tr);
      tr.push(dayHover(x, x.map(function (dd, i) {
        var v = r.v[i], c = r.c[i];
        return "<b>" + dd + "</b><br>QAQC SM: " + (c === 0 ? f3(v) + " (observed)" : c === 1 ? (withFill ? f3(v) + " (gap-filled)" : "none (gap-filled day hidden)") : "none");
      }), top / 2));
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

  // ---------- QAQC panel: chart (lines) + strip (periods, removals by stage) ----------
  // terms follow the workflow: Stage 1 Daily clean, Stage 2 Consistent period, Stage 3 Checks,
  // Stage 4 Expert review, Stage 5 Gap filling, Stage 6 Product
  var STAGE1 = [[1, "Range", "#d62728"], [2, "Stuck sensor", "#ff7f0e"], [3, "Soil T QC", "#9467bd"],
                [4, "Frozen soil", "#b5d4f4"]];                       // 4 is a condition: pale
  var STAGE2 = [[6, "Sensor shift", "#8c564b"], [34, "Spike", "#e377c2"]];
  var FILLM = [[1, "Daily average replacement (DAR)", "#17a2b8"], [2, "Linear interpolation", "#7f77dd"],
               [0, "Gap-filled (method not in this export)", "#6b7785"]];
  var P_AUTO = "#ef9f27", P_FINAL = "#4f8f2a", DEL = "#e24b4a", RES = "#2e7d32";
  var ROWS = ["Autonomous", "Final", "Stage 1", "Stage 2", "Stage 4"];   // top to bottom
  function rowY(name) { return ROWS.length - 1 - ROWS.indexOf(name) + 0.5; }

  function autoDepths(s) { return s.algo && s.algo.status === "candidate" ? String(s.algo.depths).split(";").map(Number) : []; }

  function renderQC() {
    var s = qcCurrent.s, d = qcCurrent.d;
    var x = dates(d.t0, d.n);
    var showRaw = $("qc-raw").checked, showSt = $("qc-st").checked;
    purgeQC();
    var host = $("qc-panels"); host.innerHTML = "";
    var dec = decisionsFor(s.id);
    var autoD = autoDepths(s);
    var autoP = s.algo && s.algo.status === "candidate" ? [s.algo.y0 + "-01-01", s.algo.y1 + "-12-31"] : null;
    var finP = isSel(s) && s.p0 ? [s.p0, s.p1] : null;

    function stripTrace(row, mask, name, color, opacity) {        // a bar in one strip row where mask is true
      var y = mask.map(function (m) { return m ? rowY(row) : null; });
      if (!y.some(function (v) { return v != null; })) return null;
      return {x: x, y: y, yaxis: "y3", type: "scatter", mode: "lines+markers", name: name, connectgaps: false,
              line: {color: color, width: 9}, marker: {color: color, size: 9, symbol: "square", opacity: opacity || 1},
              opacity: opacity || 1, hovertemplate: row + ": " + name + "<extra></extra>"};
    }
    function periodTrace(row, p, color, name, dash) {
      return {x: [p[0], p[1]], y: [rowY(row), rowY(row)], yaxis: "y3", type: "scatter", mode: "lines", name: name,
              line: {color: color, width: 9, dash: dash || "solid"}, hovertemplate: name + ": " + p[0] + " to " + p[1] + "<extra></extra>"};
    }
    function layout(top, hasSt, strip) {
      var l = baseLayout(null, "SM (m³/m³)", top, {y2: hasSt});
      l.yaxis.domain = strip ? [0.33, 1] : [0, 1];
      if (l.yaxis2) l.yaxis2.domain = l.yaxis.domain;
      if (strip) l.yaxis3 = {domain: [0, 0.27], range: [0, ROWS.length], fixedrange: true, showgrid: false, zeroline: false,
                             tickvals: ROWS.map(rowY), ticktext: ROWS, tickfont: {size: 10}, showline: false};
      l.margin.b = 24; l.margin.l = 84;
      l.dragmode = state.selecting ? "select" : "zoom";
      l.selectdirection = "h";
      return l;
    }
    function addPanel(key, head, traces, l, h) {
      var wrap = document.createElement("div");
      wrap.className = "qcpanel";
      wrap.innerHTML = '<div class="ph">' + head + "</div>";
      var div = document.createElement("div");
      div.className = "plot"; div.id = "qc-p-" + key; div.dataset.depth = key;
      if (h) div.style.height = h + "px";
      wrap.appendChild(div); host.appendChild(wrap);
      Plotly.newPlot(div, traces, l, PLOT_CFG);
      qcDivs.push(div.id);
      div.on("plotly_relayout", function (ev) { onSelect(div, ev); });
    }
    function pct(k, n) { return n ? (100 * k / n).toFixed(k && 100 * k / n < 1 ? 1 : 0) + "%" : "–"; }

    var todo = [];
    d.depths.forEach(function (q) { todo.push([q.d, function () {
      var raw = scale(q.raw, 1000), f = unrle(q.f, d.n), a = unrle(q.a, d.n), st = scale(q.st, 10);
      var clip = raw.map(function (v) { return v == null ? null : Math.max(0, Math.min(1, v)); });
      var fin = raw.map(function (v, i) { return f[i] === 0 ? v : null; });
      var why = a.map(function (c, i) {
        var r = STAGE1.concat(STAGE2).filter(function (z) { return z[0] === c; })[0];
        if (f[i] === 8) return "Stage 4: Delete";
        return r ? (c === 6 || c === 34 ? "Stage 2: " : "Stage 1: ") + r[1] : (f[i] === 0 ? "final" : "");
      });
      var tr = [];
      if (showRaw) tr.push({x: x, y: clip, text: why, type: "scatter", mode: "lines", line: {color: "#bdbdbd", width: 0.9}, name: "Raw",
                            hovertemplate: "raw %{y:.3f} · %{text}<extra></extra>"});
      tr.push({x: x, y: fin, type: "scatter", mode: "lines", line: {color: C.final, width: 1.4}, name: "Final", connectgaps: false,
               hovertemplate: "final %{y:.3f}<extra></extra>"});
      var nFill = [0, 0, 0];
      FILLM.forEach(function (m) {
        var fy = new Array(d.n).fill(null), any = false;
        q.fill.forEach(function (p) { if ((p[2] || 0) === m[0]) { fy[p[0]] = p[1] / 1000; any = true; nFill[m[0]]++; } });
        if (any) tr.push({x: x, y: fy, type: "scatter", mode: "markers", name: m[1],
                          marker: {color: m[2], size: 5, symbol: "triangle-up"}, hovertemplate: m[1] + " %{y:.3f}<extra></extra>"});
      });
      var hasSt = showSt && st.some(function (v) { return v != null; });
      if (hasSt) tr.push({x: x, y: st, yaxis: "y2", type: "scatter", mode: "lines", line: {color: C.st, width: 0.9, dash: "dot"}, name: "Soil T",
                          hovertemplate: "soil T %{y:.1f} °C<extra></extra>"});
      // strip: periods
      var isAuto = autoP && autoD.indexOf(q.d) >= 0, isFin = finP && s.dsel.indexOf(q.d) >= 0;
      if (isAuto) tr.push(periodTrace("Autonomous", autoP, P_AUTO, "Autonomous selected period"));
      if (isFin) tr.push(periodTrace("Final", finP, P_FINAL, "Final selected period"));
      // strip: removals
      STAGE1.forEach(function (z) { var t = stripTrace("Stage 1", a.map(function (c) { return c === z[0]; }), z[1], z[2]); if (t) tr.push(t); });
      STAGE2.forEach(function (z) { var t = stripTrace("Stage 2", a.map(function (c) { return c === z[0]; }), z[1], z[2]); if (t) tr.push(t); });
      var t8 = stripTrace("Stage 4", f.map(function (c) { return c === 8; }), "Delete", DEL); if (t8) tr.push(t8);
      dec.forEach(function (e) {        // Restore rows, and your new annotations (dashed)
        var r = e.row, dd = r.depth_cm ? parseFloat(r.depth_cm) : null;
        if (dd != null && dd !== q.d) return;
        var p = [r.from || (finP || [X_RANGE[0]])[0], r.to || (finP || [0, X_RANGE[1]])[1]];
        if (r.action === "RESTORE") tr.push(periodTrace("Stage 4", p, RES, "Restore" + (e.isNew ? " (your new annotation)" : ""), e.isNew ? "dot" : "solid"));
        else if (r.action === "DELETE" && e.isNew) tr.push(periodTrace("Stage 4", p, DEL, "Delete (your new annotation)", "dot"));
        else if (r.action === "SET_PERIOD" && e.isNew && r.from && r.to) tr.push(periodTrace("Final", p, P_FINAL, "Set period (your new annotation)", "dot"));
      });
      var sh = q.breaks.map(function (b) {
        return {type: "line", xref: "x", yref: "y domain", x0: b, x1: b, y0: 0, y1: 1, line: {color: C.brk, width: 1.2, dash: "dash"}};
      });
      // header
      var nRaw = raw.filter(function (v) { return v != null; }).length;
      var n1 = 0, n2 = 0, n4 = 0, nOut = 0;
      for (var i = 0; i < d.n; i++) {
        if (raw[i] == null) continue;
        if (a[i] >= 1 && a[i] <= 4) n1++; else if (a[i] === 6 || a[i] === 34) n2++;
        else if (f[i] === 8) n4++;
        else if (f[i] === 9) nOut++;        // no stage removed it: outside the final selected period / depths
      }
      var nPer = 0;
      if (isFin) { var i0 = x.indexOf(finP[0]), i1 = x.indexOf(finP[1]); i0 = i0 < 0 ? 0 : i0; i1 = i1 < 0 ? d.n - 1 : i1; nPer = i1 - i0 + 1; }
      var changed = (!!isAuto !== !!isFin) || (isAuto && isFin && (autoP[0] !== finP[0] || autoP[1] !== finP[1]));
      var l1 = ["<b>" + q.d + " cm</b>"];
      if (q.dc && String(q.dc) !== String(q.d)) l1.push('<span class="muted">sensor at ' + esc(q.dc) + " cm</span>");
      l1.push("<span>Autonomous: " + (isAuto ? "selected" : "not selected") + " · Final: " + (isFin ? "selected" : "not selected") +
              (changed ? ' <span class="chg">changed by expert</span>' : "") + "</span>");
      var c3 = [];
      if (q.homog) c3.push("trend / step test: " + esc(homogText(q.homog)));
      if (q.coup) c3.push("depth coupling: " + esc(coupText(q.coup)));
      if (c3.length) l1.push('<span class="muted">Stage 3. Checks: ' + c3.join("; ") + "</span>");
      if (q.breaks.length) l1.push('<span class="muted">Sensor shift date: ' + esc(q.breaks.join(", ")) + "</span>");
      var nF = nFill[0] + nFill[1] + nFill[2];
      var l2 = '<span class="muted">removed (of ' + nRaw + " days with data): Stage 1 " + pct(n1, nRaw) + " · Stage 2 " + pct(n2, nRaw) +
               " · Stage 4 " + pct(n4, nRaw) + " · outside the final selected period " + pct(nOut, nRaw) + "</span>" + (isFin ? '<span class="muted">gap-filled (of the final selected period): ' + pct(nF, nPer) +
               " (DAR " + pct(nFill[1], nPer) + ", linear " + pct(nFill[2], nPer) + (nFill[0] ? ", method not in this export " + pct(nFill[0], nPer) : "") + ")</span>" : "");
      var fillAt = {}; q.fill.forEach(function (p) { fillAt[p[0]] = p; });
      var FN = {1: "Daily average replacement (DAR)", 2: "Linear interpolation", 0: "Gap-filled"};
      noHover(tr);
      var top = ymax([fin, clip]);
      tr.push(dayHover(x, x.map(function (dd, i) {
        var t = ["<b>" + dd + "</b>", "raw: " + f3(raw[i]), "final: " + (f[i] === 0 ? f3(raw[i]) : "none")];
        if (fillAt[i]) t.push(FN[fillAt[i][2] || 0] + ": " + f3(fillAt[i][1] / 1000));
        if (st[i] != null) t.push("soil T: " + st[i].toFixed(1) + " °C");
        if (raw[i] != null && f[i] !== 0) t.push("removed: " + (why[i] || (f[i] === 9 ? "outside the final selected period" : "–")));
        return t.join("<br>");
      }), top / 2));
      var l = layout(top, hasSt, true); l.shapes = sh;
      addPanel(String(q.d), '<div class="ph1">' + l1.join("") + '</div><div class="ph2">' + l2 + "</div>", tr, l, 330);
    }]); });

    (d.other || []).forEach(function (o, k) { todo.push([(parseFloat(o.from) + parseFloat(o.to)) / 2, function () {
      var raw = scale(o.raw, 1000), st = scale(o.st, 10);
      var clip = raw.map(function (v) { return v == null ? null : Math.max(0, Math.min(1, v)); });
      var tr = [{x: x, y: clip, type: "scatter", mode: "lines", line: {color: "#5f6b78", width: 0.9}, name: "Raw",
                 hovertemplate: "raw %{y:.3f}<extra></extra>"}];
      var hasSt = showSt && st.some(function (v) { return v != null; });
      if (hasSt) tr.push({x: x, y: st, yaxis: "y2", type: "scatter", mode: "lines", line: {color: C.st, width: 0.9, dash: "dot"}, name: "Soil T"});
      var lbl = o.from === o.to ? o.from + " cm" : o.from + "–" + o.to + " cm";
      addPanel("o" + k, "<div class=\"ph1\"><b>" + esc(lbl) + '</b><span class="muted">' + esc(sensorText(o.why, o.from, o.to)) + "</span></div>",
               tr, layout(ymax([clip]), hasSt, false), 220);
    }]); });
    todo.sort(function (a, b) { return a[0] - b[0]; }).forEach(function (t) { t[1](); });
    drawQCLegend();
    syncX(qcDivs);
  }

  // Stage 3. Checks: coupling text from the pipeline ("flagged: wavelet,granger?; (jump)") in words
  var COUP = {missing: "too many missing days", low: "low values", flatline: "flat line", wavelet: "wavelet coherence",
              granger: "Granger causality", "granger?": "Granger causality not evaluable"};
  function coupText(c) {
    var t = String(c.text || c.status || ""), jump = /\(jump\)/.test(t);
    t = t.replace(/;?\s*\(jump\)/, "").trim();
    var m = t.match(/^(\w+)(?::\s*(.*))?$/), st = m ? m[1] : t, fl = m && m[2] ? m[2].split(",") : [];
    var head = {passed: "passed", flagged: "flagged", not_evaluable: "not evaluable"}[st] || st;
    var names = fl.map(function (k) { return COUP[k.trim()] || k.trim(); });
    return head + (names.length ? " (" + names.join(", ") + ")" : "") + (jump ? "; abrupt change found" : "");
  }
  function homogText(h) {
    return String(h.class).replace("not_testable", "not testable") + (h.change && h.change !== "NA" ? " (change " + h.change + ")" : "");
  }

  function sensorText(why, from, to) {
    var rng = from === to ? from + " cm" : from + "–" + to + " cm";
    if (why === "layer thicker than max_layer_thickness_cm") return "Layer sensor (" + rng + "): raw data only";
    if (why === "network excluded (layer sensors)") return "Layer sensor network: raw data only";
    if (why === "not one of the standard depths") return "Point sensor, not at a standard depth (" + STD_DEPTHS + "): raw data only";
    if (why === "second native depth on the same standard depth") return "Second sensor at the same standard depth: raw data only";
    return plain(why) + ": raw data only";
  }

  function legendItem(sw, label) { return '<span class="li">' + sw + esc(label) + "</span>"; }
  function swBar(c, o, dash) { return '<i class="sw bar" style="background:' + (dash ? "transparent;border:2px dotted " + c : c) + ";opacity:" + (o || 1) + '"></i>'; }
  function swLine(c, w, dash) { return '<i class="sw ln" style="border-top:' + (w || 2) + "px " + (dash || "solid") + " " + c + '"></i>'; }
  function swTri(c) { return '<i class="sw tri" style="border-bottom-color:' + c + '"></i>'; }
  function drawQCLegend() {
    var g = [];
    function grp(title, items) { g.push('<div class="lg"><b>' + esc(title) + "</b>" + items.join("") + "</div>"); }
    grp("Periods", [legendItem(swBar(P_AUTO), "Autonomous selected period (Stage 2)"), legendItem(swBar(P_FINAL), "Final selected period (Stage 4)")]);
    grp("Soil moisture", [legendItem(swLine("#bdbdbd"), "Raw"), legendItem(swLine(C.final), "Final (Stage 6. Product)")]);
    grp("Stage 1. Daily clean: removed", STAGE1.map(function (z) { return legendItem(swBar(z[2]), z[1] + (z[0] === 4 ? " (condition)" : "")); }));
    grp("Stage 2. Consistent period: removed", STAGE2.map(function (z) { return legendItem(swBar(z[2]), z[1]); }).concat([legendItem(swLine(C.brk, 2, "dashed"), "Sensor shift date")]));
    grp("Stage 4. Expert review", [legendItem(swBar(DEL), "Delete"), legendItem(swBar(RES), "Restore"), legendItem(swBar("#555", 1, true), "Your new annotation")]);
    grp("Stage 5. Gap filling", FILLM.slice(0, 2).map(function (m) { return legendItem(swTri(m[2]), m[1]); }));
    grp("Soil temperature", [legendItem(swLine(C.st, 2, "dotted"), "Soil T (right axis)")]);
    $("qc-legend").innerHTML = g.join("");
  }

  // shared x zoom across the panels of one mode
  var syncBusy = false;
  // ---------- y axes follow the zoom: fit the data in view, padded, never beyond the panel's full-record range
  // (SM: [0, top] as drawn; soil T: its full-record range). xr = null resets to the full range.
  function tMs(v) { return typeof v === "number" ? v : Date.parse(String(v).length > 10 ? String(v).replace(" ", "T") + "Z" : v); }
  function yFit(div, xr) {
    if (!div._yFull) {
      div._yFull = div.layout.yaxis.range.slice();
      var a = yMinMax(div, "y2", -Infinity, Infinity);
      if (a) { var p2 = Math.max(a[1] - a[0], 1) * 0.05; div._y2Full = [a[0] - p2, a[1] + p2]; }
    }
    var u = {"yaxis.range": div._yFull.slice()};
    if (div.layout.yaxis2) u["yaxis2.range"] = div._y2Full ? div._y2Full.slice() : undefined;
    if (!xr) return u;
    var t0 = tMs(xr[0]), t1 = tMs(xr[1]);
    if (t0 <= tMs(X_RANGE[0]) && t1 >= tMs(X_RANGE[1])) return u;     // whole record in view (e.g. double-click reset)
    var a1 = yMinMax(div, "y", t0, t1), F = div._yFull;
    if (a1) {
      var p1 = Math.max(a1[1] - a1[0], 0.02) * 0.08;
      u["yaxis.range"] = [Math.max(F[0], a1[0] - p1), Math.min(F[1], a1[1] + p1)];
    }
    if (div.layout.yaxis2 && div._y2Full) {
      var b = yMinMax(div, "y2", t0, t1), G = div._y2Full;
      if (b) { var p3 = Math.max(b[1] - b[0], 1) * 0.08; u["yaxis2.range"] = [Math.max(G[0], b[0] - p3), Math.min(G[1], b[1] + p3)]; }
    }
    return u;
  }
  function yMinMax(div, ax, t0, t1) {
    var lo = Infinity, hi = -Infinity;
    (div.data || []).forEach(function (t) {
      if ((t.yaxis || "y") !== ax || t.name === "day" || t.visible === false || t.visible === "legendonly" || !t.x || !t.y) return;
      if (!t._ms) t._ms = t.x.map(tMs);
      for (var i = 0; i < t.y.length; i++) {
        var v = t.y[i]; if (v == null || isNaN(v) || t._ms[i] < t0 || t._ms[i] > t1) continue;
        if (v < lo) lo = v; if (v > hi) hi = v;
      }
    });
    return lo <= hi ? [lo, hi] : null;
  }
  function dayY(div) {      // keep the invisible one-tooltip-per-day points inside the visible SM range
    var r = div.layout.yaxis.range, mid = (r[0] + r[1]) / 2, idx = [];
    (div.data || []).forEach(function (t, i) { if (t.name === "day") idx.push(i); });
    if (idx.length) Plotly.restyle(div, {y: idx.map(function (i) { return div.data[i].x.map(function () { return mid; }); })}, idx);
  }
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
        var xr = ev["xaxis.autorange"] ? null : upd["xaxis.range"];
        Promise.all(group.filter(function (o) { return $(o) && $(o).data; }).map(function (o) {
          var u = yFit($(o), xr);                     // y axes follow the data in view
          if (o !== id) u["xaxis.range"] = upd["xaxis.range"];
          return Plotly.relayout(o, u).then(function () { dayY($(o)); });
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
      return '<tr class="' + (e.isNew ? "new" : "") + '"><td>' + (e.isNew ? "yours (not sent)" : "applied") + "</td><td>" + esc(ACTION_NAME[r.action] || r.action) +
             "</td><td>" + esc(r.depth_cm) + "</td><td>" + esc(r.from) + "</td><td>" + esc(r.to) + "</td><td>" + esc(WHY_NAME[r.reason] || r.reason || "") +
             "</td><td>" + esc(r.comment) +
             "</td><td>" + esc(r.reviewer) + "</td><td>" + (e.isNew ? '<button data-del="' + e.idx + '">remove</button>' : "") + "</td></tr>";
    }).join("");
  }
  function addDecision() {
    var s = BY_ID[state.id]; if (!s) return;
    var a = $("a-action").value, dep = $("a-depth").value, f = $("a-from").value, t = $("a-to").value;
    var msg = "";
    if ((a === "ADD_DEPTH" || a === "DROP_DEPTH") && !dep) msg = ACTION_NAME[a] + " needs a depth.";
    else if ((a === "SET_PERIOD" || a === "DELETE") && (!f || !t)) msg = ACTION_NAME[a] + " needs both dates (select a period on a chart or type them).";
    else if (f && t && f > t) msg = "From is after To.";
    else if (!$("a-reviewer").value.trim()) msg = "Write your name or initials.";
    else if (NEEDS_REASON[a] && !$("a-reason").value) msg = "Choose a reason for " + ACTION_NAME[a] + ".";
    else if (a === "NOTE" && !$("a-comment").value.trim()) msg = "Add note: write the note in Comment.";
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
  var MINE = ["station_id", "network", "station", "action", "action_name", "depth_cm", "from", "to", "reason", "reason_text", "comment", "reviewer", "date_reviewed"];
  function exportMine() {
    var lines = [MINE.join(",")].concat(state.newDec.map(function (r) {
      var s = BY_ID[r.station_id] || {};
      var o = {station_id: r.station_id, network: s.net, station: s.name, reason_text: WHY_NAME[r.reason] || "",
               action_name: ACTION_NAME[r.action] || r.action};
      return MINE.map(function (c) { return csvCell(o[c] != null ? o[c] : r[c]); }).join(",");
    }));
    downloadText("my_annotations_" + today() + ".csv", lines.join("\n") + "\n");
    $("new-count").textContent = "Downloaded. Send the file to the dataset team.";
  }
  function exportFiles() {
    ["v1", "global"].forEach(function (k) {
      var t = (D.decisions && D.decisions[k]) || {header: [], rows: []};
      var mine = state.newDec.filter(function (r) { return r._table === k && r.action !== "NOTE"; });   // notes are not pipeline actions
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
    $("new-count").textContent = "Downloaded the full tables: decisions_v1.csv (NLDAS-3 domain stations) and decisions_global.csv (all others). Add note rows are only in my annotations.";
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
      : "QAQC mode shows every station. Blue: selected; grey: not selected; orange: your annotations. Each depth shows the raw data, what the QAQC removed and why, gap-filled days, soil temperature and the expert decisions.";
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
    $("built").textContent = "Version " + (BUILT.version || "1.0") + "  ·  Updated " + (BUILT.date || "");
    $("a-reason").innerHTML = '<option value="">(choose a reason)</option>' + WHY.map(function (g) {
      return '<optgroup label="' + esc(g[0]) + '">' + g[1].map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + "</option>"; }).join("") + "</optgroup>";
    }).join("");
    $("a-action").innerHTML = ACTIONS.map(function (a) { return '<option value="' + a[0] + '">' + esc(a[1]) + "</option>"; }).join("");
    $("a-reviewer").value = storeGet("ismn_dash_reviewer") || "";
    $("map-global").addEventListener("click", function () { state.net = ""; $("f-net").value = ""; state.mapRev++; drawMap(); drawList(); });
    $("f-net").addEventListener("change", function () { state.net = this.value; drawMap(); drawList(); });
    $("f-search").addEventListener("input", function () { state.q = this.value; drawMap(); drawList(); });
    $("list").addEventListener("click", function (e) {
      var r = e.target.closest(".row"); if (!r) return;
      var st = BY_ID[r.dataset.id]; if (st && st.lat != null) MAPST.focus = st;   // a list click zooms to the station
      selectStation(r.dataset.id);
    });
    $("m-bg").addEventListener("change", function () { MAPST.bg = this.value; $("m-op-wrap").hidden = MAPST.bg !== "topo"; drawMap(); showElev(); });
    $("m-op").addEventListener("input", function () {
      MAPST.op = this.value / 100; $("m-op-v").textContent = this.value + "%";
      var m = mapObj(), ids = m ? (m.getStyle().layers || []).filter(function (l) { return l.type === "raster"; }).map(function (l) { return l.id; }) : [];
      ids.forEach(function (id) { m.setPaintProperty(id, "raster-opacity", 1 - MAPST.op); });
    });
    $("m-op").addEventListener("change", function () { drawMap(); });
    $("m-op-wrap").hidden = true;

    $("lsm-fill").addEventListener("change", function () { if (lsmCurrent) renderLSM(); });
    $("lsm-csv").addEventListener("click", downloadLSM);
    ["qc-raw", "qc-st"].forEach(function (id) { $(id).addEventListener("change", function () { if (qcCurrent) renderQC(); }); });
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
