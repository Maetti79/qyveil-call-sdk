//! Development-only WASM peer. Snapshots stay within the persistence worker.
use std::collections::{BTreeMap, BTreeSet};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use zeroize::{Zeroize, Zeroizing};
use wasm_bindgen::prelude::*;
#[path = "lab.rs"]
mod lab;
#[path = "pq.rs"]
mod pq;
#[path = "archive_crypto.rs"]
mod archive_crypto;
use archive_crypto::{random_key, seal, open};
const MAX_STATE: usize = 8 * 1024 * 1024;
#[derive(Debug)]
enum VaultError { Rejected, Capacity }
fn reject<T, E>(r: Result<T, E>) -> Result<T, VaultError> { r.map_err(|_| VaultError::Rejected) }

#[wasm_bindgen]
pub struct BrowserLab { state: Zeroizing<String>, production: bool }
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot { v: u8, production: bool, state: String }
#[wasm_bindgen]
impl BrowserLab {
    #[wasm_bindgen(constructor)]
    pub fn new(production: bool) -> Self {
        Self { state: Zeroizing::new(if production { pq::empty_state().into() }
            else { r#"{"connections":{},"retired":[]}"#.into() }), production }
    }
    pub fn snapshot(&self) -> Result<String, JsValue> {
        serde_json::to_string(&Snapshot { v: if self.production { 4 } else { 2 }, production: self.production, state: self.state.to_string() })
            .map_err(|_| JsValue::from_str("Snapshot encoding failed"))
    }
    pub fn restore(snapshot: &str, production: bool) -> Result<BrowserLab, JsValue> {
        if snapshot.len() > 2 * MAX_STATE + 4096 { return Err(JsValue::from_str("Snapshot too large")); }
        let mut saved: Snapshot = serde_json::from_str(snapshot)
            .map_err(|_| JsValue::from_str("Invalid saved browser state"))?;
        if saved.v != if production { 4 } else { 2 } || saved.production != production || saved.state.len() > MAX_STATE {
            saved.state.zeroize();
            return Err(JsValue::from_str("Unsupported saved browser state; not reset"));
        }
        let state = Zeroizing::new(std::mem::take(&mut saved.state));
        dispatch(&state, r#"{"operation":"List"}"#, production)
            .map_err(|_| JsValue::from_str("Invalid saved browser state; not reset"))?;
        Ok(Self { state, production })
    }
    pub fn request(&mut self, request: &str) -> Result<String, JsValue> {
        let (next, result) = dispatch(&self.state, request, self.production)
            .map_err(|_| JsValue::from_str("Test operation rejected; state unchanged"))?;
        self.state = Zeroizing::new(next);
        Ok(result)
    }
}
fn dispatch(state: &str, request: &str, production: bool) -> Result<(String, String), VaultError> {
    if production { pq::request(state, request) } else { lab::browser_request(state, request, false) }
}