# Motor Club · Building stock cars and swappable body parts

Authoring note for the Three.js racing demo · `comfyRV-kw8`

**Build a complete factory car first. Give each piece the player can change
its own Modler page.** Assemble the factory and competition versions as
separate arrangements of those pages. Keep an untouched factory assembly
so the artist can check fit and the garage can restore Stock.

## Start from the existing cars

The source is `../lowpoly-modler/Showcase-Exports/rally.lowpoly` relative to
this repository. These pairs already exist as full assemblies and as
[Three.js models](../../src/models/showcase.js).

| Family | Factory page | Competition page | Wheelbase |
| --- | --- | --- | ---: |
| Mighty Boy | `mbstock` | `mbattack` · Voltage | 2.150 m |
| EXA | `exa88` | `arctic88` · Arctic Works | 2.430 m |
| Subaru XT | `xtbase85` | `nsorchid` · Orchid | 2.466 m |

The archive has the Toyota and Lotus competition cars only. A matching
wheelbase alone doesn't establish fit. The Mighty Boy's wheel centers sit
590 mm either side of center on the factory car and 805 mm on Voltage.
Check arch width, wheel offset and suspension clearance before sharing a kit.

## Building the next car in Modler

1. **Set the reference pose.** Work in metres, nose toward +Z, +Y up,
   +X to the driver's left. Put the origin on the road halfway between the
   axles. Use four straight, grounded wheels with pivots at their hubs.
   Use group IDs `wheel-front-L`, `wheel-front-R`, `wheel-rear-L` and
   `wheel-rear-R` on the four hub placements. The importer checks IDs,
   so changing a display label alone won't work. Keep brake calipers
   outside the spinning groups.
2. **Choose the seams.** Keep the permanent shell, cabin and wheel wells
   together. Split front and rear bumpers, hood, side skirts, arches,
   splitter, diffuser, wing and exhaust by what can change independently.
   Include brackets with their part. Finish exposed edges and faces visible
   with a part removed. Keep glazing, lights and paint separately identifiable.
3. **Fit against the factory shell.** For a shaped panel, reuse the shell
   page's origin, axes, scale and placement. For a bolt-on, put its local
   origin at the center of the mounting surface and record the matching
   vehicle mount's position, rotation and usable width. Keep scale at one.
   Parent a moving attachment to the panel that carries it. Keep scenery,
   posed steering and display effects out of the driving assembly.
4. **Record compatibility.** Give each choice a stable page ID and record
   the compatible body, slot, mounting point, pieces it replaces and any
   required parts. Keep these IDs when changing the display name. Flag
   functional aero separately so cosmetic options can remain neutral.

### Example · Mighty Boy front end

The current `mbbody` page combines both bumpers in `mb-bumpers`. Its 212
front faces and 162 rear faces separate cleanly at Z = 0. Split them
before making a replacement front end. These are proposed page IDs.

| Choice | How it fits |
| --- | --- |
| `mbFrontStock` | Factory front bumper. Keep the rear bumper and lights independent. |
| `mbFrontClub` | Replaces only `mbFrontStock` at the same seam. |
| `mbLipClub` | Attaches under `mbFrontClub`. Remove the lip when reverting to Stock. |

Verify factory, bumper alone, bumper with lip and factory again. Check both
steering locks, full bump and droop, tire contact, panel gaps, paint seams,
floating supports and the bumper and cockpit sightlines.

## What the game still needs

The [showcase importer](../../scripts/import-showcase.mjs) reads a fixed
list of vehicle pages. The [converter](../../scripts/import-lowpoly-vehicle.mjs)
rotates +Z to +X and +X to −Z, centers on the wheel pivots and grounds the
lowest body or tire vertex. Keep all bodywork above the road. For future
part exports, apply the base car's transform to every part and mount.
Centering or grounding a loose wing independently would move it.

The converter currently merges body geometry by material. The garage will
need separate meshes per selectable piece, explicit mount and compatibility
data, and the same assembly logic in preview and on track. The three factory
cars also need registration in the race selector and garage. Page names
alone do not enable swapping.
