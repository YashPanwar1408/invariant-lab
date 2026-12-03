# Contributing

Use Node.js 22.13+ and npm. From the source root run `npm ci`, then `npm test`. Changes to package entry points should also pass `npm run test:package`. For Studio, run `npm run demo:content` then `npm run test:browser` with Chrome installed (or set `INVARIANTLAB_BROWSER` to a Chromium executable).

Describe the smallest reproducible case and its observed verdict. Preserve older artifact readers. Label synthetic measurements and exclude credentials and private run histories. Contributions are under [Apache-2.0](LICENSE).
