# Stash Fisheye VR Player (SFVRP)

Version 1.0.0 extends Stash's video.js/videojs-vr player with stereoscopic fisheye projections alongside native 180 LR and 360 TB scenes. Includes desktop zoom, immersive WebXR playback, Alpha/Chroma Key passthrough, controller transport and timeline, Queue navigation, marker/tag editing, watch tracking, and projected thumbnails.

## Requirements

- Tested on Stash v0.32.0, Quest 2, Meta Browser and Horizon OS 2.10. Other headset/browser combinations are not certified.
- Scenes need VR and appropriate projection tags. VR Quality Tags is recommended for automatic tagging; manual tags also work.
- Headset playback requires trusted HTTPS, WebXR and compatible WebXR Layers support. Passthrough additionally requires immersive AR support.
- Device/browser must support the video's codec and resolution. A high-resolution source is not guaranteed to decode on every headset.
- Enable only one version of this plugin.

## Installation

Install from Stash Settings → Plugins → Available Plugins → Community (stable).

For manual testing, copy this entire folder into Stash's plugins directory.

## Usage

Open a correctly tagged scene. Use the plugin settings to select projection and zoom options. Desktop mouse-wheel zoom defaults to Perspective (FOV). Native immersive projections default to Spherical zoom to preserve smooth playback. Experimental rendering options can behave differently.

Enter immersive mode using the VR icon of the player control. Use the controller ray and trigger for the timeline and popups. A/X toggles playback; the selected controller's B/Y exits. With the timeline hidden the selected thumbstick controls seek/zoom; with it visible it scrolls.

Queue changes exit immersive mode and load the destination page. Select Continue in VR when requested. The destination follows Stash's resume choice while paused/playing intent is preserved. Marker/tag edits save to Stash. Watch tracking respects Stash's settings. Projected thumbnails are generated from desktop mode.

## Known limitations

- A previous frame can briefly appear when resuming native playback after paused seeking. Smooth playback is prioritized; the issue is not claimed fixed.
- Some browser sessions fail to deliver system-keyboard text. Recover Keyboard reloads the same scene through the handoff, retaining playback state and editor draft. Text never delivered from the system keyboard cannot be recovered and must be retyped.
- System keyboard placement and its persistence are controlled by the headset/browser.
- Queue uses page navigation and may require Continue in VR; it does not switch scenes within one continuous XR session.
- RF52 sample alignment is not universal lens calibration.

## License and development

The intended license for original project code is AGPL-3.0-only; see LICENSE.

Developed with OpenAI Codex assistance and extensive user headset testing. Human code review in addition to testing has been completed.