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
  /** Lucide glyph, shown on the tab and on the panel's file header. */
  icon: string;
  /** `pre` for code, `div` for the preview's own layout. */
  tag: 'pre' | 'div';
  /**
   * What this panel would be saved as. Code panels are framed in a dark card
   * headed by the filename; the proof is not a file, so it has none.
   */
  filename?: string;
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
    icon: 'code',
    tag: 'pre',
    filename: 'index.html',
    empty: 'Nothing to show yet. Paste markup on the left.',
    render: (result) => highlightOutput(result.markup),
    text: (result) => result.markup,
  },
  {
    id: 'stylesheet',
    label: 'Stylesheet',
    icon: 'braces',
    tag: 'pre',
    filename: 'styles.css',
    empty: 'No utility classes found, so there are no styles to write.',
    render: (result) => highlightCss(result.css),
    text: (result) => result.css,
  },
  {
    id: 'proof',
    label: 'Proof',
    icon: 'scale',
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
  const copyLabel = query<HTMLElement>(root, '.js-copy-label');
  const prefix = query<HTMLInputElement>(root, '.js-prefix');
  const prefixHint = query<HTMLElement>(root, '.js-prefix-hint');
  const classes = query<HTMLElement>(root, '.js-classes');
  const live = query<HTMLInputElement>(root, '.js-live');
  const run = query<HTMLButtonElement>(root, '.js-convert');
  const runLabel = query<HTMLElement>(root, '.js-convert-label');
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('.js-tab')];

  let active = PANELS[0]!;
  let latest: UntailwindifyResult | undefined;
  let verification: Verification | undefined;
  let timer: number | undefined;
  // Guards against a slower earlier run overwriting a newer result.
  let generation = 0;
  /**
   * The markup the last conversion was asked about. With live convert off, this
   * lags the textarea until Convert is pressed -- so changing an option
   * reconverts what is on screen rather than silently picking up unrun edits.
   */
  let committed = '';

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
      const hidden = panel !== active;

      host.hidden = hidden;
      host.classList.toggle('code--empty', empty);
      host.innerHTML = empty ? escapeHtml(panel.empty) : panel.render(latest);

      // The filename header sits outside the panel rather than inside it, so
      // that the panel's text is only ever the code. The two hide together.
      const frame = root.querySelector<HTMLElement>(`#frame-${panel.id}`);
      if (frame) frame.hidden = hidden;
    }

    // Rendering iframes is expensive, so the proof only runs when it is on
    // screen. Its verdict still reaches the ledger once it has.
    if (active.id === 'proof' && latest.css.trim() !== '') void prove(latest);
  }

  async function prove(result: UntailwindifyResult) {
    const mine = generation;
    const report = query<HTMLElement>(root, '.js-proof-report');

    if (/className\s*=/.test(committed)) {
      report.innerHTML = `<p class="notice">JSX cannot be rendered here, so this snippet is not compared. Paste HTML to check it.</p>`;
      return;
    }

    report.textContent = 'Comparing…';

    try {
      const reference = await referenceStylesheet(result.candidates);
      if (mine !== generation) return;

      const { base, utilities } = splitReference(reference);
      const [expected, actual] = await Promise.all([
        load(query(root, '.js-frame-expected'), buildDocument(base + utilities, committed)),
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
      const result = await untailwindify(committed, options());
      if (mine !== generation) return;

      latest = result;
      // The old verdict describes markup that no longer exists.
      verification = undefined;
      renderPanels();
      renderTally(tally, result, verification);
      renderCount(classes, result);
      renderRows(rows, result);
      renderNotices(notices, result, prefix, prefixHint);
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
    if (!live.checked) return;

    committed = input.value;
    schedule();
  });

  input.addEventListener('scroll', () => {
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  });

  // An option change reconverts even with live convert off. The options describe
  // how to write what is already on screen, not which markup to read.
  for (const control of root.querySelectorAll('.js-option')) {
    control.addEventListener('change', schedule);
    control.addEventListener('input', schedule);
  }

  function syncRun() {
    run.disabled = live.checked;
    runLabel.textContent = live.checked ? 'Converting live' : 'Convert';
  }

  live.addEventListener('change', () => {
    syncRun();
    if (!live.checked) return;

    // Catching up on whatever was typed while it was off.
    committed = input.value;
    schedule();
  });

  run.addEventListener('click', () => {
    committed = input.value;
    void convert();
  });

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
      copyLabel.textContent = 'Copied';
    } catch {
      copyLabel.textContent = 'Press Ctrl+C';
    }

    // The chip confirms on its own -- flipping to a check -- rather than raising
    // a toast over the result someone just asked to see.
    copy.classList.add('action--done');
    window.setTimeout(() => {
      copyLabel.textContent = 'Copy';
      copy.classList.remove('action--done');
    }, 1600);
  });

  input.value = SAMPLE;
  committed = SAMPLE;
  syncRun();
  paintMirror();
  void convert();
}

