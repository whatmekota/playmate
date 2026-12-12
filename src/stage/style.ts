/** Her page's CSS: the app's own variables only, so it follows the theme. */
export const PAGE_CSS = `
.pmv { position: relative; width: 100%; height: 100%; min-height: 360px; overflow: hidden; color: var(--text); font-size: 12.5px; background: radial-gradient(ellipse at 50% 35%, var(--bg-800), var(--bg-950, var(--bg-900)) 75%); }
.pmv * { box-sizing: border-box; }
.pmv-view { position: absolute; inset: 0; }
.pmv-bar { position: absolute; top: 10px; left: 10px; right: 10px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; pointer-events: none; }
.pmv-bar > * { pointer-events: auto; }
.pmv-grow { flex: 1; min-width: 0; }
.pmv-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pmv-sel, .pmv-btn { height: 28px; border-radius: var(--radius-sm, 6px); border: 1px solid var(--border-strong); background: color-mix(in srgb, var(--bg-800) 88%, transparent); color: var(--text); font: inherit; backdrop-filter: blur(6px); }
.pmv-sel { padding: 0 8px; max-width: 220px; cursor: pointer; }
.pmv-doing { max-width: 260px; }
.pmv-btn { padding: 0 12px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: background var(--dur-fast, 120ms), border-color var(--dur-fast, 120ms); }
.pmv-btn:hover:not(:disabled) { background: var(--bg-700); }
.pmv-btn:disabled { opacity: .55; cursor: default; }
.pmv-sel:focus-visible, .pmv-btn:focus-visible, .pmv-link:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--accent-soft); border-color: var(--accent); }
.pmv-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); }
.pmv-primary:hover:not(:disabled) { background: var(--accent-strong); }
.pmv-chip[aria-pressed=true] { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-light, var(--text)); }
.pmv-ties { font-size: 11.5px; color: var(--text-muted); padding: 0 4px; text-shadow: 0 1px 2px var(--bg-950, #000); }
.pmv-ties[data-kind=stroke] { color: var(--ok, var(--text)); }
.pmv-link { background: none; border: 0; padding: 0 2px; color: var(--text-muted); font: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.pmv-link:hover { color: var(--text); }
.pmv-danger { color: var(--danger); }
.pmv-foot { position: absolute; left: 12px; right: 12px; bottom: 10px; display: flex; flex-direction: column; gap: 3px; pointer-events: none; font-size: 11.5px; text-shadow: 0 1px 2px var(--bg-950, #000); }
.pmv-foot a { pointer-events: auto; color: inherit; }
.pmv-status { color: var(--text-muted); min-height: 1em; }
.pmv-status[data-tone=error] { color: var(--danger); }
.pmv-notice { color: var(--warn, var(--text-muted)); }
.pmv-notice:empty, .pmv-credit:empty { display: none; }
.pmv-credit { color: var(--text-faint, var(--text-muted)); }
.pmv-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; }
.pmv-empty[hidden] { display: none; }
.pmv-empty-card { max-width: 420px; display: flex; flex-direction: column; gap: 10px; padding: 18px 20px; border-radius: var(--radius-md, 10px); background: var(--bg-850, var(--bg-800)); border: 1px solid var(--border); }
.pmv-empty-card p { margin: 0; color: var(--text-muted); line-height: 1.45; }
.pmv-empty-title { font-size: 14px; font-weight: 600; }
/* The floating view (mini.ts): just her, filling a small window. */
.pmv.pmv-mini { min-height: 0; }
.pmv-mini-status { position: absolute; left: 8px; bottom: 6px; right: 8px; font-size: 11.5px; color: var(--text-muted); pointer-events: none; }
.pmv-mini-status:empty { display: none; }
.pmv-mini-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 14px; text-align: center; }
.pmv-mini-empty[hidden] { display: none; }
.pmv-mini-empty p { margin: 0; color: var(--text-muted); line-height: 1.4; }
.pmv-mini-empty .pmv-btn { padding: 0 12px; cursor: pointer; }
.pmv-drawer { position: absolute; top: 46px; right: 10px; bottom: 10px; width: min(360px, calc(100% - 20px)); display: flex; flex-direction: column; gap: 14px; padding: 12px 14px; overflow: auto; border-radius: var(--radius-md, 10px); background: var(--bg-850, var(--bg-800)); border: 1px solid var(--border); box-shadow: 0 8px 30px rgba(0,0,0,.35); }
.pmv-drawer[hidden] { display: none; }
.pmv-drawer section { display: flex; flex-direction: column; gap: 8px; }
.pmv-drawer a { color: var(--accent-light, var(--accent)); }
.pmv-h { font-weight: 600; color: var(--text); }
.pmv-h2 { font-size: 11.5px; color: var(--text-muted); margin-top: 4px; }
.pmv-hint { margin: 0; color: var(--text-muted); font-size: 11.5px; line-height: 1.45; }
.pmv-list { display: flex; flex-direction: column; gap: 2px; }
.pmv-list:empty { display: none; }
.pmv-item { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 0 2px; border-bottom: 1px solid var(--border); }
.pmv-item .pmv-grow { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pmv-dim { color: var(--text-faint, var(--text-muted)); font-size: 11px; font-variant-numeric: tabular-nums; }
.pmv-check { display: flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: 11.5px; cursor: pointer; }
.pmv-check input { accent-color: var(--accent); margin: 0; }
.pmv [hidden] { display: none !important; }
`
