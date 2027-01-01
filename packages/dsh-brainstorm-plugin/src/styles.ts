export const SHARED_STYLE_APPENDIX = `
/* ===== DSH Glass Studio: scoped tokens and shared host mapping ===== */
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
  --ftdsh-radius-sm: 10px;
  --ftdsh-radius-md: 14px;
  --ftdsh-radius-lg: 18px;
  --ftdsh-radius-xl: 24px;
  --ftdsh-surface-0: var(--dsw-alias-bg-base);
  --ftdsh-surface-1: var(--dsw-alias-bg-layer-1);
  --ftdsh-surface-2: var(--dsw-alias-bg-layer-2);
  --ftdsh-surface-raised: var(--dsw-alias-bg-overlay);
  --ftdsh-border: var(--dsw-alias-border-l1);
  --ftdsh-border-strong: var(--dsw-alias-border-l2);
  --ftdsh-brand: var(--dsw-alias-brand-primary);
  --ftdsh-on-brand: var(--ts-color-action-primary-text);
  --ftdsh-brand-soft: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-base));
  --ftdsh-brand-softer: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-base));
  --ftdsh-brand-line: color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent);
  --ftdsh-success: var(--dsw-alias-state-success-primary);
  --ftdsh-warning: var(--dsw-alias-state-warn-primary);
  --ftdsh-danger: var(--dsw-alias-state-error-primary);
  --ftdsh-success-text: color-mix(in srgb, var(--dsw-alias-state-success-primary) 52%, var(--dsw-alias-label-primary));
  --ftdsh-warning-text: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 52%, var(--dsw-alias-label-primary));
  --ftdsh-danger-text: color-mix(in srgb, var(--dsw-alias-state-error-primary) 60%, var(--dsw-alias-label-primary));
  --ftdsh-success-soft: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, var(--dsw-alias-bg-base));
  --ftdsh-warning-soft: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, var(--dsw-alias-bg-base));
  --ftdsh-danger-soft: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, var(--dsw-alias-bg-base));
  --ftdsh-rim: color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent);
  --ftdsh-shadow-color: color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
  --ftdsh-shadow-color-soft: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  --ftdsh-shadow: 0 1px 2px var(--ftdsh-shadow-color-soft), 0 18px 48px var(--ftdsh-shadow-color);
  --ftdsh-focus: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent);
  --ftdsh-motion-fast: 140ms;
  --ftdsh-motion: 220ms;
  --ftdsh-ease: cubic-bezier(.2,.7,.3,1);
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
  container-type: inline-size;
  container-name: ftdsh;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
}

.flowtask-dsh-scope .ftwb-dsh-shell.dark {
  --ftdsh-rim: color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent);
  --ftdsh-shadow-color: color-mix(in srgb, var(--dsw-alias-bg-base) 82%, transparent);
  --ftdsh-shadow-color-soft: color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent);
}

.flowtask-dsh-scope .ftwb-dsh-stage {
  flex: 1;
  min-height: 0;
  height: 100%;
  overflow: auto;
  padding: clamp(18px, 2.6cqw, 34px);
  background:
    radial-gradient(90% 70% at 0% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent), transparent 62%),
    radial-gradient(80% 60% at 100% 100%, color-mix(in srgb, var(--dsw-alias-state-success-primary) 7%, transparent), transparent 66%),
    var(--ftdsh-surface-0);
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

.flowtask-dsh-scope button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}

/* ===== DSH entry and state pages ===== */
.flowtask-dsh-scope .ftwb-dsh-statepage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(280px, .86fr) minmax(0, 1.14fr);
  align-items: stretch;
  gap: clamp(16px, 2.8cqw, 32px);
  padding: clamp(18px, 3.2cqw, 40px);
  overflow: auto;
  isolation: isolate;
  background:
    radial-gradient(90% 70% at 0% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 15%, transparent), transparent 62%),
    radial-gradient(80% 70% at 100% 100%, color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent), transparent 66%),
    var(--ftdsh-surface-0);
}

.flowtask-dsh-scope .ftwb-dsh-brandpane {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;
  min-height: 440px;
  padding: clamp(20px, 2.5cqw, 32px);
  overflow: hidden;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: var(--ftdsh-radius-xl);
  background:
    linear-gradient(155deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, var(--ftdsh-surface-1)), color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, var(--ftdsh-surface-1)) 46%, var(--ftdsh-surface-1));
  box-shadow: var(--ftdsh-shadow), inset 0 1px 0 var(--ftdsh-rim);
  animation: ftdsh-rise 280ms var(--ftdsh-ease) both;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane::before,
.flowtask-dsh-scope .ftwb-dsh-brandpane::after {
  position: absolute;
  z-index: 0;
  border-radius: 999px;
  pointer-events: none;
  content: '';
}

.flowtask-dsh-scope .ftwb-dsh-brandpane::before {
  top: -110px;
  right: -90px;
  width: 280px;
  height: 280px;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, transparent), transparent 74%);
}

.flowtask-dsh-scope .ftwb-dsh-brandpane::after {
  bottom: -130px;
  left: -110px;
  width: 300px;
  height: 300px;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent), transparent 74%);
}

.flowtask-dsh-scope .ftwb-dsh-brandpane > * {
  position: relative;
  z-index: 1;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__top {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-brandmark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 46px;
  height: 46px;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: 15px;
  background: linear-gradient(145deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, var(--ftdsh-surface-1)), color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--ftdsh-surface-1)));
  color: var(--dsw-alias-brand-primary);
  box-shadow: 0 8px 20px color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-brandmark__svg {
  width: 31px;
  height: 31px;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__eyebrow {
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .13em;
  line-height: 1.5;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__copy h1 {
  margin: 0 0 12px;
  color: var(--dsw-alias-label-primary);
  font-size: clamp(26px, 3.4cqw, 40px);
  font-weight: 700;
  letter-spacing: -.025em;
  line-height: 1.16;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__copy p {
  max-width: 34ch;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13.5px;
  line-height: 1.75;
}

.flowtask-dsh-scope .ftwb-dsh-constellation {
  display: block;
  flex: none;
  align-self: flex-end;
  width: min(100%, 360px);
  height: auto;
  margin: auto 0 0;
  color: var(--dsw-alias-brand-primary);
  opacity: .92;
  filter: drop-shadow(0 8px 16px color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent));
}

.flowtask-dsh-scope .ftwb-dsh-constellation__lines path {
  stroke: currentColor;
  stroke-linecap: round;
  stroke-width: 1.4;
  opacity: .26;
}

.flowtask-dsh-scope .ftwb-dsh-constellation__nodes circle {
  fill: currentColor;
  opacity: .9;
}

.flowtask-dsh-scope .ftwb-dsh-constellation__nodes .is-brand {
  fill: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ftwb-dsh-constellation__nodes .is-success {
  fill: var(--dsw-alias-state-success-primary);
}

.flowtask-dsh-scope .ftwb-dsh-constellation__nodes .is-warn {
  fill: var(--dsw-alias-state-warn-primary);
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__facts {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__facts li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.55;
}

.flowtask-dsh-scope .ftwb-dsh-brandpane__facts svg {
  flex: none;
  width: 15px;
  height: 15px;
  color: var(--dsw-alias-brand-primary);
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-actioncard {
  position: relative;
  align-self: center;
  justify-self: center;
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  max-width: 720px;
  min-width: 0;
  padding: clamp(22px, 3cqw, 40px);
  overflow: hidden;
  border: 1px solid var(--ftdsh-border);
  border-radius: var(--ftdsh-radius-xl);
  background:
    linear-gradient(180deg, var(--ftdsh-rim), transparent 120px),
    var(--ftdsh-surface-1);
  box-shadow: var(--ftdsh-shadow), inset 0 1px 0 var(--ftdsh-rim);
  animation: ftdsh-rise 280ms 40ms var(--ftdsh-ease) both;
}

.flowtask-dsh-scope .ftwb-dsh-actioncard::before {
  position: absolute;
  top: 0;
  right: 12%;
  left: 12%;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--ftdsh-brand-line), transparent);
  content: '';
}

.flowtask-dsh-scope .ftwb-dsh-actioncard__head {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-stateicon {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 50px;
  height: 50px;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: 16px;
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
  box-shadow: inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-stateicon[data-tone='warning'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 28%, transparent);
  background: var(--ftdsh-warning-soft);
  color: var(--ftdsh-warning-text);
}

.flowtask-dsh-scope .ftwb-dsh-stateicon[data-tone='danger'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, transparent);
  background: var(--ftdsh-danger-soft);
  color: var(--ftdsh-danger-text);
}

.flowtask-dsh-scope .ftwb-dsh-stateicon svg {
  width: 23px;
  height: 23px;
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-eyebrow {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 3px;
  color: var(--dsw-alias-brand-primary);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .13em;
  line-height: 1.5;
}

.flowtask-dsh-scope .ftwb-dsh-eyebrow svg {
  width: 14px;
  height: 14px;
  stroke-width: 1.9;
}

.flowtask-dsh-scope .ftwb-dsh-actioncard h2 {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: clamp(24px, 2.5cqw, 32px);
  font-weight: 700;
  letter-spacing: -.02em;
  line-height: 1.2;
}

.flowtask-dsh-scope .ftwb-dsh-lead {
  max-width: 64ch;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 14px;
  line-height: 1.72;
}

.flowtask-dsh-scope .ftwb-dsh-steps {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.flowtask-dsh-scope .ftwb-dsh-steps li {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 11px;
  padding: 12px 13px;
  border: 1px solid var(--ftdsh-border);
  border-radius: var(--ftdsh-radius-md);
  background: color-mix(in srgb, var(--ftdsh-surface-2) 66%, transparent);
}

.flowtask-dsh-scope .ftwb-dsh-steps__num {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: 9px;
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

.flowtask-dsh-scope .ftwb-dsh-steps strong {
  display: block;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.45;
}

.flowtask-dsh-scope .ftwb-dsh-steps p {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.65;
}

.flowtask-dsh-scope .ftwb-dsh-pairform {
  display: grid;
  gap: 7px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-pairform label,
.flowtask-dsh-scope .ftwb-dsh-field label {
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-weight: 650;
  line-height: 1.45;
}

.flowtask-dsh-scope .ftwb-dsh-pairrow {
  display: flex;
  align-items: stretch;
  gap: 10px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-codeinput,
.flowtask-dsh-scope .ftwb-dsh-field input,
.flowtask-dsh-scope .ftwb-dsh-field textarea {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--ftdsh-border-strong);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ftdsh-surface-2) 72%, var(--ftdsh-surface-1));
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.6;
  outline: none;
  box-shadow: inset 0 1px 2px var(--ftdsh-shadow-color-soft);
  transition: border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease), background var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ftwb-dsh-codeinput {
  flex: 1;
  height: 46px;
  padding: 0 14px;
  font-family: var(--ts-font-mono);
  font-size: 14px;
  letter-spacing: .02em;
}

.flowtask-dsh-scope .ftwb-dsh-field input {
  height: 44px;
  padding: 0 12px;
}

.flowtask-dsh-scope .ftwb-dsh-field textarea {
  min-height: 112px;
  padding: 10px 12px;
  resize: vertical;
}

.flowtask-dsh-scope .ftwb-dsh-codeinput::placeholder,
.flowtask-dsh-scope .ftwb-dsh-field input::placeholder,
.flowtask-dsh-scope .ftwb-dsh-field textarea::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 1;
}

.flowtask-dsh-scope .ftwb-dsh-codeinput:hover,
.flowtask-dsh-scope .ftwb-dsh-field input:hover,
.flowtask-dsh-scope .ftwb-dsh-field textarea:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, var(--ftdsh-border-strong));
}

.flowtask-dsh-scope .ftwb-dsh-codeinput:focus-visible,
.flowtask-dsh-scope .ftwb-dsh-field input:focus-visible,
.flowtask-dsh-scope .ftwb-dsh-field textarea:focus-visible {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--ftdsh-surface-1);
  box-shadow: var(--ftdsh-focus);
  outline: none;
}

.flowtask-dsh-scope .ftwb-dsh-primary,
.flowtask-dsh-scope .ftwb-dsh-secondary,
.flowtask-dsh-scope .ftwb-dsh-linkbutton {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  flex: none;
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 11px;
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  transition: transform var(--ftdsh-motion-fast) var(--ftdsh-ease), border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), background var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease), filter var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ftwb-dsh-primary {
  min-height: 46px;
  padding: 0 18px;
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 72%, var(--dsw-alias-label-primary));
  background: linear-gradient(135deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 78%, var(--dsw-alias-label-primary)));
  color: var(--ftdsh-on-brand);
  box-shadow: 0 8px 20px color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent), inset 0 1px 0 color-mix(in srgb, var(--ftdsh-on-brand) 26%, transparent);
}

.flowtask-dsh-scope .ftwb-dsh-primary:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.04);
  box-shadow: 0 11px 24px color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent), inset 0 1px 0 color-mix(in srgb, var(--ftdsh-on-brand) 30%, transparent);
}

.flowtask-dsh-scope .ftwb-dsh-primary:active:not(:disabled),
.flowtask-dsh-scope .ftwb-dsh-secondary:active:not(:disabled),
.flowtask-dsh-scope .ftwb-dsh-linkbutton:active:not(:disabled) {
  transform: translateY(0) scale(.99);
}

.flowtask-dsh-scope .ftwb-dsh-primary--wide {
  width: 100%;
  margin-top: 2px;
}

.flowtask-dsh-scope .ftwb-dsh-secondary {
  min-height: 38px;
  border-color: var(--ftdsh-border-strong);
  background: var(--ftdsh-surface-1);
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-secondary:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 34%, var(--ftdsh-border-strong));
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ftwb-dsh-linkbutton {
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  box-shadow: none;
}

.flowtask-dsh-scope .ftwb-dsh-linkbutton:hover:not(:disabled) {
  background: var(--ftdsh-brand-soft);
}

.flowtask-dsh-scope .ftwb-dsh-primary:disabled,
.flowtask-dsh-scope .ftwb-dsh-secondary:disabled,
.flowtask-dsh-scope .ftwb-dsh-linkbutton:disabled {
  opacity: .48;
  cursor: not-allowed;
  filter: none;
  transform: none;
  box-shadow: none;
}

.flowtask-dsh-scope .ftwb-dsh-primary svg,
.flowtask-dsh-scope .ftwb-dsh-secondary svg,
.flowtask-dsh-scope .ftwb-dsh-linkbutton svg {
  flex: none;
  width: 16px;
  height: 16px;
  stroke-width: 1.9;
}

.flowtask-dsh-scope .ftwb-dsh-stateactions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 9px;
  margin-top: 2px;
}

.flowtask-dsh-scope .ftwb-dsh-message {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 100%;
  margin: 0;
  padding: 11px 13px;
  border: 1px solid var(--ftdsh-border);
  border-radius: 12px;
  background: var(--ftdsh-surface-2);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.58;
  overflow-wrap: anywhere;
}

.flowtask-dsh-scope .ftwb-dsh-message > svg {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  stroke-width: 1.9;
}

.flowtask-dsh-scope .ftwb-dsh-message[data-tone='success'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, var(--ftdsh-border));
  background: var(--ftdsh-success-soft);
}

.flowtask-dsh-scope .ftwb-dsh-message[data-tone='success'] > svg {
  color: var(--ftdsh-success-text);
}

.flowtask-dsh-scope .ftwb-dsh-message[data-tone='warning'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, var(--ftdsh-border));
  background: var(--ftdsh-warning-soft);
}

.flowtask-dsh-scope .ftwb-dsh-message[data-tone='warning'] > svg {
  color: var(--ftdsh-warning-text);
}

.flowtask-dsh-scope .ftwb-dsh-message[data-tone='error'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, var(--ftdsh-border));
  background: var(--ftdsh-danger-soft);
}

.flowtask-dsh-scope .ftwb-dsh-message[data-tone='error'] > svg {
  color: var(--ftdsh-danger-text);
}

.flowtask-dsh-scope .ftwb-dsh-actioncard__foot {
  padding-top: 14px;
  border-top: 1px solid var(--ftdsh-border);
}

.flowtask-dsh-scope .ftwb-dsh-footnote {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}

.flowtask-dsh-scope .ftwb-dsh-footnote svg {
  flex: none;
  width: 14px;
  height: 14px;
  margin-top: 2px;
  color: var(--dsw-alias-brand-primary);
  stroke-width: 1.8;
}

/* ===== DSH storm lobby ===== */
.flowtask-dsh-scope .ftwb-dsh-chooser {
  display: grid;
  gap: 22px;
  width: 100%;
  max-width: 1160px;
  margin: 0 auto;
  padding-bottom: 8px;
}

.flowtask-dsh-scope .ftwb-dsh-lobbyhero {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding: 4px 3px 0;
  animation: ftdsh-rise 260ms var(--ftdsh-ease) both;
}

.flowtask-dsh-scope .ftwb-dsh-lobbyhero__copy {
  min-width: 0;
  flex: 1 1 360px;
}

.flowtask-dsh-scope .ftwb-dsh-lobbyhero__copy .ftwb-dsh-eyebrow {
  margin-bottom: 9px;
}

.flowtask-dsh-scope .ftwb-dsh-lobbyhero h1 {
  margin: 0 0 10px;
  color: var(--dsw-alias-label-primary);
  font-size: clamp(28px, 3.3cqw, 40px);
  font-weight: 700;
  letter-spacing: -.025em;
  line-height: 1.16;
}

.flowtask-dsh-scope .ftwb-dsh-lobbyhero .ftwb-dsh-lead {
  max-width: 56ch;
  font-size: 13.5px;
  line-height: 1.7;
}

.flowtask-dsh-scope .ftwb-dsh-lobbyhero__status {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
}

.flowtask-dsh-scope .ftwb-dsh-online {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 11px;
  border: 1px solid var(--ftdsh-border);
  border-radius: 999px;
  background: var(--ftdsh-surface-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  box-shadow: inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-online > span {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--dsw-alias-state-success-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent);
}

.flowtask-dsh-scope .ftwb-dsh-summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 7px;
  margin: 0;
}

.flowtask-dsh-scope .ftwb-dsh-summary > div {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 7px 11px;
  border: 1px solid var(--ftdsh-border);
  border-radius: 999px;
  background: var(--ftdsh-surface-1);
  box-shadow: inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-summary dt {
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.3;
}

.flowtask-dsh-scope .ftwb-dsh-summary dd {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1.2;
}

.flowtask-dsh-scope .ftwb-dsh-chooser__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
  align-items: start;
  gap: 20px;
}

.flowtask-dsh-scope .ftwb-dsh-canvases {
  min-width: 0;
  animation: ftdsh-rise 280ms 50ms var(--ftdsh-ease) both;
}

.flowtask-dsh-scope .ftwb-dsh-sectionhead {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  margin-bottom: 12px;
}

.flowtask-dsh-scope .ftwb-dsh-sectionhead__main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-sectionicon {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--ftdsh-border);
  border-radius: 11px;
  background: var(--ftdsh-surface-1);
  color: var(--dsw-alias-brand-primary);
  box-shadow: inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-sectionicon[data-tone='brand'] {
  border-color: var(--ftdsh-brand-line);
  background: var(--ftdsh-brand-soft);
}

.flowtask-dsh-scope .ftwb-dsh-sectionicon svg {
  width: 17px;
  height: 17px;
  stroke-width: 1.85;
}

.flowtask-dsh-scope .ftwb-dsh-sectionhead h2 {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  font-weight: 650;
  line-height: 1.3;
}

.flowtask-dsh-scope .ftwb-dsh-sectionhead p {
  margin: 2px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.45;
}

.flowtask-dsh-scope .ftwb-dsh-count {
  padding: 4px 9px;
  border: 1px solid var(--ftdsh-border);
  border-radius: 999px;
  background: var(--ftdsh-surface-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.4;
  white-space: nowrap;
}

.flowtask-dsh-scope .ftwb-dsh-storms {
  display: grid;
  gap: 10px;
}

.flowtask-dsh-scope .ftwb-dsh-storm {
  position: relative;
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 28px;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
  padding: 14px 14px 14px 18px;
  overflow: hidden;
  border: 1px solid var(--ftdsh-border);
  border-radius: var(--ftdsh-radius-md);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--ftdsh-surface-1)), var(--ftdsh-surface-1) 48%);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  box-shadow: 0 1px 2px var(--ftdsh-shadow-color-soft), inset 0 1px 0 var(--ftdsh-rim);
  transition: transform var(--ftdsh-motion-fast) var(--ftdsh-ease), border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease), background var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ftwb-dsh-storm::before {
  position: absolute;
  top: 14px;
  bottom: 14px;
  left: 0;
  width: 3px;
  border-radius: 0 4px 4px 0;
  background: var(--dsw-alias-brand-primary);
  content: '';
}

.flowtask-dsh-scope .ftwb-dsh-storm[data-status='archived'] {
  background: color-mix(in srgb, var(--ftdsh-surface-2) 68%, var(--ftdsh-surface-1));
}

.flowtask-dsh-scope .ftwb-dsh-storm[data-status='archived']::before {
  background: var(--dsw-alias-label-secondary);
  opacity: .5;
}

.flowtask-dsh-scope .ftwb-dsh-storm:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 42%, var(--ftdsh-border));
  box-shadow: 0 12px 26px var(--ftdsh-shadow-color), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ftwb-dsh-storm:active {
  transform: translateY(0) scale(.996);
}

.flowtask-dsh-scope .ftwb-dsh-storm__icon {
  display: inline-grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: 12px;
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ftwb-dsh-storm[data-status='archived'] .ftwb-dsh-storm__icon {
  border-color: var(--ftdsh-border);
  background: var(--ftdsh-surface-2);
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ftwb-dsh-storm__icon svg {
  width: 19px;
  height: 19px;
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-storm__main {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-storm__top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6px 8px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-storm__title {
  display: -webkit-box;
  flex: 1 1 160px;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: 14.5px;
  font-weight: 650;
  line-height: 1.4;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.flowtask-dsh-scope .ftwb-dsh-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 2px 8px;
  border: 1px solid var(--ftdsh-border);
  border-radius: 999px;
  background: var(--ftdsh-surface-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.5;
  white-space: nowrap;
}

.flowtask-dsh-scope .ftwb-dsh-badge[data-tone='success'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 26%, var(--ftdsh-border));
  background: var(--ftdsh-success-soft);
  color: var(--ftdsh-success-text);
}

.flowtask-dsh-scope .ftwb-dsh-badge[data-tone='warning'] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 26%, var(--ftdsh-border));
  background: var(--ftdsh-warning-soft);
  color: var(--ftdsh-warning-text);
}

.flowtask-dsh-scope .ftwb-dsh-storm__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.55;
}

.flowtask-dsh-scope .ftwb-dsh-dot {
  color: var(--dsw-alias-label-secondary);
  opacity: .55;
}

.flowtask-dsh-scope .ftwb-dsh-pending {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent);
  border-radius: 999px;
  background: var(--ftdsh-warning-soft);
  color: var(--ftdsh-warning-text);
  font-size: 11.5px;
  font-weight: 650;
}

.flowtask-dsh-scope .ftwb-dsh-pending .ftwb-dsh-dot {
  color: inherit;
  opacity: .7;
}

.flowtask-dsh-scope .ftwb-dsh-storm__time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.flowtask-dsh-scope .ftwb-dsh-storm__time svg {
  width: 13px;
  height: 13px;
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-storm__go {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  color: var(--dsw-alias-label-secondary);
  transition: transform var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease), background var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ftwb-dsh-storm__go svg {
  width: 17px;
  height: 17px;
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-storm:hover .ftwb-dsh-storm__go {
  transform: translateX(2px);
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ftwb-dsh-skeletons {
  display: grid;
  gap: 10px;
}

.flowtask-dsh-scope .ftwb-dsh-skeleton {
  height: 82px;
  border: 1px solid var(--ftdsh-border);
  border-radius: var(--ftdsh-radius-md);
  background: linear-gradient(100deg, var(--ftdsh-surface-2) 20%, color-mix(in srgb, var(--ftdsh-surface-1) 76%, var(--ftdsh-brand-soft)) 40%, var(--ftdsh-surface-2) 60%);
  background-size: 220% 100%;
  animation: ftdsh-shimmer 1.6s ease-in-out infinite;
}

.flowtask-dsh-scope .ftwb-dsh-empty {
  display: grid;
  justify-items: center;
  gap: 7px;
  padding: 36px 20px;
  border: 1px dashed var(--ftdsh-border-strong);
  border-radius: var(--ftdsh-radius-lg);
  background: color-mix(in srgb, var(--ftdsh-surface-1) 76%, transparent);
  text-align: center;
}

.flowtask-dsh-scope .ftwb-dsh-empty__icon {
  display: inline-grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin-bottom: 3px;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: 15px;
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ftwb-dsh-empty__icon svg {
  width: 22px;
  height: 22px;
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-empty h3 {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  font-weight: 650;
  line-height: 1.4;
}

.flowtask-dsh-scope .ftwb-dsh-empty p {
  max-width: 320px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.65;
}

.flowtask-dsh-scope .ftwb-dsh-inlinealert {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, var(--ftdsh-border));
  border-radius: var(--ftdsh-radius-md);
  background: var(--ftdsh-danger-soft);
}

.flowtask-dsh-scope .ftwb-dsh-inlinealert > svg {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  color: var(--ftdsh-danger-text);
  stroke-width: 1.9;
}

.flowtask-dsh-scope .ftwb-dsh-inlinealert > div {
  flex: 1;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-inlinealert strong {
  display: block;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.45;
}

.flowtask-dsh-scope .ftwb-dsh-inlinealert p {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.flowtask-dsh-scope .ftwb-dsh-newstorm {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  padding: 20px;
  overflow: hidden;
  border: 1px solid var(--ftdsh-border);
  border-radius: var(--ftdsh-radius-lg);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, var(--ftdsh-surface-1)), var(--ftdsh-surface-1) 170px);
  box-shadow: var(--ftdsh-shadow), inset 0 1px 0 var(--ftdsh-rim);
  animation: ftdsh-rise 280ms 90ms var(--ftdsh-ease) both;
}

.flowtask-dsh-scope .ftwb-dsh-newstorm::before {
  position: absolute;
  top: 0;
  right: 14%;
  left: 14%;
  height: 2px;
  border-radius: 0 0 4px 4px;
  background: linear-gradient(90deg, transparent, var(--dsw-alias-brand-primary), transparent);
  opacity: .55;
  content: '';
}

.flowtask-dsh-scope .ftwb-dsh-newstorm .ftwb-dsh-sectionhead {
  margin-bottom: 0;
}

.flowtask-dsh-scope .ftwb-dsh-field {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.flowtask-dsh-scope .ftwb-dsh-field__label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.flowtask-dsh-scope .ftwb-dsh-field__label span {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  white-space: nowrap;
}

.flowtask-dsh-scope .ftwb-dsh-composerhint {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.55;
}

.flowtask-dsh-scope .ftwb-dsh-formhint {
  margin: -4px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.55;
}

.flowtask-dsh-scope .ftwb-dsh-composerhint svg {
  flex: none;
  width: 13px;
  height: 13px;
  color: var(--dsw-alias-brand-primary);
  stroke-width: 1.8;
}

.flowtask-dsh-scope .ftwb-dsh-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* ===== DSH-scoped workbench appearance ===== */
.flowtask-dsh-scope .ft-stormpage {
  --ft-canvas-bg: color-mix(in srgb, var(--dsw-alias-bg-base) 94%, var(--dsw-alias-brand-primary) 6%);
  --ft-canvas-border: var(--dsw-alias-border-l1);
  --ft-canvas-dot: color-mix(in srgb, var(--dsw-alias-border-l2) 58%, transparent);
  --ft-canvas-edge: color-mix(in srgb, var(--dsw-alias-label-secondary) 46%, transparent);
  --ft-canvas-edge-muted: color-mix(in srgb, var(--dsw-alias-label-secondary) 26%, transparent);
  --ft-canvas-root: var(--dsw-alias-label-primary);
  --ft-canvas-root-soft: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, var(--dsw-alias-bg-layer-1));
  --ft-canvas-minimap: var(--dsw-alias-bg-layer-1);
  --ft-canvas-minimap-mask: color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent);
  --ft-canvas-minimap-node: var(--dsw-alias-label-secondary);
  --ft-node-surface: var(--dsw-alias-bg-layer-1);
  --ft-node-border: color-mix(in srgb, var(--dsw-alias-border-l1) 76%, var(--dsw-alias-brand-primary) 24%);
  --ft-node-shadow: 0 1px 2px var(--ftdsh-shadow-color-soft), 0 8px 22px var(--ftdsh-shadow-color);
  --ft-branch-1-soft: color-mix(in srgb, var(--ft-branch-1) 12%, var(--ft-node-surface));
  --ft-branch-2-soft: color-mix(in srgb, var(--ft-branch-2) 12%, var(--ft-node-surface));
  --ft-branch-3-soft: color-mix(in srgb, var(--ft-branch-3) 12%, var(--ft-node-surface));
  --ft-branch-4-soft: color-mix(in srgb, var(--ft-branch-4) 12%, var(--ft-node-surface));
  --ft-branch-5-soft: color-mix(in srgb, var(--ft-branch-5) 12%, var(--ft-node-surface));
  --ft-branch-6-soft: color-mix(in srgb, var(--ft-branch-6) 12%, var(--ft-node-surface));
  padding: clamp(10px, 1.4cqw, 16px);
  gap: 12px;
  isolation: isolate;
  background:
    radial-gradient(100% 75% at 0% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent), transparent 60%),
    radial-gradient(90% 70% at 100% 100%, color-mix(in srgb, var(--dsw-alias-state-success-primary) 7%, transparent), transparent 65%),
    var(--dsw-alias-bg-base);
}

.flowtask-dsh-scope .ft-stormpage .ft-stormhead {
  padding: 14px 16px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 18px;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1)), var(--dsw-alias-bg-layer-1) 42%);
  box-shadow: var(--ftdsh-shadow), inset 0 1px 0 var(--ftdsh-rim);
  animation: ftdsh-rise 240ms var(--ftdsh-ease) both;
}

.flowtask-dsh-scope .ft-stormpage .ft-backlink {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid transparent;
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  transition: border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), background var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ft-backlink:hover {
  border-color: var(--ftdsh-brand-line);
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-backlink .ts-icon {
  width: 14px;
  height: 14px;
}

.flowtask-dsh-scope .ft-stormpage .ft-stormhead-title h2 {
  color: var(--dsw-alias-label-primary);
  font-size: clamp(20px, 2.1cqw, 26px);
  font-weight: 700;
  letter-spacing: -.02em;
  line-height: 1.2;
}

.flowtask-dsh-scope .ft-stormpage .ft-btnrow {
  gap: 8px;
}

.flowtask-dsh-scope .ft-stormpage .ts-btn {
  border-radius: 10px;
  font-weight: 600;
  transition: transform var(--ftdsh-motion-fast) var(--ftdsh-ease), border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), background var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease), filter var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--sm {
  height: 30px;
  padding: 0 11px;
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--primary {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 72%, var(--dsw-alias-label-primary));
  background: linear-gradient(135deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 78%, var(--dsw-alias-label-primary)));
  color: var(--ftdsh-on-brand);
  box-shadow: 0 6px 14px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent), inset 0 1px 0 color-mix(in srgb, var(--ftdsh-on-brand) 26%, transparent);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--primary:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.04);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--secondary {
  border-color: var(--ftdsh-border-strong);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--secondary:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 34%, var(--ftdsh-border-strong));
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--ghost {
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--ghost:hover:not(:disabled) {
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn--danger {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 70%, var(--dsw-alias-label-primary));
  background: linear-gradient(135deg, var(--dsw-alias-state-error-primary), color-mix(in srgb, var(--dsw-alias-state-error-primary) 78%, var(--dsw-alias-label-primary)));
  color: var(--ftdsh-on-brand);
  box-shadow: 0 6px 14px color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent), inset 0 1px 0 color-mix(in srgb, var(--ftdsh-on-brand) 22%, transparent);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn:active:not(:disabled) {
  transform: translateY(0) scale(.99);
}

.flowtask-dsh-scope .ft-stormpage .ts-btn:disabled {
  opacity: .46;
  transform: none;
  filter: none;
  box-shadow: none;
}

.flowtask-dsh-scope .ft-stormpage .ts-icon-btn {
  border-radius: 8px;
  transition: background var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease), transform var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ts-icon-btn:hover:not(:disabled) {
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-stormpage .ts-icon-btn:active:not(:disabled) {
  transform: scale(.96);
}

.flowtask-dsh-scope .ft-stormpage .ft-toolbar {
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background:
    linear-gradient(180deg, var(--ftdsh-rim), transparent 70%),
    var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px var(--ftdsh-shadow-color-soft), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ft-toolbar-group {
  gap: 7px;
}

.flowtask-dsh-scope .ft-stormpage .ft-toolbar .ts-btn {
  height: 32px;
  border-radius: 999px;
}

.flowtask-dsh-scope .ft-stormpage .ft-toolbar .ft-tiny.ft-muted {
  padding: 3px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.45;
}

.flowtask-dsh-scope .ft-stormpage .ft-searchbox {
  flex: 0 1 240px;
  width: 240px;
}

.flowtask-dsh-scope .ft-stormpage .ft-toolbar .ft-searchbox__input {
  height: 34px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 1px 2px var(--ftdsh-shadow-color-soft);
}

.flowtask-dsh-scope .ft-stormpage .ft-toolbar .ft-searchbox__input:focus-visible {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: var(--ftdsh-focus);
  outline: none;
}

.flowtask-dsh-scope .ft-stormpage .ft-stormbody {
  gap: 14px;
}

.flowtask-dsh-scope .ft-stormpage .ft-graphscroll {
  overflow: hidden;
  border: 1px solid var(--ft-canvas-border);
  border-radius: 18px;
  background: var(--ft-canvas-bg);
  box-shadow: var(--ftdsh-shadow), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap {
  border-radius: inherit;
  background:
    radial-gradient(85% 70% at 12% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent), transparent 62%),
    radial-gradient(70% 65% at 100% 100%, color-mix(in srgb, var(--dsw-alias-state-success-primary) 6%, transparent), transparent 65%),
    var(--ft-canvas-bg);
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap .react-flow {
  background: transparent;
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap .react-flow__minimap {
  overflow: hidden;
  border: 1px solid var(--ft-canvas-border);
  border-radius: 14px;
  background: var(--ft-canvas-minimap);
  box-shadow: var(--ftdsh-shadow);
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap .react-flow__controls {
  overflow: hidden;
  border: 1px solid var(--ft-canvas-border);
  border-radius: 12px;
  box-shadow: var(--ftdsh-shadow);
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap .react-flow__controls-button {
  border-bottom-color: var(--ft-canvas-border);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap .react-flow__controls-button:hover {
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node {
  border: 1px solid var(--ft-node-border);
  border-radius: 16px;
  background:
    linear-gradient(145deg, var(--ft-node-tint) 0, var(--ft-node-surface) 46%, var(--ft-node-surface) 100%);
  box-shadow: var(--ft-node-shadow), inset 0 1px 0 var(--ftdsh-rim);
  transition: transform 160ms var(--ftdsh-ease), border-color 160ms var(--ftdsh-ease), box-shadow 160ms var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--ft-node-accent) 42%, var(--ft-node-border));
  box-shadow: 0 2px 4px var(--ftdsh-shadow-color-soft), 0 14px 30px var(--ftdsh-shadow-color), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node::before {
  top: 14px;
  bottom: 14px;
  width: 4px;
  border-radius: 0 999px 999px 0;
  background: linear-gradient(180deg, var(--ft-node-accent), color-mix(in srgb, var(--ft-node-accent) 42%, transparent));
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node[data-status='proposed'] {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--ftdsh-warning-text) 82%, var(--ft-node-border));
  background:
    linear-gradient(145deg, var(--ftdsh-warning-soft) 0, var(--ft-node-surface) 58%);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node[data-status='rejected'] .ft-mind-node__body {
  color: var(--dsw-alias-label-secondary);
  opacity: .72;
  text-decoration-color: color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, transparent);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node[data-status='merged'] {
  filter: saturate(.6);
  opacity: .88;
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node[data-selected='true'] {
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, transparent), 0 12px 28px var(--ftdsh-shadow-color), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__type {
  gap: 5px;
  padding: 2px 7px 2px 5px;
  border: 1px solid color-mix(in srgb, var(--ft-node-accent) 22%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--ft-node-accent) 11%, var(--ft-node-surface));
  color: var(--dsw-alias-label-primary);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .02em;
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__icon {
  color: var(--ft-node-accent);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__root {
  border-color: var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__body {
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__meta {
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__actions .ts-icon-btn {
  border-radius: 8px;
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__actions .ts-icon-btn[title='采纳'] {
  color: var(--ftdsh-success-text) !important;
}

.flowtask-dsh-scope .ft-stormpage .ft-mind-node__actions .ts-icon-btn[title='拒绝'] {
  color: var(--ftdsh-danger-text) !important;
}

.flowtask-dsh-scope .ft-stormpage .ft-mindmap .ft-mind-handle {
  border-color: var(--ft-node-surface);
  background: var(--ft-node-accent);
}

.flowtask-dsh-scope .ft-stormpage .ft-stormaside {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 18px;
  background:
    linear-gradient(180deg, var(--ftdsh-rim), transparent 120px),
    var(--dsw-alias-bg-layer-1);
  box-shadow: var(--ftdsh-shadow), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress {
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, var(--dsw-alias-bg-layer-1)), var(--dsw-alias-bg-layer-1) 72%);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-kicker {
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .1em;
  text-transform: uppercase;
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-readonly {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-stages {
  gap: 4px;
}

.flowtask-dsh-scope .ft-stormpage .ft-stagepill {
  height: 28px;
  border: 1px solid transparent;
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  font-weight: 600;
  transition: background var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease), border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ft-stagepill--done {
  border-color: var(--dsw-alias-border-l1);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-stagepill--active {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 72%, var(--dsw-alias-label-primary));
  background: linear-gradient(135deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 78%, var(--dsw-alias-label-primary)));
  color: var(--ftdsh-on-brand);
  box-shadow: 0 4px 10px color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-stages .ts-icon {
  width: 12px;
  height: 12px;
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-note {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.55;
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-drift {
  padding: 9px 11px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-drift--dirty {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, var(--dsw-alias-border-l1));
  background: var(--ftdsh-warning-soft);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-drift .ts-icon {
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-drift--dirty .ts-icon {
  color: var(--ftdsh-warning-text);
}

.flowtask-dsh-scope .ft-stormpage .ft-progress-undo {
  justify-self: start;
}

.flowtask-dsh-scope .ft-stormpage .ft-asidetabs {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 2px;
  margin: 10px 12px 0;
  padding: 3px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2);
}

.flowtask-dsh-scope .ft-stormpage .ft-asidetabs .ts-tab {
  min-width: 0;
  padding: 8px 4px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 550;
  line-height: 1.4;
  text-align: center;
  transition: background var(--ftdsh-motion-fast) var(--ftdsh-ease), color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ft-asidetabs .ts-tab:hover {
  color: var(--dsw-alias-label-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-asidetabs .ts-tab--active {
  border-bottom-color: transparent;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-brand-primary);
  font-weight: 650;
  box-shadow: 0 1px 2px var(--ftdsh-shadow-color-soft), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ft-stormpage .ft-asidepanel {
  padding: 14px;
}

.flowtask-dsh-scope .ft-stormpage .ft-asideinner {
  gap: 12px;
}

.flowtask-dsh-scope .ft-stormpage .ft-asidnote {
  padding: 11px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 68%, transparent);
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-proposal {
  padding: 13px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background:
    linear-gradient(180deg, var(--ftdsh-rim), transparent 80px),
    var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px var(--ftdsh-shadow-color-soft);
  transition: border-color var(--ftdsh-motion-fast) var(--ftdsh-ease), box-shadow var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ft-proposal:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, var(--dsw-alias-border-l1));
  box-shadow: 0 8px 18px var(--ftdsh-shadow-color-soft);
}

.flowtask-dsh-scope .ft-stormpage .ft-proposal--proposed {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 72%, var(--dsw-alias-border-l1));
  background:
    linear-gradient(180deg, var(--ftdsh-warning-soft), var(--dsw-alias-bg-layer-1) 78%);
}

.flowtask-dsh-scope .ft-stormpage .ft-proposal p {
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-proposal-meta {
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-version {
  padding: 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 68%, var(--dsw-alias-bg-layer-1));
}

.flowtask-dsh-scope .ft-stormpage .ft-version p,
.flowtask-dsh-scope .ft-stormpage .ft-version .ft-tiny.ft-muted {
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-outline-row {
  margin: 0 -6px;
  padding: 10px 6px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  transition: background var(--ftdsh-motion-fast) var(--ftdsh-ease);
}

.flowtask-dsh-scope .ft-stormpage .ft-outline-row:hover {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 62%, transparent);
}

.flowtask-dsh-scope .ft-stormpage .ft-outline-main strong {
  color: var(--dsw-alias-label-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-outline-main span {
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ft-stormpage .ft-select {
  height: 34px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}

.flowtask-dsh-scope .ft-stormpage .ft-generate {
  border-top: 1px solid var(--dsw-alias-border-l1);
}

.flowtask-dsh-scope .ft-stormpage .ts-badge {
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 650;
}

.flowtask-dsh-scope .ft-stormpage .ts-badge--success {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 24%, var(--dsw-alias-border-l1));
  background: var(--ftdsh-success-soft);
  color: var(--ftdsh-success-text);
}

.flowtask-dsh-scope .ft-stormpage .ts-badge--warning {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, var(--dsw-alias-border-l1));
  background: var(--ftdsh-warning-soft);
  color: var(--ftdsh-warning-text);
}

.flowtask-dsh-scope .ft-stormpage .ts-badge--danger {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 24%, var(--dsw-alias-border-l1));
  background: var(--ftdsh-danger-soft);
  color: var(--ftdsh-danger-text);
}

.flowtask-dsh-scope .ft-stormpage .ts-badge--info {
  border-color: var(--ftdsh-brand-line);
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ft-card {
  border: 1px solid var(--ftdsh-border);
  border-radius: 18px;
  background: var(--ftdsh-surface-1);
  box-shadow: var(--ftdsh-shadow);
}

.flowtask-dsh-scope .ts-empty {
  gap: 8px;
  color: var(--dsw-alias-label-secondary);
}

.flowtask-dsh-scope .ts-empty__icon {
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 3px;
  border: 1px solid var(--ftdsh-brand-line);
  border-radius: 14px;
  background: var(--ftdsh-brand-soft);
  color: var(--dsw-alias-brand-primary);
}

.flowtask-dsh-scope .ts-empty__icon .ts-icon {
  width: 20px;
  height: 20px;
}

.flowtask-dsh-scope .ts-empty__title {
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 650;
}

.flowtask-dsh-scope .ts-empty__desc {
  max-width: 340px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.65;
}

.flowtask-dsh-scope .ts-dialog,
.flowtask-dsh-scope [role='dialog'] {
  border: 1px solid var(--ftdsh-border);
  border-radius: 18px;
  background-color: var(--ftdsh-surface-raised);
  background-image: linear-gradient(180deg, var(--ftdsh-rim), transparent 110px);
  box-shadow: 0 24px 64px var(--ftdsh-shadow-color), inset 0 1px 0 var(--ftdsh-rim);
}

.flowtask-dsh-scope .ts-dialog__title {
  color: var(--dsw-alias-label-primary);
  font-size: 18px;
  font-weight: 650;
  letter-spacing: -.01em;
}

/* ===== DSH responsive container rules ===== */
@container ftdsh (max-width: 980px) {
  .flowtask-dsh-scope .ftwb-dsh-chooser__grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .flowtask-dsh-scope .ftwb-dsh-newstorm {
    position: static;
  }

  .flowtask-dsh-scope .ftwb-dsh-lobbyhero {
    align-items: flex-start;
  }

  .flowtask-dsh-scope .ftwb-dsh-lobbyhero__status {
    align-items: flex-start;
  }

  .flowtask-dsh-scope .ftwb-dsh-summary {
    justify-content: flex-start;
  }
}

@container ftdsh (max-width: 860px) {
  .flowtask-dsh-scope .ftwb-dsh-statepage {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    padding: 18px;
  }

  .flowtask-dsh-scope .ftwb-dsh-brandpane {
    min-height: 0;
    padding: 20px;
    gap: 16px;
  }

  .flowtask-dsh-scope .ftwb-dsh-brandpane__copy h1 {
    margin-bottom: 8px;
    font-size: 26px;
  }

  .flowtask-dsh-scope .ftwb-dsh-brandpane__copy p {
    max-width: 54ch;
  }

  .flowtask-dsh-scope .ftwb-dsh-constellation {
    display: none;
  }

  .flowtask-dsh-scope .ftwb-dsh-brandpane__facts {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px 14px;
  }

  .flowtask-dsh-scope .ftwb-dsh-actioncard {
    max-width: none;
    padding: 22px;
  }
}

@container ftdsh (max-width: 620px) {
  .flowtask-dsh-scope .ftwb-dsh-brandpane__facts {
    grid-template-columns: minmax(0, 1fr);
  }

  .flowtask-dsh-scope .ftwb-dsh-pairrow {
    flex-direction: column;
  }

  .flowtask-dsh-scope .ftwb-dsh-pairrow .ftwb-dsh-primary {
    width: 100%;
  }

  .flowtask-dsh-scope .ftwb-dsh-actioncard h2 {
    font-size: 24px;
  }

  .flowtask-dsh-scope .ftwb-dsh-storm {
    grid-template-columns: 36px minmax(0, 1fr) 24px;
    gap: 10px;
    padding: 12px 10px 12px 15px;
  }

  .flowtask-dsh-scope .ftwb-dsh-storm__icon {
    width: 36px;
    height: 36px;
    border-radius: 10px;
  }

  .flowtask-dsh-scope .ftwb-dsh-storm__go {
    width: 24px;
    height: 24px;
  }

  .flowtask-dsh-scope .ftwb-dsh-inlinealert {
    flex-wrap: wrap;
  }
}

@container ftdsh (max-width: 1100px) {
  .flowtask-dsh-scope .ft-stormpage .ft-stormhead {
    padding: 12px 14px;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-toolbar {
    padding: 8px;
  }
}

@container ftdsh (max-width: 1180px) {
  .flowtask-dsh-scope .ft-stormpage .ft-mindmap .react-flow__minimap {
    display: none;
  }
}

@container ftdsh (max-width: 820px) {
  .flowtask-dsh-scope .ft-stormpage {
    padding: 10px;
    gap: 10px;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-stormhead {
    align-items: flex-start;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-stormhead .ft-btnrow {
    width: 100%;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-toolbar {
    align-items: flex-start;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-toolbar-group {
    width: 100%;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-searchbox {
    flex: 1 1 100%;
    width: 100%;
  }
}

@container ftdsh (max-width: 460px) {
  .flowtask-dsh-scope .ft-stormpage .ft-asidetabs {
    display: flex;
    overflow-x: auto;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-asidetabs .ts-tab {
    flex: 1 0 auto;
    padding: 8px 10px;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-asidepanel {
    padding: 12px;
  }
}

@media (min-width: 1101px) {
  .flowtask-dsh-scope .ft-stormpage .ft-stormbody:not(.ft-stormbody--aside-collapsed) {
    grid-template-columns: minmax(0, 1fr) 332px;
  }
}

@media (max-width: 1100px) {
  .flowtask-dsh-scope .ft-stormpage .ft-stormbody {
    position: relative;
  }

  .flowtask-dsh-scope .ft-stormpage .ft-stormbody .ft-stormaside:not([hidden]) {
    position: absolute;
    z-index: 5;
    top: 0;
    right: 0;
    bottom: 0;
    display: flex;
    width: min(340px, calc(100% - 16px));
    border-radius: 18px;
    box-shadow: 0 24px 64px var(--ftdsh-shadow-color), var(--ftdsh-shadow);
  }
}

/* ===== DSH motion and accessibility fallbacks ===== */
@keyframes ftdsh-spin {
  to { transform: rotate(360deg); }
}

@keyframes ftdsh-rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes ftdsh-shimmer {
  from { background-position: 120% 0; }
  to { background-position: -120% 0; }
}

.flowtask-dsh-scope .ftwb-dsh-spin {
  animation: ftdsh-spin 900ms linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .flowtask-dsh-scope *,
  .flowtask-dsh-scope *::before,
  .flowtask-dsh-scope *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
    transition-duration: .01ms !important;
  }

  .flowtask-dsh-scope .ftwb-dsh-storm:hover,
  .flowtask-dsh-scope .ftwb-dsh-primary:hover:not(:disabled),
  .flowtask-dsh-scope .ft-stormpage .ft-mind-node:hover,
  .flowtask-dsh-scope .ft-stormpage .ts-btn--primary:hover:not(:disabled) {
    transform: none;
  }
}

@media (forced-colors: active) {
  .flowtask-dsh-scope .ftwb-dsh-brandpane,
  .flowtask-dsh-scope .ftwb-dsh-actioncard,
  .flowtask-dsh-scope .ftwb-dsh-storm,
  .flowtask-dsh-scope .ftwb-dsh-newstorm,
  .flowtask-dsh-scope .ftwb-dsh-codeinput,
  .flowtask-dsh-scope .ftwb-dsh-field input,
  .flowtask-dsh-scope .ftwb-dsh-field textarea,
  .flowtask-dsh-scope .ft-stormpage .ft-stormhead,
  .flowtask-dsh-scope .ft-stormpage .ft-toolbar,
  .flowtask-dsh-scope .ft-stormpage .ft-graphscroll,
  .flowtask-dsh-scope .ft-stormpage .ft-stormaside,
  .flowtask-dsh-scope .ft-stormpage .ft-mind-node,
  .flowtask-dsh-scope .ft-stormpage .ft-proposal,
  .flowtask-dsh-scope .ft-stormpage .ft-version {
    border-color: CanvasText;
  }

  .flowtask-dsh-scope .ftwb-dsh-primary,
  .flowtask-dsh-scope .ftwb-dsh-secondary,
  .flowtask-dsh-scope .ft-stormpage .ts-btn {
    border-color: ButtonText;
  }

  .flowtask-dsh-scope .ftwb-dsh-online > span {
    background: Highlight;
  }
}
`
