# HEIC, AVIF and JPEG XL

What was found out about these formats in December 2026, and why PixelStudio has no
libraries for them. The measurements are from 28 December 2026.

## Decisions

| Format | Decision | Main reason |
| --- | --- | --- |
| HEIC, open | Only where the browser can | Patents on HEVC, and a library with many security fixes |
| AVIF, save | Only where the browser can | Needs a weaker security policy, or 20 to 77 seconds for a photo |
| JPEG XL, open | Only where the browser can | Current browsers open it |
| JPEG XL, save | Only where the browser can; not offered yet, because no tested browser can | Needs a weaker security policy and more than 1.2 GB of memory |

The Content-Security-Policy stays as it is.

Reasons to look at this again:

- a browser starts or stops supporting one of these formats;
- the patents on HEVC expire (one analysis expects most in 2031 and 2032);
- the policy has to allow WebAssembly for something else.

## What browsers can do

Tested with real files in the browsers of Playwright 1.66.1.

| | Chromium 161 | Firefox 162 | WebKit, Windows build |
| --- | --- | --- | --- |
| Open HEIC | No | No | No |
| Open JPEG XL | Yes | Yes | Yes |
| Save AVIF, JPEG XL or HEIC from a canvas | No | No | No |

- Safari opens HEIC [from version 17][safari]. The Windows build of WebKit does not, and
  Safari itself was not tested.
- JPEG XL is on by default from [Chrome 155][chrome-jxl], [Firefox 158][firefox-jxl] and
  [Safari 17][safari].

## Security policy, files and workers

- WebAssembly needs one change: `script-src 'self' 'wasm-unsafe-eval'`. Without it,
  every WebAssembly build that was tried was blocked.
- Plain JavaScript needs no change. For HEIC there is a published build. Those for AVIF
  and JPEG XL were made for this test from the WebAssembly files, with `wasm2js` of
  Binaryen.
- All of them ran in a Blob worker with `connect-src 'none'` and the network functions
  removed.
- From `file://`, HEIC worked in all three browsers, in both builds. AVIF was only tried
  there in Firefox, with WebAssembly, and worked. JPEG XL was only tried there without
  the change of the policy, which blocked it.
- To work from `file://`, a WebAssembly file has to be stored as text in a script, which
  makes it about a third larger.

## Speed and memory

One photo of 4000 × 3000 pixels, on a computer with 12 threads and 16 GB. The ranges are
those of the three browsers. Memory is the rise of the peak over the browser at rest.

| | WebAssembly | Memory | Plain JavaScript | Memory |
| --- | --- | --- | --- | --- |
| Open HEIC | 0.7 s | 145–215 MB | 1.6–2.1 s | 315–410 MB |
| Save AVIF | 4.1–4.9 s | 510–645 MB | 20–77 s | 1.1–1.5 GB |
| Save JPEG XL | 3.5–4.0 s | 1.2–1.3 GB | 30–34 s, not run in WebKit | 3.2–4.1 GB |
| Open JPEG XL | 2.8–3.0 s, not run in WebKit | Not measured | 13.5 s, only Chromium | Not measured |

Settings: AVIF with quality 60 and speed 8; JPEG XL with quality 75 and effort 4; one
thread each.

## Size

In megabytes. The whole app had 0.23 MB, or 0.08 MB with gzip.

| | Uncompressed | gzip |
| --- | --- | --- |
| Open HEIC, JavaScript | 3.2 | 0.78 |
| Open HEIC, WebAssembly | 1.5 | 0.52 |
| Save AVIF, WebAssembly | 3.5 | 1.14 |
| Save AVIF, JavaScript | 21.6 | 2.2 |
| Save JPEG XL, WebAssembly | 1.4 | 0.53 |
| Save JPEG XL, JavaScript | 11.2 | 1.2 |
| Open JPEG XL, WebAssembly | 0.9 | 0.33 |
| Open JPEG XL, JavaScript | 6.8 | 0.70 |

Loaded only when needed, a library adds nothing to the first visit. To work offline, it
has to be stored on the device.

## Libraries

What follows about licenses and patents is a reading by non-lawyers.

### HEIC: libheif-js 1.23.7

- [Package][libheif-js] of December 2026, with [libheif][libheif] 1.23.7 and libde265.
- License: LGPL 3. It should fit a project under the PolyForm Noncommercial license as a
  separate file that can be replaced, with its license and a link to its source.
- Patents: HEIC uses HEVC. [Access Advance][access-advance] licenses decoders, also in
  software. No exception for free software was found. [One analysis][hevc-expiry] of its
  list expects most patents to expire in 2031 and 2032.
- Security: libheif published [89 advisories in 2026][libheif-advisories]. The package has
  libde265 1.0.15, while [1.1.3][libde265] is current and 13 advisories were published
  for it in 2026. Anyone who uses it should build it with the current version.

### AVIF: @jsquash/avif 2.1.1

- [Package][jsquash] of May 2025, with libavif 1.0.1 and libaom 3.7.0.
- License: Apache 2.0, which fits.
- Patents: the makers of AV1 give a [royalty-free license][aom-patents]. [Sisvel][sisvel]
  sells licenses for patents of others, and in March 2026 [Dolby sued Snap][dolby] over
  AV1 and HEVC.
- Security: flaws in the encoder of libaom, such as [CVE-2026-56208][cve-aom], were fixed
  in 3.14.0. Whether saving a still image can reach them was not checked.

### JPEG XL: @jsquash/jxl 1.3.0

- [Package][jsquash] of July 2025, with libjxl as it was in January 2022. The current
  version of [libjxl][libjxl] is 0.13.0.
- License: Apache 2.0, which fits. Google adds a [patent grant][jxl-patents]. Claims of
  others were not looked for.
- Security: libjxl had new flaws in 2026, such as [CVE-2026-1837][cve-jxl].
- For opening only, there is also [jxl-oxide][jxl-oxide] 0.12.6 of May 2026, under MIT or
  Apache 2.0, with three advisories in 2026. It was not measured.

[safari]: https://www.webkit.org/?p=14205
[chrome-jxl]: https://developer.chrome.com/blog/jpeg-xl-in-chrome
[firefox-jxl]: https://phoronix.com/news/Firefox-158-Released
[libheif-js]: https://github.com/catdad-experiments/libheif-js
[libheif]: https://github.com/strukturag/libheif
[libheif-advisories]: https://github.com/strukturag/libheif/security/advisories
[libde265]: https://github.com/strukturag/libde265/releases
[access-advance]: https://accessadvance.com/topic-what-do-we-license/
[hevc-expiry]: https://www.36kr.com/p/3767678795776777
[jsquash]: https://github.com/jamsinclair/jSquash
[aom-patents]: https://aomedia.org/license/patent-license/
[sisvel]: https://www.sisvel.com/insights/sisvel-has-licensed-half-the-av1-market-while-bringing-much-needed/
[dolby]: https://accessadvance.com/2026/03/24/access-advance-licensor-sues-snap-inc-for-av1-and-hevc-patent-infringement/
[cve-aom]: https://nvd.nist.gov/vuln/detail/CVE-2026-56208
[libjxl]: https://github.com/libjxl/libjxl/releases
[jxl-patents]: https://github.com/libjxl/libjxl/blob/main/PATENTS
[cve-jxl]: https://nvd.nist.gov/vuln/detail/CVE-2026-1837
[jxl-oxide]: https://github.com/tirr-c/jxl-oxide
