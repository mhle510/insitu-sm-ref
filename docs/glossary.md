# Glossary

One set of terms, used in the dashboard, the data files and the documentation.

## Workflow stages

| Stage | Name | What it does | Flags (`sm_flag` / `auto_flag`) |
|---|---|---|---|
| Input | Daily in situ SM | daily soil moisture from the ISMN networks | |
| Stage 1 | Daily clean | Range, Stuck sensor, Soil T QC, Frozen soil | 1 Range, 2 Stuck sensor, 3 Soil T QC, 4 Frozen soil |
| Stage 2 | Consistent period | Sensor shift, Spike; one period of 3 years or more with 3 depths or more, including 5 cm | 6 Sensor shift, 34 Spike |
| Stage 3 | Checks | trend / step test, depth coupling | (text only, no flag) |
| Stage 4 | Expert review | period and depth selection; actions below | 8 Delete |
| Stage 5 | Gap filling | Daily average replacement (DAR) or Linear interpolation | 10 x code of the replaced flag; `fill_method` DAR / linear |
| Stage 6 | Product | final in situ SM database (`sm_qaqc`) | 0 observed |

Autonomous QAQC = Stages 1 to 3 (no expert).

## Periods

- **Autonomous selected period**: the period and depths chosen by the autonomous QAQC (Stage 2).
- **Final selected period**: the period and depths after expert review (Stage 4).
- **Frozen soil** is a condition, not a sensor fault (Stage 1).
- **Sensor shift date**: date of a sensor shift found in Stage 2.

## Expert review actions (Stage 4)

| Action | Code in the decision file |
|---|---|
| Accept | ACCEPT |
| Delete | DELETE |
| Restore | RESTORE |
| Set period | SET_PERIOD |
| Add depth / Drop depth | ADD_DEPTH / DROP_DEPTH |
| Exclude station | EXCLUDE_STATION |
| Add note | NOTE (kept in the reviewer's annotation file only, not a pipeline action) |

## Reasons for an annotation

Cause and condition codes of Siad (2026), Table 4.

| Group | Reasons |
|---|---|
| Series | Spike, Break, Plateau / stuck value, Excess noise, Below sensor limit, Above porosity |
| Context | Rise without rain, Rain without response, Depth sequence (depth order) |
| Condition | Frozen / near-frozen soil, Snow, Settling after installation, Maintenance / site disturbance |
| Review | Suspected drift / calibration shift, Limited representativeness |

Siad, S. M. (2026). Automated quality control of in-situ soil water observations: a review of procedures, flagging
schemes and their transfer to national monitoring networks (Version 1.0). BAW Research, Petzenkirchen, Austria.

## Sensors

- **Point sensor**: measures at one depth (a layer of 5 cm or less counts as a point, for example 0-5 cm = 5 cm).
- **Layer sensor**: measures a layer thicker than 5 cm (for example 0-30 cm); raw data only, not used.
- **Standard depths**: 5, 10, 15, 20, 30, 50, 100 cm.

## Stage 3 wording

- Trend / step test classes: useful, doubtful, suspect, not testable (change = date of the step).
- Depth coupling: passed, flagged or not evaluable; flags: too many missing days, low values, flat line,
  wavelet coherence, Granger causality; "abrupt change found" when a jump was seen.
