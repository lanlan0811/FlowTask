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
  --ftv-brand-text: color-mix(in srgb, var(--ftv-brand) 78%, var(--ftv-text));
  --ftv-success-text: color-mix(in srgb, var(--ftv-success) 55%, var(--ftv-text));
  --ftv-warning-text: color-mix(in srgb, var(--ftv-warning) 55%, var(--ftv-text));
  --ftv-danger-text: color-mix(in srgb, var(--ftv-danger) 60%, var(--ftv-text));
  --ftv-soft: color-mix(in srgb, var(--ftv-brand) 9%, var(--ftv-bg));
  --ftv-soft-strong: color-mix(in srgb, var(--ftv-brand) 15%, var(--ftv-bg));
  --ftv-success-soft: color-mix(in srgb, var(--ftv-success) 11%, var(--ftv-bg));
  --ftv-warning-soft: color-mix(in srgb, var(--ftv-warning) 12%, var(--ftv-bg));
  --ftv-danger-soft: color-mix(in srgb, var(--ftv-danger) 11%, var(--ftv-bg));
  --ftv-rim: color-mix(in srgb, var(--ftv-bg) 80%, transparent);
  --ftv-shadow-color: color-mix(in srgb, var(--ftv-text) 14%, transparent);
  --ftv-shadow-color-soft: color-mix(in srgb, var(--ftv-text) 7%, transparent);
  --ftv-shadow-sm: 0 1px 2px var(--ftv-shadow-color-soft);
  --ftv-shadow-md: 0 1px 2px var(--ftv-shadow-color-soft), 0 10px 28px var(--ftv-shadow-color-soft);
  --ftv-shadow-lg: 0 24px 64px var(--ftv-shadow-color);
  --ftv-radius-sm: 9px;
  --ftv-radius-md: 13px;
  --ftv-radius-lg: 18px;
  --ftv-motion-fast: 140ms;
  --ftv-motion: 220ms;
  --ftv-ease: cubic-bezier(.2, .7, .3, 1);
  color: var(--ftv-text);
  background:
    radial-gradient(72% 58% at 0% 0%, color-mix(in srgb, var(--ftv-brand) 11%, transparent), transparent 64%),
    radial-gradient(62% 50% at 100% 100%, color-mix(in srgb, var(--ftv-success) 6%, transparent), transparent 68%),
    var(--ftv-bg);
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  container-type: inline-size;
  container-name: ftv;
  overflow: hidden;
  isolation: isolate;
  font-size: 13px;
  line-height: 1.45;
}
.ftv-root *, .ftv-root *::before, .ftv-root *::after { box-sizing: border-box; }
.ftv-root button, .ftv-root input, .ftv-root select { font: inherit; color: inherit; }
.ftv-root button { cursor: pointer; }
.ftv-root button:disabled { cursor: default; opacity: .55; }
.ftv-root :focus-visible { outline: 2px solid var(--ftv-brand); outline-offset: 2px; }
.ftv-root ::selection { background: color-mix(in srgb, var(--ftv-brand) 24%, transparent); }
.ftv-header {
  position: relative;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 12px 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--ftv-border) 86%, transparent);
  background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 92%, transparent), color-mix(in srgb, var(--ftv-panel) 72%, transparent));
  box-shadow: 0 1px 0 var(--ftv-rim), 0 8px 24px var(--ftv-shadow-color-soft);
}
.ftv-header::after {
  position: absolute;
  right: 18px;
  bottom: -1px;
  left: 18px;
  height: 1px;
  background: linear-gradient(90deg, var(--ftv-brand), color-mix(in srgb, var(--ftv-brand) 18%, transparent) 32%, transparent 68%);
  opacity: .5;
  pointer-events: none;
  content: '';
}
.ftv-brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
.ftv-brand__mark {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  border: 1px solid color-mix(in srgb, var(--ftv-brand) 28%, var(--ftv-border));
  border-radius: 14px;
  background:
    radial-gradient(80% 80% at 15% 0%, color-mix(in srgb, var(--ftv-brand) 24%, transparent), transparent 70%),
    linear-gradient(145deg, color-mix(in srgb, var(--ftv-brand) 12%, var(--ftv-panel)), var(--ftv-panel) 68%);
  box-shadow: 0 8px 20px color-mix(in srgb, var(--ftv-brand) 14%, transparent), inset 0 1px 0 var(--ftv-rim);
}
.ftv-brand__copy { min-width: 0; display: grid; gap: 1px; }
.ftv-brand__title { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ftv-brand h1 { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 18px; font-weight: 700; letter-spacing: -.025em; line-height: 1.25; }
.ftv-brand__tag {
  display: inline-flex;
  align-items: center;
  min-height: 19px;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--ftv-brand) 24%, var(--ftv-border));
  border-radius: 999px;
  background: var(--ftv-soft);
  color: var(--ftv-brand-text);
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: .07em;
  text-transform: uppercase;
  white-space: nowrap;
}
.ftv-brand__sub { margin: 0; color: var(--ftv-muted); font-size: 10px; letter-spacing: .02em; }
.ftv-eyebrow { margin: 0; color: var(--ftv-muted); font-size: 9px; font-weight: 700; letter-spacing: .16em; line-height: 1.3; text-transform: uppercase; }
.ftv-header__meta { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; justify-content: flex-end; }
.ftv-readonly, .ftv-mode-badge, .ftv-connection {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--ftv-border);
  border-radius: 999px;
  background: color-mix(in srgb, var(--ftv-panel) 88%, transparent);
  box-shadow: inset 0 1px 0 var(--ftv-rim);
  color: var(--ftv-muted);
  font-size: 10.5px;
  font-weight: 540;
  white-space: nowrap;
}
.ftv-readonly { color: var(--ftv-brand-text); border-color: color-mix(in srgb, var(--ftv-brand) 22%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-mode-badge.is-live { color: var(--ftv-success-text); border-color: color-mix(in srgb, var(--ftv-success) 30%, var(--ftv-border)); background: var(--ftv-success-soft); }
.ftv-mode-badge.is-cache { color: var(--ftv-warning-text); border-color: color-mix(in srgb, var(--ftv-warning) 30%, var(--ftv-border)); background: var(--ftv-warning-soft); }
.ftv-connection i, .ftv-mini-dot, .ftv-signal-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ftv-muted); }
.ftv-connection.is-live { color: var(--ftv-success-text); border-color: color-mix(in srgb, var(--ftv-success) 24%, var(--ftv-border)); background: var(--ftv-success-soft); }
.ftv-connection.is-live i { background: var(--ftv-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-success) 16%, transparent); }
.ftv-connection.is-offline { color: var(--ftv-danger-text); border-color: color-mix(in srgb, var(--ftv-danger) 26%, var(--ftv-border)); background: var(--ftv-danger-soft); }
.ftv-connection.is-offline i { background: var(--ftv-danger); }
.ftv-icon-btn {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--ftv-border);
  border-radius: 10px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 92%, transparent), color-mix(in srgb, var(--ftv-panel) 74%, var(--ftv-bg)));
  box-shadow: var(--ftv-shadow-sm), inset 0 1px 0 var(--ftv-rim);
  color: var(--ftv-muted);
  transition: border-color var(--ftv-motion-fast) var(--ftv-ease), color var(--ftv-motion-fast) var(--ftv-ease), background var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease), transform var(--ftv-motion-fast) var(--ftv-ease);
}
.ftv-icon-btn:hover { color: var(--ftv-text); border-color: var(--ftv-border-strong); background: var(--ftv-raised); box-shadow: var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim); transform: translateY(-1px); }
.ftv-icon-btn.is-active { color: var(--ftv-brand-text); border-color: color-mix(in srgb, var(--ftv-brand) 32%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-icon-btn--labeled { display: inline-flex; align-items: center; justify-content: center; gap: 6px; width: auto; padding: 0 10px; font-size: 10.5px; font-weight: 560; }
.ftv-body { position: relative; min-height: 0; display: grid; grid-template-columns: 268px minmax(0, 1fr); overflow: hidden; }
.ftv-body.has-inspector { grid-template-columns: 268px minmax(0, 1fr) 336px; }
.ftv-nav {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 12px 12px;
  border-right: 1px solid var(--ftv-border);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 68%, var(--ftv-bg)), color-mix(in srgb, var(--ftv-panel) 40%, var(--ftv-bg)));
  overflow: hidden;
}
.ftv-nav::after {
  position: absolute;
  top: 0;
  right: -1px;
  bottom: 0;
  width: 1px;
  background: linear-gradient(180deg, transparent, var(--ftv-border) 18%, var(--ftv-border) 82%, transparent);
  pointer-events: none;
  content: '';
}
.ftv-nav__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 0 4px; flex: none; }
.ftv-nav__title-row { display: flex; align-items: center; gap: 7px; margin-top: 2px; }
.ftv-nav h2, .ftv-inspector h2 { margin: 0; font-size: 14px; font-weight: 660; letter-spacing: -.01em; }
.ftv-count-badge { display: inline-grid; place-items: center; min-width: 22px; height: 20px; padding: 0 6px; border: 1px solid var(--ftv-border); border-radius: 999px; background: color-mix(in srgb, var(--ftv-panel) 82%, transparent); color: var(--ftv-muted); font-size: 9.5px; font-variant-numeric: tabular-nums; }
.ftv-nav__signal { display: flex; align-items: center; gap: 6px; min-height: 30px; padding: 5px 9px; border: 1px solid color-mix(in srgb, var(--ftv-border) 80%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--ftv-panel) 54%, transparent); color: var(--ftv-muted); font-size: 10px; flex: none; }
.ftv-signal-dot.is-live { background: var(--ftv-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-success) 14%, transparent); }
.ftv-nav__signal-meta { margin-left: auto; padding-left: 8px; border-left: 1px solid var(--ftv-border); color: var(--ftv-muted); white-space: nowrap; }
.ftv-search { display: flex; align-items: center; gap: 7px; min-height: 36px; padding: 0 10px; border: 1px solid var(--ftv-border); border-radius: 11px; background: color-mix(in srgb, var(--ftv-bg) 72%, var(--ftv-panel)); box-shadow: inset 0 1px 2px var(--ftv-shadow-color-soft); color: var(--ftv-muted); transition: border-color var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease), background var(--ftv-motion-fast) var(--ftv-ease); flex: none; }
.ftv-search:focus-within { border-color: var(--ftv-brand); background: var(--ftv-panel); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-brand) 16%, transparent); }
.ftv-search > svg { flex: 0 0 auto; }
.ftv-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ftv-text); font-size: 11px; }
.ftv-search input::placeholder { color: var(--ftv-muted); }
.ftv-search--compact { min-height: 32px; padding: 0 9px; flex: 1 1 140px; border-radius: 10px; }
.ftv-segmented { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border: 1px solid var(--ftv-border); border-radius: 12px; background: color-mix(in srgb, var(--ftv-raised) 68%, var(--ftv-bg)); box-shadow: inset 0 1px 2px var(--ftv-shadow-color-soft); }
.ftv-segmented button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 28px; padding: 5px 9px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ftv-muted); font-size: 10.5px; font-weight: 540; white-space: nowrap; transition: color var(--ftv-motion-fast) var(--ftv-ease), background var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease), border-color var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-segmented button:hover { color: var(--ftv-text); }
.ftv-segmented button.is-active { border-color: color-mix(in srgb, var(--ftv-brand) 20%, var(--ftv-border)); background: linear-gradient(180deg, var(--ftv-panel), color-mix(in srgb, var(--ftv-brand) 6%, var(--ftv-panel))); color: var(--ftv-brand-text); box-shadow: 0 1px 3px var(--ftv-shadow-color-soft), inset 0 1px 0 var(--ftv-rim); }
.ftv-segmented--nav { display: grid; grid-template-columns: repeat(3, 1fr); flex: none; }
.ftv-segmented--nav button { padding: 5px 4px; gap: 4px; }
.ftv-seg-count { display: inline-grid; place-items: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px; background: color-mix(in srgb, var(--ftv-text) 6%, transparent); color: var(--ftv-muted); font-size: 8.5px; font-variant-numeric: tabular-nums; }
.ftv-segmented--nav button.is-active .ftv-seg-count { background: var(--ftv-soft-strong); color: var(--ftv-brand-text); }
.ftv-segmented--views { padding: 4px; border-radius: 14px; background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 88%, transparent), color-mix(in srgb, var(--ftv-raised) 74%, var(--ftv-bg))); box-shadow: var(--ftv-shadow-sm), inset 0 1px 2px var(--ftv-shadow-color-soft); }
.ftv-segmented--views button { min-height: 30px; padding: 6px 12px; border-radius: 9px; font-size: 11px; font-weight: 580; }
.ftv-session-list { min-height: 0; flex: 1; overflow: auto; display: flex; flex-direction: column; gap: 7px; padding: 2px 3px 14px 0; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ftv-muted) 30%, transparent) transparent; }
.ftv-session {
  position: relative;
  display: flex;
  align-items: stretch;
  gap: 9px;
  flex: none;
  width: 100%;
  min-height: 74px;
  padding: 10px 10px 10px 9px;
  border: 1px solid color-mix(in srgb, var(--ftv-border) 72%, transparent);
  border-radius: var(--ftv-radius-md);
  background: linear-gradient(145deg, color-mix(in srgb, var(--ftv-panel) 72%, transparent), color-mix(in srgb, var(--ftv-panel) 50%, transparent));
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ftv-panel) 45%, transparent);
  text-align: left;
  overflow: hidden;
  transition: background var(--ftv-motion-fast) var(--ftv-ease), border-color var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease), transform var(--ftv-motion-fast) var(--ftv-ease);
}
.ftv-session:hover { border-color: var(--ftv-border-strong); background: var(--ftv-panel); box-shadow: var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim); transform: translateY(-1px); }
.ftv-session.is-selected {
  border-color: color-mix(in srgb, var(--ftv-brand) 44%, var(--ftv-border));
  background:
    radial-gradient(80% 100% at 0% 0%, color-mix(in srgb, var(--ftv-brand) 16%, transparent), transparent 72%),
    linear-gradient(145deg, color-mix(in srgb, var(--ftv-brand) 8%, var(--ftv-panel)), color-mix(in srgb, var(--ftv-panel) 90%, var(--ftv-soft)));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ftv-brand) 10%, transparent), var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim);
}
.ftv-session.is-child { margin-left: 12px; width: calc(100% - 12px); }
.ftv-session__rail { flex: 0 0 3px; width: 3px; border-radius: 99px; background: linear-gradient(180deg, var(--ftv-border-strong), transparent); }
.ftv-session__rail.is-live { background: linear-gradient(180deg, var(--ftv-success), color-mix(in srgb, var(--ftv-success) 24%, transparent)); }
.ftv-session.is-selected .ftv-session__rail { background: linear-gradient(180deg, var(--ftv-brand), var(--ftv-success)); box-shadow: 0 0 10px color-mix(in srgb, var(--ftv-brand) 28%, transparent); }
.ftv-session__icon { display: inline-grid; place-items: center; flex: 0 0 auto; width: 30px; height: 30px; border: 1px solid var(--ftv-border); border-radius: 10px; background: color-mix(in srgb, var(--ftv-raised) 72%, var(--ftv-panel)); color: var(--ftv-muted); }
.ftv-session__icon.is-live { border-color: color-mix(in srgb, var(--ftv-success) 26%, var(--ftv-border)); background: var(--ftv-success-soft); color: var(--ftv-success-text); }
.ftv-session__icon.is-error { border-color: color-mix(in srgb, var(--ftv-danger) 26%, var(--ftv-border)); background: var(--ftv-danger-soft); color: var(--ftv-danger-text); }
.ftv-session.is-selected .ftv-session__icon { border-color: color-mix(in srgb, var(--ftv-brand) 24%, var(--ftv-border)); background: var(--ftv-soft-strong); color: var(--ftv-brand-text); }
.ftv-session__body { min-width: 0; flex: 1; display: grid; align-content: center; gap: 3px; }
.ftv-session__top { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ftv-session__title { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; font-weight: 620; letter-spacing: -.005em; }
.ftv-session__badge { display: inline-flex; align-items: center; min-height: 18px; padding: 1px 6px; border: 1px solid var(--ftv-border); border-radius: 999px; background: color-mix(in srgb, var(--ftv-raised) 70%, transparent); color: var(--ftv-muted); font-size: 8.5px; font-weight: 620; white-space: nowrap; }
.ftv-session__badge.is-live { border-color: color-mix(in srgb, var(--ftv-success) 24%, var(--ftv-border)); background: var(--ftv-success-soft); color: var(--ftv-success-text); }
.ftv-session__badge.is-error { border-color: color-mix(in srgb, var(--ftv-danger) 24%, var(--ftv-border)); background: var(--ftv-danger-soft); color: var(--ftv-danger-text); }
.ftv-session__meta { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; color: var(--ftv-muted); font-size: 9.5px; }
.ftv-session__meta-item { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.ftv-session__stats { display: flex; align-items: center; gap: 7px; color: var(--ftv-muted); font-size: 9.5px; font-variant-numeric: tabular-nums; }
.ftv-session__stats span + span::before { margin-right: 7px; color: color-mix(in srgb, var(--ftv-muted) 55%, transparent); content: '·'; }
.ftv-session.is-selected .ftv-session__stats { color: var(--ftv-brand-text); }
.ftv-inline-warning, .ftv-inline-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; padding: 8px 9px; border-radius: 10px; font-size: 10px; line-height: 1.45; flex: none; }
.ftv-inline-warning { color: var(--ftv-warning-text); background: var(--ftv-warning-soft); border: 1px solid color-mix(in srgb, var(--ftv-warning) 22%, transparent); }
.ftv-inline-error { color: var(--ftv-danger-text); background: var(--ftv-danger-soft); border: 1px solid color-mix(in srgb, var(--ftv-danger) 22%, transparent); }
.ftv-main { position: relative; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 11px; padding: 16px 18px 14px; overflow: hidden; }
.ftv-session-hero {
  position: relative;
  display: grid;
  gap: 12px;
  padding: 14px 15px;
  border: 1px solid color-mix(in srgb, var(--ftv-brand) 16%, var(--ftv-border));
  border-radius: var(--ftv-radius-lg);
  background:
    radial-gradient(58% 120% at 100% 0%, color-mix(in srgb, var(--ftv-brand) 13%, transparent), transparent 68%),
    radial-gradient(40% 80% at 0% 100%, color-mix(in srgb, var(--ftv-success) 7%, transparent), transparent 72%),
    linear-gradient(145deg, color-mix(in srgb, var(--ftv-panel) 94%, var(--ftv-soft)), color-mix(in srgb, var(--ftv-panel) 86%, var(--ftv-bg)));
  box-shadow: var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim);
  overflow: hidden;
  flex: none;
  animation: ftv-rise 280ms var(--ftv-ease) both;
}
.ftv-session-hero::before {
  position: absolute;
  top: -80px;
  right: 0;
  width: 220px;
  height: 220px;
  border: 1px solid color-mix(in srgb, var(--ftv-brand) 12%, transparent);
  border-radius: 50%;
  box-shadow: 0 0 0 26px color-mix(in srgb, var(--ftv-brand) 3%, transparent), 0 0 0 52px color-mix(in srgb, var(--ftv-brand) 2%, transparent);
  pointer-events: none;
  content: '';
}
.ftv-session-hero > * { position: relative; z-index: 1; }
.ftv-session-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
.ftv-session-head__title { min-width: 0; }
.ftv-session-head h2 { margin: 3px 0 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 20px; font-weight: 690; letter-spacing: -.025em; line-height: 1.25; }
.ftv-session-head__meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--ftv-muted); font-size: 10px; }
.ftv-id-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 3px 7px; border: 1px solid var(--ftv-border); border-radius: 8px; background: color-mix(in srgb, var(--ftv-raised) 58%, transparent); color: var(--ftv-muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9.5px; overflow-wrap: anywhere; }
.ftv-id-chip svg { flex: 0 0 auto; }
.ftv-session-head__actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; justify-content: flex-end; flex: 0 0 auto; }
.ftv-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 32px; padding: 5px 11px; border: 1px solid var(--ftv-border); border-radius: 10px; background: var(--ftv-panel); box-shadow: var(--ftv-shadow-sm), inset 0 1px 0 var(--ftv-rim); color: var(--ftv-text); font-size: 10.5px; font-weight: 560; white-space: nowrap; transition: border-color var(--ftv-motion-fast) var(--ftv-ease), background var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease), transform var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-btn:hover { border-color: var(--ftv-border-strong); background: var(--ftv-raised); box-shadow: var(--ftv-shadow-md); transform: translateY(-1px); }
.ftv-btn--primary { color: var(--ftv-brand-text); border-color: color-mix(in srgb, var(--ftv-brand) 30%, var(--ftv-border)); background: linear-gradient(180deg, var(--ftv-soft-strong), var(--ftv-soft)); }
.ftv-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 23px; padding: 2px 8px; border: 1px solid var(--ftv-border); border-radius: 8px; background: color-mix(in srgb, var(--ftv-panel) 82%, transparent); color: var(--ftv-muted); font-size: 9.5px; font-weight: 540; white-space: nowrap; }
.ftv-chip--warn { color: var(--ftv-warning-text); border-color: color-mix(in srgb, var(--ftv-warning) 26%, var(--ftv-border)); background: var(--ftv-warning-soft); }
.ftv-chip--selected { color: var(--ftv-brand-text); border-color: color-mix(in srgb, var(--ftv-brand) 28%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-chip--revision { font-variant-numeric: tabular-nums; }
.ftv-session-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.ftv-stat { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 8px 9px; border: 1px solid color-mix(in srgb, var(--ftv-border) 78%, transparent); border-radius: 12px; background: color-mix(in srgb, var(--ftv-bg) 58%, transparent); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ftv-panel) 55%, transparent); }
.ftv-stat__icon { display: inline-grid; place-items: center; flex: 0 0 auto; width: 27px; height: 27px; border-radius: 9px; background: var(--ftv-soft); color: var(--ftv-brand-text); }
.ftv-stat__copy { min-width: 0; display: grid; gap: 1px; }
.ftv-stat__value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 690; line-height: 1.15; font-variant-numeric: tabular-nums; }
.ftv-stat__label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ftv-muted); font-size: 9px; letter-spacing: .03em; }
.ftv-banner { display: flex; align-items: flex-start; gap: 9px; padding: 10px 12px; border: 1px solid var(--ftv-border); border-radius: 12px; background: color-mix(in srgb, var(--ftv-panel) 82%, transparent); box-shadow: inset 0 1px 0 var(--ftv-rim); font-size: 10.5px; flex: none; }
.ftv-banner > svg { flex: 0 0 auto; margin-top: 1px; }
.ftv-banner strong { display: block; margin-bottom: 1px; font-size: 11px; }
.ftv-banner span { color: var(--ftv-text); line-height: 1.5; opacity: .82; }
.ftv-banner--warn { color: var(--ftv-warning-text); background: var(--ftv-warning-soft); border-color: color-mix(in srgb, var(--ftv-warning) 25%, transparent); }
.ftv-banner--error { color: var(--ftv-danger-text); background: var(--ftv-danger-soft); border-color: color-mix(in srgb, var(--ftv-danger) 25%, transparent); }
.ftv-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; flex: none; }
.ftv-toolbar__views, .ftv-toolbar__filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ftv-toolbar__filters { flex: 1; justify-content: flex-end; }
.ftv-toolbar__label { color: var(--ftv-muted); font-size: 8.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
.ftv-select { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 8px; border: 1px solid var(--ftv-border); border-radius: 10px; background: color-mix(in srgb, var(--ftv-panel) 82%, transparent); box-shadow: var(--ftv-shadow-sm), inset 0 1px 0 var(--ftv-rim); color: var(--ftv-muted); transition: border-color var(--ftv-motion-fast) var(--ftv-ease), background var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-select:hover { border-color: var(--ftv-border-strong); background: var(--ftv-panel); }
.ftv-select:focus-within { border-color: var(--ftv-brand); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-brand) 16%, transparent); }
.ftv-select > svg { flex: 0 0 auto; color: var(--ftv-muted); }
.ftv-select select { min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ftv-text); font-size: 10.5px; }
.ftv-select--speed { min-height: 32px; }
.ftv-view-wrap {
  position: relative;
  min-height: 180px;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--ftv-border) 90%, transparent);
  border-radius: var(--ftv-radius-lg);
  background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 90%, transparent), color-mix(in srgb, var(--ftv-panel) 66%, var(--ftv-bg)));
  box-shadow: var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim);
  animation: ftv-rise 320ms var(--ftv-ease) both;
}
.ftv-view-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 13px 9px; border-bottom: 1px solid var(--ftv-border); background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 90%, transparent), color-mix(in srgb, var(--ftv-panel) 58%, transparent)); flex: none; }
.ftv-view-head > div:first-child { min-width: 0; }
.ftv-view-head__title { display: flex; align-items: center; gap: 7px; margin: 0; color: var(--ftv-text); font-size: 11.5px; font-weight: 650; letter-spacing: -.005em; }
.ftv-view-head__title svg { color: var(--ftv-brand); }
.ftv-view-head__hint { margin: 2px 0 0; color: var(--ftv-muted); font-size: 9.5px; line-height: 1.4; }
.ftv-view-head__meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; flex: 0 0 auto; }
.ftv-view-legend { display: inline-flex; align-items: center; gap: 9px; padding: 3px 8px; border: 1px solid var(--ftv-border); border-radius: 8px; background: color-mix(in srgb, var(--ftv-bg) 48%, transparent); color: var(--ftv-muted); font-size: 8.5px; white-space: nowrap; }
.ftv-view-legend span { display: inline-flex; align-items: center; gap: 4px; }
.ftv-view-legend i { width: 14px; height: 0; border-top: 2px solid var(--ftv-brand); }
.ftv-view-legend i.is-delegates { border-top-color: var(--ftv-warning); border-top-style: dashed; }
.ftv-view-legend i.is-replaces { border-top-color: var(--ftv-danger); border-top-style: dotted; }
.ftv-view-stage { position: relative; min-height: 0; min-width: 0; flex: 1; background: radial-gradient(70% 80% at 50% 0%, color-mix(in srgb, var(--ftv-brand) 4%, transparent), transparent 72%); }
.ftv-flow { width: 100%; height: 100%; min-height: 220px; }
.ftv-flow .react-flow__pane { cursor: grab; }
.ftv-flow .react-flow__background { opacity: .78; }
.ftv-flow .react-flow__controls { margin: 12px; border: 1px solid var(--ftv-border); border-radius: 12px; background: var(--ftv-panel); box-shadow: var(--ftv-shadow-md); overflow: hidden; }
.ftv-flow .react-flow__controls-button { width: 30px; height: 30px; border-bottom-color: var(--ftv-border); background: transparent; color: var(--ftv-text); }
.ftv-flow .react-flow__controls-button:hover { background: var(--ftv-raised); }
.ftv-flow .react-flow__controls-button svg { fill: currentColor; }
.ftv-flow .react-flow__edge-path { stroke-linecap: round; }
.ftv-flow-node {
  --ftv-node-accent: var(--ftv-brand);
  position: relative;
  width: 232px;
  min-height: 88px;
  padding: 10px 12px 9px 14px;
  border: 1px solid color-mix(in srgb, var(--ftv-node-accent) 24%, var(--ftv-border));
  border-radius: 14px;
  background:
    radial-gradient(80% 110% at 100% 0%, color-mix(in srgb, var(--ftv-node-accent) 12%, transparent), transparent 66%),
    linear-gradient(145deg, color-mix(in srgb, var(--ftv-node-accent) 9%, var(--ftv-panel)), var(--ftv-panel) 58%, color-mix(in srgb, var(--ftv-node-accent) 3%, var(--ftv-panel)));
  color: var(--ftv-text);
  box-shadow: var(--ftv-shadow-sm), inset 0 1px 0 var(--ftv-rim);
  overflow: hidden;
  transition: border-color var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease), transform var(--ftv-motion-fast) var(--ftv-ease);
}
.ftv-flow-node::before { position: absolute; top: 12px; bottom: 12px; left: 0; width: 3px; border-radius: 0 99px 99px 0; background: var(--ftv-node-accent); box-shadow: 0 0 12px color-mix(in srgb, var(--ftv-node-accent) 34%, transparent); content: ''; }
.ftv-flow-node:hover { border-color: color-mix(in srgb, var(--ftv-node-accent) 46%, var(--ftv-border)); box-shadow: var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim); transform: translateY(-1px); }
.ftv-flow-node.is-selected { border-color: var(--ftv-node-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-node-accent) 18%, transparent), var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim); }
.ftv-flow-node--assistant, .ftv-flow-node--attempt, .ftv-flow-node--request { --ftv-node-accent: #8b5cf6; }
.ftv-flow-node--tool { --ftv-node-accent: var(--ftv-warning); }
.ftv-flow-node--subagent { --ftv-node-accent: #14b8a6; }
.ftv-flow-node--user { --ftv-node-accent: var(--ftv-success); }
.ftv-flow-node--error { --ftv-node-accent: var(--ftv-danger); }
.ftv-flow-node--running { background: radial-gradient(80% 110% at 100% 0%, color-mix(in srgb, var(--ftv-node-accent) 16%, transparent), transparent 66%), linear-gradient(145deg, color-mix(in srgb, var(--ftv-brand) 7%, var(--ftv-panel)), var(--ftv-panel)); }
.ftv-flow-node--runtime-only { border-style: dashed; }
.ftv-flow-node__top { display: flex; align-items: center; gap: 6px; color: var(--ftv-muted); font-size: 8.5px; letter-spacing: .07em; text-transform: uppercase; }
.ftv-flow-node__icon { display: inline-grid; place-items: center; width: 23px; height: 23px; border: 1px solid color-mix(in srgb, var(--ftv-node-accent) 20%, var(--ftv-border)); border-radius: 7px; background: color-mix(in srgb, var(--ftv-node-accent) 11%, var(--ftv-panel)); color: color-mix(in srgb, var(--ftv-node-accent) 48%, var(--ftv-text)); flex: 0 0 auto; }
.ftv-flow-node__kind { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 650; }
.ftv-flow-node__status { display: inline-flex; align-items: center; gap: 4px; color: var(--ftv-muted); font-size: 8.5px; font-weight: 560; letter-spacing: 0; text-transform: none; white-space: nowrap; }
.ftv-flow-node__status--completed { color: var(--ftv-success-text); }
.ftv-flow-node__status--running { color: var(--ftv-brand-text); }
.ftv-flow-node__status--error { color: var(--ftv-danger-text); }
.ftv-flow-node__status--aborted, .ftv-flow-node__status--pending, .ftv-flow-node__status--waiting { color: var(--ftv-warning-text); }
.ftv-flow-node__label { margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 660; letter-spacing: -.005em; }
.ftv-flow-node__meta { margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ftv-muted); font-size: 9.5px; }
.ftv-flow-node__foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 5px; padding-top: 4px; border-top: 1px dashed color-mix(in srgb, var(--ftv-border) 72%, transparent); color: var(--ftv-muted); font-size: 8.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ftv-flow[data-compact="true"] .ftv-flow-node { width: 210px; min-height: 62px; padding: 8px 10px 8px 12px; border-radius: 12px; }
.ftv-flow[data-compact="true"] .ftv-flow-node::before { top: 10px; bottom: 10px; }
.ftv-flow[data-compact="true"] .ftv-flow-node__meta,
.ftv-flow[data-compact="true"] .ftv-flow-node__foot { display: none; }
.ftv-flow[data-compact="true"] .ftv-flow-node__label { margin-top: 5px; font-size: 11.5px; }
.ftv-handle { width: 7px !important; height: 7px !important; border: 2px solid var(--ftv-panel) !important; background: var(--ftv-node-accent, var(--ftv-muted)) !important; box-shadow: 0 0 0 1px color-mix(in srgb, var(--ftv-node-accent, var(--ftv-muted)) 36%, transparent); }
.ftv-status-dot { display: inline-block; flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%; background: var(--ftv-muted); }
.ftv-status-dot--running { background: var(--ftv-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ftv-brand) 16%, transparent); }
.ftv-status-dot--completed { background: var(--ftv-success); }
.ftv-status-dot--error { background: var(--ftv-danger); }
.ftv-status-dot--aborted, .ftv-status-dot--pending, .ftv-status-dot--waiting { background: var(--ftv-warning); }
.ftv-empty { height: 100%; min-height: 200px; display: grid; place-content: center; justify-items: center; gap: 7px; padding: 26px; color: var(--ftv-muted); text-align: center; }
.ftv-state-mark { display: inline-grid; place-items: center; width: 52px; height: 52px; margin-bottom: 3px; border: 1px solid color-mix(in srgb, var(--ftv-brand) 24%, var(--ftv-border)); border-radius: 17px; background: radial-gradient(80% 80% at 20% 0%, color-mix(in srgb, var(--ftv-brand) 24%, transparent), transparent 72%), linear-gradient(145deg, color-mix(in srgb, var(--ftv-brand) 12%, var(--ftv-panel)), var(--ftv-panel)); box-shadow: 0 10px 26px color-mix(in srgb, var(--ftv-brand) 12%, transparent), inset 0 1px 0 var(--ftv-rim); color: var(--ftv-brand-text); }
.ftv-state-mark.is-danger { border-color: color-mix(in srgb, var(--ftv-danger) 26%, var(--ftv-border)); background: linear-gradient(145deg, color-mix(in srgb, var(--ftv-danger) 12%, var(--ftv-panel)), var(--ftv-panel)); box-shadow: 0 10px 26px color-mix(in srgb, var(--ftv-danger) 12%, transparent), inset 0 1px 0 var(--ftv-rim); color: var(--ftv-danger-text); }
.ftv-state-mark.is-warning { border-color: color-mix(in srgb, var(--ftv-warning) 26%, var(--ftv-border)); background: linear-gradient(145deg, color-mix(in srgb, var(--ftv-warning) 12%, var(--ftv-panel)), var(--ftv-panel)); color: var(--ftv-warning-text); }
.ftv-empty h2, .ftv-loading-panel h2 { margin: 0; color: var(--ftv-text); font-size: 18px; font-weight: 680; letter-spacing: -.02em; }
.ftv-empty p, .ftv-loading-panel p { margin: 0; max-width: 410px; font-size: 11.5px; line-height: 1.6; }
.ftv-empty .ftv-eyebrow, .ftv-loading-panel .ftv-eyebrow { color: var(--ftv-muted); }
.ftv-empty__hints { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 5px; }
.ftv-empty__hints span { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; border: 1px solid var(--ftv-border); border-radius: 9px; background: color-mix(in srgb, var(--ftv-panel) 68%, transparent); color: var(--ftv-muted); font-size: 9.5px; }
.ftv-empty--nav { min-height: 140px; padding: 16px 10px; }
.ftv-empty--nav .ftv-state-mark { width: 38px; height: 38px; margin-bottom: 0; border-radius: 12px; }
.ftv-empty--nav p { font-size: 10px; }
.ftv-empty--main { flex: 1; min-height: 100%; }
.ftv-empty--inspector { min-height: 260px; padding: 24px 16px; }
.ftv-empty--inspector .ftv-state-mark { width: 48px; height: 48px; }
.ftv-empty--inspector > span:last-child { max-width: 250px; font-size: 10px; line-height: 1.55; }
.ftv-loading-panel { flex: 1; display: grid; place-content: center; justify-items: center; gap: 7px; padding: 30px; color: var(--ftv-muted); text-align: center; }
.ftv-skeleton-detail { display: grid; gap: 8px; width: min(380px, 74cqw); margin-top: 8px; }
.ftv-skeleton-detail span { height: 9px; border-radius: 99px; background: linear-gradient(90deg, var(--ftv-raised), color-mix(in srgb, var(--ftv-raised) 50%, var(--ftv-panel)), var(--ftv-raised)); background-size: 200% 100%; animation: ftv-shimmer 1.4s infinite linear; }
.ftv-skeleton-detail span:nth-child(2) { width: 86%; }
.ftv-skeleton-detail span:nth-child(3) { width: 68%; }
.ftv-skeleton-detail span:nth-child(4) { width: 76%; }
.ftv-skeleton-list { display: grid; gap: 8px; padding: 3px; }
.ftv-skeleton-list span { height: 70px; border-radius: 13px; background: linear-gradient(90deg, var(--ftv-raised), color-mix(in srgb, var(--ftv-raised) 55%, var(--ftv-panel)), var(--ftv-raised)); background-size: 200% 100%; animation: ftv-shimmer 1.4s infinite linear; }
.ftv-tree-list { list-style: none; margin: 0; padding: 0; }
.ftv-tree-list--root { height: 100%; overflow-y: auto; overflow-x: hidden; padding: 10px 10px 20px 8px; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ftv-muted) 30%, transparent) transparent; }
.ftv-tree-list:not(.ftv-tree-list--root) { margin-left: 15px; padding-left: 8px; border-left: 1px dashed color-mix(in srgb, var(--ftv-border-strong) 74%, transparent); }
.ftv-tree-item { min-width: 0; }
.ftv-tree-row { position: relative; display: flex; align-items: center; min-height: 42px; margin: 1px 0; border: 1px solid transparent; border-radius: 11px; transition: background var(--ftv-motion-fast) var(--ftv-ease), border-color var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-tree-row:hover { border-color: color-mix(in srgb, var(--ftv-border) 72%, transparent); background: color-mix(in srgb, var(--ftv-raised) 62%, transparent); }
.ftv-tree-row.is-selected { border-color: color-mix(in srgb, var(--ftv-brand) 28%, var(--ftv-border)); background: linear-gradient(90deg, var(--ftv-soft-strong), color-mix(in srgb, var(--ftv-panel) 68%, var(--ftv-soft))); box-shadow: inset 3px 0 0 var(--ftv-brand), inset 0 1px 0 var(--ftv-rim); }
.ftv-tree-toggle { display: inline-grid; place-items: center; flex: 0 0 auto; width: 24px; height: 28px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: var(--ftv-muted); transition: background var(--ftv-motion-fast) var(--ftv-ease), color var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-tree-toggle:hover:not(:disabled) { background: var(--ftv-raised); color: var(--ftv-text); }
.ftv-tree-bullet { width: 3px; height: 3px; border-radius: 50%; background: color-mix(in srgb, var(--ftv-muted) 55%, transparent); }
.ftv-tree-main { min-width: 0; flex: 1; display: flex; align-items: center; gap: 8px; padding: 5px 8px 5px 2px; border: 0; background: transparent; text-align: left; }
.ftv-tree-copy { min-width: 0; flex: 1; display: grid; gap: 1px; }
.ftv-tree-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; font-weight: 570; }
.ftv-tree-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ftv-muted); font-size: 9px; font-variant-numeric: tabular-nums; }
.ftv-kind-mark { --ftv-kind-accent: var(--ftv-brand); display: inline-grid; place-items: center; flex: 0 0 auto; width: 24px; height: 24px; border: 1px solid color-mix(in srgb, var(--ftv-kind-accent) 18%, var(--ftv-border)); border-radius: 8px; background: color-mix(in srgb, var(--ftv-kind-accent) 11%, var(--ftv-bg)); color: color-mix(in srgb, var(--ftv-kind-accent) 48%, var(--ftv-text)); }
.ftv-kind-mark--tool { --ftv-kind-accent: var(--ftv-warning); }
.ftv-kind-mark--subagent { --ftv-kind-accent: #14b8a6; }
.ftv-kind-mark--user { --ftv-kind-accent: var(--ftv-success); }
.ftv-kind-mark--assistant, .ftv-kind-mark--attempt, .ftv-kind-mark--request { --ftv-kind-accent: #8b5cf6; }
.ftv-kind-mark--error { --ftv-kind-accent: var(--ftv-danger); }
.ftv-kind-mark--inherited { --ftv-kind-accent: var(--ftv-muted); }
.ftv-status-pill { --ftv-status-color: var(--ftv-muted); --ftv-status-bg: color-mix(in srgb, var(--ftv-raised) 74%, transparent); display: inline-flex; align-items: center; gap: 4px; min-height: 21px; padding: 2px 7px; border: 1px solid color-mix(in srgb, var(--ftv-status-color) 16%, var(--ftv-border)); border-radius: 999px; background: var(--ftv-status-bg); color: var(--ftv-status-color); font-size: 9px; font-weight: 580; white-space: nowrap; }
.ftv-status-pill::before { width: 5px; height: 5px; border-radius: 50%; background: currentColor; content: ''; }
.ftv-status-pill--running { --ftv-status-color: var(--ftv-brand-text); --ftv-status-bg: var(--ftv-soft); }
.ftv-status-pill--completed { --ftv-status-color: var(--ftv-success-text); --ftv-status-bg: var(--ftv-success-soft); }
.ftv-status-pill--error { --ftv-status-color: var(--ftv-danger-text); --ftv-status-bg: var(--ftv-danger-soft); }
.ftv-status-pill--aborted, .ftv-status-pill--pending, .ftv-status-pill--waiting { --ftv-status-color: var(--ftv-warning-text); --ftv-status-bg: var(--ftv-warning-soft); }
.ftv-timeline { height: 100%; overflow-y: auto; overflow-x: hidden; padding: 11px 14px 20px; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ftv-muted) 30%, transparent) transparent; }
.ftv-timeline__axis { display: grid; grid-template-columns: minmax(160px, 250px) minmax(140px, 1fr) 72px; align-items: center; gap: 12px; padding: 0 6px 8px; color: var(--ftv-muted); font-size: 8.5px; font-weight: 650; letter-spacing: .1em; text-transform: uppercase; }
.ftv-timeline__axis-range { display: flex; justify-content: space-between; gap: 8px; letter-spacing: .02em; font-variant-numeric: tabular-nums; }
.ftv-timeline__axis > span:last-child { text-align: right; }
.ftv-timeline__turn { display: flex; align-items: center; gap: 8px; margin: 12px 0 5px; color: var(--ftv-muted); font-size: 10px; font-weight: 650; letter-spacing: .03em; }
.ftv-timeline__turn:first-of-type { margin-top: 2px; }
.ftv-timeline__turn-badge { display: inline-flex; align-items: center; gap: 5px; min-height: 23px; padding: 3px 8px; border: 1px solid var(--ftv-border); border-radius: 999px; background: color-mix(in srgb, var(--ftv-panel) 82%, transparent); box-shadow: inset 0 1px 0 var(--ftv-rim); color: var(--ftv-text); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ftv-timeline__turn-badge svg { color: var(--ftv-brand); }
.ftv-timeline__turn i { height: 1px; flex: 1; background: linear-gradient(90deg, var(--ftv-border), transparent); }
.ftv-timeline-row { position: relative; display: grid; grid-template-columns: minmax(160px, 250px) minmax(140px, 1fr) 72px; align-items: center; gap: 12px; width: 100%; min-height: 44px; padding: 5px 6px; border: 1px solid transparent; border-radius: 11px; background: transparent; text-align: left; transition: background var(--ftv-motion-fast) var(--ftv-ease), border-color var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-timeline-row:hover { border-color: color-mix(in srgb, var(--ftv-border) 72%, transparent); background: color-mix(in srgb, var(--ftv-raised) 62%, transparent); }
.ftv-timeline-row.is-selected { border-color: color-mix(in srgb, var(--ftv-brand) 28%, var(--ftv-border)); background: linear-gradient(90deg, var(--ftv-soft-strong), color-mix(in srgb, var(--ftv-panel) 68%, var(--ftv-soft))); box-shadow: inset 3px 0 0 var(--ftv-brand), inset 0 1px 0 var(--ftv-rim); }
.ftv-timeline-row__label { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ftv-timeline-row__text { min-width: 0; display: grid; gap: 1px; }
.ftv-timeline-row__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; font-weight: 570; }
.ftv-timeline-row__sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ftv-muted); font-size: 9px; font-variant-numeric: tabular-nums; }
.ftv-timeline-row__track { position: relative; height: 22px; border: 1px solid color-mix(in srgb, var(--ftv-border) 78%, transparent); border-radius: 8px; background: repeating-linear-gradient(90deg, transparent 0, transparent calc(25% - 1px), color-mix(in srgb, var(--ftv-border) 72%, transparent) calc(25% - 1px), color-mix(in srgb, var(--ftv-border) 72%, transparent) 25%), color-mix(in srgb, var(--ftv-raised) 38%, transparent); box-shadow: inset 0 1px 2px var(--ftv-shadow-color-soft); }
.ftv-timeline-bar { position: absolute; top: 6px; min-width: 4px; height: 8px; border-radius: 99px; background: var(--ftv-muted); opacity: .92; box-shadow: 0 0 0 1px color-mix(in srgb, var(--ftv-text) 5%, transparent), 0 2px 5px color-mix(in srgb, var(--ftv-text) 10%, transparent); }
.ftv-timeline-bar--running { background: linear-gradient(90deg, var(--ftv-brand), color-mix(in srgb, var(--ftv-brand) 66%, var(--ftv-text))); }
.ftv-timeline-bar--completed { background: linear-gradient(90deg, var(--ftv-success), color-mix(in srgb, var(--ftv-success) 68%, var(--ftv-text))); }
.ftv-timeline-bar--error { background: linear-gradient(90deg, var(--ftv-danger), color-mix(in srgb, var(--ftv-danger) 68%, var(--ftv-text))); }
.ftv-timeline-bar--aborted, .ftv-timeline-bar--pending, .ftv-timeline-bar--waiting { background: linear-gradient(90deg, var(--ftv-warning), color-mix(in srgb, var(--ftv-warning) 68%, var(--ftv-text))); }
.ftv-cursor-line { position: absolute; top: -4px; bottom: -4px; width: 1px; background: var(--ftv-brand); opacity: .82; box-shadow: 0 0 8px color-mix(in srgb, var(--ftv-brand) 32%, transparent); pointer-events: none; }
.ftv-cursor-line::before { position: absolute; top: -1px; left: -3px; width: 7px; height: 7px; border-radius: 50%; background: var(--ftv-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ftv-brand) 18%, transparent); content: ''; }
.ftv-timeline-row__time { justify-self: end; padding: 3px 7px; border: 1px solid var(--ftv-border); border-radius: 7px; background: color-mix(in srgb, var(--ftv-panel) 68%, transparent); color: var(--ftv-muted); font-size: 9px; text-align: center; white-space: nowrap; font-variant-numeric: tabular-nums; }
.ftv-playback { display: flex; align-items: center; gap: 12px; padding: 9px 12px; border: 1px solid color-mix(in srgb, var(--ftv-border) 88%, transparent); border-radius: 16px; background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 92%, transparent), color-mix(in srgb, var(--ftv-panel) 72%, var(--ftv-bg))); box-shadow: var(--ftv-shadow-md), inset 0 1px 0 var(--ftv-rim); flex: none; }
.ftv-playback__label { min-width: 64px; display: grid; gap: 1px; }
.ftv-playback__label .ftv-eyebrow { font-size: 8.5px; }
.ftv-playback__label span:last-child { color: var(--ftv-muted); font-size: 10px; }
.ftv-playback__controls { display: flex; align-items: center; gap: 5px; }
.ftv-playback__controls .ftv-icon-btn { width: 30px; height: 30px; border-radius: 9px; }
.ftv-play-btn { display: inline-grid; place-items: center; width: 36px; height: 36px; padding: 0; border: 1px solid color-mix(in srgb, var(--ftv-brand) 58%, transparent); border-radius: 50%; background: linear-gradient(145deg, color-mix(in srgb, var(--ftv-brand) 88%, #fff), color-mix(in srgb, var(--ftv-brand) 74%, #000)); box-shadow: 0 6px 16px color-mix(in srgb, var(--ftv-brand) 28%, transparent), inset 0 1px 0 color-mix(in srgb, #fff 34%, transparent); color: var(--dsw-alias-bg-base); transition: filter var(--ftv-motion-fast) var(--ftv-ease), transform var(--ftv-motion-fast) var(--ftv-ease), box-shadow var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-play-btn:hover { filter: brightness(1.07); transform: translateY(-1px) scale(1.03); box-shadow: 0 8px 20px color-mix(in srgb, var(--ftv-brand) 34%, transparent), inset 0 1px 0 color-mix(in srgb, #fff 34%, transparent); }
.ftv-play-btn svg { fill: currentColor; stroke-width: 1.8; }
.ftv-playback__scrub { flex: 1; min-width: 120px; display: grid; gap: 4px; }
.ftv-playback__scrub input { width: 100%; height: 18px; margin: 0; appearance: none; -webkit-appearance: none; border: 0; outline: 0; background: transparent; cursor: pointer; }
.ftv-playback__scrub input:disabled { cursor: default; }
.ftv-playback__scrub input::-webkit-slider-runnable-track { height: 6px; border: 1px solid var(--ftv-border); border-radius: 99px; background: linear-gradient(90deg, color-mix(in srgb, var(--ftv-brand) 38%, var(--ftv-raised)), var(--ftv-raised)); box-shadow: inset 0 1px 2px var(--ftv-shadow-color-soft); }
.ftv-playback__scrub input::-webkit-slider-thumb { width: 14px; height: 14px; margin-top: -5px; appearance: none; -webkit-appearance: none; border: 3px solid var(--ftv-brand); border-radius: 50%; background: var(--ftv-panel); box-shadow: 0 2px 6px var(--ftv-shadow-color); }
.ftv-playback__scrub input::-moz-range-track { height: 6px; border: 1px solid var(--ftv-border); border-radius: 99px; background: linear-gradient(90deg, color-mix(in srgb, var(--ftv-brand) 38%, var(--ftv-raised)), var(--ftv-raised)); }
.ftv-playback__scrub input::-moz-range-thumb { width: 10px; height: 10px; border: 3px solid var(--ftv-brand); border-radius: 50%; background: var(--ftv-panel); box-shadow: 0 2px 6px var(--ftv-shadow-color); }
.ftv-playback__scrub input:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--ftv-brand) 24%, transparent); }
.ftv-playback__labels { display: flex; justify-content: space-between; gap: 10px; color: var(--ftv-muted); font-size: 9px; font-variant-numeric: tabular-nums; }
.ftv-playback__labels span:first-child { color: var(--ftv-brand-text); font-weight: 620; }
.ftv-inspector { min-width: 0; min-height: 0; display: grid; grid-template-rows: auto minmax(0, 1fr); border-left: 1px solid var(--ftv-border); background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 86%, var(--ftv-bg)), color-mix(in srgb, var(--ftv-panel) 58%, var(--ftv-bg))); box-shadow: inset 1px 0 0 color-mix(in srgb, var(--ftv-bg) 55%, transparent); }
.ftv-inspector__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 15px 14px 12px; border-bottom: 1px solid var(--ftv-border); background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-panel) 92%, transparent), color-mix(in srgb, var(--ftv-panel) 62%, transparent)); }
.ftv-inspector__title { min-width: 0; display: grid; gap: 4px; }
.ftv-inspector__title-row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.ftv-inspector__title-row h2 { overflow-wrap: anywhere; font-size: 14px; font-weight: 650; line-height: 1.35; letter-spacing: -.01em; }
.ftv-inspector__scroll { min-height: 0; overflow: auto; padding: 13px 14px 26px; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ftv-muted) 30%, transparent) transparent; }
.ftv-badge-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.ftv-section-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 1px 6px; color: var(--ftv-muted); font-size: 8.5px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
.ftv-section-label span:last-child { opacity: .72; }
.ftv-facts { display: grid; gap: 0; margin: 0 0 13px; padding: 0; border: 1px solid var(--ftv-border); border-radius: 12px; background: color-mix(in srgb, var(--ftv-bg) 68%, transparent); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ftv-panel) 45%, transparent); overflow: hidden; }
.ftv-facts > div { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 8px; padding: 7px 10px; border-bottom: 1px solid color-mix(in srgb, var(--ftv-border) 66%, transparent); }
.ftv-facts > div:last-child { border-bottom: 0; }
.ftv-facts dt { color: var(--ftv-muted); font-size: 9px; }
.ftv-facts dd { margin: 0; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9.5px; line-height: 1.5; }
.ftv-detail-block { margin: 0 0 11px; padding: 11px; border: 1px solid var(--ftv-border); border-radius: 12px; background: linear-gradient(180deg, color-mix(in srgb, var(--ftv-bg) 84%, transparent), color-mix(in srgb, var(--ftv-bg) 66%, transparent)); box-shadow: inset 0 1px 0 color-mix(in srgb, var(--ftv-panel) 58%, transparent); }
.ftv-detail-block__head { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; color: var(--ftv-muted); font-size: 9.5px; font-weight: 650; letter-spacing: .03em; }
.ftv-detail-block__head svg { flex: 0 0 auto; color: var(--ftv-brand); }
.ftv-detail-block h3 { margin: 0; font-size: inherit; font-weight: inherit; }
.ftv-detail-block p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 10px; line-height: 1.55; }
.ftv-detail-block pre { margin: 0; max-height: 270px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ftv-text); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9.5px; line-height: 1.6; }
.ftv-detail-block--error { color: var(--ftv-danger-text); border-color: color-mix(in srgb, var(--ftv-danger) 25%, var(--ftv-border)); background: var(--ftv-danger-soft); }
.ftv-detail-block--error .ftv-detail-block__head svg { color: var(--ftv-danger); }
.ftv-detail-block--raw { padding-top: 9px; }
.ftv-detail-block--raw summary { cursor: pointer; margin: 0; list-style: none; }
.ftv-detail-block--raw summary::-webkit-details-marker { display: none; }
.ftv-detail-block--raw .ftv-detail-block__chevron { margin-left: auto; transition: transform var(--ftv-motion-fast) var(--ftv-ease); }
.ftv-detail-block--raw[open] summary { margin-bottom: 9px; }
.ftv-detail-block--raw[open] .ftv-detail-block__chevron { transform: rotate(180deg); }
.ftv-spin { animation: ftv-spin 1s linear infinite; }
.ftv-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@keyframes ftv-spin { to { transform: rotate(360deg); } }
@keyframes ftv-shimmer { to { background-position: -200% 0; } }
@keyframes ftv-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@keyframes ftv-slide-in { from { opacity: 0; transform: translateX(18px); } to { opacity: 1; transform: translateX(0); } }
@container ftv (max-width: 1280px) {
  .ftv-root .ftv-body, .ftv-root .ftv-body.has-inspector { grid-template-columns: 252px minmax(0, 1fr); }
  .ftv-root .ftv-inspector { position: absolute; top: 0; right: 0; bottom: 0; z-index: 9; width: min(360px, 92%); border-left: 1px solid var(--ftv-border); box-shadow: -18px 0 48px var(--ftv-shadow-color); animation: ftv-slide-in var(--ftv-motion) var(--ftv-ease) both; }
}
@container ftv (max-width: 980px) {
  .ftv-root .ftv-body, .ftv-root .ftv-body.has-inspector { grid-template-columns: 228px minmax(0, 1fr); }
  .ftv-root .ftv-readonly { display: none; }
  .ftv-root .ftv-brand__tag { display: none; }
  .ftv-root .ftv-session-head h2 { font-size: 18px; }
  .ftv-root .ftv-view-head__hint { display: none; }
}
@container ftv (max-width: 760px) {
  .ftv-root .ftv-header { align-items: flex-start; gap: 10px; padding: 10px 12px; }
  .ftv-root .ftv-header::after { right: 12px; left: 12px; }
  .ftv-root .ftv-brand { gap: 9px; }
  .ftv-root .ftv-brand__mark { width: 38px; height: 38px; border-radius: 12px; }
  .ftv-root .ftv-brand__sub { display: none; }
  .ftv-root .ftv-brand h1 { font-size: 16px; }
  .ftv-root .ftv-header__meta { gap: 5px; }
  .ftv-root .ftv-connection { display: none; }
  .ftv-root .ftv-icon-btn--labeled { width: 32px; padding: 0; }
  .ftv-root .ftv-icon-btn--labeled span { display: none; }
  .ftv-root .ftv-body, .ftv-root .ftv-body.has-inspector { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .ftv-root .ftv-nav { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 10px 12px; border-right: 0; border-bottom: 1px solid var(--ftv-border); overflow: visible; }
  .ftv-root .ftv-nav::after { display: none; }
  .ftv-root .ftv-nav__head { grid-column: 1 / -1; align-items: center; }
  .ftv-root .ftv-nav__head .ftv-eyebrow { display: none; }
  .ftv-root .ftv-nav h2 { font-size: 13px; }
  .ftv-root .ftv-nav__signal { display: none; }
  .ftv-root .ftv-search { grid-column: 1; min-height: 32px; }
  .ftv-root .ftv-segmented--nav { grid-column: 2; }
  .ftv-root .ftv-segmented--nav button { min-height: 26px; }
  .ftv-root .ftv-inline-warning, .ftv-root .ftv-inline-error { grid-column: 1 / -1; }
  .ftv-root .ftv-nav .ftv-session-list { grid-column: 1 / -1; flex: none; flex-direction: row; gap: 7px; overflow-x: auto; overflow-y: hidden; padding: 0 2px 5px; }
  .ftv-root .ftv-nav .ftv-session { flex: 0 0 220px; width: 220px; min-height: 64px; }
  .ftv-root .ftv-nav .ftv-session.is-child { margin-left: 0; width: 220px; }
  .ftv-root .ftv-empty--nav { min-height: 78px; grid-auto-flow: column; padding: 12px; }
  .ftv-root .ftv-main { gap: 9px; padding: 11px 12px 12px; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
  .ftv-root .ftv-session-hero { padding: 12px; gap: 10px; }
  .ftv-root .ftv-session-head h2 { white-space: normal; overflow-wrap: anywhere; }
  .ftv-root .ftv-toolbar { align-items: flex-start; }
  .ftv-root .ftv-toolbar__views { width: 100%; }
  .ftv-root .ftv-toolbar__label { display: none; }
  .ftv-root .ftv-segmented--views { width: 100%; display: grid; grid-template-columns: repeat(3, 1fr); }
  .ftv-root .ftv-toolbar__filters { flex-basis: 100%; justify-content: flex-start; }
  .ftv-root .ftv-view-head { padding: 8px 10px; }
  .ftv-root .ftv-view-wrap { min-height: 140px; }
  .ftv-root .ftv-view-legend { display: none; }
  .ftv-root .ftv-view-head__meta .ftv-chip:not(.ftv-chip--selected) { display: none; }
  .ftv-root .ftv-timeline { padding: 10px 10px 16px; }
  .ftv-root .ftv-timeline__axis { display: none; }
  .ftv-root .ftv-timeline-row { grid-template-columns: minmax(110px, 1fr) minmax(90px, 1.2fr) 56px; gap: 8px; }
  .ftv-root .ftv-timeline-row__sub { display: none; }
  .ftv-root .ftv-playback { gap: 9px; padding: 8px 10px; }
  .ftv-root .ftv-playback__label { display: none; }
  .ftv-root .ftv-playback__controls { margin-right: auto; }
  .ftv-root .ftv-playback__scrub { min-width: 0; }
}
@container ftv (max-width: 520px) {
  .ftv-root .ftv-brand__mark { width: 36px; height: 36px; }
  .ftv-root .ftv-brand h1 { font-size: 15px; }
  .ftv-root .ftv-nav { grid-template-columns: minmax(0, 1fr); }
  .ftv-root .ftv-search, .ftv-root .ftv-segmented--nav { grid-column: 1; }
  .ftv-root .ftv-mode-badge { min-height: 25px; padding: 2px 7px; }
  .ftv-root .ftv-session-hero { padding: 10px; }
  .ftv-root .ftv-session-head { flex-direction: column; gap: 9px; }
  .ftv-root .ftv-session-head__actions { justify-content: flex-start; }
  .ftv-root .ftv-session-head h2 { font-size: 17px; }
  .ftv-root .ftv-session-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .ftv-root .ftv-stat { gap: 6px; padding: 6px 7px; }
  .ftv-root .ftv-stat__icon { width: 24px; height: 24px; border-radius: 8px; }
  .ftv-root .ftv-stat__value { font-size: 12px; }
  .ftv-root .ftv-toolbar__filters { gap: 6px; }
  .ftv-root .ftv-toolbar__filters .ftv-select { flex: 1 1 120px; }
  .ftv-root .ftv-toolbar__filters .ftv-search--compact { flex-basis: 100%; }
  .ftv-root .ftv-timeline-row { grid-template-columns: minmax(86px, 1fr) minmax(68px, 1fr) 50px; gap: 6px; padding: 4px; }
  .ftv-root .ftv-timeline-row__time { padding: 2px 4px; font-size: 8px; }
  .ftv-root .ftv-kind-mark { width: 22px; height: 22px; border-radius: 7px; }
  .ftv-root .ftv-tree-list--root { padding: 8px 7px 16px 5px; }
  .ftv-root .ftv-tree-row { min-height: 38px; }
  .ftv-root .ftv-tree-row .ftv-status-pill { display: none; }
  .ftv-root .ftv-playback { flex-wrap: wrap; }
  .ftv-root .ftv-playback__scrub { order: 3; flex-basis: 100%; }
  .ftv-root .ftv-empty h2, .ftv-root .ftv-loading-panel h2 { font-size: 16px; }
}
.ftv-banner--info { color: var(--ftv-brand-text); background: var(--ftv-soft); border-color: color-mix(in srgb, var(--ftv-brand) 25%, transparent); }
.ftv-surface-switch { flex: 0 0 auto; }
.ftv-surface-switch button { min-height: 27px; padding: 2px 9px; }
.ftv-artifact-center { display: grid; gap: 10px; min-width: 0; }
.ftv-artifact-center__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 13px 14px; border: 1px solid var(--ftv-border); border-radius: var(--ftv-radius-md); background: linear-gradient(140deg, color-mix(in srgb, var(--ftv-brand) 7%, var(--ftv-panel)), var(--ftv-panel) 62%); box-shadow: var(--ftv-shadow-sm), inset 0 1px 0 var(--ftv-rim); }
.ftv-artifact-center__head h3 { margin: 2px 0 3px; font-size: 17px; letter-spacing: -.02em; }
.ftv-artifact-center__hint { margin: 0; max-width: 720px; color: var(--ftv-muted); font-size: 11px; }
.ftv-artifact-center__meta { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; justify-content: flex-end; }
.ftv-segmented--layout button { min-height: 26px; padding: 2px 8px; }
.ftv-artifact-filters { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; padding: 9px 10px; border: 1px solid var(--ftv-border); border-radius: var(--ftv-radius-md); background: color-mix(in srgb, var(--ftv-panel) 88%, transparent); }
.ftv-artifact-filters .ftv-select { flex: 0 1 145px; }
.ftv-artifact-date { display: inline-flex; align-items: center; min-height: 30px; padding: 0 8px; border: 1px solid var(--ftv-border); border-radius: 8px; background: var(--ftv-panel); }
.ftv-artifact-date input { width: 124px; border: 0; outline: 0; background: transparent; color: var(--ftv-text); font-size: 10px; }
.ftv-artifact-date input::-webkit-calendar-picker-indicator { filter: var(--ftv-calendar-filter, none); opacity: .65; }
.ftv-artifact-search { flex: 1 1 190px; min-width: 160px; }
.ftv-artifact-timeline { display: grid; gap: 7px; padding: 9px 11px; border: 1px solid var(--ftv-border); border-radius: var(--ftv-radius-md); background: var(--ftv-panel); box-shadow: var(--ftv-shadow-sm); }
.ftv-artifact-timeline__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--ftv-muted); font-size: 10px; }
.ftv-artifact-timeline__track { display: flex; gap: 0; overflow-x: auto; padding: 2px 0 5px; }
.ftv-artifact-timeline__track button { position: relative; flex: 0 0 auto; min-width: 132px; max-width: 210px; display: grid; gap: 2px; padding: 9px 12px 5px; border: 0; border-radius: 8px; background: transparent; color: var(--ftv-text); text-align: left; }
.ftv-artifact-timeline__track button::before { position: absolute; top: 13px; right: 0; left: 0; height: 1px; background: var(--ftv-border-strong); content: ''; }
.ftv-artifact-timeline__track button i { position: relative; z-index: 1; width: 8px; height: 8px; border: 2px solid var(--ftv-brand); border-radius: 50%; background: var(--ftv-panel); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ftv-brand) 12%, transparent); }
.ftv-artifact-timeline__track button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; font-weight: 600; }
.ftv-artifact-timeline__track button small { color: var(--ftv-muted); font-size: 8px; }
.ftv-artifact-timeline__track button:hover { background: var(--ftv-soft); }
.ftv-artifact-timeline__track button.is-selected { background: var(--ftv-soft-strong); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ftv-brand) 30%, var(--ftv-border)); }
.ftv-artifact-workspace { display: grid; grid-template-columns: minmax(260px, .9fr) minmax(360px, 1.1fr); gap: 10px; align-items: start; min-width: 0; }
.ftv-artifact-browser { display: grid; gap: 7px; min-width: 0; align-content: start; }
.ftv-artifact-browser.is-grid { grid-template-columns: repeat(auto-fill, minmax(225px, 1fr)); }
.ftv-artifact-card { display: flex; align-items: flex-start; gap: 9px; width: 100%; min-width: 0; padding: 9px; border: 1px solid var(--ftv-border); border-radius: 11px; background: var(--ftv-panel); color: var(--ftv-text); text-align: left; box-shadow: var(--ftv-shadow-sm); transition: border-color var(--ftv-motion-fast), background var(--ftv-motion-fast), transform var(--ftv-motion-fast); }
.ftv-artifact-card:hover { border-color: color-mix(in srgb, var(--ftv-brand) 35%, var(--ftv-border)); background: color-mix(in srgb, var(--ftv-panel) 90%, var(--ftv-soft)); transform: translateY(-1px); }
.ftv-artifact-card.is-selected { border-color: color-mix(in srgb, var(--ftv-brand) 55%, var(--ftv-border)); background: var(--ftv-soft); box-shadow: 0 0 0 2px color-mix(in srgb, var(--ftv-brand) 14%, transparent), var(--ftv-shadow-sm); }
.ftv-artifact-card__icon { display: grid; place-items: center; flex: 0 0 auto; width: 31px; height: 31px; border: 1px solid color-mix(in srgb, var(--ftv-brand) 20%, var(--ftv-border)); border-radius: 9px; background: var(--ftv-soft); color: var(--ftv-brand-text); }
.ftv-artifact-card__icon.is-image, .ftv-artifact-card__icon.is-diagram { color: var(--ftv-success-text); background: var(--ftv-success-soft); }
.ftv-artifact-card__icon.is-video, .ftv-artifact-card__icon.is-audio { color: var(--ftv-warning-text); background: var(--ftv-warning-soft); }
.ftv-artifact-card__body { display: grid; gap: 4px; min-width: 0; flex: 1; }
.ftv-artifact-card__title { display: flex; align-items: center; justify-content: space-between; gap: 7px; min-width: 0; }
.ftv-artifact-card__title strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.ftv-artifact-card__meta { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; color: var(--ftv-muted); font-size: 9px; }
.ftv-artifact-card__meta span { display: inline-flex; align-items: center; gap: 3px; min-width: 0; }
.ftv-artifact-status { display: inline-flex; flex: 0 0 auto; align-items: center; min-height: 18px; padding: 1px 6px; border: 1px solid var(--ftv-border); border-radius: 999px; font-size: 8px; font-weight: 600; white-space: nowrap; }
.ftv-artifact-status.is-available, .ftv-artifact-status.is-updated { color: var(--ftv-success-text); background: var(--ftv-success-soft); border-color: color-mix(in srgb, var(--ftv-success) 25%, transparent); }
.ftv-artifact-status.is-deleted, .ftv-artifact-status.is-unavailable { color: var(--ftv-danger-text); background: var(--ftv-danger-soft); }
.ftv-artifact-status.is-unverified, .ftv-artifact-status.is-detected { color: var(--ftv-warning-text); background: var(--ftv-warning-soft); }
.ftv-artifact-more { justify-self: start; }
.ftv-artifact-detail { display: grid; gap: 9px; min-width: 0; padding: 11px; border: 1px solid var(--ftv-border); border-radius: var(--ftv-radius-md); background: var(--ftv-panel); box-shadow: var(--ftv-shadow-sm); }
.ftv-artifact-detail__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 9px; }
.ftv-artifact-detail__title { display: flex; align-items: flex-start; gap: 9px; min-width: 0; }
.ftv-artifact-detail__title h4 { margin: 2px 0 1px; overflow-wrap: anywhere; font-size: 14px; }
.ftv-artifact-detail__path { margin: 0; overflow-wrap: anywhere; color: var(--ftv-muted); font-size: 9px; }
.ftv-artifact-tabs { justify-self: start; }
.ftv-artifact-panel { display: grid; gap: 9px; min-width: 0; }
.ftv-artifact-preview__bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ftv-artifact-pre, .ftv-artifact-markdown, .ftv-diff__body { max-width: 100%; max-height: 420px; overflow: auto; border: 1px solid var(--ftv-border); border-radius: 9px; background: color-mix(in srgb, var(--ftv-bg) 55%, var(--ftv-panel)); }
.ftv-artifact-pre { margin: 0; padding: 11px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ftv-text); font: 10px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.ftv-artifact-markdown { padding: 11px 14px; color: var(--ftv-text); font-size: 11px; line-height: 1.65; }
.ftv-artifact-markdown h1, .ftv-artifact-markdown h2, .ftv-artifact-markdown h3, .ftv-artifact-markdown h4 { margin: .7em 0 .3em; line-height: 1.3; }
.ftv-artifact-markdown h1:first-child, .ftv-artifact-markdown h2:first-child { margin-top: 0; }
.ftv-artifact-markdown p { margin: .45em 0; }
.ftv-artifact-markdown ul { margin: .45em 0; padding-left: 1.4em; }
.ftv-artifact-markdown pre { overflow: auto; padding: 9px; border-radius: 7px; background: var(--ftv-bg); }
.ftv-artifact-markdown code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.ftv-artifact-image { display: block; max-width: 100%; max-height: 420px; margin: 0 auto; border: 1px solid var(--ftv-border); border-radius: 9px; background: #fff; object-fit: contain; }
.ftv-artifact-html-frame, .ftv-artifact-pdf-frame { width: 100%; height: 420px; border: 1px solid var(--ftv-border); border-radius: 9px; background: #fff; }
.ftv-artifact-audio { width: 100%; }
.ftv-artifact-video { width: 100%; max-height: 420px; border-radius: 9px; background: #000; }
.ftv-artifact-note { margin: 0; color: var(--ftv-muted); font-size: 10px; }
.ftv-test-summary { display: flex; gap: 7px; flex-wrap: wrap; }
.ftv-test-summary span { display: grid; gap: 1px; min-width: 74px; padding: 7px 10px; border: 1px solid var(--ftv-border); border-radius: 9px; background: color-mix(in srgb, var(--ftv-panel) 82%, var(--ftv-bg)); }
.ftv-test-summary strong { font-size: 17px; line-height: 1.1; }
.ftv-test-summary small { color: var(--ftv-muted); font-size: 8px; }
.ftv-test-summary .is-passed strong { color: var(--ftv-success-text); }
.ftv-test-summary .is-failed strong { color: var(--ftv-danger-text); }
.ftv-artifact-state { display: grid; place-items: center; gap: 6px; min-height: 160px; padding: 20px; border: 1px dashed var(--ftv-border-strong); border-radius: 11px; color: var(--ftv-muted); text-align: center; font-size: 10px; }
.ftv-artifact-state strong { color: var(--ftv-text); font-size: 12px; }
.ftv-artifact-state.is-error { color: var(--ftv-danger-text); border-color: color-mix(in srgb, var(--ftv-danger) 35%, var(--ftv-border)); background: var(--ftv-danger-soft); }
.ftv-artifact-versions { display: grid; gap: 6px; }
.ftv-artifact-version { display: grid; gap: 5px; padding: 8px; border: 1px solid var(--ftv-border); border-radius: 9px; background: color-mix(in srgb, var(--ftv-panel) 80%, var(--ftv-bg)); }
.ftv-artifact-version__head { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ftv-artifact-version p { margin: 0; color: var(--ftv-muted); font-size: 9px; }
.ftv-artifact-version__actions { display: flex; gap: 5px; flex-wrap: wrap; }
.ftv-artifact-diff-tools { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-top: 4px; border-top: 1px solid var(--ftv-border); }
.ftv-artifact-diff-tools .ftv-select { flex: 1 1 140px; }
.ftv-diff { display: grid; gap: 6px; min-width: 0; }
.ftv-diff__stats { display: flex; align-items: center; gap: 8px; font-size: 9px; }
.ftv-diff__stats .is-added { color: var(--ftv-success-text); }
.ftv-diff__stats .is-removed { color: var(--ftv-danger-text); }
.ftv-diff__body { padding: 5px 0; font: 9.5px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.ftv-diff__line { display: grid; grid-template-columns: 32px 32px minmax(0, 1fr); gap: 5px; padding: 0 8px; }
.ftv-diff__line.is-add { background: var(--ftv-success-soft); color: var(--ftv-success-text); }
.ftv-diff__line.is-remove { background: var(--ftv-danger-soft); color: var(--ftv-danger-text); }
.ftv-diff__line code { white-space: pre-wrap; overflow-wrap: anywhere; }
.ftv-diff__gutter { color: var(--ftv-muted); text-align: right; user-select: none; }
.ftv-artifact-provenance { display: grid; gap: 7px; }
.ftv-artifact-provenance__item { display: grid; gap: 6px; padding: 9px; border: 1px solid var(--ftv-border); border-radius: 9px; background: color-mix(in srgb, var(--ftv-panel) 82%, var(--ftv-bg)); }
.ftv-artifact-provenance__head { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ftv-confidence--verified { color: var(--ftv-success-text); background: var(--ftv-success-soft); }
.ftv-confidence--correlated { color: var(--ftv-warning-text); background: var(--ftv-warning-soft); }
.ftv-confidence--unverified { color: var(--ftv-danger-text); background: var(--ftv-danger-soft); }
.ftv-artifact-relations { display: grid; gap: 5px; }
.ftv-artifact-relation { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--ftv-muted); font-size: 9px; }
.ftv-related-artifacts { display: grid; gap: 5px; margin-top: 4px; padding-top: 8px; border-top: 1px solid var(--ftv-border); }
.ftv-related-artifact { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px; border: 1px solid var(--ftv-border); border-radius: 9px; background: var(--ftv-panel); color: var(--ftv-text); text-align: left; }
.ftv-related-artifact:hover { border-color: color-mix(in srgb, var(--ftv-brand) 35%, var(--ftv-border)); background: var(--ftv-soft); }
.ftv-related-artifact > span:nth-child(2) { display: grid; gap: 1px; min-width: 0; flex: 1; }
.ftv-related-artifact strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; }
.ftv-related-artifact small { color: var(--ftv-muted); font-size: 8px; }
@container ftv (max-width: 1100px) {
  .ftv-root .ftv-artifact-workspace { grid-template-columns: minmax(0, 1fr); }
  .ftv-root .ftv-artifact-detail { order: 1; }
  .ftv-root .ftv-artifact-browser { order: 2; }
}
@container ftv (max-width: 760px) {
  .ftv-root .ftv-artifact-center__head { flex-direction: column; }
  .ftv-root .ftv-artifact-center__meta { justify-content: flex-start; }
  .ftv-root .ftv-artifact-filters { align-items: stretch; }
  .ftv-root .ftv-artifact-filters .ftv-select { flex: 1 1 130px; }
  .ftv-root .ftv-artifact-search { flex-basis: 100%; }
  .ftv-root .ftv-artifact-browser.is-grid { grid-template-columns: minmax(0, 1fr); }
}
@container ftv (max-width: 520px) {
  .ftv-root .ftv-surface-switch { width: 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ftv-root .ftv-artifact-center__head { padding: 10px; }
  .ftv-root .ftv-artifact-filters { padding: 8px; }
  .ftv-root .ftv-artifact-date { flex: 1 1 130px; }
  .ftv-root .ftv-artifact-date input { width: 100%; }
  .ftv-root .ftv-artifact-detail { padding: 9px; }
  .ftv-root .ftv-artifact-detail__head { flex-direction: column; }
  .ftv-root .ftv-artifact-html-frame, .ftv-root .ftv-artifact-pdf-frame { height: 300px; }
  .ftv-root .ftv-diff__line { grid-template-columns: 24px 24px minmax(0, 1fr); gap: 3px; padding: 0 5px; }
}
@media (prefers-reduced-motion: reduce) {
  .ftv-root *, .ftv-root *::before, .ftv-root *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  .ftv-root .ftv-session:hover, .ftv-root .ftv-icon-btn:hover, .ftv-root .ftv-btn:hover, .ftv-root .ftv-flow-node:hover, .ftv-root .ftv-play-btn:hover { transform: none; }
}
@media (forced-colors: active) {
  .ftv-root button, .ftv-root .ftv-chip, .ftv-root .ftv-select, .ftv-root .ftv-search, .ftv-root .ftv-view-wrap, .ftv-root .ftv-flow-node, .ftv-root .ftv-session, .ftv-root .ftv-stat, .ftv-root .ftv-session-hero, .ftv-root .ftv-inspector, .ftv-root .ftv-playback, .ftv-root .ftv-facts, .ftv-root .ftv-detail-block { border: 1px solid ButtonText; }
  .ftv-root .ftv-segmented button.is-active { outline: 2px solid Highlight; outline-offset: -2px; }
  .ftv-root .ftv-flow-node.is-selected, .ftv-root .ftv-session.is-selected, .ftv-root .ftv-tree-row.is-selected, .ftv-root .ftv-timeline-row.is-selected { outline: 2px solid Highlight; outline-offset: 1px; }
}
`
