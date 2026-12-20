#!/usr/bin/env python3
"""Existing Tolk policy on two actual isolated TON v2026.11 validators."""
import asyncio,base64,json,os,secrets,subprocess,sys,time
from pathlib import Path
from contract import ton
from pytoniq_core import Address,Cell,InternalMsgInfo,MessageAny,StateInit,WalletMessage,Transaction,begin_cell
from tontester.install import Install
from tontester.network import Network
from tonlib.tonlibjson import TonlibError
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/"native-ton"))
from ledger import assert_isolated,js,poll,raw_id,seq
def raw(a): return a.to_str(is_user_friendly=False)
def request(cmd,obj):
    p=subprocess.run(cmd,input=json.dumps(obj),text=True,capture_output=True,check=True,timeout=30)
    return json.loads(p.stdout)
def body(op,round=None,extra=None):
    c=begin_cell().store_uint(0x4f560000+op,32)
    if round is not None: c.store_uint(round,64)
    if extra is not None:c.store_address(extra)
    return c.end_cell()
def b64(c):return base64.b64encode(c.to_boc(has_idx=False)).decode()
def tid(s):return s.last_transaction_id.lt if s.last_transaction_id else 0
def policy(s):
    if not s.data:return None
    data=Cell.one_from_boc(s.data).begin_parse()
    cfg=data.load_ref()
    approvals=data.load_maybe_ref()
    count=data.load_uint(16);rnd=data.load_uint(64);last=data.load_uint(64);phase=data.load_uint(8)
    return {"configHash":cfg.hash.hex(),"hasApprovals":approvals is not None,"count":count,"round":rnd,"lastHeartbeat":last,"phase":phase}
