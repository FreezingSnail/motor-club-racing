# Touge route research and recreations

Researched 2026-11-08. Following the user's source preference, retained references
are HTML pages and their web images only. Downloaded PDF references and extracted
previews were removed. No PDF references are needed for the claims below.

These three stages are hand-authored, compressed recreations of road character
and scenery. They are not surveyed routes, traced centerlines or GIS-accurate
reproductions. Game distances, widths, grades, corner counts and landmark scale
are deliberate gameplay choices.

| Stage | Supported road identity | Game interpretation |
| --- | --- | --- |
| Irohazaka | Sharp mountain-road curves and autumn foliage | Technical downhill hairpin staircase and autumn forest |
| Usui Pass | Forest corridor between Yokokawa and Karuizawa; four-arch brick railway landmark | Linked bends with a separate scenic railway bridge |
| Hakone Turnpike | Odawara mountain road with Taikanzan/Fuji viewing scenery | Faster ridge sweepers, overlook and stylized Fuji silhouette |

## Irohazaka

The [Nikko official HTML guide](https://www.visitnikko.jp/en/spots/irohazaka-slope/)
identifies the Irohazaka route's sharp curves, seasonal scenery and autumn foliage.
The stage emphasizes successive hairpins instead of claiming a literal full
real-world bend count or exact route trace.

## Usui Pass

The [Gunma official HTML tourism guide](https://www.visit-gunma.jp/en/spots/usui-3rd-bridge-megane-bashi/)
identifies Megane-bashi's four brick arches and forest railway walking corridor.
[JNTO's HTML guide](https://www.japan.travel/en/spot/1507/) locates it between
Yokokawa and Karuizawa. The game's bridge sits beside the driven road, rather
than turning the pedestrian railway into a driving route. The linked-bend layout
is an authored interpretation, not an exact old Route 18 centerline.

## Hakone Turnpike

The [ANEST IWATA HTML page](https://www.anestiwata-corp.com/sustainability/society/community/anestiwata-turnpikehakone)
confirms the Hakone–Odawara mainline and its 13.8 km real-world length.
The [Japan Tourism Road Association HTML guide](https://tourism-road.or.jp/drive_guide/anest-iwata-turnpike-hakone)
describes Taikanzan's viewing scenery, including Fuji and Lake Ashi, and the
road's forest and seasonal character. The broad-sweeper course is a gameplay
interpretation, not a reproduction of real curve radii or road dimensions.

## Implementation review

All stages have selectable buttons, T-key cycling, named minimaps, start/finish,
progress/time/reset behavior and mountain road-edge collision. They reuse the
existing Akina AI policy, which has not been retrained for these stages.

Geometry checks cover finite samples, widths, grades, curvature, separated road
runs and landmark clearance. Diagnostic plan drawings show authored game geometry,
not source maps or final renderer output. Browser capture remains unavailable;
rendered scenery and subjective handling still need an in-browser playtest.

## Delivered stage dimensions and checks

| Stage | Game length | Game descent | Maximum sampled grade |
| --- | ---: | ---: | ---: |
| Irohazaka | 1,766 m | 124 m | 7.0% |
| Usui | 928 m | 84 m | 13.2% |
| Hakone | 945 m | 77 m | 12.4% |

Review softened Usui's tightest bend to a 16 m centerline radius, redistributed
Irohazaka's descent by distance, and checked landmark placements against all
road segments. Nonlocal centerline separation exceeds each full road width.
The [diagnostic layout preview](artifacts/touge-maps/layout-review.png) is drawn
from the actual sampled game routes.

Validation passed: build, touge geometry/selection/progress/reset/T-key cycling,
player drift, frame-rate, vehicle motion/collision, Longhaul grounding and hitch
checks. These do not establish AI mastery of the new routes or final rendered
appearance.
