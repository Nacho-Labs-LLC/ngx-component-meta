# Standalone published-package demo

Use Node.js >=20.19. From this directory:

```sh
npm ci
npm test
npm run dev
```

`npm test` builds a typed consumer with the installed TypeScript compiler, checks
published root/types/Storybook exports and parses an Angular fixture, then starts
the standalone HTTP server and exercises its parse/error responses. The fixture
uses small Angular declarations, not an Angular application build.

The standalone server imports the **installed published** package, not `../dist`.
The root Playwright configuration explicitly sets `NGX_META_LOCAL_BUILD=1` to
retain E2E coverage of the repository's own freshly built code.

TypeScript 7 is a native compiler transition: it is used here to compile the real
consumer and declarations, not imported as the old compiler API. Published
ngx-component-meta >=0.1.1 carries its own JavaScript compiler API dependency;
0.1.0 with the TypeScript 7 peer fails parsing (`ts.sys` is undefined). Keep the
published-package update together with this compiler update.