async def main(build,source,work):
    assert_isolated()
    work.mkdir(mode=0o700,exist_ok=False)
    install=Install(build,source);install.tonlibjson.client_set_verbosity_level(0)
    ev={"runtime":"TON v2026.11","nativeValidators":2,"receipts":{},"denials":{}}
    async with Network(install,work,port_base=24600) as network:
        dht=network.create_dht_node();network.config.shard_validators=2
        nodes=[network.create_full_node() for _ in range(2)]
        for n in nodes:n.make_initial_validator();n.announce_to(dht)
        async with asyncio.TaskGroup() as group:
            group.create_task(dht.run())
            for n in nodes:group.create_task(n.run())
        await network.wait_mc_block(1);await network.wait_block(workchain=0,shard=-(2**63),seqno=1)
        client=await nodes[0].tonlib_client();check=await nodes[1].tonlib_client()
        faucet=network.zerostate.main_wallet(client)
        actors={}
        for label in ["owner","g1","g2","g3","outsider"]:
            seed=secrets.token_hex(32);init=js("init",seed=seed);addr=Address(init["address"])
            initcell=StateInit(code=Cell.one_from_boc(base64.b64decode(init["code"])),data=Cell.one_from_boc(base64.b64decode(init["data"])))
            msg=WalletMessage(send_mode=3,message=MessageAny(info=InternalMsgInfo(ihr_disabled=True,bounce=False,bounced=False,src=faucet.address,dest=addr,value=ton(10),ihr_fee=0,fwd_fee=0,created_lt=0,created_at=0),init=initcell,body=Cell.empty()))
            await faucet.send(msg)
            await poll(lambda:check.raw_get_account_state(addr),lambda s:s.balance>0 and bool(s.code) and bool(s.data))
            actors[label]=(seed,addr)
        recipient=Address((0,secrets.token_bytes(32)));amount=1000000000;delay=45
        prepared=request(["node",str(HERE/"prepare-vaults.mjs")],{"owner":raw(actors["owner"][1]),"destination":raw(recipient),"guardians":[raw(actors[g][1]) for g in ["g1","g2","g3"]],"amount":str(amount),"delay":delay})
        ev.update({"codeHash":prepared["codeHash"],"compiler":prepared["version"],"recipient":raw(recipient),"owner":raw(actors["owner"][1]),"delay":delay})
        vs=prepared["vaults"]
        async def get(label):return await check.raw_get_account_state(Address(vs[label]["address"]))
        async def transact(label,v,actor,op,rnd=None,expected=0,deploy=False,extra=None,any_error=False):
            dest=Address(vs[v]["address"]);seed,wallet=actors[actor]
            old=await get(v);w=await check.raw_get_account_state(wallet);oldseq=seq(w)
            payload=body(op,rnd,extra)
            signed=request([os.environ["OMEGA_TON_PYTHON"],str(HERE/"wallet-action.py")],{"seed":seed,"destination":raw(dest),"amount":1200000000 if deploy else 50000000,"seqno":oldseq,"body":b64(payload),"stateInit":vs[v]["stateInit"] if deploy else None,"bounce":not deploy})
            await client.raw_send_message(base64.b64decode(signed["boc"]))
            new=await poll(lambda:get(v),lambda s:tid(s)>tid(old),timeout=30)
            txs=await check.raw_get_transactions(dest,new.last_transaction_id)
            records=[x for x in txs.transactions if x.transaction_id and x.transaction_id.hash==new.last_transaction_id.hash]
            assert len(records)==1,label
            record=records[0];cell=Cell.one_from_boc(record.data)
            assert cell.hash==record.transaction_id.hash,label
            tx=Transaction.deserialize(cell.begin_parse());d=tx.description
            assert tx.in_msg and tx.in_msg.info.src==wallet,label
            assert tx.in_msg.body.hash==payload.hash,label
            assert d.compute_ph.type_=="vm",f"{label}: {d.compute_ph.type_}"
            code=d.compute_ph.exit_code
            if any_error:assert code!=0 and d.aborted,label
            else:assert code==expected and d.aborted==(expected!=0),f"{label}: {code}, {d.aborted}"
            if expected==0 and not any_error:assert d.compute_ph.success and (d.action is None or d.action.success)
            if new.data and new.code:
                assert Cell.one_from_boc(new.code).hash.hex()==prepared["codeHash"]
                assert policy(new)["configHash"]==vs[v]["configHash"]
            e={"vault":raw(dest),"actor":raw(wallet),"transaction":raw_id(new),"block":new.block_id.to_dict(),"now":tx.now,"inMessageHash":record.in_msg.hash.hex(),"exitCode":code,"aborted":d.aborted,"state":policy(new),"outbound":[{"source":m.source.account_address,"destination":m.destination.account_address,"value":str(m.value),"hash":m.hash.hex()} for m in record.out_msgs]}
            (ev["receipts"] if expected==0 and not any_error else ev["denials"])[label]=e
            print("OMEGAVAULT_TON_POLICY_CASE "+json.dumps({"label":label,"receipt":e}),flush=True)
            return e,signed
        async def wait_time(deadline):
            while int(time.time())<=deadline+2:await asyncio.sleep(0.5)
        await transact("invalidThreshold","badThreshold","owner",1,expected=412,deploy=True)
        await transact("unauthorizedEnroll","badOwner","outsider",1,expected=401,deploy=True)
        e,_=await transact("enroll","recovery","owner",1,deploy=True)
        assert e["state"]["phase"]==1 and e["state"]["round"]==1 and e["state"]["count"]==0
        await transact("earlyRecovery","recovery","g1",4,1,expected=407)
        await transact("outsiderHeartbeat","recovery","outsider",2,1,expected=404)
        await transact("outsiderApproval","recovery","outsider",3,1,expected=405)
        await transact("firstApproval","recovery","g1",3,1)
        await transact("duplicateApproval","recovery","g1",3,1,expected=406)
        await wait_time(e["state"]["lastHeartbeat"]+delay)
        await transact("underQuorum","recovery","g1",4,1,expected=408)
        heartbeat,_=await transact("heartbeat","recovery","owner",2,1)
        assert heartbeat["state"]["round"]==2 and heartbeat["state"]["count"]==0 and not heartbeat["state"]["hasApprovals"]
        assert heartbeat["state"]["lastHeartbeat"]>e["state"]["lastHeartbeat"]
        await transact("staleApproval","recovery","g2",3,1,expected=403)
        await transact("freshApproval1","recovery","g1",3,2)
        await transact("freshApproval2","recovery","g2",3,2)
        t,_=await transact("resetEarly","recovery","g1",4,2,expected=407)
        assert t["now"]<heartbeat["state"]["lastHeartbeat"]+delay
        await wait_time(heartbeat["state"]["lastHeartbeat"]+delay)
        await transact("outsiderRecover","recovery","outsider",4,2,expected=405)
        await transact("wrongDestination","recovery","g1",4,2,expected=1,extra=actors["outsider"][1],any_error=True)
        await transact("guardianCancel","recovery","g1",5,2,expected=404)
        before=max(0,(await check.raw_get_account_state(recipient)).balance)
        recovered,signed=await transact("recover","recovery","g3",4,2)
        assert recovered["state"]["phase"]==2
        received=await poll(lambda:check.raw_get_account_state(recipient),lambda s:s.balance>=before+amount)
        assert received.balance-before==amount
        txs=await check.raw_get_transactions(recipient,received.last_transaction_id)
        matched=[x for x in txs.transactions if x.transaction_id.hash==received.last_transaction_id.hash]
        assert len(matched)==1 and matched[0].in_msg.value==amount and Address(matched[0].in_msg.source.account_address)==Address(vs["recovery"]["address"])
        ev["recovery"]={"receivedNanoton":str(received.balance-before),"transaction":raw_id(received),"recipientBlock":received.block_id.to_dict(),"messageHash":matched[0].in_msg.hash.hex()}
        assert any(x["hash"]==ev["recovery"]["messageHash"] and x["value"]==str(amount) for x in recovered["outbound"])
        await transact("freshReplay","recovery","g1",4,2,expected=403)
        try:await client.raw_send_message(base64.b64decode(signed["boc"]))
        except TonlibError as error:
            assert "duplicate message" in str(error).lower() or "exitcode=33" in str(error).lower()
            ev["exactSignedReplayRejected"]=str(error)
        else:raise AssertionError("exact signed replay admitted")
        assert (await check.raw_get_account_state(recipient)).balance==received.balance
        ev["replayNoSecondTransfer"]=True
        await transact("enrollCancel","cancel","owner",1,deploy=True)
        cancelled,_=await transact("cancel","cancel","owner",5,1)
        assert cancelled["state"]["phase"]==3
        payout=[x for x in cancelled["outbound"] if x["value"]==str(amount) and Address(x["destination"])==actors["owner"][1]]
        assert len(payout)==1
        owner=actors["owner"][1]
        async def owner_tr():
            s=await check.raw_get_account_state(owner)
            return await check.raw_get_transactions(owner,s.last_transaction_id)
        tr=await poll(owner_tr,lambda rs:any(x.in_msg and x.in_msg.hash.hex()==payout[0]["hash"] for x in rs.transactions))
        refund=next(x for x in tr.transactions if x.in_msg and x.in_msg.hash.hex()==payout[0]["hash"])
        assert refund.in_msg.value==amount and Address(refund.in_msg.source.account_address)==Address(vs["cancel"]["address"])
        ev["cancellation"]={"returnedNanoton":str(amount),"transaction":{"lt":str(refund.transaction_id.lt),"hash":refund.transaction_id.hash.hex()},"messageHash":payout[0]["hash"]}
        await transact("canceledRecovery","cancel","g1",4,1,expected=403)
        await transact("canceledHeartbeat","cancel","owner",2,1,expected=403)
        ev["verified"]=True;print("OMEGAVAULT_TON_POLICY "+json.dumps(ev),flush=True)
if __name__=="__main__":
    os.umask(0o077)
    if len(sys.argv)!=4:sys.exit("usage: ledger.py BUILD_DIR TON_SOURCE NEW_WORK_DIR")
    asyncio.run(asyncio.wait_for(main(*map(Path,sys.argv[1:])),timeout=360))
