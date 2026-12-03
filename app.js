/**
 * SurgiCount AI — application controller (UI, state, persistence, offline status).
 * Computer vision lives in vision.js; IndexedDB access lives in db.js.
 */
import { waitForOpenCV, detectInstruments, describeCvError, DEFAULT_SETTINGS } from './vision.js';
import * as db from './db.js';

const APP_VERSION = '1.0.0';
const $ = (id) => document.getElementById(id);

const els = {
  opencvPill: $('status-opencv'), opencvText: $('status-opencv-text'),
  offlinePill: $('status-offline'), offlineText: $('status-offline-text'),
  netPill: $('status-network'), netText: $('status-network-text'),
  dbPill: $('status-db'), dbText: $('status-db-text'),
  statTotal: $('stat-total'), statMatched: $('stat-matched'), statFlagged: $('stat-flagged'), statAvg: $('stat-avg'),
  historyBadge: $('history-badge'),
  fileInput: $('file-input'), dropzone: $('dropzone'), demoGrid: $('demo-grid'),
  trayName: $('tray-name'), expected: $('expected-count'),
  cannyLow: $('canny-low'), cannyHigh: $('canny-high'), minArea: $('min-area'),
  blurKernel: $('blur-kernel'), closeKernel: $('close-kernel'), ignoreBorder: $('ignore-border'), autoRun: $('auto-run'),
  runBtn: $('run-btn'), resetSettingsBtn: $('reset-settings-btn'),
  mExpected: $('m-expected'), mDetected: $('m-detected'), mDiscrepancy: $('m-discrepancy'), mTime: $('m-time'), mTimeSub: $('m-time-sub'),
  alert: $('result-alert'), alertTitle: $('result-alert-title'), alertText: $('result-alert-text'),
  verifyBox: $('verify-box'), verifyCheck: $('verify-check'), manualCount: $('manual-count'), notes: $('notes'),
  saveBtn: $('save-btn'), downloadBtn: $('download-btn'), resetWorkspaceBtn: $('reset-workspace-btn'), saveHint: $('save-hint'),
  canvasOriginal: $('canvas-original'), canvasEdges: $('canvas-edges'), canvasAnnotated: $('canvas-annotated'),
  origWrap: $('orig-wrap'), edgesWrap: $('edges-wrap'), annotWrap: $('annot-wrap'), origMeta: $('orig-meta'), annotMeta: $('annot-meta'),
  timingBody: $('timing-body'), diagList: $('diag-list'),
  historyGrid: $('history-grid'), historyEmpty: $('history-empty'), compareBtn: $('compare-btn'),
  exportJsonBtn: $('export-json-btn'), exportCsvBtn: $('export-csv-btn'), exportImages: $('export-images'), clearAllBtn: $('clear-all-btn'),
  comparePanel: $('compare-panel'), compareGrid: $('compare-grid'), compareTable: $('compare-table'), compareClose: $('compare-close'),
  storageEstimate: $('storage-estimate'), toasts: $('toasts'),
};

const state = {
  cvReady: false,
  cvVersion: null,
  image: null,            // HTMLImageElement currently loaded
  imageBlob: null,        // original bytes (saved to IndexedDB)
  sourceName: '',
  isDemo: false,
  result: null,           // last live detection result
  resultSettings: null,   // settings used for state.result
  reopened: null,         // record reopened from IndexedDB (showing stored output)
  dirtySinceSave: true,
  processing: false,
  rerunPending: false,
  records: [],
  selected: new Set(),
  thumbUrls: [],
};

