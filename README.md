# 3D optics table

A head-tracked optics lab for an Android phone. Adjust two mirrors to align a laser beam central and normal to a target detector, using your own hands to manipulate three mirrors.

Run from: `https://benjaminrshaw.github.io/3d_optics_table/`

Three.js (WebGL), MediaPipe hand and face tracking, Rapier physics. Everything runs on the phone.

- `docs/` is the whole app. GitHub Pages serves this folder.
- `server/` and `start.bat` are only for testing on your own Wi-Fi.

## Test it on your phone from a Windows PC

1. Install Node.js LTS from https://nodejs.org, then double-click `start.bat`.
2. On the phone (same Wi-Fi), scan the QR code. Tap **Advanced**, then **Proceed**.

If the page won't load, set the PC's Wi-Fi to **Private** in Windows network settings.
Only one copy of the server can run at a time, so close any older server window first.

## Publish on GitHub Pages

1. Create a public repository called `3d_optics_table`.
2. Choose **Add file > Upload files**, drag in the `docs` folder, and commit.
3. Open **Settings > Pages**. Choose **Deploy from a branch**, then `main` and `/docs`, and save.
4. After a minute or two it is live at `https://YOUR-NAME.github.io/3d_optics_table/`.

## The task

The beam runs laser -> mirror M1 -> mirror M2 -> reflective cube -> aperture plate -> detector.
It starts passing through the hole but lands off centre at not normal to the target.
It is considered aligned when it lands within 0.5 mm of the detector's centre and within 5 mrad of normal to the detector plane.

Turning the near wheel (M1) clockwise and the far wheel (M2) clockwise aligns it. Neither wheel can do it alone: on the way the beam becomes blocked by the plate, so work the two wheels in turn and watch the readout.

## The wall monitor

The monitor shows what the detector sees and is useful for final alignment and determining whether it is within spec. Then it shows:

- the beam on the detector's 11 x 11 pixels (0.5 mm each), with red centre lines and a green
  tolerance circle;
- a bar graph of the beam's profile;
- the offset in mm and the angle in mrad, each with a gauge and its share of the tolerance,
  red when outside and green when inside.

The strip at the top of the phone screen gives the same two readings at all times.

## Controls

- **Handwheels:** pinch any of the three orange grips and move it round. The mirror turns 30 times
  less than the wheel, and never faster than 1/8 rpm. Slow hand movements give finer control still.
- **Cube:** pinch it to lift and carry it. Rotate your wrist to turn it; it always stays level.
- **Nudge:** point one finger (other fingers curled) and push the cube along the table. Pushing
  off-centre turns it.
- **Magnifier:** lean up and to get a magnified view of the detector.
- **Reset:** the Reset button, or double-tap empty space in touch mode.

## Settings

- **Your hand** (the three-hands icon): the size of your own hand. A large hand looks closer to the
  camera than it is, so choose Large if the glove sits too deep in the scene, Small if too shallow.
  The drawn glove is always the same size.
- **Switch camera:** the app always asks for the selfie camera first. This steps through the others.
- **Scene depth:** how much the view shifts as your head moves.
- **Reach:** how far forward you must reach to get to the back of the lab.

## Code

| File | What it does |
| --- | --- |
| `docs/js/config.js` | Every size, position and tuning number. Start here to change anything. |
| `docs/js/world.js` | Builds the lab and everything on the table. |
| `docs/js/textures.js` | Signs, labels and other drawn surfaces. |
| `docs/js/optics.js` | Traces the beam off the mirrors and through the orifice. |
| `docs/js/monitor.js` | Draws the wall monitor's screen. |
| `docs/js/physics.js` | Moves the cube, including fingertip pushes. |
| `docs/js/hand.js` | Draws the glove. |
| `docs/js/tracking.js` | Cameras and MediaPipe. |
| `docs/js/audio.js` | Click, friction, knock and chime sounds. |
| `docs/js/main.js` | Viewpoint, gestures, readout and the frame loop. |
| `docs/js/filters.js` | Smoothing and small maths helpers. |

Library licences are in `docs/lib/LICENSES.txt`.
