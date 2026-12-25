# Visualisation parameters (reference settings)

Agreed settings for the map and the time series, recorded 2026-12-25 (scale bars added the same day). Restore point: the commit that last changed this file
(`git log -1 -- docs/viz_parameters.md`). To return to it: `git checkout <that commit> -- web/app.js web/app.css web/index.html web/vendor`.
Each value below is taken from the code; the location is given as file and function.

## 1. Map

### View

| Parameter | Value | Where |
|---|---|---|
| Start view and Global view button | Whole world centred on CONUS: centre 96°W, 30°N; zoom = log2(map width / 512), about 315° of longitude across | `app.js` `mapView`, `mapZoomGlobal` |
| Network view | Fits all stations of the network: box padded 1.4×; zoom = log2(W·360 / (512·Δlon)), the smaller of the lon and lat fits, 0 to 12 | `mapView`, `fitBox` |
| Network across the date line | Shortest longitude range (largest gap between stations left out), e.g. SOILSCAPE US + New Zealand, centred over the Pacific | `lonSpan` |
| List click on a station | Map moves to the station, zoom = max(8, current zoom); the view is kept on later redraws (counted as a user move) | `drawMap` (after `Plotly.react`) |
| Map click on a station | Selects the station, the view does not move | `openMode` (`plotly_click`) |
| Keeping the view | `uirevision` = mode + network + Global-view clicks; any other redraw keeps the user's pan and zoom | `drawMap` |
| Orientation | Flat, north up; rotation off | `bindMap` |
| Zoom controls | Mouse wheel; modebar: zoom in, zoom out, reset view; drag = pan | `drawMap` |
| Map height | 320 px (260 px on narrow screens) | `app.css` `.map` |
| Map engine | Plotly 2.35.2 `scattermap` (MapLibre; world = 512 px at zoom 0) | `vendor/` |

### Background and boundaries

| Layer (bottom to top) | Setting | Where |
|---|---|---|
| Base | `white-bg` | `drawMap` |
| Topographic (option) | OpenTopoMap tiles a/b/c; opacity = 1 − transparency; transparency slider 0–80%, step 10, default 40% | `drawMap`, `index.html` `#m-op` |
| States and provinces, world zoom | Natural Earth 1:50m admin-1 (9 countries: US, Canada, Brazil, Russia, China, India, Indonesia, Australia, South Africa); colour #8a949e, width 0.5, opacity 0.8; zoom < 4 | `drawMap`, `vendor/admin1_lines.js` |
| States and provinces, zoom ≥ 4 | Natural Earth 1:10m admin-1, all countries (simplified to 8%, coordinates 0.01°); same style | same |
| Country borders and coasts | Natural Earth 1:50m (sane-topojson); colour #4a5560, width 0.8, opacity 0.8; lines split at the date line, the 85°S edge removed | `drawMap`, `vendor/country_borders.js` |
| Country names | Shown when area ≥ 4e6 km² / f² and ≥ 1000 km², with f = 2^(zoom − log2(W/300)) ≥ 1.8; font 11 px, #3e4852; updated on each move | `labelText`, `updateLabels` |

### Stations

| Group | Colour | Size (px) | Opacity | Halo |
|---|---|---|---|---|
| Not selected (QAQC mode) | #5f6b78 | 6 | 0.9 | white, +2.5 px |
| Selected | #1f5fbf | 8 (QAQC), 7 (LSM) | 0.95 | white, +2.5 px |
| Your annotations (QAQC mode) | #f28e2b | 9 | 1 | white, +2.5 px |
| This station | #d62728 ring | 8 + 8 | 1 | (red ring) |

Source: `app.js` `C` colours, `drawMap` `tr` and `ring`.

### Scale bars

