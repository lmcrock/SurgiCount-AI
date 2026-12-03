# SurgiCount AI — Surgical Instrument Inventory Assistant

> **Educational computer vision prototype for CAI 2840 (Introduction to Computer Vision). It is NOT a validated medical device and NOT a replacement for the manual surgical count.** It counts separated objects by their outlines. It does not recognise instrument types. Never use images that contain patient information.

SurgiCount AI is a static, browser-only web app. It analyses an overhead photo of separated surgical instruments, detects and counts the objects with **OpenCV.js (WebAssembly)**, and compares the count with the expected tray count. Inspections are stored in **IndexedDB**. A **service worker + Cache API** lets the app run offline after the first load. There is no backend, cloud database, external AI API or API key.

Following the masterclass idea "The Browser Is the Computer": **WebAssembly** does the compute, **IndexedDB** stores the data, and **OpenCV.js** does the vision.

---

## Features

| # | Feature | Where |
|---|---------|-------|
| 1 | Upload by file picker or drag-and-drop | Workspace → *Choose an image* |
| 2 | Three clearly labelled **synthetic** demo images (5, 8 and 12 objects), processed by the real algorithm | Workspace → demo cards |
| 3 | Tray name and expected count | Workspace → *Tray details* |
| 4 | Original image, Canny edge preview and annotated result | Workspace viewers |
| 5 | Numbered bounding boxes in reading order | Annotated result |
| 6 | Sliders for Canny low/high thresholds and minimum contour area (plus blur, edge-closing and border options) | *Detection settings* |
| 7 | Expected, detected and discrepancy metrics | Summary card |
| 8 | MISSING/EXTRA flags. You must acknowledge manual verification before a discrepancy can be saved | Alert + *Manual verification* |
| 9 | Processing time measured with `performance.now()`, with a per-stage breakdown | Summary + *Pipeline diagnostics* |
| 10 | Save inspections to IndexedDB: images (Blobs), settings, counts, timings and timestamps | *Save inspection* |
| 11 | View, reopen, compare (side by side, differences highlighted) and delete saved inspections | *Saved inspections* tab |
| 12 | Export JSON (images optional) and CSV. Download annotated images | *Saved inspections* + workspace |
| 13 | Status pills for OpenCV.js loading, offline cache readiness (verified per asset), network and IndexedDB | Header |
| 14 | Buttons to reset settings and reset the workspace. Built-in instructions, limitations and a testing checklist | Workspace / *Guide* tab |

## How detection works (`vision.js`)

```
cv.imread → cv.resize (if > 1600 px) → cv.cvtColor(RGBA→GRAY) → cv.GaussianBlur
→ cv.Canny(low, high) → cv.morphologyEx(MORPH_CLOSE) → cv.findContours(RETR_EXTERNAL)
→ filter by cv.contourArea ≥ min area, optional border-contact rejection
→ suppress boxes nested inside other boxes → cv.boundingRect → cv.rectangle / cv.putText
→ cv.imshow (edge preview + annotated result)
```

* **No double-counting of internal contours.** `RETR_EXTERNAL` returns only outermost contours, so the holes in ring handles and the detail lines inside an instrument are never counted. Any box that lies completely inside another accepted box is also dropped.
* **Edge closing.** A Canny outline of a thin instrument is two parallel lines. Morphological closing joins them, so each instrument produces one closed outer contour whose `contourArea` is meaningful.
* **Memory safety.** Every `cv.Mat`, `cv.MatVector` and structuring element is registered with a tracker and released with `.delete()` in a `finally` block, so memory is freed even when an error is thrown. Each `contours.get(i)` wrapper is deleted inside the loop. The diagnostics panel shows how many objects were freed.
* **Honest timing.** The displayed time is the measured wall-clock time of the OpenCV pipeline, from `imread` through `imshow`, on your device. A reopened inspection shows its stored time and is labelled as stored.

## Project structure

