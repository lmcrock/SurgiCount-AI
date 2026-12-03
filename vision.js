/**
 * SurgiCount AI — OpenCV.js detection pipeline.
 *
 * Pipeline (all real OpenCV.js / WebAssembly calls):
 *   cv.imread → (optional cv.resize) → cv.cvtColor(RGBA→GRAY) → cv.GaussianBlur
 *   → cv.Canny → cv.morphologyEx(CLOSE) → cv.findContours(RETR_EXTERNAL)
 *   → area / border filtering → nested-box suppression → cv.rectangle + cv.putText
 *   → cv.imshow (edge preview + annotated result)
 *
 * Every cv.Mat / cv.MatVector allocated here is registered with a tracker and
 * deleted in a `finally` block, so memory is released even when an error occurs.
 */

/** Wait for the OpenCV.js runtime. Handles both the Promise-style (4.8+) and
 *  the classic onRuntimeInitialized-style builds. */
export async function waitForOpenCV(timeoutMs = 90000) {
  const started = performance.now();
  const deadline = started + timeoutMs;
  while (typeof window.cv === 'undefined') {
    if (performance.now() > deadline) throw new Error('OpenCV.js script did not define `cv` before the timeout.');
    await new Promise((r) => setTimeout(r, 50));
  }
  let cvObj = window.cv;
  if (cvObj instanceof Promise) {
    cvObj = await withTimeout(cvObj, deadline - performance.now());
  } else if (!cvObj.Mat) {
    await withTimeout(new Promise((resolve) => {
      const prev = cvObj.onRuntimeInitialized;
      cvObj.onRuntimeInitialized = () => { if (prev) prev(); resolve(); };
      if (cvObj.Mat) resolve();
    }), deadline - performance.now());
  }
  if (!cvObj || typeof cvObj.Mat !== 'function') throw new Error('OpenCV.js loaded but the cv.Mat API is unavailable.');
  window.cv = cvObj;
  return { cv: cvObj, ms: performance.now() - started };
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('OpenCV.js runtime initialisation timed out.')), Math.max(ms, 0)))]);
}

/** Default detection settings (tuned on the synthetic demo images). */
export const DEFAULT_SETTINGS = Object.freeze({
  cannyLow: 50,
  cannyHigh: 150,
  minArea: 1500,
  blurKernel: 5,
  closeKernel: 7,
  ignoreBorder: true,
  maxDimension: 1600,
});

/**
 * Run the detection pipeline.
 * @param {HTMLImageElement|HTMLCanvasElement} source  decoded image
 * @param {object} settings  see DEFAULT_SETTINGS
 * @param {{edges: HTMLCanvasElement, annotated: HTMLCanvasElement}} outputs
 * @returns {{count:number, boxes:Array, timings:object, totalMs:number, width:number, height:number,
 *            scale:number, rawContours:number, rejected:object, matsFreed:number}}
 */
