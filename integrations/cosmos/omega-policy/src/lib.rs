// Original OmegaVault policy. Native chain sender authentication, clock,
// storage and bank transfers are provided by CosmWasm, not reimplemented.
use cosmwasm_std::{entry_point, to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, MessageInfo, Response, StdError, StdResult};
use cw_storage_plus::Item;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct InstantiateMsg {
    pub destination: String,
    pub guardians: Vec<String>,
    pub threshold: u32,
    pub delay_seconds: u64,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ExecuteMsg {
    Heartbeat { round: u64 },
    Approve { round: u64 },
    Recover { round: u64 },
    Cancel { round: u64 },
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum QueryMsg { Policy {} }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Policy {
    owner: Addr,
    destination: Addr,
    guardians: Vec<Addr>,
    threshold: u32,
    delay_seconds: u64,
    eligible_at: u64,
    round: u64,
    approvals: Vec<Addr>,
    funds: Coin,
    closed: bool,
}
const POLICY: Item<Policy> = Item::new("policy");
fn err(reason: &str) -> StdError { StdError::generic_err(reason) }
fn next_eligible(now: u64, delay: u64) -> StdResult<u64> {
    now.checked_add(delay).ok_or_else(|| err("time overflow"))
}
#[entry_point]
pub fn instantiate(deps: DepsMut, env: Env, info: MessageInfo, msg: InstantiateMsg) -> StdResult<Response> {
    if info.funds.len() != 1 || info.funds[0].amount.is_zero() || msg.delay_seconds == 0 ||
       msg.threshold == 0 || msg.guardians.len() > 32 || msg.threshold as usize > msg.guardians.len() {
        return Err(err("invalid enrollment"));
    }
    let destination = deps.api.addr_validate(&msg.destination)?;
    if destination == info.sender || destination == env.contract.address { return Err(err("invalid destination")); }
    let mut guardians = Vec::new();
    for g in msg.guardians {
        let guardian = deps.api.addr_validate(&g)?;
        if guardian == info.sender || guardian == env.contract.address || guardians.contains(&guardian) {
            return Err(err("invalid guardian"));
        }
        guardians.push(guardian);
    }
    let policy = Policy {
        owner: info.sender, destination, guardians, threshold: msg.threshold,
        delay_seconds: msg.delay_seconds, eligible_at: next_eligible(env.block.time.seconds(), msg.delay_seconds)?,
        round: 0, approvals: Vec::new(), funds: info.funds[0].clone(), closed: false
    };
    POLICY.save(deps.storage, &policy)?;
    Ok(Response::new().add_attribute("action", "enroll"))
}
#[entry_point]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> StdResult<Response> {
    if !info.funds.is_empty() { return Err(err("no additional funds")); }
    let mut p = POLICY.load(deps.storage)?;
    if p.closed { return Err(err("vault closed")); }
    let round = match msg {
        ExecuteMsg::Heartbeat { round } | ExecuteMsg::Approve { round } |
        ExecuteMsg::Recover { round } | ExecuteMsg::Cancel { round } => round,
    };
    if p.round != round { return Err(err("stale round")); }
    let owner = info.sender == p.owner;
    let guardian = p.guardians.contains(&info.sender);
    let eligible = env.block.time.seconds() >= p.eligible_at;
    let action;
    let mut payout = None;
    match msg {
        ExecuteMsg::Heartbeat { .. } => {
            if !owner { return Err(err("owner required")); }
            p.eligible_at = next_eligible(env.block.time.seconds(), p.delay_seconds)?;
            p.round = p.round.checked_add(1).ok_or_else(|| err("round overflow"))?;
            p.approvals.clear();
            action = "heartbeat";
        }
        ExecuteMsg::Approve { .. } => {
            if !guardian { return Err(err("guardian required")); }
            if !eligible { return Err(err("inactivity not met")); }
            if p.approvals.contains(&info.sender) { return Err(err("duplicate approval")); }
            p.approvals.push(info.sender);
            action = "approve";
        }
        ExecuteMsg::Recover { .. } => {
            if !guardian { return Err(err("guardian required")); }
            if !eligible { return Err(err("inactivity not met")); }
            if p.approvals.len() < p.threshold as usize { return Err(err("quorum not met")); }
            p.closed = true;
            payout = Some(p.destination.to_string());
            action = "recover";
        }
        ExecuteMsg::Cancel { .. } => {
            if !owner { return Err(err("owner required")); }
            p.closed = true;
            payout = Some(p.owner.to_string());
            action = "cancel";
        }
    }
    POLICY.save(deps.storage, &p)?;
    let mut response = Response::new().add_attribute("action", action).add_attribute("round", p.round.to_string());
    if let Some(to_address) = payout {
        response = response.add_message(BankMsg::Send { to_address, amount: vec![p.funds] });
    }
    Ok(response)
}
#[entry_point]
pub fn query(deps: Deps, _env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg { QueryMsg::Policy {} => to_json_binary(&POLICY.load(deps.storage)?) }
}
