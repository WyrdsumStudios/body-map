# MakeHuman source for the Body Map mannequin

These files are the MakeHuman hm08 basemesh and three young-adult female shape targets. They were released as CC0 in September 2020 by the MakeHuman project (Data Collection AB, Joel Palmius, Jonas Hauquier).

Downloaded from the MakeHuman repository:

- https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/3dobjs/base.obj
- https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/targets/macrodetails/caucasian-female-young.target
- https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/targets/macrodetails/asian-female-young.target
- https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/targets/macrodetails/african-female-young.target

`tools/make_body.py` averages the three targets so the figure is not tied to one ethnicity, keeps only the body group (helpers, including the genital helper, are left out), flattens nipple bumps, smooths the crotch to a featureless surface, and skins the result to the Body Map skeleton.
