# Dependency security patches

## 2026-10-31 official Forge replacement

The Expo consumer now resolves official `node-forge 1.4.2`. Its former 1.4.0
RSA-only backport has been removed. The older Forge notes below are historical,
not the current mitigation. The installed-consumer tests retain the nested
DigestAlgorithm forgery regression and add zero-length GCM-tag rejection.
Major upgrades for glob/minimatch and the Zod 3 compatibility work remain
separate; do not interpret the Forge update as a clean project-wide scan.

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

`@expo/cli 57.0.32` retains Zod 3 and gates DevTools collection lengths
**before** entering the array parser (GHSA-mrhx-c7xc-m3w5). The limits are 64
commands per plugin, 32 parameters per command, 2 environments (`cli`/`mcp`),
and 256 output lines per result. Oversized collections now produce a single
fatal `too_big` issue without visiting elements; they are not truncated.
These generous development-tool limits bound nested validation work while
preserving normal plugin data, minimum-one-command validation, optional fields,
readonly environments, and both synchronous and asynchronous parsing.

A Zod 3 `.max()` alone is insufficient: it records an issue and still traverses
the entire array. The patch uses a fatal precheck piped into the original array
schema instead. Zod 3.25.76 is still the newest published 3.x release checked on
2026-10-27; the advisory's first fixed version, 4.6.6, is a breaking major
upgrade for generated API schemas and Expo. This is a **consumer mitigation**,
not an upstream Zod fix or suppression of its high version warning. Replace or
reassess this version-pinned patch on Expo upgrades. The lockfile resolves one
Expo CLI version; the older 57.0.27 directory seen before installation was stale
and pnpm rejected it as an unused patch target.

`scripts/security/zod-collections.test.mjs` loads these schemas through the
installed mobile → Expo → CLI chain, in a child with a 96 MiB heap and five-second
timeout. It checks exact limits, ordinary data, invalid elements, large invalid
arrays, async parsing, and index getters that must never be touched on rejection.
`scripts/security/expo-devtools-consumers.test.mjs` also exercises the installed
CLI result collector, plugin constructor, MCP input builder and MCP command
handler in isolated 96 MiB children with eight-second timeouts and 64 KiB
process-output caps. Plugin execution and MCP transport are in-memory stubs;
no plugin process, external service or production request is used. Oversized
and malformed results must return explicit errors of at most 8192 characters,
then deliver the next normal result through the same collector/registered
handler. Tests cover all four collection limits, logging, callback delivery,
plain-text compatibility and MCP resource conversion. Run both suites with
`pnpm test:dependency-security`; this is development-tool evidence, not iPhone
transport or signed-build evidence.
The API's isolated HTTP regressions exercise the real generated input schemas
and decoded request parsers; see the dated security review for reachability.

The same Expo patch also bounds developer plugin output independently of the
public API's decoded request-body limits. Each command accepts at most **1 MiB
of cumulative UTF-8 input** (shared by stdout and stderr), checked before JSON
decoding, and **255 accumulated output records**. The schema's final, 256th
record is reserved for an explicit terminal budget error. The byte budget counts
all incoming text, even empty-line-only or JSON `[]` chunks that retain no records.
Oversized chunks are rejected atomically, without parsing or partially retaining
them; prior accepted output remains available. Repeated appends after truncation
are ignored. The existing executor truncation hook kills the process and
settles the command; MCP marks error-level output as `isError: true`.

Plain text retains the existing nonempty-line behavior, including levels,
carriage returns and ordering. Bounded line scanning replaces `split`, so many
tiny lines (or empty lines) cannot allocate an enormous intermediate array.
Structured text, audio and image records continue to use the existing schema.
These are per-command development-tool limits, not a sandbox for executing
untrusted plugins or a global concurrency budget.

`scripts/security/expo-plugin-output.test.mjs` resolves the real installed
mobile → Expo → CLI consumer and runs its collector, executor and MCP handler
in a credential-free child (96 MiB heap, eight-second timeout). In-memory fake
processes test stdout/stderr, termination and late events without launching
plugins or sending network traffic. Regressions cover exact byte/record limits,
UTF-8 sizing, repeated chunks, pre-decode rejection, newline expansion, callbacks,
and successful multiline/structured MCP output. These checks run with
`pnpm test:dependency-security`.

`query-string 7.1.3` imports the default export of the ESM-only
`decode-uri-component 0.5.1` rather than assuming the require result is a function.
Node 24 (the workspace runtime) supports synchronous ESM require; Metro handles
this default export for mobile/web bundles. Retain this patch until the consumer
can use the fixed decoder without adaptation.

## Patched releases

Workspace overrides select `brace-expansion 5.0.12` (all three brace-expansion
advisories), `fast-uri 3.1.8`, `xcode > uuid 11.1.1` (the supported CommonJS
release), and `query-string > decode-uri-component 0.5.1`.

The decoder was updated from 0.5.0 to official release 0.5.1 on 2026-10-30
for GHSA-qr28-fpjm-wq7f. The earlier repeated-invalid-byte test did not cover
many different percent-encoded runs. The new real-consumer regression uses
32,000 distinct runs, checks ordinary parsing afterward and preserves an
encoded JSON link payload. It times out against 0.5.0 under a five-second
child-process limit; this is not an assertion that all URL routing is bounded.

## Expo configuration merge hardening (30 October 2026)

There is no fixed upstream release for GHSA-gcqx-w48m-w2h4:
`deepmerge 4.3.1` remains the latest official version. The scoped
`deepmerge@4.3.1.patch` changes all three published entrypoints (source,
CommonJS, UMD). Both target and source loops reject `__proto__`, `constructor`,
and `prototype` before reading or copying a value. This prevents an own
`__proto__` key on a JSON object or null-prototype target from invoking the
returned object's inherited prototype setter. Legitimate nested objects,
arrays and ordinary plugin configuration keep their existing merge behavior.
No package is relabeled and the version-based scanner warning remains.

`@expo/config` is the installed consumer: it merges root config modifications
and existing plugin options. This is a configuration/build boundary, not an
established public HTTP attack path. The real-consumer attack regression
reproduces inherited `isAdmin` before the patch and rejects it after the patch.
The public Expo config output before/after the change is byte-identical. Run
`pnpm test:dependency-security` after restoring dependencies, as pnpm's
patch-hash path alone does not prove the installed copy contains the fix.

`markdown-it 14.3.3` fixes GHSA-gfr2-rv44-r23c (multiline reference parsing)
and GHSA-vfgh-jcmw-g37q (unterminated inline HTML). The installed Expo consumer
is tested against both reported denial-of-service patterns, including all four
HTML variants and the commonmark preset.

On 2026-10-21, node-forge 1.4.0 and braces 3.0.3 remained the latest npm
releases. Their existing local backports still pass the real-consumer tests;
the two version-based warnings remain visible.

See [Rust dependency remediation](rust/README.md) for the fixed libcrux
dependency graph and replacement of unmaintained build-time crates.