/* ============================== Utilities ============================== */
function toast(msg, kind = 'info', ms = 4200) {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  els.toasts.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function setPill(pill, textEl, stateName, text) { pill.dataset.state = stateName; textEl.textContent = text; }
function fmtMs(ms) { return ms == null || Number.isNaN(ms) ? '—' : `${ms < 10 ? ms.toFixed(2) : ms.toFixed(1)} ms`; }
function fmtDate(iso) { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }); }
function slug(s) { return (s || 'inspection').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'inspection'; }
function stamp(d = new Date()) { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
function canvasToBlob(canvas, type = 'image/png', q) { return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Canvas export failed'))), type, q)); }
function blobToDataURL(blob) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); }); }
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function loadImageFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } catch (_) {
    throw new Error('This file could not be decoded as an image. Try a JPG, PNG or WebP photo.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
function drawToCanvas(canvas, img) {
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
}
function readExpected() {
  const v = els.expected.value.trim();
  if (v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}
function getSettings() {
  return {
    cannyLow: Number(els.cannyLow.value),
    cannyHigh: Number(els.cannyHigh.value),
    minArea: Number(els.minArea.value),
    blurKernel: Number(els.blurKernel.value),
    closeKernel: Number(els.closeKernel.value),
    ignoreBorder: els.ignoreBorder.checked,
    maxDimension: DEFAULT_SETTINGS.maxDimension,
  };
}
function applySettings(s) {
  els.cannyLow.value = s.cannyLow; els.cannyHigh.value = s.cannyHigh; els.minArea.value = s.minArea;
  els.blurKernel.value = s.blurKernel; els.closeKernel.value = s.closeKernel; els.ignoreBorder.checked = !!s.ignoreBorder;
  syncOutputs();
}
function syncOutputs() {
  for (const id of ['canny-low', 'canny-high', 'min-area', 'blur-kernel', 'close-kernel']) $(`${id}-out`).textContent = $(id).value;
}
function classify(expected, detected) {
  if (expected == null || Number.isNaN(expected)) return 'no-expected';
  if (detected === expected) return 'match';
  return detected < expected ? 'missing' : 'extra';
}

/* ============================== OpenCV loading ============================== */
async function loadOpenCV() {
  const t0 = performance.now();
  const ticker = setInterval(() => {
    if (!state.cvReady) els.opencvText.textContent = `Loading… ${((performance.now() - t0) / 1000).toFixed(0)} s`;
  }, 1000);
  try {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/opencv.js';
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not download vendor/opencv.js (offline and not cached, or file missing).'));
      document.head.appendChild(s);
    });
    els.opencvText.textContent = 'Compiling WebAssembly…';
    const { cv } = await waitForOpenCV();
    const ms = performance.now() - t0;
    state.cvReady = true;
    try { const m = /OpenCV\s+(\d+\.\d+\.\d+)/.exec(cv.getBuildInformation()); state.cvVersion = m ? m[1] : null; } catch (_) { /* optional */ }
    setPill(els.opencvPill, els.opencvText, 'ok', `Ready${state.cvVersion ? ' v' + state.cvVersion : ''} · ${(ms / 1000).toFixed(1)} s`);
    els.opencvPill.title = `OpenCV.js ${state.cvVersion || ''} WebAssembly runtime loaded and initialised in ${ms.toFixed(0)} ms`;
    updateRunButton();
    if (state.image && !state.reopened) runDetection();
  } catch (err) {
    console.error(err);
    setPill(els.opencvPill, els.opencvText, 'error', 'Failed to load');
    els.opencvPill.title = err.message;
    showAlert('danger', 'OpenCV.js failed to load.', `${err.message} Reload the page while online to retry.`);
    toast('OpenCV.js failed to load: ' + err.message, 'error', 8000);
  } finally {
    clearInterval(ticker);
  }
}

/* ============================== Image input ============================== */
async function handleBlob(blob, { name, isDemo = false, tray, expected } = {}) {
  if (!blob || (blob.type && !blob.type.startsWith('image/'))) { toast('Please choose an image file (JPG, PNG or WebP).', 'error'); return; }
  try {
    const img = await loadImageFromBlob(blob);
    state.image = img; state.imageBlob = blob; state.sourceName = name || 'image'; state.isDemo = isDemo;
    state.reopened = null; state.result = null; state.dirtySinceSave = true;
    drawToCanvas(els.canvasOriginal, img);
    els.origWrap.classList.add('has-image');
    els.edgesWrap.classList.remove('has-image'); els.annotWrap.classList.remove('has-image');
    els.origMeta.textContent = `· ${img.naturalWidth}×${img.naturalHeight}px · ${(blob.size / 1024).toFixed(0)} KB`;
    if (tray !== undefined) els.trayName.value = tray;
    if (expected !== undefined) els.expected.value = expected;
    resetVerification();
    updateRunButton();
    if (state.cvReady) await runDetection();
    else showAlert('info', 'Image loaded.', 'Waiting for OpenCV.js to finish loading — detection will run automatically.');
  } catch (err) {
    showAlert('danger', 'Image could not be loaded.', err.message);
    toast(err.message, 'error');
  }
}

function markDemo(btn) {
  els.demoGrid.querySelectorAll('.demo').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
}

/* ============================== Detection ============================== */
function updateRunButton() { els.runBtn.disabled = !(state.cvReady && state.image) || state.processing; }

async function runDetection() {
  if (!state.cvReady || !state.image) return;
  if (state.processing) { state.rerunPending = true; return; } // re-run with the newest settings when done
  state.rerunPending = false;
  const settings = getSettings();
  state.processing = true; updateRunButton();
  els.annotWrap.classList.add('busy'); els.edgesWrap.classList.add('busy');
  // Let the browser paint the busy overlay before the synchronous WASM work.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try {
    const result = detectInstruments(els.canvasOriginal, settings, { edges: els.canvasEdges, annotated: els.canvasAnnotated });
    state.result = result; state.resultSettings = settings; state.reopened = null; state.dirtySinceSave = true;
    els.edgesWrap.classList.add('has-image'); els.annotWrap.classList.add('has-image');
    els.annotMeta.textContent = `· ${result.count} object${result.count === 1 ? '' : 's'} boxed`;
    renderTimings(result);
    renderDiagnostics(result, settings);
    updateSummary();
  } catch (err) {
    const msg = describeCvError(err);
    console.error(err);
    state.result = null;
    els.edgesWrap.classList.remove('has-image'); els.annotWrap.classList.remove('has-image');
    showAlert('danger', 'Processing error.', msg);
    renderSummaryEmpty();
    toast(msg, 'error', 7000);
  } finally {
    state.processing = false;
    els.annotWrap.classList.remove('busy'); els.edgesWrap.classList.remove('busy');
    updateRunButton();
    if (state.rerunPending) runDetection();
  }
}