```
index.html            UI markup (dashboard, workspace, history, guide)
styles.css            Navy / teal / white / gray responsive theme
app.js                UI controller, state, saving, comparison, export, offline status
vision.js             OpenCV.js pipeline (the computer vision)
db.js                 IndexedDB wrapper (store "inspections", indexes createdAt + trayName)
service-worker.js     Cache API precache + offline fetch handling + readiness report
manifest.webmanifest  Installable PWA metadata
vendor/opencv.js      OpenCV.js 4.10.0 (WebAssembly binary embedded) — Apache-2.0
vendor/LICENSE-opencv.txt
demo/*.jpg            Three synthetic demonstration images
icons/                App icons
netlify.toml          Netlify publish settings and headers
tools/generate_demo_images.py   Script that draws the synthetic demo images
TESTING.md            Testing guide and recorded results
```

### About the OpenCV.js dependency
`vendor/opencv.js` is the official OpenCV **4.10.0** single-file build, taken from the npm package [`@techstark/opencv-js@4.10.0-release.1`](https://www.npmjs.com/package/@techstark/opencv-js). That package applies a one-line `var Module` patch to the official file. The **WebAssembly binary is embedded in the file as base64**, so caching this one file also caches the WASM dependency for offline use. There is no separate `.wasm` file to fetch.

To re-obtain it:

```bash
npm pack @techstark/opencv-js@4.10.0-release.1
```

```bash
tar -xzf techstark-opencv-js-4.10.0-release.1.tgz && cp package/dist/opencv.js vendor/opencv.js
```

Or download the official build from `https://docs.opencv.org/4.10.0/opencv.js` and save it as `vendor/opencv.js`.

## Run locally

Service workers and ES modules need `http://` or `https://`. Opening the file with `file://` will not work. From the project folder:

```bash
python3 -m http.server 8080
```

Then open <http://localhost:8080>. (`npx serve .` also works.)

## Deploy to Netlify

**Option A: drag and drop (fastest)**
1. Unzip `surgicount-ai-netlify.zip`. The folder that contains `index.html` is the site root.
2. Sign in at <https://app.netlify.com>, open **Sites** and choose **Add new site → Deploy manually**.
3. Drag the unzipped project folder onto the drop area. Netlify gives you an `https://…netlify.app` URL within seconds.

**Option B: from GitHub (auto-deploys on every push)**
1. Push this repository to GitHub.
2. In Netlify, choose **Add new site → Import an existing project → GitHub** and pick the repository and branch.
3. Leave the build command **empty** and set the publish directory to **`.`**. `netlify.toml` already sets both.
4. Click **Deploy**.

**Option C: Netlify CLI**

```bash
npm install -g netlify-cli
```

```bash
netlify deploy --prod --dir .
```

After deploying, open the site once while online and wait for the **Offline** pill to show **Ready · 14/14 cached**. The app then works with no connection.

> When you change any file, bump `VERSION` in `service-worker.js`. Returning visitors then get the new cache.

## Limitations

* Overlapping or touching instruments merge into one outline, which under-counts.
* Shadows, specular reflections and glare on polished steel can split one instrument into several boxes or hide edges.
* Low contrast (steel on a steel tray, white on white) can make instruments invisible.
* Very small items (needles, blades, screws) may fall below the minimum area.
* **A matching count is not proof of correct detection.** In testing, Demo A at Canny 5/20 with minimum area 0 still reported 5, but the boxes were on fabric-texture fragments rather than the instruments. Always inspect the annotated image.
* Settings tuned for one photo may not suit another.
* It counts objects, not instrument types.
* IndexedDB data lives in one browser profile and can be cleared by the browser. Export the data to keep a record.
* The demo images are computer-drawn and much easier than real OR photos. Accuracy on real photos will be lower.

## Privacy
All pixels stay on your device. Nothing is uploaded and the app makes no third-party requests. Do not photograph patient labels, faces or any identifying information.

## License / credits
App code: built for CAI 2840 coursework. OpenCV.js: © OpenCV team, Apache License 2.0 (`vendor/LICENSE-opencv.txt`).
