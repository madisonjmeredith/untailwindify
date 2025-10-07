// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from './app.ts';

let root: HTMLElement;

function $(selector: string) {
  const element = root.querySelector(selector);
  expect(element, `expected ${selector}`).not.toBeNull();
  return element as HTMLElement;
}

/**
 * Wait for the debounced conversion to land, rather than sleeping past it. A
 * fixed delay would be both slower and a flake risk on a cold first compile.
 */
async function settle() {
  await vi.waitFor(() => expect(root.dataset.rendered).toBeDefined(), { timeout: 5000 });
}

async function reconvert(change: () => void) {
  delete root.dataset.rendered;
  change();
  await settle();
}

async function type(markup: string) {
  await reconvert(() => {
    const input = $('.js-input') as HTMLTextAreaElement;
    input.value = markup;
    input.dispatchEvent(new Event('input'));
  });
}

/** The visible output panel. */
function panel() {
  return $('.js-panel:not([hidden])');
}

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.querySelector('#app')!;
  mount(root);
  await settle();
});

describe('the page', () => {
  it('converts the sample on load', () => {
    expect(panel().textContent).toMatch(/class="c-\w+"/);
    expect($('.js-rows').children.length).toBeGreaterThan(0);
  });

  it('colors the classes it is about to replace', () => {
    expect($('.js-mirror').innerHTML).toContain('token--utility');
  });

  it('shows the stylesheet on the other tab', async () => {
    const tab = $('#tab-stylesheet') as HTMLButtonElement;
    tab.click();

    expect(panel().id).toBe('panel-stylesheet');
    expect(panel().textContent).toContain('display: flex');
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it('moves between tabs with arrow keys', () => {
    const first = $('#tab-markup') as HTMLButtonElement;
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

    expect($('#tab-stylesheet').getAttribute('aria-selected')).toBe('true');
    expect(first.tabIndex).toBe(-1);
  });

  it('repaints the mirror without waiting for the conversion', () => {
    const input = $('.js-input') as HTMLTextAreaElement;
    input.value = '<b class="grid"></b>';
    input.dispatchEvent(new Event('input'));

    // No await: typing must show immediately, even mid-debounce.
    expect($('.js-mirror').textContent).toContain('grid');
  });

  it('reconverts as the markup changes', async () => {
    await type('<div class="grid"></div>');

    expect(panel().textContent!.trim()).toMatch(/^<div class="c-\w+"><\/div>$/);
  });

  it('accounts for every element in the ledger', async () => {
    await type('<a class="flex"></a><b class="grid"></b>');

    expect($('.js-rows').children).toHaveLength(2);
    expect($('.js-tally').textContent).toContain('2 elements');
  });

  it('counts declarations without Tailwind’s boilerplate', async () => {
    // `shadow` drags in fifteen @property blocks; counting their semicolons
    // would roughly double the figure.
    await type('<div class="shadow"></div>');
    const declarations = /(\d+) declarations/.exec($('.js-tally').textContent!)![1]!;

    expect(Number(declarations)).toBeLessThan(5);
  });

  it('collapses identical elements to one ledger line', async () => {
    await type('<a class="flex"></a><b class="flex"></b>');

    expect($('.js-rows').children).toHaveLength(1);
  });

  it('says when an attribute was left alone', async () => {
    await type('<div className={clsx("flex")}></div>');

    expect($('.js-notices').textContent).toContain('computed at runtime');
  });

  it('names the classes it did not recognize', async () => {
    await type('<div class="js-toggle flex"></div>');

    expect($('.js-notices').textContent).toContain('js-toggle');
  });

  it('says when it read a class as Tailwind v3', async () => {
    await type('<div class="bg-black bg-opacity-50"></div>');

    expect($('.js-notices').textContent).toContain('v3');
    expect($('.js-notices').textContent).toContain('bg-black/50');
  });

  it('stays quiet when there is nothing to report', async () => {
    await type('<div class="flex"></div>');

    expect($('.js-notices').textContent).toBe('');
  });

  it('applies a changed prefix', async () => {
    await reconvert(() => {
      const prefix = $('.js-prefix') as HTMLInputElement;
      prefix.value = 'tw-';
      prefix.dispatchEvent(new Event('input'));
    });

    expect(panel().textContent).toMatch(/class="tw-\w+"/);
  });

  it('refuses a prefix that would not be a valid class name', async () => {
    await reconvert(() => {
      const prefix = $('.js-prefix') as HTMLInputElement;
      prefix.value = '9';
      prefix.dispatchEvent(new Event('input'));
    });

    expect($('.js-notices').textContent).toContain('valid class name');
    expect($('.js-prefix').getAttribute('aria-invalid')).toBe('true');
    expect(panel().textContent).not.toMatch(/class="9/);
  });

  it('honors the option toggles', async () => {
    await type('<div class="text-red-500"></div>');
    await reconvert(() => {
      const toggle = $('.js-inline-theme') as HTMLInputElement;
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
    });

    ($('#tab-stylesheet') as HTMLButtonElement).click();
    expect(panel().textContent).toContain('var(--color-red-500)');
  });

  it('invites input rather than showing an error when emptied', async () => {
    await type('');

    expect(panel().textContent).toContain('Paste markup');
  });
});