const STAGE_LABELS = {
  imread: ['Read pixels', 'cv.imread (+ cv.resize)'],
  cvtColor: ['Grayscale', 'cv.cvtColor'],
  GaussianBlur: ['Denoise', 'cv.GaussianBlur'],
  Canny: ['Edge detection', 'cv.Canny'],
  morphClose: ['Close gaps', 'cv.morphologyEx'],
  findContours: ['Contours', 'cv.findContours'],
  filter: ['Filter & dedupe', 'cv.contourArea / boundingRect'],
  annotate: ['Draw boxes', 'cv.rectangle / putText'],
  imshow: ['Render', 'cv.imshow'],
};
function renderTimings(result) {
  const rows = Object.entries(result.timings).map(([k, v]) => {
    const [label, call] = STAGE_LABELS[k] || [k, ''];
    return `<tr><td>${label}</td><td><code>${call}</code></td><td class="num">${v.toFixed(2)}</td></tr>`;
  }).join('');
  els.timingBody.innerHTML = rows + `<tr><td colspan="2"><strong>Total pipeline</strong></td><td class="num"><strong>${result.totalMs.toFixed(2)}</strong></td></tr>`;
}
function renderDiagnostics(r, s) {
  const items = [
    ['Original size', `${state.image.naturalWidth} × ${state.image.naturalHeight} px`],
    ['Processed size', `${r.width} × ${r.height} px${r.scale < 1 ? ` (scaled ×${r.scale.toFixed(3)})` : ''}`],
    ['Outer contours found', r.rawContours],
    ['Rejected: below min. area', r.rejected.tooSmall],
    ['Rejected: touching border', r.rejected.touchesBorder],
    ['Rejected: nested inside box', r.rejected.nested],
    ['Accepted detections', r.count],
    ['OpenCV objects freed', `${r.matsFreed} Mat/MatVector (.delete())`],
    ['Settings', `Canny ${s.cannyLow}/${s.cannyHigh} · area ≥ ${s.minArea} · blur ${s.blurKernel} · close ${s.closeKernel}`],
    ['OpenCV.js', state.cvVersion ? `v${state.cvVersion} (WebAssembly)` : 'WebAssembly'],
  ];
  els.diagList.innerHTML = items.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(String(v))}</dd>`).join('');
}

/* ============================== Summary / verification ============================== */
function showAlert(kind, title, text) { els.alert.dataset.kind = kind; els.alertTitle.textContent = title; els.alertText.textContent = text ? ' ' + text : ''; }

function renderSummaryEmpty() {
  els.mExpected.textContent = '—'; els.mDetected.textContent = '—'; els.mDiscrepancy.textContent = '—'; els.mTime.textContent = '—'; els.mTimeSub.textContent = '';
  els.mDiscrepancy.className = 'metric-value';
  els.verifyBox.disabled = true; els.verifyBox.classList.remove('required');
  els.saveBtn.disabled = true; els.downloadBtn.disabled = true; els.saveHint.textContent = '';
}

/** Recompute the summary for the live result or a reopened record. */
function updateSummary() {
  const live = state.result;
  const rec = state.reopened;
  if (!live && !rec) { renderSummaryEmpty(); return; }
  const detected = live ? live.count : rec.detectedCount;
  const ms = live ? live.totalMs : rec.processingMs;
  const expected = readExpected();

  els.mDetected.textContent = detected;
  els.mExpected.textContent = expected == null || Number.isNaN(expected) ? '—' : expected;
  els.mTime.textContent = fmtMs(ms);
  els.mTimeSub.textContent = live ? 'measured now · performance.now()' : `stored ${fmtDate(rec.createdAt)}`;

  const status = classify(expected, detected);
  const diff = status === 'no-expected' ? null : detected - expected;
  els.mDiscrepancy.textContent = diff == null ? '—' : diff > 0 ? `+${diff}` : String(diff);
  els.mDiscrepancy.className = 'metric-value ' + (status === 'match' ? 'ok' : status === 'missing' ? 'danger' : status === 'extra' ? 'warn' : '');

  const verifyRequired = status === 'missing' || status === 'extra';
  els.verifyBox.disabled = false;
  els.verifyBox.classList.toggle('required', verifyRequired);

  if (Number.isNaN(expected)) showAlert('warn', 'Invalid expected count.', 'Enter a whole number of 0 or more.');
  else if (status === 'no-expected') showAlert('info', `${detected} object${detected === 1 ? '' : 's'} detected.`, 'Enter the expected instrument count to compare against the tray list.');
  else if (status === 'match') showAlert('ok', `Counts match: ${detected} detected / ${expected} expected.`, 'The automated result agrees with the tray list. A manual count is still required by surgical count policy.');
  else if (status === 'missing') showAlert('danger', `MISSING: ${expected - detected} fewer object${expected - detected === 1 ? '' : 's'} detected than expected.`, 'Possible missing instrument, or instruments overlapping/touching and merged into one box. MANUAL VERIFICATION REQUIRED before saving.');
  else showAlert('warn', `EXTRA: ${detected - expected} more object${detected - expected === 1 ? '' : 's'} detected than expected.`, 'Possible extra item, or one instrument split by glare/shadow, or debris/background edges. MANUAL VERIFICATION REQUIRED before saving.');

  if (rec && !live) showAlert(els.alert.dataset.kind, `Reopened inspection #${rec.id} (stored result): ` + els.alertTitle.textContent, 'Showing images and counts saved in IndexedDB. Change a setting or press “Run detection” to re-process the original image.');

  els.downloadBtn.disabled = false;
  updateSaveButton(status);
}

