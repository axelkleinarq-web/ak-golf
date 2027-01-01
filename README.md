# AK Golf

A golf GPS page for iPhone Safari, for courses in NSW and the ACT. No build step: GitHub Pages serves these files as they are.

- **Map**: satellite view of the hole with front, middle and back distances, a club suggestion and a stroke counter. Tap anywhere for the distance there and on to the flag. Tap near the green and choose "Flag is here" to move the flag.
- **AR**: the flag, green, bunkers and water drawn over the camera, with distances. "Line up" fixes a compass that is a few degrees out: drag the flag onto the real one.
- **Shots**: pick a club in the club box, then tap + at your ball as you hit. The next + measures how far the shot went. On the green, + only counts putts. After 5 shots a club is suggested from its real distances.
- **Caddie** (`caddie.js`, shared with the watch app): a club and where to aim, weighing trees, water, bunkers, out of bounds and bends.
- **Warnings**: bunkers and water that the suggested club can reach, and water that has to be carried.

Distances are straight lines. Wind, slope and lie are not counted. Hazards that are missing from OpenStreetMap give no warning.

## Data
- `data/geo.json`: greens, hole lines, bunkers and water © OpenStreetMap contributors, [Open Database Licence](https://www.openstreetmap.org/copyright), partly through Overture Maps. Rebuild with `tools/make_data.py`.
- `data/cards.bin`: scorecards, encrypted because they belong to the clubs. The page works without them.
- `data/g/`: 5 m hole grids made from `geo.json` and High Resolution Canopy Height Maps, Meta and World Resources Institute, CC BY 4.0.
- Satellite pictures: © State of New South Wales (Spatial Services), loaded live.
- Heights: Terrain Tiles on AWS (SRTM).
- Map drawing: MapLibre GL JS, licence in `vendor/`.

## Check
`node test/core.mjs` tests the distances, hazard rules and camera geometry.
