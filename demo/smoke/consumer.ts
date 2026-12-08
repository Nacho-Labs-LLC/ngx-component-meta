import { parse, type ComponentDoc } from '@nacho-labs/ngx-component-meta';
import type { InputDoc } from '@nacho-labs/ngx-component-meta/types';
import * as storybook from '@nacho-labs/ngx-component-meta/storybook';

// This file is compiled by the demo's real installed compiler, including the
// published declarations; it never imports the repository's dist/ or source.
const file = decodeURIComponent(
  new URL('../smoke/probe.component.ts', import.meta.url).pathname,
);
const docs = parse(file);
const first = docs[0];
if (!first || !('kind' in first)) throw new Error('Expected a component');
const component: ComponentDoc = first;
const input: InputDoc | undefined = component.inputs[0];
if (
  docs.length !== 1 ||
  component.name !== 'SmokeProbe' ||
  component.selector !== 'smoke-probe' ||
  input?.name !== 'title' ||
  input.type !== 'string' ||
  Object.keys(storybook).length === 0
) {
  throw new Error(
    `Published package consumer mismatch: ${JSON.stringify(docs)}`,
  );
}
console.log('Published package declarations, ESM exports and parse: PASS');
