use super::*;
#[test]
fn live_call_exporter_is_fresh_contact_bound_and_separate_from_transport() {
    let (mut a, mut b, id) = pair();
    assert_eq!(run(&mut a,json!({"operation":"CallStatus"}))["version"],1);
    let context="a".repeat(64);
    let ka=run(&mut a,json!({"operation":"CallExport","id":id,"context":context}));
    let kb=run(&mut b,json!({"operation":"CallExport","id":id,"context":context}));
    assert_eq!(ka["key"],kb["key"]);
    assert_eq!(ka["epoch"],kb["epoch"]);
    assert_eq!(ka["own"],kb["peer"]);
    assert_ne!(ka["key"],run(&mut a,json!({"operation":"TransportExport","id":id}))["key"]);
    assert_ne!(ka["key"],run(&mut a,json!({"operation":"CallExport","id":id,"context":"b".repeat(64)}))["key"]);
    assert_eq!(B64.decode(ka["key"].as_str().unwrap()).unwrap().len(),32);
    let (mut other,_,other_id)=pair();
    assert_ne!(ka["key"],run(&mut other,json!({"operation":"CallExport","id":other_id,"context":context}))["key"]);
}
#[test]
fn live_call_exporter_rejects_unconfirmed_and_malformed_contexts() {
    let (a,_,id)=pair();
    for context in ["".into(),"a".repeat(63),"A".repeat(64),"g".repeat(64),"a".repeat(65)] {
        assert!(request(&a,&json!({"operation":"CallExport","id":id,"context":context}).to_string()).is_err());
    }
    let mut fresh=empty_state().to_string();
    let offer=run(&mut fresh,json!({"operation":"Offer"}));
    assert!(request(&fresh,&json!({"operation":"CallExport","id":offer["id"],"context":"a".repeat(64)}).to_string()).is_err());
}
#[test]
fn exporter_is_contact_bound_and_does_not_read_messages() {
    let (mut a, mut b, id) = pair();
    let ka = run(&mut a, json!({"operation":"TransportExport","id":id}));
    let kb = run(&mut b, json!({"operation":"TransportExport","id":id}));
    assert_eq!(ka["key"], kb["key"]);
    assert_eq!(ka["own"], kb["peer"]);
    assert_eq!(ka["transcript"], kb["transcript"]);
    let (mut other, _, other_id) = pair();
    assert_ne!(ka["key"], run(&mut other,json!({"operation":"TransportExport","id":other_id}))["key"]);
    let packet = send(&mut a,&id,'a',"not automatically read");
    run(&mut b,json!({"operation":"Import","packet":packet}));
    run(&mut b,json!({"operation":"TransportExport","id":id}));
    let list=run(&mut b,json!({"operation":"List"}));
    assert_eq!(list["connections"][0]["pending"].as_array().unwrap().len(),1);
    assert_eq!(list["connections"][0]["archives"].as_array().unwrap().len(),0);
    run(&mut a,json!({"operation":"TransportDelivery","id":id,"message":"a".repeat(32),"state":"queued"}));
    run(&mut a,json!({"operation":"TransportDelivery","id":id,"message":"a".repeat(32),"state":"sending"}));
    let stored = a.clone();
    assert_eq!(run(&mut a,json!({"operation":"TransportDeliveries","id":id}))["a".repeat(32)]["attempts"],1);
    let mut restored = stored;
    run(&mut restored,json!({"operation":"TransportDelivery","id":id,"message":"a".repeat(32),"state":"stored"}));
    assert_eq!(run(&mut restored,json!({"operation":"TransportDelivery","id":id,"message":"a".repeat(32),"state":"retry"}))["state"],"stored");
    let mut fresh=empty_state().to_string();
    let offer=run(&mut fresh,json!({"operation":"Offer"}));
    assert!(request(&fresh,&json!({"operation":"TransportExport","id":offer["id"]}).to_string()).is_err());
}
