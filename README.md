# Novaa website

The GitHub Pages site for [Novaa](https://github.com/williankeller/novaa). This branch is separate from `main` and shares no history with it.

- `src/`: the page source. `src/engine/` and `src/audio.ts` are copies of Novaa's orb engine from `client/src/`.
- `index.html`, `assets/`: the built site that GitHub Pages serves.

To rebuild after editing `src/`, using the Vite install from a `main` checkout next to this one:

```bash
rm -rf assets
node ../nova/client/node_modules/vite/bin/vite.js build src --base ./ --outDir .. --emptyOutDir false
```
