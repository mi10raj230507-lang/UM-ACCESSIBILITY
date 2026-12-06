# UM ACCESS

Accessible campus navigation app for Universiti Malaya (Expo / React Native / TypeScript).

The app shows the campus pedestrian network, wheelchair-aware routing, and a
tactile-paving mapping layer (way segments and infrastructure nodes) derived
from OpenStreetMap data.

## Data Limitations and Reliability

The tactile-paving mapping in this app is built from OpenStreetMap (OSM) data.
The following limitations apply and are also surfaced in the app's map legend,
marker callouts, and coverage card.

**Dataset composition (snapshot of 2 December 2026):**

1. The expanded pedestrian dataset (`src/data/umPaths.new.json`) contains
   2,058 ways:
   - 44 tagged `tactile_paving=yes`
   - 9 tagged `tactile_paving=no`
   - 2,005 without an explicit `tactile_paving` tag

2. The tactile node dataset (`src/data/umTactileNodes.json`) contains 354
   nodes:
   - 8 tagged `yes`
   - 18 tagged `no`
   - 328 without an explicit `tactile_paving` tag

**Interpreting the data:**

3. Untagged means the OpenStreetMap data does not provide an explicit tactile
   paving value. It does **NOT** mean tactile paving is physically absent.

4. The displayed tactile information is derived from OpenStreetMap tags and
   has not been physically verified on the ground.

5. The campus boundary is based on OpenStreetMap relation 4046604. It is
   useful for approximate campus-area classification, but it is not an
   authoritative land or property boundary.

6. The five suggested survey-priority areas are heuristic suggestions based
   on sparse mapping data. They are not confirmed accessibility problems or
   verified unsafe locations.

7. The dataset snapshot was retrieved on 2 December 2026. OpenStreetMap data
   may change over time.

8. Future improvements may include physical field verification, broader
   mapping coverage, and periodic dataset updates.
