export const STYLES = `
.ftv-root {
  --ftv-bg: var(--dsw-alias-bg-base);
  --ftv-panel: var(--dsw-alias-bg-layer-1);
  --ftv-raised: var(--dsw-alias-bg-layer-2);
  --ftv-overlay: var(--dsw-alias-bg-overlay);
  --ftv-border: var(--dsw-alias-border-l1);
  --ftv-border-strong: var(--dsw-alias-border-l2);
  --ftv-text: var(--dsw-alias-label-primary);
  --ftv-muted: var(--dsw-alias-label-secondary);
  --ftv-brand: var(--dsw-alias-brand-primary);
  --ftv-success: var(--dsw-alias-state-success-primary);
  --ftv-warning: var(--dsw-alias-state-warn-primary);
  --ftv-danger: var(--dsw-alias-state-error-primary);
  --ftv-soft: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-base));
  --ftv-success-soft: color-mix(in srgb, var(--dsw-alias-state-success-primary) 11%, var(--dsw-alias-bg-base));
  --ftv-warning-soft: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 11%, var(--dsw-alias-bg-base));
  --ftv-danger-soft: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, var(--dsw-alias-bg-base));
  color: var(--ftv-text);
  background:
    radial-gradient(70% 55% at 0% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent), transparent 70%),
    var(--ftv-bg);
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  container-type: inline-size;
  overflow: hidden;
  font-size: 13px;
  line-height: 1.45;
}
.ftv-root *, .ftv-root *::before, .ftv-root *::after { box-sizing: border-box; }
.ftv-root button, .ftv-root input, .ftv-root select { font: inherit; color: inherit; }
.ftv-root button { cursor: pointer; }
.ftv-root button:disabled { cursor: default; opacity: .55; }
.ftv-root :focus-visible { outline: 2px solid var(--ftv-brand); outline-offset: 2px; }
.ftv-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 13px 18px;
  border-bottom: 1px solid var(--ftv-border);
  background: color-mix(in srgb, var(--ftv-panel) 86%, transparent);
}
.ftv-brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
.ftv-brand__mark { display: grid; place-items: center; width: 38px; height: 38px; border: 1px solid var(--ftv-border); border-radius: 12px; background: var(--ftv-panel); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ftv-bg) 55%, transparent); }
.ftv-brand h1 { margin: 1px 0 0; font-size: 17px; letter-spacing: -.02em; font-weight: 680; }
.ftv-eyebrow { margin: 0; color: var(--ftv-muted); font-size: 9px; letter-spacing: .16em; font-weight: 700; }
.ftv-header__meta { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; justify-content: flex-end; }
.ftv-mode-badge, .ftv-connection { display: inline-flex; align-items: center; gap: 6px; min-height: 26px; padding: 3px 9px; border: 1px solid var(--ftv-border); border-radius: 999px; color: var(--ftv-muted); background: var(--ftv-panel); font-size: 11px; white-space: nowrap; }
.ftv-mode-badge.is-live { color: var(--ftv-success); border-color: color-mix(in srgb, var(--ftv-success) 30%, var(--ftv-border)); background: var(--ftv-success-soft); }
.ftv-mode-badge.is-cache { color: var(--ftv-warning); border-color: color-mix(in srgb, var(--ftv-warning) 30%, var(--ftv-border)); background: var(--ftv-warning-soft); }
.ftv-connection i, .ftv-mini-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ftv-muted); }
.ftv-connection.is-live i { background: var(--ftv-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-success) 14%, transparent); }
.ftv-connection.is-offline { color: var(--ftv-danger); }
.ftv-connection.is-offline i { background: var(--ftv-danger); }
.ftv-icon-btn { display: inline-grid; place-items: center; width: 30px; height: 30px; border: 1px solid var(--ftv-border); border-radius: 9px; background: var(--ftv-panel); color: var(--ftv-muted); transition: border-color .16s, color .16s, background .16s; }
.ftv-icon-btn:hover { color: var(--ftv-text); border-color: var(--ftv-border-strong); background: var(--ftv-raised); }
.ftv-body { min-height: 0; display: grid; grid-template-columns: 278px minmax(0, 1fr) 318px; position: relative; }
.ftv-nav { min-width: 0; min-height: 0; display: grid; grid-template-rows: auto auto auto auto minmax(0, 1fr); gap: 11px; padding: 15px 12px 12px; border-right: 1px solid var(--ftv-border); background: color-mix(in srgb, var(--ftv-panel) 52%, var(--ftv-bg)); }
.ftv-nav__head { display: flex; align-items: flex-start; justify-content: space-between; padding: 0 4px; }
.ftv-nav h2, .ftv-inspector h2 { margin: 2px 0 0; font-size: 14px; font-weight: 650; }
.ftv-search { display: flex; align-items: center; gap: 7px; min-height: 34px; padding: 0 10px; border: 1px solid var(--ftv-border); border-radius: 9px; background: var(--ftv-bg); color: var(--ftv-muted); }
.ftv-search:focus-within { border-color: var(--ftv-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ftv-brand) 18%, transparent); }
.ftv-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ftv-text); }
.ftv-search input::placeholder { color: var(--ftv-muted); }
.ftv-search--compact { min-height: 30px; padding: 0 8px; flex: 1 1 130px; }
.ftv-segmented { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border: 1px solid var(--ftv-border); border-radius: 9px; background: var(--ftv-raised); }
.ftv-segmented button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; border: 0; border-radius: 6px; background: transparent; color: var(--ftv-muted); padding: 5px 9px; font-size: 11px; white-space: nowrap; }
.ftv-segmented button:hover { color: var(--ftv-text); }
.ftv-segmented button.is-active { background: var(--ftv-panel); color: var(--ftv-brand); box-shadow: 0 1px 4px color-mix(in srgb, var(--ftv-text) 10%, transparent); }
.ftv-segmented--nav { display: grid; grid-template-columns: repeat(3, 1fr); }
.ftv-session-list { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 5px; padding: 1px 2px 12px 0; scrollbar-width: thin; }
.ftv-session { position: relative; display: flex; align-items: stretch; gap: 9px; width: 100%; min-height: 55px; padding: 9px 9px 9px 11px; border: 1px solid transparent; border-radius: 9px; background: transparent; text-align: left; transition: background .15s, border-color .15s; }
.ftv-session:hover { background: var(--ftv-raised); }
.ftv-session.is-selected { border-color: color-mix(in srgb, var(--ftv-brand) 34%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-session.is-child { margin-left: 13px; width: calc(100% - 13px); }
.ftv-session__rail { width: 3px; border-radius: 99px; background: color-mix(in srgb, var(--ftv-muted) 30%, transparent); }
.ftv-session__rail.is-live { background: var(--ftv-success); }
.ftv-session__body { min-width: 0; display: grid; gap: 3px; }
.ftv-session__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }
.ftv-session__meta { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; color: var(--ftv-muted); font-size: 10px; }
.ftv-mini-dot.is-live { background: var(--ftv-success); }
.ftv-inline-warning, .ftv-inline-error { display: flex; align-items: flex-start; gap: 6px; margin: 0 3px; padding: 8px 9px; border-radius: 8px; font-size: 10px; line-height: 1.4; }
.ftv-inline-warning { color: var(--ftv-warning); background: var(--ftv-warning-soft); border: 1px solid color-mix(in srgb, var(--ftv-warning) 22%, transparent); }
.ftv-inline-error { color: var(--ftv-danger); background: var(--ftv-danger-soft); border: 1px solid color-mix(in srgb, var(--ftv-danger) 22%, transparent); }
.ftv-main { min-width: 0; min-height: 0; display: grid; grid-template-rows: auto auto auto minmax(0, 1fr) auto; padding: 15px 17px 13px; gap: 10px; }
.ftv-session-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.ftv-session-head__title { min-width: 0; }
.ftv-session-head h2 { margin: 2px 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 18px; font-weight: 660; letter-spacing: -.02em; }
.ftv-session-head__meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--ftv-muted); font-size: 10px; }
.ftv-session-head__actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; justify-content: flex-end; }
.ftv-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; padding: 5px 10px; border: 1px solid var(--ftv-border); border-radius: 8px; background: var(--ftv-panel); color: var(--ftv-text); font-size: 11px; }
.ftv-btn:hover { border-color: var(--ftv-border-strong); background: var(--ftv-raised); }
.ftv-btn--primary { color: var(--ftv-brand); border-color: color-mix(in srgb, var(--ftv-brand) 30%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-chip { display: inline-flex; align-items: center; min-height: 23px; padding: 2px 7px; border: 1px solid var(--ftv-border); border-radius: 6px; color: var(--ftv-muted); background: var(--ftv-panel); font-size: 10px; white-space: nowrap; }
.ftv-chip--warn { color: var(--ftv-warning); border-color: color-mix(in srgb, var(--ftv-warning) 25%, var(--ftv-border)); }
.ftv-banner { display: flex; align-items: flex-start; gap: 8px; padding: 9px 11px; border: 1px solid var(--ftv-border); border-radius: 9px; font-size: 11px; }
.ftv-banner strong { display: block; font-size: 11px; }
.ftv-banner span { color: var(--ftv-muted); }
.ftv-banner--warn { color: var(--ftv-warning); background: var(--ftv-warning-soft); border-color: color-mix(in srgb, var(--ftv-warning) 24%, transparent); }
.ftv-banner--error { color: var(--ftv-danger); background: var(--ftv-danger-soft); border-color: color-mix(in srgb, var(--ftv-danger) 24%, transparent); }
.ftv-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ftv-toolbar__filters { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; justify-content: flex-end; flex: 1; }
.ftv-select { display: inline-flex; align-items: center; min-height: 30px; padding: 0 7px; border: 1px solid var(--ftv-border); border-radius: 8px; background: var(--ftv-panel); color: var(--ftv-muted); }
.ftv-select select { min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ftv-text); font-size: 11px; }
.ftv-select--speed { min-height: 28px; }
.ftv-view-wrap { min-height: 0; overflow: hidden; border: 1px solid var(--ftv-border); border-radius: 12px; background: color-mix(in srgb, var(--ftv-panel) 78%, var(--ftv-bg)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ftv-bg) 42%, transparent); }
.ftv-flow { width: 100%; height: 100%; min-height: 260px; }
.ftv-flow .react-flow__pane { cursor: grab; }
.ftv-flow .react-flow__controls { box-shadow: 0 4px 14px color-mix(in srgb, var(--ftv-text) 10%, transparent); border-radius: 8px; overflow: hidden; }
.ftv-flow .react-flow__controls-button { border-bottom-color: var(--ftv-border); }
.ftv-flow-node { width: 224px; min-height: 76px; padding: 9px 11px; border: 1px solid var(--ftv-border); border-left: 3px solid var(--ftv-brand); border-radius: 9px; background: var(--ftv-panel); color: var(--ftv-text); box-shadow: 0 3px 12px color-mix(in srgb, var(--ftv-text) 6%, transparent); }
.ftv-flow-node.is-selected { border-color: var(--ftv-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ftv-brand) 20%, transparent), 0 5px 16px color-mix(in srgb, var(--ftv-text) 9%, transparent); }
.ftv-flow-node--assistant, .ftv-flow-node--attempt { border-left-color: #8b5cf6; }
.ftv-flow-node--tool { border-left-color: var(--ftv-warning); }
.ftv-flow-node--subagent { border-left-color: #14b8a6; }
.ftv-flow-node--user { border-left-color: var(--ftv-success); }
.ftv-flow-node--error { border-left-color: var(--ftv-danger); }
.ftv-flow-node--running { background: color-mix(in srgb, var(--ftv-brand) 5%, var(--ftv-panel)); }
.ftv-flow-node--runtime-only { border-style: dashed; }
.ftv-flow-node__top { display: flex; align-items: center; gap: 6px; color: var(--ftv-muted); font-size: 9px; letter-spacing: .08em; text-transform: uppercase; }
.ftv-flow-node__icon { display: inline-grid; place-items: center; color: var(--ftv-brand); }
.ftv-flow-node__kind { flex: 1; }
.ftv-flow-node__label { margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 650; }
.ftv-flow-node__meta { margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ftv-muted); font-size: 10px; }
.ftv-handle { width: 6px !important; height: 6px !important; border: 1px solid var(--ftv-panel) !important; background: var(--ftv-muted) !important; }
.ftv-status-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ftv-muted); }
.ftv-status-dot--running { background: var(--ftv-brand); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-brand) 16%, transparent); }
.ftv-status-dot--completed { background: var(--ftv-success); }
.ftv-status-dot--error { background: var(--ftv-danger); }
.ftv-status-dot--aborted, .ftv-status-dot--pending { background: var(--ftv-warning); }
.ftv-empty { height: 100%; min-height: 200px; display: grid; place-content: center; justify-items: center; gap: 8px; padding: 24px; color: var(--ftv-muted); text-align: center; }
.ftv-empty h2 { margin: 0; color: var(--ftv-text); font-size: 16px; }
.ftv-empty p { margin: 0; max-width: 380px; font-size: 12px; }
.ftv-empty span { max-width: 300px; font-size: 11px; line-height: 1.5; }
.ftv-empty--nav { min-height: 140px; }
.ftv-empty--main { min-height: 100%; }
.ftv-empty--inspector { min-height: 240px; }
.ftv-tree-list { list-style: none; margin: 0; padding: 0; }
.ftv-tree-list--root { height: 100%; overflow: auto; padding: 8px 5px 18px; }
.ftv-tree-item { min-width: 0; }
.ftv-tree-row { display: flex; align-items: center; min-height: 30px; border-radius: 7px; }
.ftv-tree-row:hover { background: var(--ftv-raised); }
.ftv-tree-row.is-selected { background: var(--ftv-soft); }
.ftv-tree-toggle { display: inline-grid; place-items: center; width: 20px; height: 24px; padding: 0; border: 0; background: transparent; color: var(--ftv-muted); flex: 0 0 auto; }
.ftv-tree-bullet { width: 3px; height: 3px; border-radius: 50%; background: color-mix(in srgb, var(--ftv-muted) 55%, transparent); }
.ftv-tree-main { min-width: 0; flex: 1; display: flex; align-items: center; gap: 6px; padding: 4px 7px 4px 2px; border: 0; background: transparent; text-align: left; }
.ftv-tree-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.ftv-kind-mark { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 6px; background: var(--ftv-raised); color: var(--ftv-brand); flex: 0 0 auto; }
.ftv-kind-mark--tool { color: var(--ftv-warning); }
.ftv-kind-mark--subagent { color: #14b8a6; }
.ftv-kind-mark--user { color: var(--ftv-success); }
.ftv-status-pill { display: inline-flex; align-items: center; min-height: 20px; padding: 1px 6px; border-radius: 999px; background: var(--ftv-raised); color: var(--ftv-muted); font-size: 9px; white-space: nowrap; }
.ftv-status-pill--running { color: var(--ftv-brand); background: var(--ftv-soft); }
.ftv-status-pill--completed { color: var(--ftv-success); background: var(--ftv-success-soft); }
.ftv-status-pill--error { color: var(--ftv-danger); background: var(--ftv-danger-soft); }
.ftv-status-pill--aborted, .ftv-status-pill--pending, .ftv-status-pill--waiting { color: var(--ftv-warning); background: var(--ftv-warning-soft); }
.ftv-timeline { height: 100%; overflow: auto; padding: 10px 12px 18px; }
.ftv-timeline__turn { display: flex; align-items: center; gap: 8px; margin: 10px 0 4px; color: var(--ftv-muted); font-size: 10px; font-weight: 650; letter-spacing: .04em; }
.ftv-timeline__turn i { height: 1px; flex: 1; background: var(--ftv-border); }
.ftv-timeline-row { display: grid; grid-template-columns: minmax(150px, 250px) minmax(160px, 1fr) 70px; align-items: center; gap: 10px; width: 100%; min-height: 34px; padding: 3px 5px; border: 1px solid transparent; border-radius: 7px; background: transparent; text-align: left; }
.ftv-timeline-row:hover { background: var(--ftv-raised); }
.ftv-timeline-row.is-selected { border-color: color-mix(in srgb, var(--ftv-brand) 30%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-timeline-row__label { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ftv-timeline-row__label > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.ftv-timeline-row__track { position: relative; height: 18px; border-left: 1px solid var(--ftv-border); border-right: 1px solid var(--ftv-border); background: color-mix(in srgb, var(--ftv-raised) 45%, transparent); }
.ftv-timeline-bar { position: absolute; top: 5px; height: 8px; border-radius: 99px; background: var(--ftv-muted); opacity: .82; }
.ftv-timeline-bar--running { background: var(--ftv-brand); }
.ftv-timeline-bar--completed { background: var(--ftv-success); }
.ftv-timeline-bar--error { background: var(--ftv-danger); }
.ftv-timeline-bar--aborted, .ftv-timeline-bar--pending, .ftv-timeline-bar--waiting { background: var(--ftv-warning); }
.ftv-cursor-line { position: absolute; top: -3px; bottom: -3px; width: 1px; background: var(--ftv-brand); opacity: .55; }
.ftv-timeline-row__time { color: var(--ftv-muted); font-size: 10px; text-align: right; white-space: nowrap; }
.ftv-playback { display: flex; align-items: center; gap: 11px; padding: 8px 10px; border: 1px solid var(--ftv-border); border-radius: 10px; background: var(--ftv-panel); }
.ftv-playback__controls { display: flex; align-items: center; gap: 4px; }
.ftv-play-btn { display: inline-grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: var(--ftv-brand); color: var(--dsw-alias-bg-base); }
.ftv-play-btn:hover { filter: brightness(1.05); }
.ftv-playback__scrub { flex: 1; min-width: 100px; }
.ftv-playback__scrub input { width: 100%; accent-color: var(--ftv-brand); }
.ftv-playback__labels { display: flex; justify-content: space-between; color: var(--ftv-muted); font-size: 9px; }
.ftv-inspector { min-width: 0; min-height: 0; display: grid; grid-template-rows: auto minmax(0, 1fr); border-left: 1px solid var(--ftv-border); background: color-mix(in srgb, var(--ftv-panel) 68%, var(--ftv-bg)); }
.ftv-inspector__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 15px 14px 10px; border-bottom: 1px solid var(--ftv-border); }
.ftv-inspector__head h2 { max-width: 240px; overflow-wrap: anywhere; }
.ftv-inspector__scroll { min-height: 0; overflow: auto; padding: 13px 14px 24px; }
.ftv-badge-row { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 12px; }
.ftv-facts { display: grid; gap: 7px; margin: 0 0 14px; }
.ftv-facts > div { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 8px; }
.ftv-facts dt { color: var(--ftv-muted); font-size: 10px; }
.ftv-facts dd { margin: 0; overflow-wrap: anywhere; font-size: 10px; }
.ftv-detail-block { margin: 0 0 12px; padding: 10px; border: 1px solid var(--ftv-border); border-radius: 9px; background: var(--ftv-bg); }
.ftv-detail-block h3, .ftv-detail-block summary { margin: 0 0 7px; color: var(--ftv-muted); font-size: 10px; font-weight: 650; letter-spacing: .03em; }
.ftv-detail-block summary { cursor: pointer; margin: 0; }
.ftv-detail-block pre { margin: 0; max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ftv-text); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; line-height: 1.55; }
.ftv-detail-block--error { color: var(--ftv-danger); border-color: color-mix(in srgb, var(--ftv-danger) 25%, var(--ftv-border)); background: var(--ftv-danger-soft); }
.ftv-detail-block--error p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.ftv-skeleton-list { display: grid; gap: 8px; padding: 4px; }
.ftv-skeleton-list span { height: 48px; border-radius: 9px; background: linear-gradient(90deg, var(--ftv-raised), color-mix(in srgb, var(--ftv-raised) 55%, var(--ftv-panel)), var(--ftv-raised)); background-size: 200% 100%; animation: ftv-shimmer 1.4s infinite linear; }
.ftv-spin { animation: ftv-spin 1s linear infinite; }
.ftv-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@keyframes ftv-spin { to { transform: rotate(360deg); } }
@keyframes ftv-shimmer { to { background-position: -200% 0; } }
@container (max-width: 1180px) {
  .ftv-body { grid-template-columns: 236px minmax(0, 1fr); }
  .ftv-inspector { position: absolute; top: 0; right: 0; bottom: 0; z-index: 6; width: min(320px, 88%); box-shadow: -12px 0 30px color-mix(in srgb, var(--ftv-text) 12%, transparent); }
}
@container (max-width: 760px) {
  .ftv-header { align-items: flex-start; padding: 11px 12px; }
  .ftv-header__meta { gap: 5px; }
  .ftv-connection { display: none; }
  .ftv-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .ftv-nav { max-height: 190px; border-right: 0; border-bottom: 1px solid var(--ftv-border); grid-template-rows: auto auto auto minmax(0, 1fr); }
  .ftv-nav .ftv-session-list { max-height: 86px; }
  .ftv-main { padding: 11px; }
  .ftv-session-head { flex-direction: column; }
  .ftv-session-head__actions { justify-content: flex-start; }
  .ftv-toolbar__filters { justify-content: flex-start; }
  .ftv-timeline-row { grid-template-columns: minmax(100px, 1fr) minmax(100px, 1.4fr) 56px; }
  .ftv-playback { flex-wrap: wrap; }
  .ftv-playback__scrub { order: 3; flex-basis: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .ftv-root *, .ftv-root *::before, .ftv-root *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
}
@media (forced-colors: active) {
  .ftv-root button, .ftv-root .ftv-chip, .ftv-root .ftv-select, .ftv-root .ftv-search, .ftv-root .ftv-view-wrap, .ftv-root .ftv-flow-node { border: 1px solid ButtonText; }
}
`