function updateSaveButton(status = classify(readExpected(), state.result ? state.result.count : 0)) {
  const live = !!state.result;
  const expected = readExpected();
  let reason = '';
  if (!live) reason = state.reopened ? 'Run detection again to save a new inspection from this image.' : '';
  else if (expected == null) reason = 'Enter the expected count to enable saving.';
  else if (Number.isNaN(expected)) reason = 'Expected count must be a whole number.';
  else if ((status === 'missing' || status === 'extra') && !els.verifyCheck.checked) reason = 'Discrepancy flagged — tick “Manual verification” to acknowledge before saving.';
  else if (!state.dirtySinceSave) reason = 'Saved. Change settings or the image to save another inspection.';
  els.saveBtn.disabled = !!reason || !live;
  els.saveHint.textContent = reason;
}

function resetVerification() { els.verifyCheck.checked = false; els.manualCount.value = ''; els.notes.value = ''; }

/* ============================== Save / reopen ============================== */
async function saveInspection() {
  const r = state.result;
  if (!r) return;
  const expected = readExpected();
  const status = classify(expected, r.count);
  if ((status === 'missing' || status === 'extra') && !els.verifyCheck.checked) { updateSaveButton(status); return; }
  els.saveBtn.disabled = true;
  try {
    const [edgesBlob, annotatedBlob, thumbBlob] = await Promise.all([
      canvasToBlob(els.canvasEdges, 'image/png'),
      canvasToBlob(els.canvasAnnotated, 'image/jpeg', 0.9),
      makeThumb(els.canvasAnnotated),
    ]);
    const manual = els.manualCount.value.trim();
    const record = {
      appVersion: APP_VERSION,
      createdAt: new Date().toISOString(),
      trayName: els.trayName.value.trim() || 'Untitled tray',
      expectedCount: expected,
      detectedCount: r.count,
      discrepancy: r.count - expected,
      status,
      verified: els.verifyCheck.checked,
      manualCount: manual === '' ? null : Number(manual),
      notes: els.notes.value.trim(),
      settings: { ...state.resultSettings },
      processingMs: Number(r.totalMs.toFixed(3)),
      stageTimings: Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, Number(v.toFixed(3))])),
      opencvVersion: state.cvVersion,
      sourceName: state.sourceName,
      isDemo: state.isDemo,
      imageWidth: state.image.naturalWidth,
      imageHeight: state.image.naturalHeight,
      processedWidth: r.width,
      processedHeight: r.height,
      rawContours: r.rawContours,
      rejected: r.rejected,
      boxes: r.boxes,
      originalBlob: state.imageBlob,
      edgesBlob,
      annotatedBlob,
      thumbBlob,
    };
    const id = await db.addInspection(record);
    state.dirtySinceSave = false;
    toast(`Inspection #${id} saved to IndexedDB.`);
    await refreshHistory();
    updateSaveButton();
  } catch (err) {
    console.error(err);
    toast('Save failed: ' + (err && err.message ? err.message : err), 'error', 7000);
    updateSaveButton();
  }
}

async function makeThumb(canvas, maxW = 480) {
  const scale = Math.min(1, maxW / canvas.width);
  const c = document.createElement('canvas');
  c.width = Math.round(canvas.width * scale); c.height = Math.round(canvas.height * scale);
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  return canvasToBlob(c, 'image/jpeg', 0.82);
}

