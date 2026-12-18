// OmegaVault-specific policy only. Upstream Solana program SDK provides
// signer, owner, clock, rent, lamport/account and instruction primitives;
// Borsh provides canonical wire and state encoding.
use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::{
    account_info::AccountInfo, clock::Clock, entrypoint,
    entrypoint::ProgramResult, program_error::ProgramError, pubkey::Pubkey,
    rent::Rent, sysvar::Sysvar,
};

const MAX: usize = 16;
const SIZE: usize = 614;
const VERSION: u8 = 1;
const POLICY: u32 = 1;
const OWNER: u32 = 2;
const GUARDIAN: u32 = 3;
const STALE: u32 = 4;
const EARLY: u32 = 5;
const DUPLICATE: u32 = 6;
const QUORUM: u32 = 7;
const CLOSED: u32 = 8;
const DESTINATION: u32 = 9;
type Key = [u8;32];

#[derive(BorshSerialize, BorshDeserialize, Debug)]
enum Action {
    Enroll { destination: Key, guardians: Vec<Key>, threshold: u8, delay: u64, principal: u64 },
    Heartbeat { round: u64 },
    Approve { round: u64 },
    Recover { round: u64 },
    Cancel { round: u64 },
}
#[derive(BorshSerialize, BorshDeserialize)]
struct Vault {
    version: u8,
    closed: bool,
    threshold: u8,
    count: u8,
    delay: u64,
    eligible: i64,
    round: u64,
    approvals: u16,
    principal: u64,
    owner: Key,
    destination: Key,
    guardians: [Key;MAX],
}
fn error(code:u32)->ProgramError{ProgramError::Custom(code)}
fn eligible(now:i64,delay:u64)->Result<i64,ProgramError>{
    let delay=i64::try_from(delay).map_err(|_|error(POLICY))?;
    now.checked_add(delay).ok_or(error(POLICY))
}
fn save(v:&Vault,account:&AccountInfo)->ProgramResult{
    let mut data=account.try_borrow_mut_data()?;
    v.serialize(&mut &mut data[..]).map_err(|_|ProgramError::InvalidAccountData)
}
entrypoint!(process_instruction);
pub fn process_instruction(program:&Pubkey,accounts:&[AccountInfo],data:&[u8])->ProgramResult{
    if accounts.len()<2 {return Err(ProgramError::NotEnoughAccountKeys)}
    let vault=&accounts[0];let actor=&accounts[1];
    if vault.owner!=program||!vault.is_writable||vault.executable||vault.data_len()!=SIZE||
       !actor.is_signer||actor.key==vault.key{return Err(error(POLICY))}
    let action=Action::try_from_slice(data).map_err(|_|ProgramError::InvalidInstructionData)?;
    let key=actor.key.to_bytes();
    if let Action::Enroll{destination,guardians,threshold,delay,principal}=action{
        if accounts.len()!=2||!vault.is_signer||vault.try_borrow_data()?.iter().any(|b|*b!=0)||
          destination==[0;32]||destination==key||destination==vault.key.to_bytes()||
          guardians.is_empty()||guardians.len()>MAX||threshold==0||usize::from(threshold)>guardians.len()||delay==0||principal==0{
            return Err(error(POLICY))
        }
        let mut keys=[[0;32];MAX];
        for (i,g) in guardians.iter().enumerate(){
            if *g==[0;32]||*g==key||*g==vault.key.to_bytes()||keys[..i].contains(g){return Err(error(POLICY))}
            keys[i]=*g;
        }
        let rent=Rent::get()?.minimum_balance(SIZE);
        if vault.lamports()<rent.checked_add(principal).ok_or(error(POLICY))?{return Err(error(POLICY))}
        return save(&Vault{version:VERSION,closed:false,threshold,count:guardians.len() as u8,delay,
          eligible:eligible(Clock::get()?.unix_timestamp,delay)?,round:0,approvals:0,principal,
          owner:key,destination,guardians:keys},vault)
    }
    let mut v=Vault::try_from_slice(&vault.try_borrow_data()?).map_err(|_|ProgramError::InvalidAccountData)?;
    if v.version!=VERSION||v.count==0||usize::from(v.count)>MAX{return Err(error(POLICY))}
    if v.closed{return Err(error(CLOSED))}
    let round=match action{Action::Heartbeat{round}|Action::Approve{round}|Action::Recover{round}|Action::Cancel{round}=>round,_=>unreachable!()};
    if round!=v.round{return Err(error(STALE))}
    let guardian=v.guardians[..usize::from(v.count)].iter().position(|g|*g==key);
    let now=Clock::get()?.unix_timestamp;
    let destination=match action {
        Action::Heartbeat{..}=>{
            if accounts.len()!=2||key!=v.owner{return Err(error(OWNER))}
            v.round=v.round.checked_add(1).ok_or(error(STALE))?;
            v.eligible=eligible(now,v.delay)?;v.approvals=0;
            return save(&v,vault)
        },
        Action::Approve{..}=>{
            if accounts.len()!=2{return Err(error(POLICY))}
            let bit=1u16<<guardian.ok_or(error(GUARDIAN))?;
            if now<v.eligible{return Err(error(EARLY))}
            if v.approvals&bit!=0{return Err(error(DUPLICATE))}
            v.approvals|=bit;return save(&v,vault)
        },
        Action::Recover{..}=>{
            if guardian.is_none(){return Err(error(GUARDIAN))}
            if now<v.eligible{return Err(error(EARLY))}
            if v.approvals.count_ones()<u32::from(v.threshold){return Err(error(QUORUM))}
            v.destination
        },
        Action::Cancel{..}=>{
            if key!=v.owner{return Err(error(OWNER))}
            v.owner
        },
        _=>unreachable!()
    };
    if accounts.len()!=3{return Err(error(DESTINATION))}
    let receiver=&accounts[2];
    if receiver.key.to_bytes()!=destination||receiver.key==vault.key||!receiver.is_writable||receiver.executable{return Err(error(DESTINATION))}
    let remaining=vault.lamports().checked_sub(v.principal).ok_or(error(POLICY))?;
    if remaining<Rent::get()?.minimum_balance(SIZE){return Err(error(POLICY))}
    let received=receiver.lamports().checked_add(v.principal).ok_or(error(POLICY))?;
    **vault.try_borrow_mut_lamports()?=remaining;
    **receiver.try_borrow_mut_lamports()?=received;
    v.closed=true;v.principal=0;save(&v,vault)
}
