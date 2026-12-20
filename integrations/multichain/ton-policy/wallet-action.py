#!/usr/bin/env python3
"""Disposable wallet signing using the existing pinned tonsdk 1.0.15 bridge."""
import base64,json,sys
from pathlib import Path
from tonsdk.boc import Cell
from tonsdk.contract.wallet import WalletV4ContractR2
from tonsdk.utils import Address
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"native-ton"))
from wallet import keypair,b64
req=json.load(sys.stdin)
pub,secret=keypair(req["seed"])
wallet=WalletV4ContractR2(wc=0,public_key=pub,private_key=secret,wallet_id=698983191)
state=wallet.create_state_init()
assert state["code"].bytes_hash().hex()=="feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0"
body=Cell.one_from_boc(base64.b64decode(req["body"]))
init=Cell.one_from_boc(base64.b64decode(req["stateInit"])) if req.get("stateInit") else None
dest=Address(req["destination"]).to_string(True,True,req.get("bounce",True),False)
result=wallet.create_transfer_message(to_addr=dest,amount=req["amount"],seqno=req["seqno"],payload=body,send_mode=1,state_init=init)
external=result["message"]
print(json.dumps({"boc":b64(external),"hash":external.bytes_hash().hex()}))
