import {
  DEFAULT_PREFIX,
  EMIT_DEFAULTS,
  referenceStylesheet,
  untailwindify,
  type UntailwindifyOptions,
  type UntailwindifyResult,
} from '../core/index.ts';
import { escapeHtml, highlightCss, highlightInput, highlightOutput } from './highlight.ts';
import { SAMPLE } from './sample.ts';
import { buildDocument, compareTrees, load, splitReference, type Verification } from './verify.ts';

const PROOF_TEMPLATE = `
  <div class="proof">
    <div class="proof__pane">
      <span class="proof__label">With Tailwind</span>
      <iframe class="proof__frame js-frame-expected" title="Rendered with Tailwind"></iframe>
    </div>
    <div class="proof__pane">
      <span class="proof__label">With the generated stylesheet</span>
      <iframe class="proof__frame js-frame-actual" title="Rendered with the generated stylesheet"></iframe>
    </div>
  </div>
  <div class="proof__report js-proof-report"></div>
`;

type Panel = {
  id: string;
  label: string;
  /** `pre` for code, `div` for the preview's own layout. */
  tag: 'pre' | 'div';
  /** Shown instead of the panel when there is nothing to render. */
  empty: string;
  render: (result: UntailwindifyResult) => string;
  /** What the Copy button puts on the clipboard. */
  text: (result: UntailwindifyResult) => string;
};

const PANELS: Panel[] = [
  {
    id: 'markup',
    label: 'Markup',
    tag: 'pre',
    empty: 'Nothing to show yet. Paste markup on the left.',
    render: (result) => highlightOutput(result.markup),
    text: (result) => result.markup,
  },
  {
    id: 'stylesheet',
    label: 'Stylesheet',
    tag: 'pre',
    empty: 'No utility classes found, so there are no styles to write.',
    render: (result) => highlightCss(result.css),
    text: (result) => result.css,
  },
  {
    id: 'proof',
    label: 'Proof',
    tag: 'div',
    empty: 'Nothing to compare yet. Paste markup on the left.',
    render: () => PROOF_TEMPLATE,
    text: (result) => result.css,
  },
];

/** Long enough to skip a burst of typing, short enough to feel immediate. */
const DEBOUNCE_MS = 120;

/** A class name must start with a letter, underscore, or a single leading dash. */
const VALID_PREFIX = /^(-?[_a-zA-Z][\w-]*)?$/;

export function mount(root: HTMLElement): void {
  root.innerHTML = template();

  const input = query<HTMLTextAreaElement>(root, '.js-input');
  const mirror = query<HTMLElement>(root, '.js-mirror');
  const tally = query<HTMLElement>(root, '.js-tally');
  const rows = query<HTMLElement>(root, '.js-rows');
  const notices = query<HTMLElement>(root, '.js-notices');
  const copy = query<HTMLButtonElement>(root, '.js-copy');
  const prefix = query<HTMLInputElement>(root, '.js-prefix');
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('.js-tab')];

  let active = PANELS[0]!;
  let latest: UntailwindifyResult | undefined;
  let verification: Verification | undefined;
  let timer: number | undefined;
  // Guards against a slower earlier run overwriting a newer result.
  let generation = 0;

  function options(): UntailwindifyOptions {
    return {
      prefix: VALID_PREFIX.test(prefix.value) ? prefix.value : DEFAULT_PREFIX,
      inlineTheme: checked(root, '.js-inline-theme'),
      foldCalc: checked(root, '.js-fold-calc'),
      alphabetize: checked(root, '.js-alphabetize'),
    };
  }

  function renderPanels() {
    if (!latest) return;

    for (const panel of PANELS) {
      const host = query<HTMLElement>(root, `#panel-${panel.id}`);
      const empty = panel.text(latest).trim() === '';

      host.hidden = panel !== active;
      host.classList.toggle('code--empty', empty);
      host.innerHTML = empty ? escapeHtml(panel.empty) : panel.render(latest);
    }

    // Rendering iframes is expensive, so the proof only runs when it is on
    // screen. Its verdict still reaches the ledger once it has.
    if (active.id === 'proof' && latest.css.trim() !== '') void prove(latest);
  }

  async function prove(result: UntailwindifyResult) {
    const mine = generation;
    const report = query<HTMLElement>(root, '.js-proof-report');

    if (/className\s*=/.test(input.value)) {
      report.innerHTML = `<p class="notice">JSX cannot be rendered here, so this snippet is not compared. Paste HTML to check it.</p>`;
      return;
    }

    report.textContent = 'Comparing…';

    try {
      const reference = await referenceStylesheet(result.candidates);
      if (mine !== generation) return;

      const { base, utilities } = splitReference(reference);
      const [expected, actual] = await Promise.all([
        load(query(root, '.js-frame-expected'), buildDocument(base + utilities, input.value)),
        load(query(root, '.js-frame-actual'), buildDocument(base + result.css, result.markup)),
      ]);
      if (mine !== generation) return;

      verification = compareTrees(expected, actual);
      renderProof(report, verification);
      renderTally(tally, result, verification);
    } catch (error) {
      if (mine !== generation) return;
      report.innerHTML = `<p class="notice">Could not compare: ${escapeHtml(
        error instanceof Error ? error.message : String(error),
      )}</p>`;
    }
  }

  async function convert() {
    const mine = ++generation;

    try {
      const result = await untailwindify(input.value, options());
      if (mine !== generation) return;

      latest = result;
      // The old verdict describes markup that no longer exists.
      verification = undefined;
      renderPanels();
      renderTally(tally, result, verification);
      renderRows(rows, result);
      renderNotices(notices, result, prefix);
    } catch (error) {
      if (mine !== generation) return;
      notices.innerHTML = `<p class="notice">Could not convert this markup: ${escapeHtml(
        error instanceof Error ? error.message : String(error),
      )}</p>`;
    } finally {
      // Marks that a conversion has settled, so automation can wait on the
      // result rather than guessing how long the debounce and compile take.
      if (mine === generation) root.dataset.rendered = String(mine);
    }
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void convert(), DEBOUNCE_MS);
  }

  function paintMirror() {
    mirror.innerHTML = highlightInput(input.value);
    // Reassigning the markup resets the mirror to the top, which would slide the
    // highlighting out from under the caret while typing in a long document.
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  }

  input.addEventListener('input', () => {
    // The mirror is the only thing drawing the user's text, so it repaints on
    // every keystroke. Converting is the expensive half and stays debounced.
    paintMirror();
    schedule();
  });

  input.addEventListener('scroll', () => {
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  });

  for (const control of root.querySelectorAll('.js-option')) {
    control.addEventListener('change', schedule);
    control.addEventListener('input', schedule);
  }

  function select(panel: Panel, focus = false) {
    active = panel;

    tabs.forEach((tab, position) => {
      const selected = PANELS[position] === panel;
      tab.setAttribute('aria-selected', String(selected));
      // Roving tabindex: the tablist is one stop, arrows move within it.
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
    });

    renderPanels();
  }

  tabs.forEach((tab, position) => {
    tab.addEventListener('click', () => select(PANELS[position]!));
    tab.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      const target =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? PANELS.length - 1
            : step === 0
              ? -1
              : (position + step + PANELS.length) % PANELS.length;

      if (target === -1) return;
      event.preventDefault();
      select(PANELS[target]!, true);
    });
  });

  copy.addEventListener('click', async () => {
    if (!latest) return;

    try {
      await navigator.clipboard.writeText(active.text(latest));
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Press Ctrl+C';
    }

    window.setTimeout(() => (copy.textContent = 'Copy'), 1600);
  });

  input.value = SAMPLE;
  paintMirror();
  void convert();
}

