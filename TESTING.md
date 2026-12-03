# SurgiCount AI — Testing Guide

This guide follows the CAI 2840 masterclass mission: **3 photos → change a threshold → save → reload → compare → measure → export → test offline.**

Serve the app over http(s), either `python3 -m http.server 8080` or your Netlify URL. Use Chrome or Edge so you have DevTools.

## 1. Startup checks
- [ ] **OpenCV.js** pill turns green: `Ready v4.10.0 · x.x s`.
- [ ] **Offline** pill reaches `Ready · 14/14 cached`. Hover it for details.
- [ ] **IndexedDB** pill shows `N saved`.
- [ ] DevTools → Application → Cache Storage contains `surgicount-ai-v1.0.0` with 14 entries, including `vendor/opencv.js`.

## 2. Three photos
| Image | Expected | Detected (default settings) | Status |
|-------|----------|-----------------------------|--------|
| Demo A (synthetic, 5 objects) | 5 | ____ | ____ |
| Demo B (synthetic, 8 objects) | 8 | ____ | ____ |
| Demo C (synthetic, 12 objects) | 13 (preset) | ____ | ____ |
| Your photo 1 | | | |
| Your photo 2 | | | |

Tips for your own photos: use separated instruments on a plain blue/green drape, shoot from directly overhead, and use diffuse light.

## 3. Change a threshold
- [ ] Lower Canny low/high (e.g. 10/30). The edge preview fills with texture.
- [ ] Raise the minimum area, then lower it to 0. Watch the "Rejected" counts in *Pipeline diagnostics*.
- [ ] Turn off *Ignore contours touching the border* (under Advanced) with low thresholds. Extra boxes appear.
- [ ] Confirm the high threshold can never go below the low threshold.

## 4. Save
- [ ] With a match, **Save inspection** is enabled.
- [ ] With a discrepancy (Demo C), Save stays disabled until *Manual verification* is ticked.
- [ ] Dashboard statistics update after each save.

## 5. Reload
- [ ] Refresh the page (Ctrl/Cmd+R). The saved inspections are still listed.
- [ ] Click **Reopen**. The original, edge and annotated images, settings, counts and stored timing all return. The alert says *stored result*.
- [ ] Move a slider. A live re-run replaces the stored result.

## 6. Compare
- [ ] Tick **Compare** on two cards, then click **Compare selected (2/2)**.
- [ ] The annotated images appear side by side, and the table highlights the differing fields with Δ values.

## 7. Measure performance
- [ ] Record the total ms and the slowest stage (usually `imread` or `GaussianBlur`) for a small demo image and for a large phone photo (it is downscaled to ≤1600 px).
- [ ] Run the same image 3 times. Timings vary between runs, so report a range rather than a single value.

## 8. Export
- [ ] **Export CSV** opens in Excel/Sheets with one row per inspection.
- [ ] **Export JSON** contains the settings, stage timings and boxes. Tick *Include images in JSON* to embed the images as data URLs.
- [ ] **Download annotated image** works in the workspace and on each saved card.

## 9. Test offline
- [ ] Wait for `Offline: Ready · 14/14 cached`.
- [ ] DevTools → Network → **Offline** (or turn off Wi-Fi), then reload.
- [ ] The page loads, the Network pill shows **Offline**, and OpenCV.js reaches **Ready** from cache.
- [ ] Process a demo image offline. Saved inspections are still available.

## 10. Delete / reset
- [ ] Delete one inspection, then use **Delete all**. Both ask for confirmation first.
- [ ] **Reset settings** restores the defaults. **Reset workspace** clears the images, inputs and results.

---

## Recorded results (automated run, headless Chromium 1440×1000, 3 Dec 2026)

| Test | Result |
|------|--------|
| OpenCV.js load + WASM init | Ready v4.10.0 in 0.2–0.4 s (local server) |
| Demo A / B / C detected (default settings) | **5 / 8 / 12** (C flagged MISSING 1 vs expected 13) |
| Pipeline time per demo image (1200×800) | 44–82 ms (varies run to run) |
| OpenCV objects freed per run | 9 |
| Low thresholds (5/20, min area 0) on Demo A | 14 outer contours, 9 rejected at the border; the 5 remaining boxes were **noise, not instruments**. The count matched by coincidence |
| Save → reload → reopen → compare | Passed (3 records persisted in IndexedDB) |
| CSV / JSON / annotated image export | Passed |
| Offline reload (network disabled) | App, OpenCV.js and IndexedDB all worked. Demo B detected 8 offline |
| Mobile layout (iPhone 13 emulation) | Passed |

These numbers come from computer-drawn images and one machine. Real OR photos and other devices will give different results, so record your own.