async function reopenInspection(id) {
  try {
    const rec = await db.getInspection(id);
    if (!rec) { toast('That inspection no longer exists.', 'error'); return; }
    const img = await loadImageFromBlob(rec.originalBlob);
    state.image = img; state.imageBlob = rec.originalBlob; state.sourceName = rec.sourceName; state.isDemo = rec.isDemo;
    state.result = null; state.reopened = rec; state.dirtySinceSave = true;
    drawToCanvas(els.canvasOriginal, img);
    drawToCanvas(els.canvasEdges, await loadImageFromBlob(rec.edgesBlob));
    drawToCanvas(els.canvasAnnotated, await loadImageFromBlob(rec.annotatedBlob));
    [els.origWrap, els.edgesWrap, els.annotWrap].forEach((w) => w.classList.add('has-image'));
    els.origMeta.textContent = `· ${img.naturalWidth}×${img.naturalHeight}px`;
    els.annotMeta.textContent = `· stored result · ${rec.detectedCount} boxed`;
    els.trayName.value = rec.trayName; els.expected.value = rec.expectedCount ?? '';
    applySettings({ ...DEFAULT_SETTINGS, ...rec.settings });
    els.verifyCheck.checked = !!rec.verified; els.manualCount.value = rec.manualCount ?? ''; els.notes.value = rec.notes || '';
    markDemo(null);
    els.timingBody.innerHTML = Object.entries(rec.stageTimings || {}).map(([k, v]) => {
      const [label, call] = STAGE_LABELS[k] || [k, ''];
      return `<tr><td>${label}</td><td><code>${call}</code></td><td class="num">${Number(v).toFixed(2)}</td></tr>`;
    }).join('') + `<tr><td colspan="2"><strong>Total pipeline (stored)</strong></td><td class="num"><strong>${rec.processingMs.toFixed(2)}</strong></td></tr>`;
    els.diagList.innerHTML = `<dt>Source</dt><dd>${escapeHtml(rec.sourceName)}</dd><dt>Saved</dt><dd>${fmtDate(rec.createdAt)}</dd><dt>Outer contours</dt><dd>${rec.rawContours}</dd><dt>Accepted</dt><dd>${rec.detectedCount}</dd>`;
    updateRunButton();
    updateSummary();
    selectTab('tab-workspace');
    toast(`Reopened inspection #${rec.id}.`);
  } catch (err) {
    console.error(err);
    toast('Could not reopen inspection: ' + err.message, 'error');
  }
}

/* ============================== History ============================== */
async function refreshHistory() {
  try {
    state.records = await db.listInspections();
  } catch (err) {
    setPill(els.dbPill, els.dbText, 'error', 'Unavailable');
    toast('IndexedDB error: ' + err.message, 'error');
    return;
  }
  setPill(els.dbPill, els.dbText, 'ok', `${state.records.length} saved`);
  for (const id of [...state.selected]) if (!state.records.some((r) => r.id === id)) state.selected.delete(id);
  renderStats();
  renderHistory();
  const est = await db.storageEstimate();
  els.storageEstimate.textContent = est && est.usage != null ? `Browser storage used by this site: ${(est.usage / 1048576).toFixed(1)} MB${est.quota ? ` of ~${(est.quota / 1073741824).toFixed(1)} GB available` : ''}.` : '';
}

function renderStats() {
  const recs = state.records;
  els.statTotal.textContent = recs.length;
  els.historyBadge.textContent = recs.length;
  els.statMatched.textContent = recs.filter((r) => r.status === 'match').length;
  els.statFlagged.textContent = recs.filter((r) => r.status === 'missing' || r.status === 'extra').length;
  els.statAvg.textContent = recs.length ? fmtMs(recs.reduce((a, r) => a + r.processingMs, 0) / recs.length) : '—';
}

function statusChip(r) {
  if (r.status === 'match') return '<span class="chip ok">Match</span>';
  if (r.status === 'missing') return `<span class="chip danger">Missing ${Math.abs(r.discrepancy)}</span>`;
  if (r.status === 'extra') return `<span class="chip warn">Extra ${r.discrepancy}</span>`;
  return '<span class="chip">No expected count</span>';
}

function renderHistory() {
  state.thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  state.thumbUrls = [];
  els.historyEmpty.hidden = state.records.length > 0;
  els.historyGrid.innerHTML = '';
  for (const r of state.records) {
    const url = URL.createObjectURL(r.thumbBlob || r.annotatedBlob);
    state.thumbUrls.push(url);
    const card = document.createElement('article');
    card.className = 'card h-card' + (state.selected.has(r.id) ? ' selected' : '');
    card.innerHTML = `
      <img class="h-thumb" src="${url}" alt="Annotated result for ${escapeHtml(r.trayName)}">
      <div class="h-body">
        <div class="h-title">#${r.id} · ${escapeHtml(r.trayName)}</div>
        <div class="h-meta">${fmtDate(r.createdAt)} · ${escapeHtml(r.sourceName)}${r.isDemo ? ' (synthetic demo)' : ''}</div>
        <div class="h-counts">
          <span class="chip">Expected ${r.expectedCount}</span><span class="chip">Detected ${r.detectedCount}</span>${statusChip(r)}
          ${r.verified ? '<span class="chip ok">Verified</span>' : ''}
        </div>
        <div class="h-meta">${fmtMs(r.processingMs)} · Canny ${r.settings.cannyLow}/${r.settings.cannyHigh} · area ≥ ${r.settings.minArea}</div>
        <div class="h-actions">
          <label class="check"><input type="checkbox" data-act="select" ${state.selected.has(r.id) ? 'checked' : ''}> Compare</label>
          <button class="btn sm" data-act="open">Reopen</button>
          <button class="btn sm" data-act="download" aria-label="Download annotated image for inspection ${r.id}">Image</button>
          <button class="btn sm ghost danger" data-act="delete" aria-label="Delete inspection ${r.id}">Delete</button>
        </div>
      </div>`;
    card.dataset.id = r.id;
    els.historyGrid.appendChild(card);
  }
  updateCompareBtn();
}

