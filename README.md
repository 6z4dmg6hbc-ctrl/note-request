# Note Taker Request

A small Progressive Web App that builds a plain-text request for an AI note-taking assistant. You fill in the form, attach audio or text files if you have them, then tap Process. The request text stays hidden until you tap Show request. Share instead and Copy stay available.

There is no backend in this repo, no account, and no analytics. Process sends the job to the processing URL saved in Settings on this device. The URL and key live only in `localStorage`. They are not part of the source. If you are offline, the job waits on the device, including its files, and sends when you are back online. If the phone cannot read the server’s reply, the app still treats the job as sent and keeps it, including its files, in Recent sends for 48 hours so you can resend or share it. If sending fails for another reason, the job stays queued and the app offers to share it to Note Taker, copy it, or try again. Preferences, including whether the request text is shown, are stored on the device. Source, date recorded, speakers, context, and the chosen files start blank every time you open the app.

The app is static files. There is no build step. Every page, manifest, icon, and service-worker URL is relative (`./`), so the same files work at the root of a host and under a project path such as `/note-request/`.

## Live site

[https://6z4dmg6hbc-ctrl.github.io/note-request/](https://6z4dmg6hbc-ctrl.github.io/note-request/)

GitHub Pages serves this repository from `main`. Open that address with the trailing slash. `.nojekyll` is in the repo root so Pages publishes every file as-is, including the manifest and service worker.

## Deploy

Host this folder over HTTPS. A service worker only installs on `https://` or `localhost`, and iPhone and iPad can only add an HTTPS site to the Home Screen.

### This repository: GitHub Pages

Pages is set to deploy from the `main` branch at the site root. Push to `main` and the site above updates. Paths stay relative, so they resolve inside `/note-request/` rather than the account root.

### Simplest free option besides this repo: Netlify Drop

1. Open [https://app.netlify.com/drop](https://app.netlify.com/drop) and sign in (the free plan is enough).
2. Drag this project folder onto the page. You can leave out `.git` if the upload tool includes it; it is not part of the app.
3. Netlify gives you an `https://` address. Open that address in Safari.

`_headers` tells Netlify (and Cloudflare Pages), when the app is the host root, to avoid caching `sw.js` and to serve the manifest as `application/manifest+json`. GitHub Pages does not read `_headers`.

### Other static hosts

Cloudflare Pages or any host that serves files as-is will work. Use HTTPS. Do not open `index.html` from the filesystem (`file://`); the service worker will not install there.

### Try it on your computer

```bash
python3 scripts/serve.py
```

Then open [http://127.0.0.1:8080](http://127.0.0.1:8080). `scripts/serve.py` is only a local static server. It is not required in production.

## Install on iPhone or iPad

The app installs from Safari. Chrome on iOS cannot add this kind of home-screen app.

1. Open the site in Safari.
2. Tap the Share button.
3. Tap **Add to Home Screen**.
4. Confirm the name **Note Request**. If you see **Open as Web App**, leave it on, then tap Add.
5. Open **Note Request** from the Home Screen icon. It should launch as its own window, without Safari’s address bar.

The same steps work on iPad, in portrait and landscape.

## Confirm it works offline

1. Open the installed app once while you are online, and wait for it to finish loading.
2. Turn on Airplane Mode.
3. Force-quit the app (swipe it away), then open it again from the Home Screen.
4. The form should appear and the request text should still update as you change options. Copy still works. Process keeps the job on the device and sends it after you are online again.

iOS can drop a website’s saved files if you do not open the app for a long time. Open it once online and it saves itself again.

## Updates

When you change the app, bump `CACHE_VERSION` at the top of `sw.js` and add any new file to the `ASSETS` list. The next visit downloads the new cache and deletes the old one.

Regenerate the icons, if you change the glyph, with:

```bash
python3 scripts/generate_icons.py
```

## Checks

```bash
node --test tests/*.test.mjs
```

The tests cover the request text and the manifest, Apple web-app tags, and service-worker precache list. They do not need a browser.
