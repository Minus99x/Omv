use std::{rc::Rc,cell::Cell};
use ed25519_dalek::{Signer,SigningKey};
use omega_stellar_policy::{OmegaVaultClient,PolicyError,Vault};
use soroban_sdk::{Address,Bytes,BytesN,Env,IntoVal,Symbol,TryFromVal,Val,Vec,token,testutils::Ledger,xdr::*};

fn account_id(key:&SigningKey)->AccountId {AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(key.verifying_key().to_bytes())))}
fn account(e:&Env,key:&SigningKey)->Address {
    let id=account_id(key);
    let k=Rc::new(LedgerKey::Account(LedgerKeyAccount{account_id:id.clone()}));
    let v=Rc::new(LedgerEntry{last_modified_ledger_seq:0,ext:LedgerEntryExt::V0,data:LedgerEntryData::Account(AccountEntry{
        account_id:id.clone(),balance:100_000_000,seq_num:SequenceNumber(0),num_sub_entries:0,inflation_dest:None,
        flags:0,home_domain:Default::default(),thresholds:Thresholds([1,1,1,1]),signers:Default::default(),ext:AccountEntryExt::V0
    })});
    e.host().add_ledger_entry(&k,&v,None).unwrap();
    Address::try_from_val(e,&ScVal::Address(ScAddress::Account(id))).unwrap()
}
fn sc_address(a:&Address)->ScAddress {let ScVal::Address(x)=ScVal::from(a) else {panic!()};x}
fn invocation(contract:&Address,function:&str,args:&Vec<Val>,children:std::vec::Vec<SorobanAuthorizedInvocation>)->SorobanAuthorizedInvocation{
    let ScVal::Vec(Some(vals))=ScVal::from(args) else {panic!()};
    SorobanAuthorizedInvocation{function:SorobanAuthorizedFunction::ContractFn(InvokeContractArgs{
        contract_address:sc_address(contract),function_name:ScSymbol(function.try_into().unwrap()),args:vals.0,
    }),sub_invocations:children.try_into().unwrap()}
}
fn authorize(e:&Env,key:&SigningKey,address:&Address,inv:SorobanAuthorizedInvocation,nonce:i64)->(SorobanAuthorizationEntry,[u8;32]){
    let expiration=e.ledger().sequence()+100;
    let preimage=HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization{
        network_id:Hash(e.ledger().network_id().to_array()),nonce,signature_expiration_ledger:expiration,invocation:inv.clone()
    }).to_xdr(Limits::none()).unwrap();
    let hash=e.crypto().sha256(&Bytes::from_slice(e,&preimage)).to_array();
    let signature=key.sign(&hash).to_bytes();
    let sig=ScVal::Vec(Some(ScVec(std::vec![ScVal::Map(Some(ScMap(std::vec![
        ScMapEntry{key:ScVal::Symbol("public_key".try_into().unwrap()),val:ScVal::Bytes(ScBytes(key.verifying_key().to_bytes().to_vec().try_into().unwrap()))},
        ScMapEntry{key:ScVal::Symbol("signature".try_into().unwrap()),val:ScVal::Bytes(ScBytes(signature.to_vec().try_into().unwrap()))},
    ].try_into().unwrap())))].try_into().unwrap())));
    (SorobanAuthorizationEntry{credentials:SorobanCredentials::Address(SorobanAddressCredentials{
        address:sc_address(address),nonce,signature_expiration_ledger:expiration,signature:sig
    }),root_invocation:inv},hash)
}
fn hex(bytes:&[u8])->String {bytes.iter().map(|b|format!("{b:02x}")).collect()}
#[test]
fn native_wasm_signed_xlm_lifecycle(){
    let e=Env::default();
    e.ledger().set_timestamp(100);
    e.ledger().set_sequence_number(10);
    e.ledger().set_base_reserve(5_000_000);
    let keys:std::vec::Vec<_>=(1..=6).map(|v|SigningKey::from_bytes(&[v;32])).collect();
    let accounts:std::vec::Vec<_>=keys.iter().map(|k|account(&e,k)).collect();
    let [owner,g1,g2,outsider,rescue,owner2]=accounts.as_slice() else{panic!()};
    let asset=Asset::Native.to_xdr(Limits::none()).unwrap();
    let xlm=e.deployer().with_stellar_asset(Bytes::from_slice(&e,&asset)).deploy();
    let token=token::Client::new(&e,&xlm);
    let wasm=std::fs::read("target/wasm32v1-none/release/omega_stellar_policy.wasm").unwrap();
    let contract=e.register(wasm.as_slice(),());
    let canceled=e.register(wasm.as_slice(),());
    let sequence=Cell::new(0i64);
    let make=|contract:&Address,who:usize,method:&str,args:Vec<Val>,sub:std::vec::Vec<SorobanAuthorizedInvocation>,wrong_key:bool|{
        let nonce=sequence.get()+1;sequence.set(nonce);
        authorize(&e,if wrong_key{&keys[3]}else{&keys[who]},&accounts[who],invocation(contract,method,&args,sub),nonce)
    };
    let invoke=|contract:&Address,method:&str,args:Vec<Val>,entry:Option<&SorobanAuthorizationEntry>|{
        match entry{Some(a)=>e.set_auths(&[a.clone()]),None=>e.set_auths(&[])};
        e.try_invoke_contract::<(),PolicyError>(contract,&Symbol::new(&e,method),args)
    };
    let execute=|label:&str,contract:&Address,who:usize,method:&str,args:Vec<Val>,children:std::vec::Vec<SorobanAuthorizedInvocation>,expect:Option<PolicyError>|{
        let (entry,hash)=make(contract,who,method,args.clone(),children,false);
        let result=invoke(contract,method,args,Some(&entry));
        match expect{None=>assert!(matches!(result,Ok(Ok(()))),"{label}: {result:?}"),
            Some(code)=>assert_eq!(result,Err(Ok(code)),"{label}")}
        println!("STELLAR_{} {label} auth_hash={} result={result:?}",if expect.is_none(){"CONFIRMED"}else{"DENIED"},hex(&hash));
        entry
    };
    let amount=1_000_000i128;
    let members=Vec::from_array(&e,[g1.clone(),g2.clone()]);
    let enroll_args=|who:&Address,gs:Vec<Address>|(who,rescue,gs,2u32,10u64,amount).into_val(&e);
    let enroll_children=|who:&Address,c:&Address|std::vec![invocation(&xlm,"transfer",&(who,c,amount).into_val(&e),std::vec![])];
    let args=|actor:&Address,round:u64| (actor,round).into_val(&e);
    let call=|label:&str,c:&Address,who:usize,method:&str,round:u64,expect:Option<PolicyError>|
        execute(label,c,who,method,args(&accounts[who],round),std::vec![],expect);
    let state=|c:&Address|->Vault{OmegaVaultClient::new(&e,c).state()};
    let prior=token.balance(rescue);
    execute("duplicate_enrollment",&contract,0,"enroll",enroll_args(owner,Vec::from_array(&e,[g1.clone(),g1.clone()])),enroll_children(owner,&contract),Some(PolicyError::Invalid));
    let owner_balance=token.balance(owner);
    let initial=enroll_args(owner,members.clone());
    let (bad,bad_hash)=make(&contract,0,"enroll",initial.clone(),enroll_children(owner,&contract),true);
    assert!(invoke(&contract,"enroll",initial.clone(),Some(&bad)).is_err());
    assert!(invoke(&contract,"enroll",initial.clone(),None).is_err());
    assert_eq!(token.balance(owner),owner_balance);
    println!("STELLAR_DENIED forged_and_missing_owner auth_hash={}",hex(&bad_hash));
    execute("enroll",&contract,0,"enroll",initial,enroll_children(owner,&contract),None);
    assert_eq!(token.balance(&contract),amount);assert_eq!(token.balance(owner),owner_balance-amount);
    call("early",&contract,1,"approve",0,Some(PolicyError::Early));
    call("unauthorized_heartbeat",&contract,3,"heartbeat",0,Some(PolicyError::Owner));
    e.ledger().set_timestamp(110);
    call("outsider",&contract,3,"approve",0,Some(PolicyError::Guardian));
    call("prior_approval",&contract,1,"approve",0,None);
    call("duplicate",&contract,1,"approve",0,Some(PolicyError::Duplicate));
    call("under_quorum",&contract,1,"recover",0,Some(PolicyError::Quorum));
    call("heartbeat",&contract,0,"heartbeat",0,None);
    assert_eq!(state(&contract).round,1);assert!(state(&contract).approvals.is_empty());assert_eq!(state(&contract).eligible,120);
    call("stale_round",&contract,2,"approve",0,Some(PolicyError::Stale));
    call("reset_early",&contract,2,"approve",1,Some(PolicyError::Early));
    e.ledger().set_timestamp(120);
    let entry=call("approve_1",&contract,1,"approve",1,None);
    assert!(invoke(&contract,"approve",args(g1,1),Some(&entry)).is_err());
    call("approve_2",&contract,2,"approve",1,None);
    let recover=call("recover",&contract,2,"recover",1,None);
    assert_eq!(token.balance(rescue)-prior,amount);
    assert_eq!(token.balance(&contract),0);assert!(state(&contract).closed);
    assert!(invoke(&contract,"recover",args(g2,1),Some(&recover)).is_err());
    call("fresh_replay",&contract,2,"recover",1,Some(PolicyError::Closed));
    assert_eq!(token.balance(rescue)-prior,amount);
    execute("enroll_cancel",&canceled,5,"enroll",enroll_args(owner2,members),enroll_children(owner2,&canceled),None);
    call("guardian_cancel",&canceled,1,"cancel",0,Some(PolicyError::Owner));
    let before=token.balance(owner2);
    call("cancel",&canceled,5,"cancel",0,None);
    assert_eq!(token.balance(owner2)-before,amount);assert!(state(&canceled).closed);
    call("canceled_recovery",&canceled,2,"recover",0,Some(PolicyError::Closed));
    println!("OMEGAVAULT_STELLAR_VM wasm_sha256={} receivedStroops={amount} signedAuth=true heartbeatReset=true closedReplayRejected=true",hex(&e.crypto().sha256(&Bytes::from_slice(&e,&wasm)).to_array()));
}
