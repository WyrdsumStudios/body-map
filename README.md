# Body Map

A personal body-awareness app. The main view is a 3D figure you can orbit. A flat map of the original plates is the second tab. Tap a muscle to read its name, mark it stiff or sore, and set how tight it is.

Live site: https://wyrdsumstudios.github.io/body-map/

## Run it locally

From this folder:

```bash
python3 -m http.server 8765
```

Open http://127.0.0.1:8765/. Paths are relative, so the same files work on GitHub Pages under `/body-map/`.

Check the walk without a browser:

```bash
node tools/check_walk3d.mjs
```

Install it from the browser: Add to Home Screen on Android, or Install App in desktop Chrome.

## What is on screen

- **Body** is the 3D mannequin. **Flat map** is the original front, side, and back plates.
- Base body and Muscles, plus Front, Side, and Back. On the 3D figure those are camera presets. Reset view returns to a three-quarter view. Drag to orbit, pinch to zoom.
- Walk plays a stride in place. The speed slider is seconds per stride. Reduced motion starts paused.
- Tightness, 0–100%, shortens that muscle. Stiff sets 80%. Sore sets 35%. The figure changes because the muscle pulls, and the caption says what changed.
- Forces draws the bands in tension colours and a few joint arrows.

The plates are original illustrations. The 3D mesh is the MakeHuman CC0 basemesh, shaped with the young-adult female targets and smoothed into a faceless mannequin. Measurements live in `data/body-profile.json`. See [CREDITS.md](CREDITS.md). How the model fits together, and how to add a muscle, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Data

- `js/muscles.js` names each muscle and keeps the ids (`r-iliopsoas`, and so on)
- `js/model.js` holds joint ranges, the walk curve, and `limitedPose()`
- `js/records.js` is the stiff/sore record
- `js/muscle-data.js` is the 3D path, stiffness, and tone for each of those ids

## Next steps

The 3D body is a foundation another person can keep tuning. In roughly this order:

1. Paint better muscle regions, or import a painted region texture, so neighbouring straps stop borrowing each other's skin.
2. Retune `stiffness`, `tonic`, and `slack` in `js/muscle-data.js` one muscle at a time with Forces on. The hip flexors, hamstrings, calves, QL, and upper traps are the ones the walk already shows.
3. Add the missing joint axes that are only approximated: hip rotation, shoulder rotation, wrist, and a real scapula. The dof list in `tools/make_body.py` is where a new axis starts.
4. Let sore marks change the colour and the caption without using the same pull as stiff. Today sore is a milder tightness preset.
5. Drive the flat-map puppet from the same solved pose, so both tabs agree.
6. Save tightness in the dated records (`js/records.js`) instead of only in the UI blob, when the history view arrives.
7. If the mesh needs a different shape, edit `tools/make_body.py` and regenerate. Do not hand-edit `js/rig-generated.js`.

## Deploy

Pushing to `main` runs `.github/workflows/pages.yml`, which publishes this folder to GitHub Pages. `.nojekyll` is included so Pages does not pass the site through Jekyll.
