# Credits

The MIT licence of this repository covers its own code and the recorded movement. What is listed here comes from others and keeps its own terms.

## Mountains

`peaks.bin` and `peaks_detail.png` are baked by `tools/terrain/build_peaks.py` from
AWS Terrain Tiles (1 arc-second "skadi" tiles N47E011 and N47E012,
https://registry.opendata.aws/terrain-tiles): the Kitzbühel Alps in Tyrol,
Austria. The credit line to show:

> Europe terrain data produced using Copernicus data and information funded by the European Union - EU-DEM layers; Austria terrain data © offene Daten Österreichs – Digitales Geländemodell (DGM) Österreich; SRTM terrain data courtesy of the U.S. Geological Survey.

The Austrian data is licensed CC BY 3.0 AT
(https://creativecommons.org/licenses/by/3.0/at/deed.de).

The bake holds the land within about 3 km of the figure low (so the
valley's own walls don't hide the range) and lays its cover (forest,
pasture, dwarf pine) from altitude and slope, so the land shown is
modified from the source data.

`peaks_rock.png` is made from Poly Haven's "Cliff Side" texture
(https://polyhaven.com/a/cliff_side), CC0: no credit is needed.

## Textures and sky

From Poly Haven (https://polyhaven.com), CC0, no credit needed: the ground ("Forrest Ground 01") and the sky ("Sunflowers (Pure Sky)",
https://polyhaven.com/a/sunflowers_puresky).

## Character

The character in the pictures is the Unreal Engine mannequin, a design of Epic Games. Its model is not in this repository. The copy that was used is
"Unreal engine character" by beaverbot22 (https://sketchfab.com/3d-models/none-1b69d7d9669447a09ec7cae5c9e90a03), offered there under CC Attribution;
Epic's own terms may apply to it as well.

## Phone

`public/phone/iphone-18-pro.glb` shows Apple's design, logo included. It is not made or endorsed by Apple.

## Reels

The placeholders in `reels/` were made for this repository. The title is set in Inter Bold (SIL Open Font License).

## Movement

The movement (`mocap/landscape-track.npz`) was tracked from the author's own recording with NVIDIA's GEM-X (https://github.com/NVlabs/GEM-X, Apache-2.0;
its models are under the NVIDIA Open Model License).

## Draco

`public/draco/` is the decoder of Google's Draco (https://github.com/google/draco), Apache-2.0. It unpacks the phone's model.
