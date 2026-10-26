use super::*;
#[test]
fn half_padding_has_versioned_bounds_and_reads_legacy_messages() {
    let (mut a,_,id)=pair();
    for n in ['a','b','c','d','e','f'] {send(&mut a,&id,n,"Padding check");}
    let state:State=serde_json::from_str(&a).unwrap();let p=&state.connections[&id];
    for (message,blob) in &p.archives {
        let plain=open(&p.archive_key,&archive_aad(&id,message),blob).unwrap();
        let mut m:Message=serde_json::from_slice(&plain).unwrap();
        assert_eq!(m.version,4);
        assert!((256..=1278).contains(&m.padding.len()));
        assert_eq!(m.padding.len()%2,0);
        for size in [256,1278] {m.padding="0".repeat(size);assert!(validate_message(&m,p,false).is_ok());}
        m.padding="0".repeat(1280);assert!(validate_message(&m,p,false).is_err());
        m.version=3;
        for size in [512,2558] {m.padding="0".repeat(size);assert!(validate_message(&m,p,false).is_ok());}
        m.padding="0".repeat(256);assert!(validate_message(&m,p,false).is_err());
        m.version=5;assert!(validate_message(&m,p,false).is_err());
    }
}
