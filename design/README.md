# Design files

The sources for IP Blocker's icon, logo and Chrome Web Store images. Nothing in this folder is shipped: Chrome is only given `extension/`.

## Icon and logo

| File | What it is |
| --- | --- |
| `icon.svg` | The icon, with clear space around the shield. Source of the 128 and 48 pixel icons. |
| `icon-toolbar.svg` | The icon for the toolbar. The shield fills the canvas and the slash is thicker, so it reads at 16 pixels. Source of the 32 and 16 pixel icons. |
| `logo.svg`, `logo.png` | The icon with the name beside it, for light backgrounds. |
| `logo-on-dark.svg`, `logo-on-dark.png` | The same with white lettering, for dark backgrounds. |

The icons Chrome uses are PNG exports in `extension/images/`, because Chrome does not accept SVG icons:

| Export | Source | Size |
| --- | --- | --- |
| `extension/images/icon128.png` | `icon.svg` | 128 by 128 |
| `extension/images/icon48.png` | `icon.svg` | 48 by 48 |
| `extension/images/favicon32.png` | `icon-toolbar.svg` | 32 by 32 |
| `extension/images/favicon16.png` | `icon-toolbar.svg` | 16 by 16 |

The shield in the popup header is the same shape, drawn in white in `extension/popup.html`. If the shield changes, change it in all three places.

## Chrome Web Store images

Each image in `store/` is made from the HTML page with the same name in `store/source/`, styled by `store/source/store.css`. The pages show captures of the real popup, kept in `store/source/popup/`.

| Upload this file | To this place in the store listing | Size |
| --- | --- | --- |
| `store/screenshot-1.png` to `store/screenshot-4.png` | Screenshots, in this order | 1280 by 800 |
| `store/promo-small.png` | Small promo tile | 440 by 280 |
| `store/promo-marquee.png` | Marquee promo tile | 1400 by 560 |

The store icon is not uploaded on its own. The store takes it from `extension/images/icon128.png` inside the extension's ZIP file.

The sizes come from Chrome's guide to store images, <https://developer.chrome.com/docs/webstore/images>, as it stood in December 2026. Check it again before making new images.

## Making the images again

The images are screenshots taken with Chrome, so nothing needs to be installed. Run these from the repository's root on a Mac. On another system, use the path to Chrome there.

A store image, here the first screenshot. Use `440,280` for the small promo tile and `1400,560` for the marquee:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1280,800 --screenshot="$PWD/design/store/screenshot-1.png" "file://$PWD/design/store/source/screenshot-1.html"
```

An icon, here the 128 pixel one. Chrome must be given a page, so the SVG goes inside a small HTML file first. The `--default-background-color=00000000` option keeps the background transparent:

```bash
printf '<body style="margin:0"><img src="file://%s/design/icon.svg" width="128" height="128" style="display:block">' "$PWD" > /tmp/icon.html
```

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --default-background-color=00000000 --force-device-scale-factor=1 --window-size=128,128 --screenshot="$PWD/extension/images/icon128.png" "file:///tmp/icon.html"
```

The captures in `store/source/popup/` are screenshots of the popup itself, 320 pixels wide at twice the size. If the popup's design changes, take them again from the popup with the extension loaded in Chrome, then make the store images again.