/** Every class the paste carried, recognized or not. */
function classesIn(result: UntailwindifyResult): number {
  return result.stats.utilities + result.unknown.length;
}

function renderTally(
  element: HTMLElement,
  result: UntailwindifyResult,
  verification: Verification | undefined,
) {
  element.innerHTML = [
    figure(result.stats.elements, 'elements'),
    figure(classesIn(result), 'classes in'),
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

/** What the paste pane is holding, counted where it was pasted. */
function renderCount(element: HTMLElement, result: UntailwindifyResult) {
  element.textContent = count(classesIn(result), 'class in', 'classes in');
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
  hint: HTMLElement,
) {
  const notices: string[] = [];
  const invalid = !VALID_PREFIX.test(prefix.value);

  prefix.setAttribute('aria-invalid', String(invalid));
  // Amber rather than red, and the field keeps its geometry: the tool says what
  // it used instead rather than rejecting you.
  hint.textContent = invalid
    ? `Not a valid class name, so ${DEFAULT_PREFIX} is used instead.`
    : 'Prepended to every generated class name.';
  hint.classList.toggle('field__hint--carried', invalid);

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

function icon(name: string): string {
  return `<span class="icon icon--${name}" aria-hidden="true"></span>`;
}

function template(): string {
  const toggles = OPTIONS.map(
    (option) => `
      <label class="checkbox">
        <input class="checkbox__input js-${option.hook} js-option" type="checkbox" ${
          option.on ? 'checked' : ''
        } />
        <span class="checkbox__box"></span>
        <span class="checkbox__text">${option.label}</span>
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
      >${icon(panel.icon)}${panel.label}</button>`,
  ).join('');

  const panels = PANELS.map((panel, position) => {
    const hidden = position === 0 ? '' : 'hidden';
    const body = `
      <${panel.tag}
        class="${panel.tag === 'pre' ? 'code' : 'panel'} js-panel"
        id="panel-${panel.id}"
        role="tabpanel"
        aria-labelledby="tab-${panel.id}"
        tabindex="0"
        ${hidden}
      ></${panel.tag}>`;

    if (!panel.filename) return body;

    return `
      <div class="codeframe" id="frame-${panel.id}" ${hidden}>
        <div class="codeframe__head">${icon(panel.icon)}${panel.filename}</div>
        ${body}
      </div>`;
  }).join('');

  return `
<div class="app">
  <header class="masthead">
    <h1 class="masthead__title">untailwindify<span class="masthead__stop">.</span></h1>
    <p class="masthead__note">Paste markup with Tailwind classes. Take away plain HTML and CSS.</p>
    <button class="button js-convert" type="button" disabled>
      <span class="js-convert-label">Converting live</span>
      <span class="button__cap">${icon('chevrons-right')}</span>
    </button>
  </header>

  <div class="options">
    <div class="options__card">
      <div class="field">
        <label class="field__label" for="prefix">Prefix</label>
        <input class="input input--code js-prefix js-option" id="prefix" type="text" value="${DEFAULT_PREFIX}" />
        <p class="field__hint js-prefix-hint">Prepended to every generated class name.</p>
      </div>
      <div class="options__group">
        <span class="options__legend">Output</span>
        <div class="options__checks">${toggles}</div>
      </div>
      <span class="options__spacer"></span>
      <label class="switch">
        <input class="switch__input js-live" type="checkbox" checked />
        <span class="switch__track"></span>
        <span class="switch__text">Live convert</span>
      </label>
    </div>
  </div>

  <main class="app__panes">
    <section class="pane" aria-label="Markup to convert">
      <div class="pane__head">
        <span class="pane__label">${icon('clipboard-paste')}Paste</span>
        <span class="badge js-classes"></span>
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
        <button class="action js-copy" type="button">
          <span class="icon action__icon" aria-hidden="true"></span>
          <span class="js-copy-label">Copy</span>
        </button>
      </div>
      <div class="pane__body">${panels}</div>
    </section>
  </main>

  <footer class="ledger">
    <div class="ledger__tally">
      <h2 class="ledger__heading">${icon('receipt-text')}Ledger</h2>
      <div class="ledger__figures js-tally"></div>
    </div>
    <div class="ledger__rows js-rows" tabindex="0" aria-label="What each element became"></div>
    <div class="notices js-notices" role="status"></div>
  </footer>
</div>
`;
}