function renderTally(
  element: HTMLElement,
  result: UntailwindifyResult,
  verification: Verification | undefined,
) {
  const classes = result.stats.utilities + result.unknown.length;

  element.innerHTML = [
    figure(result.stats.elements, 'elements'),
    figure(classes, 'classes in'),
    figure(result.stats.rules, 'rules out'),
    figure(result.stats.declarations, 'declarations'),
    balance(verification),
  ].join('');
}

/** The line that says whether the books balance. */
function balance(verification: Verification | undefined): string {
  if (!verification) return '';

  return verification.mismatches.length === 0
    ? figure(verification.checked, 'elements match', 'balanced')
    : figure(verification.mismatches.length, 'differences', 'carried');
}

function figure(value: number, label: string, modifier = ''): string {
  const suffix = modifier ? ` ledger__figure--${modifier}` : '';
  return `<span class="ledger__figure${suffix}"><b>${value}</b> ${label}</span>`;
}

function renderProof(element: HTMLElement, verification: Verification) {
  if (verification.mismatches.length === 0) {
    element.innerHTML = `<p class="proof__verdict proof__verdict--balanced">Both panes compute the same styles on all ${verification.checked} elements.</p>`;
    return;
  }

  const rows = verification.mismatches
    .map(
      (mismatch) => `
      <tr>
        <td>${escapeHtml(mismatch.path)}</td>
        <td>${escapeHtml(mismatch.property)}</td>
        <td>${escapeHtml(mismatch.expected)}</td>
        <td>${escapeHtml(mismatch.actual)}</td>
      </tr>`,
    )
    .join('');

  element.innerHTML = `
    <p class="proof__verdict proof__verdict--carried">${count(
      verification.mismatches.length,
      'property differs',
      'properties differ',
    )} across ${verification.checked} elements.</p>
    <table class="proof__table">
      <thead><tr><th>Element</th><th>Property</th><th>With Tailwind</th><th>Generated</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** One line per collapsed utility run, so nothing disappears unaccounted for. */
function renderRows(element: HTMLElement, result: UntailwindifyResult) {
  const seen = new Set<string>();
  const entries: string[] = [];

  for (const plan of result.elements) {
    if (!plan.className || seen.has(plan.className)) continue;
    seen.add(plan.className);

    const from = plan.candidates.join(' ');
    entries.push(`
      <div class="entry">
        <span class="entry__from" title="${escapeHtml(from)}">${escapeHtml(from)}</span>
        <span class="entry__leader"></span>
        <span class="entry__mark">becomes</span>
        <span class="entry__to">${escapeHtml(plan.className)}</span>
        <span class="entry__count">${count(plan.candidates.length, 'class', 'classes')}</span>
      </div>`);
  }

  element.innerHTML = entries.join('');
}

function renderNotices(
  element: HTMLElement,
  result: UntailwindifyResult,
  prefix: HTMLInputElement,
) {
  const notices: string[] = [];
  const invalid = !VALID_PREFIX.test(prefix.value);

  prefix.setAttribute('aria-invalid', String(invalid));

  if (invalid) {
    notices.push(
      `A prefix has to start with a letter or underscore, so <code>${escapeHtml(
        prefix.value,
      )}</code> would not be a valid class name. Using <code>${DEFAULT_PREFIX}</code> instead.`,
    );
  }

  if (result.renames.length > 0) {
    const pairs = result.renames
      .map((rename) => {
        const from = rename.absorbed ? `${rename.from} ${rename.absorbed}` : rename.from;
        return `<code>${escapeHtml(from)}</code> as <code>${escapeHtml(rename.to)}</code>`;
      })
      .join(', ');
    notices.push(
      `Read ${count(result.renames.length, 'Tailwind v3 class', 'v3 classes')}: ${pairs}`,
    );
  }

  if (result.skipped.length > 0) {
    notices.push(
      `${count(result.skipped.length, 'class attribute is', 'class attributes are')} computed at ` +
        `runtime and left untouched. Those classes are not in the stylesheet.`,
    );
  }

  if (result.unknown.length > 0) {
    const names = result.unknown.map((name) => `<code>${escapeHtml(name)}</code>`).join(' ');
    notices.push(`Passed through unchanged, since no utility matched: ${names}`);
  }

  element.innerHTML = notices.map((text) => `<p class="notice">${text}</p>`).join('');
}

function count(value: number, singular: string, plural: string): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

function checked(root: HTMLElement, selector: string): boolean {
  return query<HTMLInputElement>(root, selector).checked;
}

function query<T extends Element>(root: HTMLElement, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`untailwindify: missing ${selector}`);

  return element;
}

const OPTIONS: { hook: string; label: string; on: boolean }[] = [
  { hook: 'inline-theme', label: 'Inline theme values', on: EMIT_DEFAULTS.inlineTheme },
  { hook: 'fold-calc', label: 'Simplify calc', on: EMIT_DEFAULTS.foldCalc },
  { hook: 'alphabetize', label: 'Sort declarations', on: EMIT_DEFAULTS.alphabetize },
];

function template(): string {
  const toggles = OPTIONS.map(
    (option) => `
      <label class="control">
        <input class="control__input js-${option.hook} js-option" type="checkbox" ${
          option.on ? 'checked' : ''
        } />
        ${option.label}
      </label>`,
  ).join('');

  const tabs = PANELS.map(
    (panel, position) => `
      <button
        class="tab js-tab"
        id="tab-${panel.id}"
        type="button"
        role="tab"
        aria-controls="panel-${panel.id}"
        aria-selected="${position === 0}"
        tabindex="${position === 0 ? 0 : -1}"
      >${panel.label}</button>`,
  ).join('');

  const panels = PANELS.map(
    (panel, position) => `
      <${panel.tag}
        class="${panel.tag === 'pre' ? 'code' : 'panel'} js-panel"
        id="panel-${panel.id}"
        role="tabpanel"
        aria-labelledby="tab-${panel.id}"
        tabindex="0"
        ${position === 0 ? '' : 'hidden'}
      ></${panel.tag}>`,
  ).join('');

  return `
<div class="app">
  <header class="masthead">
    <h1 class="masthead__title">Untailwindify</h1>
    <p class="masthead__note">Paste markup with Tailwind classes. Take away plain HTML and CSS.</p>
    <div class="controls">
      <label class="control">
        Prefix
        <input class="control__text js-prefix js-option" type="text" value="${DEFAULT_PREFIX}" />
      </label>
      ${toggles}
    </div>
  </header>

  <main class="app__panes">
    <section class="pane" aria-label="Markup to convert">
      <div class="pane__head">
        <span class="pane__label">Paste</span>
      </div>
      <div class="pane__body">
        <div class="editor">
          <pre class="editor__mirror js-mirror" aria-hidden="true"></pre>
          <textarea
            class="editor__input js-input"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            aria-label="Markup to convert"
          ></textarea>
        </div>
      </div>
    </section>

    <section class="pane" aria-label="Result">
      <div class="pane__head">
        <div class="tabs" role="tablist" aria-label="Result view">${tabs}</div>
        <button class="action js-copy" type="button">Copy</button>
      </div>
      <div class="pane__body">${panels}</div>
    </section>
  </main>

  <footer class="ledger">
    <div class="ledger__tally">
      <h2 class="ledger__heading">Ledger</h2>
      <div class="ledger__figures js-tally"></div>
    </div>
    <div class="ledger__rows js-rows" tabindex="0" aria-label="What each element became"></div>
    <div class="notices js-notices" role="status"></div>
  </footer>
</div>
`;
}
