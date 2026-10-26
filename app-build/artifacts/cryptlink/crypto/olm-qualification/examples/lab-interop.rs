//! Synthetic interoperability test peer. Not an application server.
use std::io::{self, BufRead};
use qyveil_olm_qualification::NativeVault;
fn main() {
    let path = std::env::args().nth(1).expect("temporary database path");
    // Fixed test-only key; this fixture must never access application storage.
    let vault = NativeVault::open_existing_or_create(path, vec![42; 32]).unwrap();
    for line in io::stdin().lock().lines() {
        let request = line.unwrap();
        match vault.laboratory(request) {
            Ok(result) => println!("{result}"),
            Err(_) => println!(r#"{{"error":"rejected"}}"#),
        }
    }
}