| Parameter | Value | Where |
|---|---|---|
| Lengths | 1, 9 and 36 km (grid sizes) | `app.js` `SCALE_KM` |
| Shown | Only bars 12 to 200 px long, at most two (the two longest); none at world zoom | `SCALE_PX`, `updateScale` |
| Length | At the map centre latitude: m per px = 40 075 016.686 · cos(lat) / (512 · 2^zoom); updated while the map moves | `updateScale` |
| At 40°N | 36 km alone at zoom ~4.3–6.3; 36 + 9 km ~6.3–8.4; 9 km ~8.4–9.5; 9 + 1 km ~9.5–10.4; 1 km ~10.4–13.6 | |
| Place | Bottom right, left of the map credits; white box, 11 px text; bars end at one line, labels in one 34 px column | `app.css` `.m-scale` |

### Elevation line (Topographic only)

| Parameter | Value | Where |
|---|---|---|
| Data | AWS Terrain Tiles, Terrarium PNG: e = r·256 + g + b/256 − 32768 m | `DEM_URL`, `demTile` |
| Range in view | Tiles at zoom ≤ 10, at most 16 tiles (zoom lowered until it fits); below 0 m marked as sea floor | `updateElev` |
| At cursor | Elevation under the mouse | `cursorElev` |

## 2. Time series

### Axes

| Parameter | Value | Where |
|---|---|---|
| Time axis | Shared start and end for all stations (`BUILT.start` to `BUILT.end`); all panels of a station zoom together | `X_RANGE`, `syncX` |
| Date ticks | < 2 days: `%d %b %Y`; 2–20 days: `%d %b`; 20 days–11 months: `%b %Y`; longer: `%Y`; about 14 ticks; minor grid on | `TICKS`, `baseLayout` |
| SM axis, full view | 0 to top; top = max(0.5, ceil((max SM + 0.02)·10)/10), at most 1 (values > 1 ignored) | `ymax`, `baseLayout` |
| Soil T axis, full view | Right axis, the depth's full-record range + 5% | `yFit` (`_y2Full`) |
| Zoom in time | SM and soil T axes fit the data in view, padded 8% (minimum span 0.02 m³/m³ and 1 °C), never beyond the full view | `yFit`, `yMinMax` |
| Window with no data | Axis keeps the full view | `yFit` |
| Reset | Double-click, or the whole record in view → full view | `PLOT_CFG` `doubleClick: "reset"`, `yFit` |
| Hover | One tooltip per day with all values of that date; it follows the zoom | `dayHover`, `dayY` |
| Modebar | Zoom (time only), reset | `PLOT_CFG` |

### Colours and lines

| Item | Colour, line | Where |
|---|---|---|
| Final SM (QAQC mode) | #111111, width 1.4 | `drawQC`, `C.final` |
| QAQC SM (LSM mode) | #111111, width 1.3 | `lsmSeries` panel, `C.final` |
| Raw SM, standard depth | #bdbdbd, width 0.9 | `drawQC` |
| Raw SM, layer sensor (raw only) | #5f6b78, width 0.9 | `drawQC` (`d.other`) |
| Soil T | rgba(149,117,205,0.55), width 0.9, dotted, right axis | `C.st` |
| Gap-filled day (triangles) | DAR #17a2b8; linear interpolation #7f77dd; method not in export #6b7785 | `FILLM` |
| Stage 1 removed (strip) | Range #d62728; Stuck sensor #ff7f0e; Soil T QC #9467bd; Frozen soil #b5d4f4 (condition) | `STAGE1` |
| Stage 2 removed (strip) | flag 6 #8c564b; Spike #e377c2; sensor shift date #c62828, dashed, width 1.2 | `STAGE2`, `C.brk` |
| Periods (strip) | Autonomous selected period #ef9f27; final selected period #4f8f2a | `P_AUTO`, `P_FINAL` |
| Stage 4 expert review (strip) | Delete #e24b4a; Restore #2e7d32; your new annotation #555 dotted | `DEL`, `RES` |
| Panel height (QAQC) | 330 px per depth | `drawQC` `addPanel` |
