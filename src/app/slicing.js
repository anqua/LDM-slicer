// Slicing in the app: runs the pipeline for the loaded model, keeps the result, shows it, drops it when it goes stale.
import { S, save } from '../core/settings.js';
import { downloadFile } from '../core/download.js';
import { sliceModel } from '../pipeline.js';
import { readGcode } from '../viewer/gcode-moves.js';
import { setNpSection } from '../ui/form.js';

/**
 * @param c { model, toolpath, panel, playback }
 * @returns { run(nonStandard), invalidate(message), setExact(v), download(), result }
 */
export function createSlicing({ model, toolpath, panel, playback }) {
  let result = null;                                    // { tp, gcode } of the current slice

  /** Draw the current slice: from the exported G-code itself (exact) or from the slicer paths. */
  function showPaths() {
    toolpath.setMode(S.viewMode);
    if (S.gcodeExact) toolpath.setFromGcode(result.gcode.text, result.tp.layers.length, [0, 0, S.bedZ], S);
    else toolpath.set(result.tp, S);
  }

  /** Slice the loaded model. `nonStandard`: use the non-standard engine (S.npMode); otherwise the standard slicer. */
  function run(nonStandard = false) {
    nonStandard = nonStandard === true;                 // also called from the S key and click events
    S.sliceKind = nonStandard ? "np" : "standard"; save();   // the Slice menu marks the way last used
    const pos = model.positions();
    if (!pos) return;
    if (!model.fits() && !confirm('The model is outside the build volume. Slice anyway?')) return;
    panel.busy(true, nonStandard);
    setTimeout(() => {                                  // let the button repaint before the (synchronous) work
      try {
        const top = model.bounds().max.z;
        result = sliceModel(pos, S, { top, modelName: model.name(), nonStandard });
        result.settings = structuredClone(S);           // as sliced: view preferences may change before the export
        result.job = { model: model.name(), modelHeightMm: +top.toFixed(2), slice: nonStandard ? 'non-standard' : 'standard', slicedAt: new Date().toISOString() };
        playback.setPlaying(false);
        showPaths();
        setNpSection(nonStandard);
        model.setVisible(false);
        const { end } = readGcode(result.gcode.text, { home: [0, 0, S.bedZ] }).stats;   // read back from the file itself
        panel.show(result.tp, result.gcode.stats, S, toolpath.duration, end);
        playback.show(toolpath.duration);
      } catch (e) {
        console.error(e); setNpSection(false);
        alert('Slicing failed: ' + e.message);
      } finally {
        panel.busy(false);
      }
    }, 30);
  }

  /** Forget the slice (model or settings changed). */
  function invalidate(message) {
    setNpSection(false);
    if (!result && !toolpath.active) return;
    result = null;
    playback.reset();
    toolpath.clear();
    model.setVisible(true);
    panel.reset(message);
  }

  return {
    run, invalidate,
    get result() { return result; },
    /** Exact G-code view on or off: a view preference, the slice stays and the time on the clock is kept in proportion. */
    setExact(v) {
      S.gcodeExact = v; save();
      if (!result) return;
      const frac = toolpath.duration ? playback.sim.t / toolpath.duration : 1;
      playback.setPlaying(false);
      showPaths();
      panel.setTotal(toolpath.duration);
      playback.show(frac * toolpath.duration);
    },
    setViewMode(v) { S.viewMode = v; save(); toolpath.setMode(v); },
    /** Save the G-code as a file; with the JSON switch on, also a .json of the same name (settings and print summary). */
    download() {
      if (!result) return;
      const base = (result.job.model || 'model').replace(/\.stl$/i, '').replace(/[^\w-]+/g, '_');
      downloadFile(base + '.gcode', result.gcode.text, 'text/plain');
      if (S.exportJson) downloadFile(base + '.json', jobJson(result, base + '.gcode'), 'application/json');
    },
  };
}

/**
 * The JSON saved with a G-code: the settings it was sliced with (flat, so Import settings reads the file back)
 * plus `job`, what this print is.
 */
export function jobJson({ gcode: { stats }, tp, settings, job }, gcodeFile) {
  const round = (v, d = 1) => +v.toFixed(d);
  return JSON.stringify({
    ...settings,
    job: {
      gcodeFile, ...job,
      printTimeS: Math.round(stats.time),
      clayMl: round(stats.volume / 1000),
      clayG: Math.round(stats.volume / 1000 * settings.clayDensity),
      pathM: round(stats.extrudeLen / 1000, 2),
      travelM: round(stats.travelLen / 1000, 2),
      layers: stats.layers,
      warnings: tp.warnings,
    },
  }, null, 2);
}