export function detectInstruments(source, settings, outputs) {
  const cv = window.cv;
  const s = { ...DEFAULT_SETTINGS, ...settings };
  if (s.cannyHigh < s.cannyLow) throw new Error('High Canny threshold must be greater than or equal to the low threshold.');

  const allocated = [];
  const track = (obj) => { allocated.push(obj); return obj; };
  const timings = {};
  let t = performance.now();
  const lap = (name) => { const now = performance.now(); timings[name] = now - t; t = now; };
  const t0 = t;

  try {
    // 1. cv.imread — pixels from the <img>/<canvas> into an RGBA cv.Mat
    let src = track(cv.imread(source));
    let scale = 1;
    const longest = Math.max(src.cols, src.rows);
    if (s.maxDimension && longest > s.maxDimension) {
      scale = s.maxDimension / longest;
      const resized = track(new cv.Mat());
      cv.resize(src, resized, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA);
      src = resized;
    }
    lap('imread');

    // 2. cv.cvtColor — RGBA → grayscale
    const gray = track(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY, 0);
    lap('cvtColor');

    // 3. cv.GaussianBlur — suppress fabric texture / sensor noise
    const k = oddKernel(s.blurKernel);
    const blurred = track(new cv.Mat());
    cv.GaussianBlur(gray, blurred, new cv.Size(k, k), 0, 0, cv.BORDER_DEFAULT);
    lap('GaussianBlur');

    // 4. cv.Canny — hysteresis edge detection
    const edges = track(new cv.Mat());
    cv.Canny(blurred, edges, s.cannyLow, s.cannyHigh, 3, false);
    lap('Canny');

    // 5. Morphological closing joins the two edge lines of thin instruments and
    //    small gaps so each object yields one closed outer contour.
    const closed = track(new cv.Mat());
    if (s.closeKernel > 1) {
      const kernel = track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(s.closeKernel, s.closeKernel)));
      cv.morphologyEx(edges, closed, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 1, cv.BORDER_CONSTANT, cv.morphologyDefaultBorderValue());
    } else {
      edges.copyTo(closed);
    }
    lap('morphClose');

    // 6. cv.findContours with RETR_EXTERNAL — only outermost contours, so the
    //    holes inside ring handles (scissors, hemostats) are never counted.
    const contours = track(new cv.MatVector());
    const hierarchy = track(new cv.Mat());
    cv.findContours(closed, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    lap('findContours');

    // 7. Filter contours by area and image-border contact
    const W = src.cols, H = src.rows;
    const areaScale = scale * scale; // minArea is expressed in ORIGINAL-image pixels
    const minArea = s.minArea * areaScale;
    const rejected = { tooSmall: 0, touchesBorder: 0, nested: 0 };
    let candidates = [];
    const n = contours.size();
    for (let i = 0; i < n; i++) {
      const c = contours.get(i); // returns a new Mat wrapper → must be deleted
      try {
        const rect = cv.boundingRect(c);
        // contourArea of a closed outer outline = the area it encloses. An outline
        // that is still open after closing encloses ~0 px and is rejected as noise.
        const area = Math.max(cv.contourArea(c, false), 0);
        if (area < minArea) { rejected.tooSmall++; continue; }
        const margin = 2;
        if (s.ignoreBorder && (rect.x <= margin || rect.y <= margin || rect.x + rect.width >= W - margin || rect.y + rect.height >= H - margin)) {
          rejected.touchesBorder++; continue;
        }
        candidates.push({ x: rect.x, y: rect.y, w: rect.width, h: rect.height, area });
      } finally {
        c.delete();
      }
    }

    // 8. Nested-box suppression: drop any box that lies entirely inside a
    //    larger accepted box (e.g. a detached fragment within an instrument).
    candidates.sort((a, b) => b.area - a.area);
    const kept = [];
    for (const c of candidates) {
      if (kept.some((k2) => contains(k2, c, 3))) { rejected.nested++; continue; }
      kept.push(c);
    }
    // Reading order: top-to-bottom in rows, then left-to-right
    const rowTol = Math.max(20, median(kept.map((b) => b.h)) * 0.6);
    kept.sort((a, b) => {
      const ay = a.y + a.h / 2, by = b.y + b.h / 2;
      return Math.abs(ay - by) > rowTol ? ay - by : (a.x + a.w / 2) - (b.x + b.w / 2);
    });
    lap('filter');

    // 9. Draw numbered bounding boxes on a copy of the source
    const annotated = track(new cv.Mat());
    src.copyTo(annotated);
    const teal = new cv.Scalar(20, 184, 166, 255);
    const navy = new cv.Scalar(11, 37, 69, 255);
    const white = new cv.Scalar(255, 255, 255, 255);
    const thick = Math.max(2, Math.round(Math.max(W, H) / 500));
    const fontScale = Math.max(0.6, Math.max(W, H) / 1400);
    kept.forEach((b, idx) => {
      cv.rectangle(annotated, new cv.Point(b.x, b.y), new cv.Point(b.x + b.w, b.y + b.h), teal, thick, cv.LINE_AA, 0);
      const label = String(idx + 1);
      const tw = Math.round(label.length * 16 * fontScale + 12), th = Math.round(28 * fontScale + 6);
      const lx = b.x, ly = Math.max(0, b.y - th);
      cv.rectangle(annotated, new cv.Point(lx, ly), new cv.Point(lx + tw, ly + th), navy, -1, cv.LINE_8, 0);
      cv.putText(annotated, label, new cv.Point(lx + 6, ly + th - Math.round(8 * fontScale)), cv.FONT_HERSHEY_SIMPLEX, fontScale, white, Math.max(1, Math.round(fontScale * 2)), cv.LINE_AA, false);
    });
    lap('annotate');

    // 10. cv.imshow — render results to canvases
    cv.imshow(outputs.edges, edges);
    cv.imshow(outputs.annotated, annotated);
    lap('imshow');

    const totalMs = performance.now() - t0;
    const inv = 1 / scale;
    const boxes = kept.map((b, i) => ({
      n: i + 1,
      x: Math.round(b.x * inv), y: Math.round(b.y * inv), w: Math.round(b.w * inv), h: Math.round(b.h * inv),
      area: Math.round(b.area * inv * inv),
    }));
    return { count: boxes.length, boxes, timings, totalMs, width: W, height: H, scale, rawContours: n, rejected, matsFreed: allocated.length };
  } finally {
    // Free every OpenCV allocation, even if something above threw.
    for (const m of allocated) {
      try { if (m && !m.isDeleted()) m.delete(); } catch (_) { /* already freed */ }
    }
  }
}

function oddKernel(k) {
  k = Math.max(1, Math.round(Number(k) || 1));
  return k % 2 === 0 ? k + 1 : k;
}

function contains(outer, inner, pad) {
  return inner.x >= outer.x - pad && inner.y >= outer.y - pad &&
    inner.x + inner.w <= outer.x + outer.w + pad && inner.y + inner.h <= outer.y + outer.h + pad;
}

function median(arr) {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

/** Translate raw OpenCV exceptions (numeric pointers) into readable messages. */
export function describeCvError(err) {
  const cv = window.cv;
  if (typeof err === 'number' && cv && typeof cv.exceptionFromPtr === 'function') {
    try { return 'OpenCV error: ' + cv.exceptionFromPtr(err).msg; } catch (_) { /* fall through */ }
  }
  if (err && err.message) return err.message;
  return 'Unknown processing error: ' + String(err);
}
