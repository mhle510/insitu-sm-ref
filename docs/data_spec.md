# Data files of the dashboard

Written by `build/build_dashboard.py` into `web/data/`. Every file is plain JavaScript loaded with a
`<script>` tag, so the page works from disk (file://) without a server.

Daily series start at `t0` (YYYY-MM-DD) and have `n` days. Soil moisture is stored as integers in
m³/m³ × 1000, soil temperature as °C × 10, missing as `null`. Day codes are run-length encoded as
`[[code, number_of_days], ...]`, with `-1` for no row.

## stations.js

`ISMN.stations = [ {...}, ... ]`, one entry per station of `meta_final.csv`:

| Key | Content |
|---|---|
| `id`, `site`, `net`, `name` | station_id, site_id, network, station |
| `lat`, `lon`, `elev` | location |
| `flag`, `status`, `why` | station_flag, record_status, status_reason |
| `src` | decision_source: `v1` (NLDAS-3 review) or `global` |
| `p0`, `p1` | selected period |
| `dsel`, `dall` | selected depths, standard depths at the station (cm) |
| `dense`, `review` | dense-network rule, expert actions |
| `rz` | root-zone depths `[L1, L2, L3]` or `null` |
| `algo` | algorithm proposal from `2_period/candidates.csv`: status, reason, years, depths |
| `nother` | number of non-standard / layer sensors |
| `file`, `lsm`, `qc` | data file name; whether an LSM file and a QAQC file exist |

`ISMN.built` gives the build date, product name and date range.

## lsm/&lt;station&gt;.js (selected stations)

`ISMN.add("lsm", id, {t0, n, s, sc, rz, rzc, rzd})`

| Key | Content |
|---|---|
| `s` | sm_qaqc at 5 cm (only days with sm_flag 0 or a fill code) |
| `sc` | day type at 5 cm: 0 native (sm_flag 0), 1 gap-filled, -1 none |
| `rz` | root zone 0.1·L1 + 0.3·L2 + 0.6·L3, only days with all three layers |
| `rzc` | 0 when all three layers are native, 1 when any layer is gap-filled, -1 none |
| `rzd` | the three depths used |

## qc/&lt;station&gt;.js (every station with data)

`ISMN.add("qc", id, {t0, n, depths: [...], other: [...]})`

`depths`, one entry per standard depth:

| Key | Content |
|---|---|
| `d`, `dc` | standard depth, sensor depth (cm) |
| `dflag`, `dstatus` | depth_flag, depth_status from `meta_depth.csv` |
| `raw` | sm_raw |
| `f` | sm_flag (final QAQC, after expert review) |
| `a` | auto_flag (automatic QAQC only; frozen shading uses code 4) |
| `fill` | `[[day, value], ...]` gap-filled sm_qaqc |
| `st` | st_raw |
| `homog` | trend test class and change month (`qc_homog/homog_summary.csv`) |
| `coup` | layer (depth-coupling) test of the last round (`3_coupling/coupling_summary.csv`) |
| `breaks` | accepted sensor changes (`qc_period/*/triage_breaks.csv`) |

`other`: non-standard depths and layer sensors, raw only: `from`, `to`, `why`, `raw`, `st`.

## decisions.js

`ISMN.decisions = {v1: {file, header, rows}, global: {file, header, rows}}`: both decision tables with
every column, so that the export writes them back unchanged with the new rows added.

## Adding sources later

Precipitation, API, SMAP or ESA CCI go in as further named series in the station files (for example
`"precip": [...]`, `"smap": [...]`), with the same `t0`/`n` day axis.

## refs.js

`ISMN.refs = {ismn: [...], net: {NETWORK: [...]}, ack: "..."}` built from `refs/ismn_reference.bibtex` and
`refs/ismn_acknowledgement.txt`. Each reference is `{text, doi, url}`; `ismn` lists the ISMN papers with
Dorigo et al. (2021) first; `net` is keyed by the network name of the bibtex note (`Network: SCAN`), matched to
the station's network without regard to case.

## Gap-fill method

`fill` entries are `[day index, sm x 1000, method]`; method 1 = Daily average replacement (DAR), 2 = Linear
interpolation, 0 = not in the export (older exports without the `fill_method` column).
