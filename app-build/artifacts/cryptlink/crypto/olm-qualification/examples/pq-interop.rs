//! Synthetic PQ interoperability peer. Never point this at app storage.
use std::io::{self, BufRead};
use qyveil_olm_qualification::NativeVault;
fn main() {
    let path = std::env::args().nth(1).expect("temporary database path");
    // Test fixture only; production keys remain PIN-protected in the native owner.
    let vault = NativeVault::open_existing_or_create(path, vec![42;32]).unwrap();
    for line in io::stdin().lock().lines() {
        let request = line.unwrap();
        match vault.pq_messaging(request) {
            Ok(result) => println!("{result}"),
            Err(_) => println!("{{\"error\":\"rejected\"}}"),
        }
    }
}
