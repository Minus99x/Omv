#!/usr/bin/env python3
"""Disposable native validator integration using exact upstream TON local-net helpers.
No upstream test suite; no real-network config, external RPC or persisted wallet seeds.
"""
import asyncio
import base64
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
from contract import ton
from pytoniq_core import Address, Cell, InternalMsgInfo, MessageAny, StateInit, WalletMessage
from tontester.install import Install
from tontester.network import Network
from tonlib.tonlibjson import TonlibError

HERE = Path(__file__).resolve().parent

def assert_isolated():
    # Linux sandbox with loopback only, no non-loopback routes; fail closed.
    interfaces = {s.split(":")[0].strip() for s in Path("/proc/net/dev").read_text().splitlines()[2:]}
    routes = Path("/proc/net/route").read_text().splitlines()[1:]
    routes6 = Path("/proc/net/ipv6_route").read_text().splitlines()
    if interfaces != {"lo"} or any(s.split()[0] != "lo" for s in routes) or any(s.split()[-1] != "lo" for s in routes6):
        raise RuntimeError("native ledger requires loopback-only network")
    for k in list(os.environ):
        if k.lower().endswith("_proxy"): os.environ.pop(k)

def js(op, **kw):
    return json.loads(subprocess.run(["node", str(HERE / "wallet.mjs")],
                        input=json.dumps(dict(op=op, **kw)), text=True,
                        capture_output=True, check=True).stdout)

async def poll(fn, condition, timeout=60):
    async with asyncio.timeout(timeout):
        while True:
            state = await fn()
            if condition(state): return state
            await asyncio.sleep(0.5)

def raw_id(state):
    t=state.last_transaction_id
    if t is None or not t.hash or t.lt <= 0: raise RuntimeError("missing transaction ID")
    return {"lt": str(t.lt), "hash": t.hash.hex()}

def seq(state):
    return Cell.one_from_boc(state.data).begin_parse().load_uint(32)

async def main(build, source, work):
    assert_isolated()
    work.mkdir(mode=0o700, exist_ok=False)
    install=Install(build,source)
    install.tonlibjson.client_set_verbosity_level(0)
    async with Network(install, work, port_base=24500) as network:
        dht=network.create_dht_node()
        network.config.shard_validators=2
        nodes=[network.create_full_node() for _ in range(2)]
        for node in nodes:
            node.make_initial_validator()
            node.announce_to(dht)
        async with asyncio.TaskGroup() as group:
            group.create_task(dht.run())
            for node in nodes: group.create_task(node.run())
        await network.wait_mc_block(1)
        await network.wait_block(workchain=0,shard=-(2**63),seqno=1)
        client=await nodes[0].tonlib_client()
        client2=await nodes[1].tonlib_client()
        mainwallet=network.zerostate.main_wallet(client)
        seed=secrets.token_hex(32)
        init=js("init",seed=seed)
        wallet=Address(init["address"])
        recipient=Address((0,secrets.token_bytes(32)))
        stateinit=StateInit(code=Cell.one_from_boc(base64.b64decode(init["code"])),data=Cell.one_from_boc(base64.b64decode(init["data"])))
        message=WalletMessage(send_mode=3,message=MessageAny(info=InternalMsgInfo(
          ihr_disabled=True,bounce=False,bounced=False,src=mainwallet.address,dest=wallet,
          value=ton(5),ihr_fee=0,fwd_fee=0,created_lt=0,created_at=0),init=stateinit,body=Cell.empty()))
        await mainwallet.send(message)
        wallet_state=await poll(lambda:client.raw_get_account_state(wallet),lambda s:s.balance>0 and bool(s.code) and bool(s.data))
        initial_seq=seq(wallet_state)
        before=(await client2.raw_get_account_state(recipient)).balance
        # Uninitialized recipient may be represented as balance -1 by tonlib.
        before=max(0,before)
        request=dict(seed=seed,seqno=initial_seq,recipient=recipient.to_str(is_user_friendly=False),timeout=int(time.time())+180)
        signed=js("transfer",**request)
        await client.raw_send_message(base64.b64decode(signed["boc"]))
        updated=await poll(lambda:client2.raw_get_account_state(wallet),lambda s:bool(s.data) and seq(s)==initial_seq+1)
        received=await poll(lambda:client2.raw_get_account_state(recipient),lambda s:s.balance>=before+100000000)
        assert received.balance-before==100000000
        pos_wallet=raw_id(updated)
        pos_recipient=raw_id(received)
        # Independently retrieve the actual recipient transaction, not just balance.
        txs=await client2.raw_get_transactions(recipient,received.last_transaction_id)
        matched=[tx for tx in txs.transactions if tx.transaction_id and tx.transaction_id.hash.hex()==pos_recipient["hash"]]
        assert len(matched)==1 and matched[0].in_msg and matched[0].in_msg.value==100000000
        assert Address(matched[0].in_msg.source.account_address)==wallet
        assert Address(matched[0].in_msg.destination.account_address)==recipient
        assert received.block_id is not None
        stale=js("transfer",**(request|{"recipient":Address((0,secrets.token_bytes(32))).to_str(is_user_friendly=False)}))
        assert stale["hash"]!=signed["hash"]
        for label,body,expected in [
            ("duplicate-message",signed,"duplicate message"),
            ("stale-seqno",stale,"exitcode=33"),
            ("wrong-signature",js("transfer",**(request|{"seqno":initial_seq+1,"wrongSeed":secrets.token_hex(32)})),"exitcode=35")]:
            error=None
            try: await client.raw_send_message(base64.b64decode(body["boc"]))
            except TonlibError as e: error={"code":e.code,"message":str(e)}
            # Native full-node rejection plus finalized state unchanged. Never
            # count timeout or transport failure as authorization rejection.
            if error is None or expected not in error["message"].lower():
                raise RuntimeError(f"{label}: no explicit native external-message rejection: {error}")
            w=await client2.raw_get_account_state(wallet)
            r=await client2.raw_get_account_state(recipient)
            assert seq(w)==initial_seq+1 and r.balance==received.balance
            assert raw_id(w)==pos_wallet and raw_id(r)==pos_recipient
            print("OMEGAVAULT_TON_NEGATIVE "+json.dumps({"case":label,"error":error,"seqno":seq(w),"recipientBalance":str(r.balance)}),flush=True)
        print("OMEGAVAULT_TON_LEDGER "+json.dumps({"nativeValidators":2,"wallet":init["address"],"recipient":recipient.to_str(is_user_friendly=False),"walletTransaction":pos_wallet,"recipientTransaction":pos_recipient,"externalMessageHash":signed["hash"],"initialSeqno":initial_seq,"confirmedSeqno":seq(updated),"receivedNanoton":str(received.balance-before),"independentLiteserver":True,"recipientBlock":received.block_id.to_dict(),"recipientMessageHash":matched[0].in_msg.hash.hex()}),flush=True)

if __name__=="__main__":
    os.umask(0o077)
    if len(sys.argv)!=4: sys.exit("usage: ledger.py BUILD_DIR TON_SOURCE NEW_WORK_DIR")
    asyncio.run(asyncio.wait_for(main(*map(Path,sys.argv[1:])),timeout=240))
