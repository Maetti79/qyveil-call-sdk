"""Synthetic-only foreign-language ABI probe; no Qyveil app keys or files."""
import importlib
import json
import pathlib
import sys
import tempfile

sys.path.insert(0, sys.argv[1])
bindings = importlib.import_module("qyveil_olm_qualification")
with tempfile.TemporaryDirectory(prefix="qyveil-native-probe-") as folder:
    alice = bindings.NativeVault.open_existing_or_create(str(pathlib.Path(folder) / "alice.sqlite"), bytes([1] * 32))
    bob = bindings.NativeVault.open_existing_or_create(str(pathlib.Path(folder) / "bob.sqlite"), bytes([2] * 32))
    a = json.loads(alice.create_connection("peer"))
    b = json.loads(bob.create_connection("peer"))
    assert set(a) == {"identity", "one_time_key"}, "Secret fields crossed public result"
    alice.pair("peer", b["identity"], b["one_time_key"])
    bob.pair("peer", a["identity"], None)
    text = '{"v":2,"text":"Synthetic native boundary probe","metadata":{"createdAt":1700000000000}}'
    packet = alice.prepare("peer", "outgoing", text)
    assert packet == alice.prepare("peer", "outgoing", text)
    assert bob.import_packet("peer", "incoming", packet)
    assert bob.read_after_native_grant("peer", "incoming") == text
    assert bob.read_after_native_grant("peer", "incoming") == text
    bob.delete_local_message("peer", "incoming")
    assert not bob.import_packet("peer", "reimport", packet)
    assert not hasattr(bindings, "process"), "Raw key-pickle API must not be exported"
    def lab(vault, **request):
        return json.loads(vault.laboratory(json.dumps(request)))
    offer = lab(alice, operation="Offer")
    answer = lab(bob, operation="Join", bundle=offer["bundle"])
    paired = lab(alice, operation="Answer", id=offer["id"], bundle=answer["bundle"])
    assert paired["code"] == answer["code"]
    for vault in [alice, bob]:
        lab(vault, operation="Confirm", id=offer["id"], code=answer["code"])
    packet = lab(alice, operation="Send", id=offer["id"], operation_id="1"*32,
                 text="Synthetic lab ABI test", created_at=1700000000000, reply_to=None)["packet"]
    imported = lab(bob, operation="Import", packet=packet)
    clear = lab(bob, operation="Read", id=offer["id"], receipt=imported["receipt"])
    assert clear["text"] == "Synthetic lab ABI test"
    assert lab(alice, operation="Resend", id=offer["id"], message="1"*32)["packet"] == packet
print("PASS: generated native ABI, opaque key state, commit/resend, import/read/archive/delete/reimport")
print("PASS: isolated lab API, signed pairing/SAS, JSON packet roundtrip and resend through generated ABI")
print("NOT VERIFIED: Swift/Apple runtime, native grants, Keychain, QR identity verification, backup restore")