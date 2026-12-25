# insitu-sm-ref

Quality-controlled in situ soil moisture (ISMN) for evaluating land surface models and satellite soil moisture
products, with a standalone dashboard to explore and review the QAQC (`ismn_ref_global_v1`).

## Modes

The page opens on a home menu with the two modes; **Back to home** returns to it.


| Mode | Stations | What it shows |
|---|---|---|
| **LSM mode** | selected reference stations only | QAQC soil moisture (`sm_qaqc`): surface (5 cm) and root zone; native only or native + gap-filled; CSV download |
| **QAQC mode** | every station (selected: blue, not selected: grey) | every depth: raw data, what the QAQC removed and why, gap-filled days, soil temperature, frozen periods, algorithm period, sensor changes, trend and layer tests, expert decisions; annotation and export of the decision tables |

Root zone (LSM mode): `0.1 × L1 + 0.3 × L2 + 0.6 × L3`, with L1 from 5 or 10 cm, L2 from 20, 10 or 15 cm and
L3 from 50, 30 or 20 cm. Each depth fills one layer only (L1 first, then L3, then L2). Stations without three
different depths have no root zone. A root-zone day needs a value at all three layers.

## Generate the dashboard

```bash
python3 build/build_dashboard.py \
    --product          products/ismn_ref_global_v1 \
    --pipeline         products/station_record_global_v1 \
    --decisions-v1     products/station_record_v1/review/decisions.csv \
    --decisions-global products/station_record_global_v1/review/decisions.csv
```

This writes `web/data/`. Copy the `web/` folder to any computer and open `web/index.html` in a browser. No
installation and no server are needed. The map background (OpenTopoMap, optional) and the elevation line
(AWS Terrain Tiles) load from the internet; country borders and names are built in.
To share, zip the `web/` folder.

| Option | Meaning |
|---|---|
| `--product` | ismn_ref product folder (required) |
| `--pipeline` | sm_qc station_record folder: algorithm period, trend and layer tests, sensor changes (optional) |
| `--decisions-v1`, `--decisions-global` | expert decision tables, shown on the charts and kept in the export (optional) |
| `--networks` | only these networks, comma separated |
| `--start`, `--end` | days written (default 2001-01-01 to 2025-12-31) |
| `--out` | output folder (default `web/data`) |
| `--refs` | folder with the ISMN reference files (default `refs/`) |
| `--version` | dataset version shown in the header (default 1.0) |

## References

`refs/` holds the files ISMN ships with each download: `ismn_reference.bibtex` (ISMN papers and the papers of
each network), `ismn_acknowledgement.txt` (networks to acknowledge) and `ISMN_network_flags_descriptions.csv`
(the networks' own quality flags), and `network_references.md` (one curated reference per network: the paper that
describes the network; review it when ISMN updates its files). The build turns these into `web/data/refs.js`. Every station shows
its network's references; **How to cite** (footer) lists the ISMN papers and the acknowledgement text; the CSV
download carries the same citations in its header.

## Annotating (QAQC mode)

1. Pick a station. Press **Select a period on a chart** and drag across the depth you want: the dates and the
   depth go into the form. Or type them.
2. Choose the action (DELETE, RESTORE, SET_PERIOD, ACCEPT, EXCLUDE_STATION, ADD_DEPTH, DROP_DEPTH), write a
   comment and your initials, press **Add**. New rows show dashed on the charts and yellow in the table.
3. **Export decision files** writes `decisions_v1.csv` (stations of the NLDAS-3 review) and/or
   `decisions_global.csv` (all other stations): the full tables, existing rows kept, new rows added. Copy them
   into the review folders of the pipeline and rerun it.

New rows are kept in this browser until exported. **Merge a reviewer file** adds rows from another reviewer's
CSV (columns `station_id, action, depth_cm, from, to, comment, reviewer, date_reviewed`).

## Files

```
build/build_dashboard.py   makes web/data from the products
refs/                      ISMN reference, acknowledgement and network flag files
web/index.html, app.js, app.css
web/vendor/                plotly.js 2.35.2 (MIT), country borders (Natural Earth via sane-topojson) and
                           state and province lines (Natural Earth admin level 1, public domain)
web/data/                  made by the build (not in git)
docs/data_spec.md          what each data file holds
docs/glossary.md           the terms used everywhere (stages, flags, actions, reasons)
docs/viz_parameters.md     the agreed map and time-series settings (restore point: see its first lines)
```

## Map

- **Background:** Simple (country borders) or Topographic (OpenTopoMap, with a transparency slider). Country borders,
  state and province lines and country names are always drawn on top; names appear as you zoom in. At world zoom
  the state lines cover 9 large countries (incl. the US); from zoom 4 they cover all countries.
- **Elevation:** with Topographic on, the line under the map gives the elevation range in view and at the cursor.
- **Zoom:** clicking a station in the list zooms to it; clicking on the map keeps your view. Global view shows the whole world centred on CONUS.
- **Scale:** bars for 1, 9 and 36 km (common grid sizes); only the one or two that are clearly readable at the current
  zoom are shown (12 to 200 px long), measured at the map centre latitude.
- **Time series:** zooming in time rescales the soil moisture and soil temperature axes to the data in view, never
  beyond the full-record range; double-click resets.
- All settings: `docs/viz_parameters.md`.
