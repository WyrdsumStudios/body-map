# Credits

The front, side, and back plates are original illustrations made for Body Map. Each view has a plain base figure and a muscle plate in the same pose. They were made for this project.

The plates are a neutral adult female figure. The back plate is a little shorter at the feet than the front. The views share one canvas so the head and shoulders line up; the small difference at the feet is left as drawn.

Deep muscles that are covered on the plate (iliopsoas, quadratus lumborum, suboccipitals) are still tappable where they can be felt.

The 3D figure starts from the MakeHuman hm08 basemesh and the young-adult female shape targets, which the MakeHuman project released as [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) in September 2020 (Data Collection AB, Joel Palmius, Jonas Hauquier). The files are in `assets/body/source/`, taken from [makehumancommunity/makehuman](https://github.com/makehumancommunity/makehuman). The shape is an equal blend of the Caucasian, Asian, and African young-female targets, so it is not tied to one ethnicity. Helper geometry is left out, including the genital helper. Nipple bumps are flattened and the crotch is smoothed to a plain surface. `tools/make_body.py` does that and skins the result to the Body Map skeleton. The finished mesh is `assets/body/female-mannequin.glb`, about 1.68 m tall.

The 3D view is drawn with [three.js](https://threejs.org/), included under its MIT licence in `vendor/three/`.

The app uses the device’s own fonts. No font files are bundled. The home-screen icons are original.
