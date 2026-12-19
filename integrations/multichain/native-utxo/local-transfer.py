#!/usr/bin/env python3
"""Phase A: native Core RPC wallet, signature proof and ordinary transfer.
No policy or recovery logic; no private keys or signed bytes in output."""
import argparse, json, secrets, subprocess
from decimal import Decimal

p=argparse.ArgumentParser()
p.add_argument("--chain", choices=["litecoin","dogecoin","bitcoin-cash"], required=True)
p.add_argument("--cli", required=True)
p.add_argument("--datadir", required=True)
p.add_argument("--genesis", required=True)
a=p.parse_args()
base=[a.cli,"-regtest","-datadir="+a.datadir]
def cli(method,*args, fail=False):
    r=subprocess.run(base+[method]+[str(v) for v in args],capture_output=True,text=True,timeout=60)
    if fail:
        if r.returncode==0: raise RuntimeError("Unexpected RPC success: "+method)
        return r.stderr.strip()
    if r.returncode: raise RuntimeError(method+": "+r.stderr.strip())
    return r.stdout.strip()
def rpc(method,*args):
    return json.loads(cli(method,*args),parse_float=Decimal)
def check(x,msg):
    if not x: raise RuntimeError(msg)
def rpc_bool(method,*args):return rpc(method,*args) is True
def addr():
    if a.chain=="litecoin":return cli("getnewaddress","","legacy")
    return cli("getnewaddress")
def mine(n,to):
    if a.chain=="dogecoin":
        # Dogecoin Core's built-in regtest wallet miner.
        return rpc("generate",n)
    return rpc("generatetoaddress",n,to)
def amount(x):return Decimal(str(x))
chaininfo=rpc("getblockchaininfo")
genesis=cli("getblockhash",0)
check(chaininfo["chain"]=="regtest" and genesis==a.genesis,"wrong chain/genesis")
check(rpc("getnetworkinfo")["connections"]==0,"unexpected peers")
if a.chain=="litecoin":
    rpc("createwallet","omega-phase-a")
    base.insert(3,"-rpcwallet=omega-phase-a")
owner,recipient,change,miner=addr(),addr(),addr(),addr()
check(len({owner,recipient,change,miner})==4,"wallet generated duplicate addresses")
message="OmegaVault Phase A ownership|"+a.chain+"|"+genesis+"|"+secrets.token_hex(32)
signature=cli("signmessage",owner,message)
check(rpc_bool("verifymessage",owner,signature,message),"native proof failed")
check(not rpc_bool("verifymessage",recipient,signature,message),"wrong address proof accepted")
check(not rpc_bool("verifymessage",owner,signature,message+"tamper"),"changed challenge accepted")
mine(110,miner)
fund=cli("sendtoaddress",owner,"10.0")
mine(1,miner)
funding=[x for x in rpc("listunspent",1) if x.get("txid")==fund and x.get("address")==owner and amount(x["amount"])==Decimal(10)]
check(len(funding)==1,"expected independently funded owner outpoint")
vout=funding[0]["vout"]
outpoint=rpc("gettxout",fund,vout)
check(amount(outpoint["value"])==Decimal(10),"wrong owner funding")
inputs=json.dumps([{"txid":fund,"vout":vout}],separators=(",",":"))
fee=Decimal("0.1") if a.chain=="dogecoin" else Decimal("0.001")
outputs=json.dumps({recipient:1,change:float(Decimal(9)-fee)},separators=(",",":"))
raw=cli("createrawtransaction",inputs,outputs)
if a.chain=="dogecoin":
    unauthorized=rpc("signrawtransaction",raw,"[]","[]")
    signed=rpc("signrawtransaction",raw)
else:
    unauthorized=rpc("signrawtransactionwithkey",raw,"[]")
    signed=rpc("signrawtransactionwithwallet",raw)
check(unauthorized["complete"] is False,"unauthorized transaction signed")
check(signed["complete"] is True,"wallet signing failed")
denial=cli("sendrawtransaction",unauthorized["hex"],fail=True)
check("error code: -26" in denial and "script-verify-flag-failed" in denial,"unexpected native denial for unsigned transfer")
# Verify the authorized native wallet transaction before submission through Core.
decoded=rpc("decoderawtransaction",signed["hex"])
check(len(decoded["vin"])==1 and decoded["vin"][0]["txid"]==fund and decoded["vin"][0]["vout"]==vout,"wrong signed input")
check(len(decoded["vout"])==2 and sum(amount(o["value"]) for o in decoded["vout"])==Decimal(10)-fee,"wrong outputs or fee")
txid=cli("sendrawtransaction",signed["hex"])
check(txid==decoded["txid"],"wrong transaction ID")
blocks=mine(1,miner)
receipt=rpc("gettransaction",txid)
check(receipt["confirmations"]>=1 and receipt["blockhash"] in blocks,"transaction not mined")
check(cli("gettxout",fund,vout) in ("","null"),"old outpoint unspent")
recipient_out=[x for x in decoded["vout"] if amount(x["value"])==Decimal(1)]
check(len(recipient_out)==1,"recipient output missing")
out=rpc("gettxout",txid,recipient_out[0]["n"])
script=out["scriptPubKey"]
# Bitcoin-derived RPCs expose addresses as a list or a single address.
check(recipient in script.get("addresses",[]) or script.get("address")==recipient,"native output address mismatch")
check(amount(out["value"])==Decimal(1),"wrong recipient amount")
replay=cli("sendrawtransaction",signed["hex"],fail=True)
check("error code: -27" in replay and "already in block chain" in replay.lower(),"unexpected native replay denial")
check(rpc("getnetworkinfo")["connections"]==0,"unexpected peers")
print("OMEGAVAULT_PHASE_A_UTXO "+json.dumps({"chain":a.chain,"genesis":genesis,"node":rpc("getnetworkinfo")["subversion"],"ownerProof":True,"wrongAddressRejected":True,"tamperedMessageRejected":True,"funding":fund,"spentVout":vout,"transferTxid":txid,"blockHash":receipt["blockhash"],"confirmations":receipt["confirmations"],"recipientBaseUnits":"100000000","wrongKeyIncomplete":True,"unsignedBroadcastDenied":denial,"replayDenied":replay,"peerCount":0},separators=(",",":")))
