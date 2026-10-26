//! Bounded snapshot of upstream OpenMLS storage. No crypto implementation.
use super::*;
use openmls_memory_storage::MemoryStorage;
use openmls_rust_crypto::{OpenMlsRustCrypto, RustCrypto};
use openmls_traits::OpenMlsProvider;
const LIMIT: usize = 1024 * 1024;
pub(super) struct Provider { base: OpenMlsRustCrypto, storage: MemoryStorage }
impl Default for Provider {
    fn default() -> Self { Self { base: OpenMlsRustCrypto::default(), storage: MemoryStorage::default() } }
}
impl OpenMlsProvider for Provider {
    type CryptoProvider = RustCrypto;
    type RandProvider = RustCrypto;
    type StorageProvider = MemoryStorage;
    fn crypto(&self) -> &RustCrypto { self.base.crypto() }
    fn rand(&self) -> &RustCrypto { self.base.rand() }
    fn storage(&self) -> &MemoryStorage { &self.storage }
}
impl Drop for Provider {
    fn drop(&mut self) {
        for (mut k, mut v) in self.storage.values.get_mut()
            .unwrap_or_else(std::sync::PoisonError::into_inner).drain() { k.zeroize(); v.zeroize(); }
    }
}
impl Provider {
    pub fn save(&self) -> Result<Zeroizing<Vec<u8>>, VaultError> {
        let map = reject(self.storage.values.read())?;
        if map.len() > 512 { return Err(VaultError::Capacity); }
        let mut size = 4usize;
        for (k, v) in map.iter() {
            if k.len() > 4096 { return Err(VaultError::Capacity); }
            size = size.checked_add(8 + k.len() + v.len()).ok_or(VaultError::Capacity)?;
            if size > LIMIT { return Err(VaultError::Capacity); }
        }
        let mut out = Zeroizing::new(Vec::with_capacity(size));
        out.extend_from_slice(&(map.len() as u32).to_be_bytes());
        for (k, v) in map.iter() {
            out.extend_from_slice(&(k.len() as u32).to_be_bytes());
            out.extend_from_slice(&(v.len() as u32).to_be_bytes());
            out.extend_from_slice(k); out.extend_from_slice(v);
        }
        Ok(out)
    }
    pub fn load(mut bytes: &[u8]) -> Result<Self, VaultError> {
        fn take<'a>(b: &mut &'a [u8], n: usize) -> Result<&'a [u8], VaultError> {
            if n > b.len() { return Err(VaultError::Rejected); }
            let (a, r) = b.split_at(n); *b = r; Ok(a)
        }
        fn num(b: &mut &[u8]) -> Result<usize, VaultError> {
            Ok(u32::from_be_bytes(take(b, 4)?.try_into().unwrap()) as usize)
        }
        if bytes.len() > LIMIT { return Err(VaultError::Capacity); }
        let count = num(&mut bytes)?;
        if count > 512 { return Err(VaultError::Capacity); }
        let p = Self::default();
        {
            let mut map = reject(p.storage.values.write())?;
            for _ in 0..count {
                let k = num(&mut bytes)?; let v = num(&mut bytes)?;
                if k > 4096 || v > LIMIT { return Err(VaultError::Capacity); }
                let mut k = Zeroizing::new(take(&mut bytes, k)?.to_vec());
                let mut v = Zeroizing::new(take(&mut bytes, v)?.to_vec());
                if map.contains_key(k.as_slice()) { return Err(VaultError::Rejected); }
                map.insert(std::mem::take(&mut *k), std::mem::take(&mut *v));
            }
        }
        if !bytes.is_empty() { return Err(VaultError::Rejected); }
        Ok(p)
    }
}
