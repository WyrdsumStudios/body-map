# Body Map

A personal body-awareness app. Phase 1 is a static site: an adult figure you can turn from front to side to back, with a plain body and a muscle plate. Tap a muscle to read its name and what it does.

Live site: https://wyrdsumstudios.github.io/body-map/

## Run it locally

From this folder:

```bash
python3 -m http.server 8765
```

Open http://127.0.0.1:8765/. Paths are relative, so the same files work on GitHub Pages under `/body-map/`.

Install it from the browser: Add to Home Screen on Android, or Install App in desktop Chrome. The manifest and service worker are at the site root.

## Phase 1

- Base body and muscle plate, front, right and left side, and back
- Each muscle is its own region, left and right separately
- Soft, warm interface meant for a tablet and a laptop

The front and back plates are recolored public-domain Gray’s Anatomy collages by Mikael Häggström. See [CREDITS.md](CREDITS.md). Hip flexors, quadratus lumborum, rhomboids, and the muscles under the base of the skull stay tappable where you can feel them.

## Later phases

The screen does not mark pain yet. The data for that is already split out:

- `js/muscles.js` names each muscle and records which joint it moves, and what stiffness would do to a stride
- `js/model.js` holds joint ranges, a walk-cycle curve, and `limitedPose()`, which shortens a range when a muscle is marked stiff
- `js/records.js` is the shape for a later date-coloured map, notes, and encrypted sync

A tight hip flexor is described there as reducing hip extension (the leg swinging back). A one-sided mark is enough for a later walk to become asymmetric. Stretch demonstrations would be another layer on the same figure.

`tools/build_figures.py` regenerates `js/figures.js` if the drawing changes.

## Deploy

Pushing to `main` runs `.github/workflows/pages.yml`, which publishes this folder to GitHub Pages. `.nojekyll` is included so Pages does not pass the site through Jekyll.
