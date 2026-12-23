export const SHARED_STYLE_APPENDIX = `
.flowtask-dsh-scope {
  --background: var(--dsw-alias-bg-base);
  --foreground: var(--dsw-alias-label-primary);
  --card: var(--dsw-alias-bg-layer-1);
  --card-foreground: var(--dsw-alias-label-primary);
  --popover: var(--dsw-alias-bg-overlay);
  --popover-foreground: var(--dsw-alias-label-primary);
  --primary: var(--dsw-alias-brand-primary);
  --primary-foreground: #ffffff;
  --secondary: var(--dsw-alias-bg-layer-2);
  --secondary-foreground: var(--dsw-alias-label-primary);
  --muted: var(--dsw-alias-bg-layer-2);
  --muted-foreground: var(--dsw-alias-label-secondary);
  --accent: var(--dsw-alias-bg-layer-2);
  --accent-foreground: var(--dsw-alias-brand-primary);
  --destructive: var(--dsw-alias-state-error-primary);
  --destructive-foreground: #ffffff;
  --border: var(--dsw-alias-border-l1);
  --input: var(--dsw-alias-border-l2);
  --ring: var(--dsw-alias-brand-primary);
  --status-success: var(--dsw-alias-state-success-primary);
  --status-success-bg: var(--dsw-alias-bg-layer-2);
  --status-warning: var(--dsw-alias-state-warn-primary);
  --status-warning-bg: var(--dsw-alias-bg-layer-2);
  --status-danger: var(--dsw-alias-state-error-primary);
  --status-danger-bg: var(--dsw-alias-bg-layer-2);
  --status-info: var(--dsw-alias-brand-primary);
  --status-info-bg: var(--dsw-alias-bg-layer-2);
  --ts-color-brand-100: var(--dsw-alias-bg-layer-2);
  --ts-color-brand-300: var(--dsw-alias-brand-primary);
  --ts-color-brand-500: var(--dsw-alias-brand-primary);
  --ts-color-brand-600: var(--dsw-alias-brand-primary);
  --ts-color-brand-700: var(--dsw-alias-brand-primary);
  --ts-color-bg-canvas: var(--dsw-alias-bg-base);
  --ts-color-bg-surface: var(--dsw-alias-bg-layer-1);
  --ts-color-bg-raised: var(--dsw-alias-bg-layer-1);
  --ts-color-bg-sunken: var(--dsw-alias-bg-layer-2);
  --ts-color-bg-inverse: var(--dsw-alias-label-primary);
  --ts-color-text-primary: var(--dsw-alias-label-primary);
  --ts-color-text-secondary: var(--dsw-alias-label-primary);
  --ts-color-text-muted: var(--dsw-alias-label-secondary);
  --ts-color-text-inverse: var(--dsw-alias-bg-base);
  --ts-color-text-link: var(--dsw-alias-brand-primary);
  --ts-color-border-default: var(--dsw-alias-border-l1);
  --ts-color-border-strong: var(--dsw-alias-border-l2);
  --ts-color-border-subtle: var(--dsw-alias-border-l1);
  --ts-color-border-focus: var(--dsw-alias-brand-primary);
  --ts-color-action-primary: var(--dsw-alias-brand-primary);
  --ts-color-action-primary-hover: var(--dsw-alias-brand-primary);
  --ts-color-action-primary-text: #ffffff;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.flowtask-dsh-scope .ftwb-dsh-shell {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
}
.flowtask-dsh-scope .ftwb-dsh-stage {
  height: 100%;
  overflow: auto;
  padding: 32px;
}
.flowtask-dsh-scope .ftwb-dsh-workbench {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.flowtask-dsh-scope .ftwb-dsh-workbench > * {
  flex: 1;
  min-height: 0;
  height: 100%;
}
.flowtask-dsh-scope .ftwb-dsh-state {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  padding: 32px;
}
.flowtask-dsh-scope .ftwb-dsh-state__mark {
  width: 64px;
  height: 64px;
  color: var(--dsw-alias-brand-primary);
  margin-bottom: 6px;
}
.flowtask-dsh-scope .ftwb-dsh-eyebrow {
  margin: 0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: var(--dsw-alias-brand-primary);
}
.flowtask-dsh-scope .ftwb-dsh-state h2,
.flowtask-dsh-scope .ftwb-dsh-chooser h1 {
  margin: 0;
  font-size: 28px;
  line-height: 1.25;
  letter-spacing: -0.02em;
}
.flowtask-dsh-scope .ftwb-dsh-lead {
  margin: 0;
  max-width: 620px;
  line-height: 1.65;
  font-size: 14px;
  color: var(--dsw-alias-label-secondary);
}
.flowtask-dsh-scope .ftwb-dsh-footnote,
.flowtask-dsh-scope .ftwb-dsh-muted {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.flowtask-dsh-scope .ftwb-dsh-pairform {
  width: min(100%, 560px);
  margin-top: 12px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.flowtask-dsh-scope .ftwb-dsh-pairform label,
.flowtask-dsh-scope .ftwb-dsh-newstorm label {
  font-size: 13px;
  font-weight: 600;
}
.flowtask-dsh-scope .ftwb-dsh-pairrow {
  display: flex;
  gap: 8px;
}
.flowtask-dsh-scope .ftwb-dsh-pairrow input {
  flex: 1;
  min-width: 0;
}
.flowtask-dsh-scope .ftwb-dsh-pairform input,
.flowtask-dsh-scope .ftwb-dsh-pairform textarea,
.flowtask-dsh-scope .ftwb-dsh-newstorm input,
.flowtask-dsh-scope .ftwb-dsh-newstorm textarea {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  padding: 9px 11px;
  font: inherit;
  outline: none;
}
.flowtask-dsh-scope .ftwb-dsh-pairform input:focus-visible,
.flowtask-dsh-scope .ftwb-dsh-pairform textarea:focus-visible,
.flowtask-dsh-scope .ftwb-dsh-newstorm input:focus-visible,
.flowtask-dsh-scope .ftwb-dsh-newstorm textarea:focus-visible,
.flowtask-dsh-scope button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.flowtask-dsh-scope .ftwb-dsh-pairform textarea,
.flowtask-dsh-scope .ftwb-dsh-newstorm textarea {
  resize: vertical;
}
.flowtask-dsh-scope .ftwb-dsh-state button,
.flowtask-dsh-scope .ftwb-dsh-pairrow button,
.flowtask-dsh-scope .ftwb-dsh-newstorm button {
  border: 1px solid var(--dsw-alias-brand-primary);
  border-radius: 8px;
  background: var(--dsw-alias-brand-primary);
  color: #ffffff;
  padding: 9px 14px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.flowtask-dsh-scope button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.flowtask-dsh-scope .ftwb-dsh-state__actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.flowtask-dsh-scope .ftwb-dsh-linkbutton {
  background: transparent !important;
  color: var(--dsw-alias-brand-primary) !important;
  border-color: transparent !important;
}
.flowtask-dsh-scope .ftwb-dsh-message {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  max-width: 620px;
}
.flowtask-dsh-scope .ftwb-dsh-chooser {
  max-width: 1120px;
  margin: 0 auto;
}
.flowtask-dsh-scope .ftwb-dsh-chooser__head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24px;
  margin-bottom: 24px;
}
.flowtask-dsh-scope .ftwb-dsh-online {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  padding: 5px 9px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
}
.flowtask-dsh-scope .ftwb-dsh-online > span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-success-primary);
}
.flowtask-dsh-scope .ftwb-dsh-chooser__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 360px);
  gap: 24px;
  align-items: start;
}
.flowtask-dsh-scope .ftwb-dsh-chooser h2 {
  margin: 0 0 12px;
  font-size: 16px;
}
.flowtask-dsh-scope .ftwb-dsh-storms {
  display: grid;
  gap: 8px;
}
.flowtask-dsh-scope .ftwb-dsh-storm {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  text-align: left;
  padding: 13px 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.flowtask-dsh-scope .ftwb-dsh-storm:hover {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-layer-2);
}
.flowtask-dsh-scope .ftwb-dsh-storm__title {
  font-weight: 600;
  font-size: 14px;
}
.flowtask-dsh-scope .ftwb-dsh-storm__meta {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.flowtask-dsh-scope .ftwb-dsh-newstorm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 18px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
}
.flowtask-dsh-scope .ftwb-dsh-newstorm button {
  margin-top: 6px;
}
@media (max-width: 800px) {
  .flowtask-dsh-scope .ftwb-dsh-stage { padding: 20px; }
  .flowtask-dsh-scope .ftwb-dsh-chooser__grid { grid-template-columns: 1fr; }
  .flowtask-dsh-scope .ftwb-dsh-chooser__head { flex-direction: column; }
}
`
