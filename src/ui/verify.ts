export type Mismatch = {
  /** Where the element sits, e.g. `div > p:nth-child(2)`. */
  path: string;
  property: string;
  expected: string;
  actual: string;
};

export type Verification = {
  /** Elements compared on both sides. */
  checked: number;
  mismatches: Mismatch[];
};

/**
 * Split Tailwind's stylesheet into its utilities and everything underneath.
 *
 * Both previews are given the same base -- the theme variables and the preflight
 * reset -- so that the only difference between them is utilities against the
 * generated rules. Comparing against a bare document instead would report a
 * mismatch on every element for `box-sizing` alone.
 */
export function splitReference(css: string): { base: string; utilities: string } {
  const marker = '@layer utilities';
  const start = css.indexOf(marker);
  if (start === -1) return { base: css, utilities: '' };

  const open = css.indexOf('{', start);
  if (open === -1) return { base: css, utilities: '' };

  let depth = 0;
  for (let index = open; index < css.length; index++) {
    if (css[index] === '{') depth++;
    else if (css[index] === '}' && --depth === 0) {
      return {
        base: css.slice(0, start) + css.slice(index + 1),
        utilities: css.slice(start, index + 1),
      };
    }
  }

  return { base: css.slice(0, start), utilities: css.slice(start) };
}

/** A document for one side of the comparison. */
export function buildDocument(css: string, markup: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${markup}</body></html>`;
}

function* walk(root: Element): Generator<Element> {
  for (const child of root.children) {
    yield child;
    yield* walk(child);
  }
}

function pathOf(element: Element): string {
  const parts: string[] = [];

  for (
    let node: Element | null = element;
    node && node.tagName !== 'BODY';
    node = node.parentElement
  ) {
    const parent: Element | null = node.parentElement;
    const position = parent ? [...parent.children].indexOf(node) + 1 : 1;
    parts.unshift(
      position > 1
        ? `${node.tagName.toLowerCase()}:nth-child(${position})`
        : node.tagName.toLowerCase(),
    );
  }

  return parts.join(' > ');
}

/**
 * Compare every element in two rendered trees, property by property.
 *
 * Computed styles are the only comparison that settles the question: the two
 * stylesheets are written differently on purpose, so matching their text proves
 * nothing, while matching what the browser resolves proves everything.
 */
export function compareTrees(expected: Document, actual: Document, limit = 40): Verification {
  const left = [...walk(expected.body)];
  const right = [...walk(actual.body)];
  const mismatches: Mismatch[] = [];

  const checked = Math.min(left.length, right.length);

  for (let index = 0; index < checked && mismatches.length < limit; index++) {
    const a = left[index]!;
    const b = right[index]!;
    const expectedStyle = expected.defaultView!.getComputedStyle(a);
    const actualStyle = actual.defaultView!.getComputedStyle(b);

    for (const property of expectedStyle) {
      const one = expectedStyle.getPropertyValue(property);
      const other = actualStyle.getPropertyValue(property);

      if (one === other) continue;

      mismatches.push({ path: pathOf(a), property, expected: one, actual: other });
      if (mismatches.length >= limit) break;
    }
  }

  return { checked, mismatches };
}

/** Load a document into an iframe and resolve once it has rendered. */
export function load(frame: HTMLIFrameElement, html: string): Promise<Document> {
  return new Promise((resolve, reject) => {
    frame.addEventListener(
      'load',
      () => {
        const document = frame.contentDocument;
        // Same-origin srcdoc, so this is readable; a null means the frame was
        // replaced before it finished.
        if (document) resolve(document);
        else reject(new Error('preview frame went away before it rendered'));
      },
      { once: true },
    );

    frame.srcdoc = html;
  });
}
