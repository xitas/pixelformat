# pixelformat

An image format converter that runs in your browser, built with HTML, CSS and
JavaScript. It is at an early stage: the page is set up, and the features below
are planned.

## Planned features

- Convert images between common formats, such as PNG, JPEG and WebP.
- Convert several images at once, in the background, while the page stays usable.
- Preview an image before saving it.
- Turn SVG files into pixels, from a safe copy without scripts or outside
  references.

## Privacy

Everything happens in your browser. Your images never leave your device, and the
page's security policy blocks it from sending requests.

## Development

There is no build step: open `index.html` in a browser, or serve the folder. The
tools and tests need Node.js 22 or later:

```sh
npm ci
npx playwright install chromium firefox
```

| Command | What it does |
| --- | --- |
| `npm run serve` | Serves the page at http://127.0.0.1:8617/pixelformat/ |
| `npm test` | Unit tests |
| `npm run test:slow` | Slower checks, with the real server |
| `npm run test:browser` | Browser tests in Chromium and Firefox |
| `npm run test:browser:chromium` | Browser tests in Chromium only |
| `npm run test:browser:firefox` | Browser tests in Firefox only |
| `npm run screenshots` | Saves screenshots of both themes to `screenshots/` |
| `node tools/csp-hash.js` | Updates the Content-Security-Policy after changing an inline script |

## License

Free for personal and noncommercial use. Commercial use is not permitted. The
full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).
