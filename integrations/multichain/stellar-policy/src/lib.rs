#![no_std]
use soroban_sdk::{contract,contractimpl,contracttype,contracterror,token,Address,Bytes,Env,MuxedAddress,Vec};

#[contracterror]
#[derive(Clone,Copy,Debug,Eq,PartialEq)]
#[repr(u32)]
pub enum PolicyError { Invalid=1,Already=2,Closed=3,Owner=4,Guardian=5,Stale=6,Early=7,Duplicate=8,Quorum=9,Missing=10 }

#[contracttype]
#[derive(Clone,Debug,Eq,PartialEq)]
pub struct Vault {
    pub owner:Address,pub destination:Address,pub guardians:Vec<Address>,pub threshold:u32,pub delay:u64,
    pub eligible:u64,pub round:u64,pub approvals:Vec<Address>,pub principal:i128,pub closed:bool,
}
#[contracttype]
enum Key { Vault }
#[contract]
pub struct OmegaVault;

fn native(e:&Env)->Address {
    // Stellar XDR AssetType::Native discriminant, not an arbitrary asset address.
    e.deployer().with_stellar_asset(Bytes::from_array(e,&[0,0,0,0])).deployed_address()
}
fn load(e:&Env)->Result<Vault,PolicyError>{
    e.storage().persistent().get(&Key::Vault).ok_or(PolicyError::Missing)
}
fn save(e:&Env,v:&Vault){
    e.storage().persistent().set(&Key::Vault,v);
    // Retain terminal marker as persistent (archival, not temporary deletion).
    let max=e.storage().max_ttl();
    e.storage().persistent().extend_ttl(&Key::Vault,max/2,max);
    e.storage().instance().extend_ttl(max/2,max);
}
fn active(e:&Env,round:u64)->Result<Vault,PolicyError>{
    let v=load(e)?;
    if v.closed{return Err(PolicyError::Closed)}
    if v.round!=round{return Err(PolicyError::Stale)}
    Ok(v)
}
fn matured(e:&Env,v:&Vault)->Result<(),PolicyError>{
    if e.ledger().timestamp()<v.eligible{return Err(PolicyError::Early)}
    Ok(())
}
fn guardian(v:&Vault,actor:&Address)->Result<(),PolicyError>{
    if !v.guardians.contains(actor){return Err(PolicyError::Guardian)} Ok(())
}
#[contractimpl]
impl OmegaVault {
    pub fn enroll(e:Env,owner:Address,destination:Address,guardians:Vec<Address>,threshold:u32,delay:u64,principal:i128)->Result<(),PolicyError>{
        if e.storage().persistent().has(&Key::Vault){return Err(PolicyError::Already)}
        if owner==destination||destination==e.current_contract_address()||owner==e.current_contract_address()||
           threshold==0||threshold>guardians.len()||guardians.len()>32||delay==0||principal<=0{return Err(PolicyError::Invalid)}
        let mut unique=Vec::new(&e);
        for g in guardians.iter(){if g==owner||g==e.current_contract_address()||unique.contains(&g){return Err(PolicyError::Invalid)} unique.push_back(g);}
        let eligible=e.ledger().timestamp().checked_add(delay).ok_or(PolicyError::Invalid)?;
        owner.require_auth();
        token::Client::new(&e,&native(&e)).transfer(&owner,&MuxedAddress::from(e.current_contract_address()),&principal);
        save(&e,&Vault{owner,destination,guardians,threshold,delay,eligible,round:0,approvals:Vec::new(&e),principal,closed:false});
        Ok(())
    }
    pub fn heartbeat(e:Env,owner:Address,round:u64)->Result<(),PolicyError>{
        let mut v=active(&e,round)?;
        if owner!=v.owner{return Err(PolicyError::Owner)} owner.require_auth();
        v.round=v.round.checked_add(1).ok_or(PolicyError::Invalid)?;
        v.eligible=e.ledger().timestamp().checked_add(v.delay).ok_or(PolicyError::Invalid)?;
        v.approvals=Vec::new(&e);save(&e,&v);Ok(())
    }
    pub fn approve(e:Env,actor:Address,round:u64)->Result<(),PolicyError>{
        let mut v=active(&e,round)?;guardian(&v,&actor)?;matured(&e,&v)?;
        if v.approvals.contains(&actor){return Err(PolicyError::Duplicate)}
        actor.require_auth();v.approvals.push_back(actor);save(&e,&v);Ok(())
    }
    pub fn recover(e:Env,actor:Address,round:u64)->Result<(),PolicyError>{
        let mut v=active(&e,round)?;guardian(&v,&actor)?;matured(&e,&v)?;
        if v.approvals.len()<v.threshold{return Err(PolicyError::Quorum)}
        actor.require_auth();
        let amount=v.principal;v.closed=true;v.principal=0;save(&e,&v);
        token::Client::new(&e,&native(&e)).transfer(&e.current_contract_address(),&MuxedAddress::from(v.destination),&amount);
        Ok(())
    }
    pub fn cancel(e:Env,owner:Address,round:u64)->Result<(),PolicyError>{
        let mut v=active(&e,round)?;if owner!=v.owner{return Err(PolicyError::Owner)}owner.require_auth();
        let amount=v.principal;v.closed=true;v.principal=0;save(&e,&v);
        token::Client::new(&e,&native(&e)).transfer(&e.current_contract_address(),&MuxedAddress::from(owner),&amount);
        Ok(())
    }
    pub fn state(e:Env)->Result<Vault,PolicyError>{load(&e)}
}
