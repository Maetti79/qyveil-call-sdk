# Rust dependency remediation

These are **locally patched sources**, not new or unmodified upstream releases.
Published package names/versions and advisory warnings are not disguised.
`Cargo.toml.orig` and `.cargo_vcs_info.json` preserve upstream provenance.
Only the changes listed below are intentional; upstream license declarations
remain applicable. No provider selection or app protocol/storage migration is
part of this work.

## Why local patches are needed

Checked 2026-10-21: OpenMLS 0.9.1 and both provider versions below have no newer
compatible published provider release. Their constraints reject the fixed
libcrux versions (`0.0.x` patch versions are not semver-compatible). Updating
only Cargo.lock therefore fails. UniFFI 0.32.2 is available, but changing its ABI
and all generated native bindings just to replace a build-time TOML parser
would unnecessarily broaden this security fix. UniFFI stays at 0.29.5.

## Patches

| Source archive | Local changes |
| --- | --- |
| [openmls_rust_crypto 0.6.0](https://crates.io/api/v1/crates/openmls_rust_crypto/0.6.0/download), MIT | Update the three HPKE dependencies from 0.7 to 0.8. This removes the old optional libcrux KEM and SHA3 graph. Provider implementation is unchanged. |
| [openmls_libcrux_crypto 0.4.0](https://crates.io/api/v1/crates/openmls_libcrux_crypto/0.4.0/download), MIT | Update HPKE to 0.8 and libcrux to its coordinated fixed releases, including HMAC-DRBG 0.0.2 and KEM 0.0.10. Adapt HMAC's output-buffer API, preserving full tag length. Add provider regressions for exact 64 KiB output multiples and an RFC 4231 known-answer test. This provider remains optional, not selected for app messaging. |
| [core-models 0.0.7](https://crates.io/api/v1/crates/core-models/0.0.7/download), Apache-2.0 | Update hax-lib 0.3.7 to 0.4.2, removing unmaintained proc-macro-error2. No core-model implementation changes. Formal extraction under `cfg(hax)` is not qualified by this remediation. |
| [askama_derive 0.13.1](https://crates.io/api/v1/crates/askama_derive/0.13.1/download), MIT OR Apache-2.0 | Alias the existing build-time parser dependency to maintained toml 1.1.8, with parse/serde only. No template implementation changes. TOML 0.9 cannot deserialize Askama's borrowed strings; 1.1.8 supports them. |

Both affected qualification roots use the same patches. Historical mls-rs
qualification sources and locks remain untouched. Dependency library lockfiles
from the imported archives are omitted: the qualification roots own resolution.
Replace these patches with compatible upstream fixes when published.

## Verification

Use Rust 1.99.1. In this Nix environment set
`GLIBC_TUNABLES=glibc.rtld.optional_static_tls=1048576` for Rust commands.

```sh
pnpm test:dependency-security
pnpm run typecheck
cargo test --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features native
cargo check --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features bindings-tools
cargo test --locked --manifest-path artifacts/cryptlink/crypto/mls-qualification/pq-auth-candidate/Cargo.toml --all-features
cargo test --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml -p openmls_libcrux_crypto
```

Do not predict a clean scan or suppress residual warnings. The current
dependency review and remaining advisory scopes are recorded in
`reports/QYVEIL-DEPENDENCY-REVIEW-2026-10-30.md`; older scan counts below
are historical.

## Compatible dependency refresh, 2026-10-30

Both active qualification locks now select crypto-bigint 0.7.10 and ctutils
0.4.7, containing the official timing fixes. Provider selection, UniFFI ABI,
app ciphersuite and stored data formats are unchanged. crypto-bigint 0.5.5
remains through elliptic-curve 0.13's P-256/P-384 implementations; it is not
silently replaced by the incompatible 0.7 API.

The block-buffer 0.10.4 advisory remains visible. Its separate cursor does
not match the reported inline-cursor corruption; the native-feature unit
test exercises the published compression-panic vector. This is a narrow
source/test finding, not a general memory-safety or Miri qualification.

## Packaged builds

Checked-in WASM and Apple static libraries are prior-build artifacts, not evidence
about this dependency graph. Rebuild using the existing build-web-lab.sh and
build-replit-ios.sh tools before distributing a new native/browser crypto build;
regenerate notices and build evidence with them. Source tests are not signed
iPhone acceptance evidence. This remediation does not publish or sign a build.