function updateCompareBtn() {
  els.compareBtn.textContent = `Compare selected (${state.selected.size}/2)`;
  els.compareBtn.disabled = state.selected.size !== 2;
}

els.historyGrid.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-act]');
  if (!target) return;
  const card = target.closest('.h-card');
  const id = Number(card.dataset.id);
  const rec = state.records.find((r) => r.id === id);
  const act = target.dataset.act;
  if (act === 'select') {
    if (target.checked) {
      if (state.selected.size >= 2) { target.checked = false; toast('Select at most two inspections to compare.', 'warn'); return; }
      state.selected.add(id);
    } else state.selected.delete(id);
    card.classList.toggle('selected', target.checked);
    updateCompareBtn();
  } else if (act === 'open') {
    reopenInspection(id);
  } else if (act === 'download' && rec) {
    downloadBlob(rec.annotatedBlob, `surgicount-${slug(rec.trayName)}-${id}-annotated.jpg`);
  } else if (act === 'delete') {
    if (!confirm(`Delete inspection #${id} (“${rec ? rec.trayName : ''}”)? This cannot be undone.`)) return;
    await db.deleteInspection(id);
    state.selected.delete(id);
    if (state.reopened && state.reopened.id === id) state.reopened = null;
    toast(`Inspection #${id} deleted.`);
    await refreshHistory();
    hideCompareIfStale();
  }
});

function hideCompareIfStale() { if (state.selected.size !== 2) els.comparePanel.hidden = true; }

