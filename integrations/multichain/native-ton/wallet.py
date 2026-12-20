#!/usr/bin/env python3
"""Offline V4R2 wiring using the complete upstream TON SDK wallet contract."""
import base64
import json
import sys
from nacl.bindings import crypto_sign_seed_keypair
from tonsdk.contract.wallet import WalletV4ContractR2
from tonsdk.utils import Address

def b64(cell):
    return base64.b64encode(cell.to_boc(has_idx=False)).decode("ascii")

def keypair(seed):
    b = bytes.fromhex(seed)
    if len(b) != 32:
        raise ValueError("expected a 32-byte disposable seed")
    return crypto_sign_seed_keypair(b)

def main(req):
    op = req["op"]
    if op not in ("init", "transfer"):
        raise ValueError("unknown wallet operation")
    if op == "init" and "publicKey" in req:
        pub, secret = bytes.fromhex(req["publicKey"]), None
    else:
        pub, secret = keypair(req["seed"])
    if len(pub) != 32:
        raise ValueError("expected 32-byte public key")
    if op == "transfer" and "wrongSeed" in req:
        _, secret = keypair(req["wrongSeed"])
    wallet = WalletV4ContractR2(wc=0, public_key=pub, private_key=secret,
                                wallet_id=req.get("walletId", 698983191))
    state = wallet.create_state_init()
    if state["code"].bytes_hash().hex() != "feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0":
        raise RuntimeError("unexpected standard V4R2 code")
    if op == "init":
        return {"address": state["address"].to_string(False), "code": b64(state["code"]), "data": b64(state["data"])}
    # SDK's upstream V4 builder fixes expiry to now + 60s for seqno > 0
    # and its standard initializer expiry for seqno 0. No custom signing.
    dest = Address(req["recipient"]).to_string(True, True, False, False)
    result = wallet.create_transfer_message(to_addr=dest, amount=100000000,
                                            seqno=req["seqno"], send_mode=1)
    external = result["message"]
    return {"boc": b64(external), "hash": external.bytes_hash().hex()}

if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin))))
