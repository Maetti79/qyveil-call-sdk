# Dependency security patches

Run `pnpm test:dependency-security` to exercise the installed dependencies through
their actual consumers, including the reported attack patterns. Patches are
applied by pnpm on every install and hashed in `pnpm-lock.yaml`.
The regressions also confirm that Metro and Canvas resolve the same protected
braces implementation, test the AST depth boundary and option bypass attempts,
and check outer and inner RSA DigestInfo sequences alongside valid signatures.

## Packages without a published fix

- **node-forge 1.4.0 — GHSA-86w9-cpqp-85rv:** Backports the nested
  DigestAlgorithm element-count check from
  [upstream PR 1152](https://github.com/digitalbazaar/forge/pull/1152).
  Both the outer DigestInfo and its inner algorithm sequence must have exactly
  the validated elements. Regression tests cover signatures with and without
  optional NULL parameters, and signed malformed sequences using an RSA key
  with public exponent 3.
- **braces 3.0.3 — GHSA-vfj7-8cjw-p6xm:** Limits parsed nesting to 64 levels
  before any recursive operation, and iteratively checks direct AST inputs
  before compilation, expansion or stringification. Cyclic ASTs are rejected.
  Excessive nesting produces a deliberate `SyntaxError`, consistent with the
  parser's existing maximum-input-length rejection, instead of exhausting the
  native call stack. This ceiling cannot be disabled through options.
  Callers processing untrusted patterns should handle parser validation errors.

The dependency scanner identifies these packages by their original published
version and still reports these two advisories; it does not inspect pnpm patch
contents. These findings have **not** been suppressed or hidden, and the
upstream versions have not been relabeled. Replace the patches with official
fixed releases when those become available.

On 2026-10-04, the npm registry still listed `node-forge 1.4.0` and `braces 3.0.3`
as latest. Both GitHub advisories still listed no patched release. A fresh
dependency scan confirmed the two version-based high-severity findings remain.
The local backports protect the tested attack paths; this is not a clean
version-based dependency scan.

## Compatibility patch

`query-string 7.1.3` imports the default export of the patched ESM-only
`decode-uri-component 0.5.0` rather than assuming the require result is a function.
Node 24 (the workspace runtime) supports synchronous ESM require; Metro handles
this default export for mobile/web bundles. Retain this patch until the consumer
can use the fixed decoder without adaptation.

## Patched releases

Workspace overrides select `brace-expansion 5.0.12` (all three brace-expansion
advisories), `fast-uri 3.1.8`, `xcode > uuid 11.1.1` (the supported CommonJS
release), and `query-string > decode-uri-component 0.5.0`.

`markdown-it 14.3.3` fixes GHSA-gfr2-rv44-r23c (multiline reference parsing)
and GHSA-vfgh-jcmw-g37q (unterminated inline HTML). The installed Expo consumer
is tested against both reported denial-of-service patterns, including all four
HTML variants and the commonmark preset.

On 2026-10-21, node-forge 1.4.0 and braces 3.0.3 remained the latest npm
releases. Their existing local backports still pass the real-consumer tests;
the two version-based warnings remain visible.

See [Rust dependency remediation](rust/README.md) for the fixed libcrux
dependency graph and replacement of unmaintained build-time crates.