/* ============================== Compare ============================== */
function showComparison() {
  const [a, b] = [...state.selected].map((id) => state.records.find((r) => r.id === id)).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
  if (!a || !b) return;
  const urlA = URL.createObjectURL(a.annotatedBlob), urlB = URL.createObjectURL(b.annotatedBlob);
  state.thumbUrls.push(urlA, urlB);
  els.compareGrid.innerHTML = [a, b].map((r, i) => `
    <figure><img src="${i ? urlB : urlA}" alt="Annotated result of inspection ${r.id}">
    <figcaption>#${r.id} · ${escapeHtml(r.trayName)} — ${r.detectedCount} detected</figcaption></figure>`).join('');
  const rows = [
    ['Tray name', (r) => r.trayName],
    ['Saved at', (r) => fmtDate(r.createdAt)],
    ['Source image', (r) => r.sourceName + (r.isDemo ? ' (synthetic)' : '')],
    ['Image size', (r) => `${r.imageWidth}×${r.imageHeight}`],
    ['Expected count', (r) => r.expectedCount, true],
    ['Detected count', (r) => r.detectedCount, true],
    ['Discrepancy', (r) => r.discrepancy, true],
    ['Status', (r) => r.status],
    ['Manually verified', (r) => (r.verified ? 'Yes' : 'No')],
    ['Manual count', (r) => r.manualCount ?? '—'],
    ['Canny low', (r) => r.settings.cannyLow, true],
    ['Canny high', (r) => r.settings.cannyHigh, true],
    ['Min. contour area', (r) => r.settings.minArea, true],
    ['Blur kernel', (r) => r.settings.blurKernel, true],
    ['Edge-closing kernel', (r) => r.settings.closeKernel, true],
    ['Ignore border', (r) => (r.settings.ignoreBorder ? 'Yes' : 'No')],
    ['Outer contours found', (r) => r.rawContours, true],
    ['Processing time (ms)', (r) => r.processingMs.toFixed(2), true],
  ];
  els.compareTable.innerHTML = `<thead><tr><th scope="col">Field</th><th scope="col">#${a.id}</th><th scope="col">#${b.id}</th><th scope="col" class="num">Δ (B − A)</th></tr></thead><tbody>` +
    rows.map(([label, f, numeric]) => {
      const va = f(a), vb = f(b);
      const differs = String(va) !== String(vb);
      const delta = numeric && differs && va !== '—' && vb !== '—' ? (Number(vb) - Number(va)) : null;
      const d = delta == null ? '' : (delta > 0 ? '+' : '') + (Number.isInteger(delta) ? delta : delta.toFixed(2));
      return `<tr class="${differs ? 'diff' : ''}"><th scope="row">${label}</th><td>${escapeHtml(String(va))}</td><td>${escapeHtml(String(vb))}</td><td class="num">${d}</td></tr>`;
    }).join('') + '</tbody>';
  els.comparePanel.hidden = false;
  els.comparePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ============================== Export ============================== */
const EXPORT_FIELDS = ['id', 'createdAt', 'trayName', 'expectedCount', 'detectedCount', 'discrepancy', 'status', 'verified', 'manualCount', 'notes', 'processingMs', 'sourceName', 'isDemo', 'imageWidth', 'imageHeight', 'processedWidth', 'processedHeight', 'rawContours', 'opencvVersion', 'appVersion'];

async function exportJSON() {
  if (!state.records.length) { toast('Nothing to export yet.', 'warn'); return; }
  const withImages = els.exportImages.checked;
  const out = [];
  for (const r of state.records) {
    const { originalBlob, edgesBlob, annotatedBlob, thumbBlob, ...meta } = r;
    if (withImages) {
      meta.images = {
        original: await blobToDataURL(originalBlob),
        edges: await blobToDataURL(edgesBlob),
        annotated: await blobToDataURL(annotatedBlob),
      };
    }
    out.push(meta);
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'SurgiCount AI', appVersion: APP_VERSION,
    disclaimer: 'Educational computer vision prototype. Not a validated medical device or a replacement for manual surgical counts.',
    count: out.length, inspections: out,
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `surgicount-inspections-${stamp()}.json`);
  toast(`Exported ${out.length} inspection${out.length === 1 ? '' : 's'} as JSON${withImages ? ' (with images)' : ''}.`);
}

function exportCSV() {
  if (!state.records.length) { toast('Nothing to export yet.', 'warn'); return; }
  const cols = [...EXPORT_FIELDS, 'cannyLow', 'cannyHigh', 'minArea', 'blurKernel', 'closeKernel', 'ignoreBorder'];
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [cols.join(',')];
  for (const r of state.records) lines.push(cols.map((c) => esc(c in r ? r[c] : r.settings[c])).join(','));
  downloadBlob(new Blob([lines.join('\n')], { type: 'text/csv' }), `surgicount-inspections-${stamp()}.csv`);
  toast(`Exported ${state.records.length} inspection${state.records.length === 1 ? '' : 's'} as CSV.`);
}

/* ============================== Offline readiness ============================== */
async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) { setPill(els.offlinePill, els.offlineText, 'error', 'Unsupported'); return; }
  if (location.protocol === 'file:') { setPill(els.offlinePill, els.offlineText, 'warn', 'Needs http(s)'); els.offlinePill.title = 'Service workers do not run from file:// — serve the folder over http(s).'; return; }
  try {
    await navigator.serviceWorker.register('./service-worker.js');
    const reg = await navigator.serviceWorker.ready;
    await pollCacheStatus(reg);
  } catch (err) {
    console.error(err);
    setPill(els.offlinePill, els.offlineText, 'error', 'Not available');
    els.offlinePill.title = 'Service worker registration failed: ' + err.message;
  }
}

function askCacheStatus(worker) {
  return new Promise((resolve, reject) => {
    const ch = new MessageChannel();
    const timer = setTimeout(() => reject(new Error('Service worker did not reply')), 5000);
    ch.port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data); };
    worker.postMessage({ type: 'CACHE_STATUS' }, [ch.port2]);
  });
}

async function pollCacheStatus(reg, attempt = 0) {
  const worker = reg.active || navigator.serviceWorker.controller;
  if (!worker) { setTimeout(() => pollCacheStatus(reg, attempt + 1), 1000); return; }
  try {
    const s = await askCacheStatus(worker);
    if (s.cached === s.total) {
      setPill(els.offlinePill, els.offlineText, 'ok', `Ready · ${s.cached}/${s.total} cached`);
      els.offlinePill.title = `All ${s.total} app assets (including OpenCV.js + WebAssembly) are in Cache Storage “${s.cacheName}”. The app will open without a network connection.`;
    } else {
      setPill(els.offlinePill, els.offlineText, 'loading', `Caching ${s.cached}/${s.total}`);
      els.offlinePill.title = 'Missing: ' + s.missing.join(', ');
      if (attempt < 60) setTimeout(() => pollCacheStatus(reg, attempt + 1), 2000);
      else setPill(els.offlinePill, els.offlineText, 'warn', `Incomplete ${s.cached}/${s.total}`);
    }
  } catch (err) {
    setPill(els.offlinePill, els.offlineText, 'warn', 'Unknown');
    els.offlinePill.title = err.message;
  }
}

function updateNetwork() {
  if (navigator.onLine) setPill(els.netPill, els.netText, 'ok', 'Online');
  else setPill(els.netPill, els.netText, 'warn', 'Offline');
}

/* ============================== Tabs ============================== */
const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(id) {
  for (const t of tabs) {
    const on = t.id === id;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t.id));
  t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    selectTab(next.id); next.focus();
  });
});

/* ============================== Events ============================== */
els.fileInput.addEventListener('change', () => {
  const f = els.fileInput.files[0];
  if (f) { markDemo(null); handleBlob(f, { name: f.name }); }
  els.fileInput.value = '';
});
['dragenter', 'dragover'].forEach((ev) => els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((ev) => els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.remove('dragover'); }));
els.dropzone.addEventListener('drop', (e) => {
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) { markDemo(null); handleBlob(f, { name: f.name }); } else toast('Drop an image file (JPG, PNG or WebP).', 'error');
});
// Prevent the browser from navigating away if a file is dropped outside the zone.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

els.demoGrid.addEventListener('click', async (e) => {
  const btn = e.target.closest('.demo');
  if (!btn) return;
  try {
    const res = await fetch(btn.dataset.src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    markDemo(btn);
    applySettings(DEFAULT_SETTINGS);
    handleBlob(blob, { name: btn.dataset.name, isDemo: true, tray: btn.dataset.tray, expected: btn.dataset.expected });
  } catch (err) {
    toast('Could not load demo image: ' + err.message, 'error');
  }
});

let debounce;
function onSettingChange(e) {
  // Keep the Canny pair valid: high ≥ low.
  if (e && e.target === els.cannyLow && +els.cannyLow.value > +els.cannyHigh.value) els.cannyHigh.value = els.cannyLow.value;
  if (e && e.target === els.cannyHigh && +els.cannyHigh.value < +els.cannyLow.value) els.cannyLow.value = els.cannyHigh.value;
  syncOutputs();
  if (els.autoRun.checked && state.image && state.cvReady) {
    clearTimeout(debounce);
    debounce = setTimeout(runDetection, 160);
  }
}
[els.cannyLow, els.cannyHigh, els.minArea, els.blurKernel, els.closeKernel].forEach((el) => el.addEventListener('input', onSettingChange));
els.ignoreBorder.addEventListener('change', onSettingChange);
els.runBtn.addEventListener('click', runDetection);
els.resetSettingsBtn.addEventListener('click', () => { applySettings(DEFAULT_SETTINGS); onSettingChange(); toast('Detection settings reset to defaults.'); });

els.expected.addEventListener('input', () => { state.dirtySinceSave = true; updateSummary(); });
els.trayName.addEventListener('input', () => { state.dirtySinceSave = true; if (state.result) updateSaveButton(); });
els.verifyCheck.addEventListener('change', () => updateSaveButton());
els.saveBtn.addEventListener('click', saveInspection);
els.downloadBtn.addEventListener('click', async () => {
  const blob = await canvasToBlob(els.canvasAnnotated, 'image/png');
  downloadBlob(blob, `surgicount-${slug(els.trayName.value)}-${stamp()}-annotated.png`);
});
els.resetWorkspaceBtn.addEventListener('click', () => {
  state.image = null; state.imageBlob = null; state.result = null; state.reopened = null; state.sourceName = '';
  for (const c of [els.canvasOriginal, els.canvasEdges, els.canvasAnnotated]) { c.width = 0; c.height = 0; }
  [els.origWrap, els.edgesWrap, els.annotWrap].forEach((w) => w.classList.remove('has-image'));
  els.origMeta.textContent = ''; els.annotMeta.textContent = '';
  els.trayName.value = ''; els.expected.value = '';
  resetVerification(); markDemo(null); applySettings(DEFAULT_SETTINGS);
  els.timingBody.innerHTML = '<tr><td colspan="3" class="dim">Run detection to measure.</td></tr>';
  els.diagList.innerHTML = '<dt>Status</dt><dd>Waiting for first run.</dd>';
  renderSummaryEmpty();
  showAlert('idle', 'No image processed yet.', 'Choose a photo or a synthetic demo image to begin.');
  updateRunButton();
});

els.compareBtn.addEventListener('click', showComparison);
els.compareClose.addEventListener('click', () => { els.comparePanel.hidden = true; });
els.exportJsonBtn.addEventListener('click', () => exportJSON().catch((err) => toast('Export failed: ' + err.message, 'error')));
els.exportCsvBtn.addEventListener('click', exportCSV);
els.clearAllBtn.addEventListener('click', async () => {
  if (!state.records.length) return;
  if (!confirm(`Delete ALL ${state.records.length} saved inspections from this browser? Export first if you need a copy.`)) return;
  await db.clearInspections();
  state.selected.clear(); els.comparePanel.hidden = true;
  toast('All inspections deleted.');
  refreshHistory();
});

window.addEventListener('online', updateNetwork);
window.addEventListener('offline', updateNetwork);

function escapeHtml(s) { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ============================== Boot ============================== */
syncOutputs();
updateNetwork();
renderSummaryEmpty();
db.openDB().then(refreshHistory).catch((err) => { setPill(els.dbPill, els.dbText, 'error', 'Unavailable'); els.dbPill.title = err.message; });
loadOpenCV();
setupServiceWorker();

// Exposed for automated tests / curious developers (read-only helpers).
window.SurgiCount = { state, runDetection, refreshHistory };
