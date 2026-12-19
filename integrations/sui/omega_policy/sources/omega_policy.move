/// Experimental typed coin vault. Only the coin explicitly enrolled is covered.
module omega_policy::omega_policy;

use sui::clock::Clock;
use sui::coin::Coin;
use sui::vec_set::{Self, VecSet};

const EConfig: u64 = 1;
const EOwner: u64 = 2;
const EGuardian: u64 = 3;
const EStale: u64 = 4;
const EActive: u64 = 5;
const EDuplicate: u64 = 6;
const EQuorum: u64 = 7;

// Keep the original coin ID through recovery and cancellation.
#[allow(lint(coin_field))]
public struct Vault<phantom T> has key {
    id: UID,
    funds: Coin<T>,
    owner: address,
    destination: address,
    guardians: VecSet<address>,
    threshold: u64,
    delay_ms: u64,
    eligible_ms: u64,
    round: u64,
    approvals: VecSet<address>,
}

public fun enroll<T>(
    funds: Coin<T>, destination: address, guardians: vector<address>,
    threshold: u64, delay_ms: u64, clock: &Clock, ctx: &mut TxContext,
) {
    let owner = ctx.sender();
    assert!(destination != @0x0 && destination != owner && funds.value() > 0, EConfig);
    assert!(delay_ms > 0 && threshold > 0 && threshold <= guardians.length(), EConfig);
    let mut members = vec_set::empty();
    guardians.do!(|g| {
        assert!(g != @0x0 && g != owner && !members.contains(&g), EConfig);
        members.insert(g);
    });
    transfer::share_object(Vault {
        id: object::new(ctx), funds, owner, destination, guardians: members,
        threshold, delay_ms, eligible_ms: clock.timestamp_ms() + delay_ms,
        round: 0, approvals: vec_set::empty(),
    });
}

public fun heartbeat<T>(v: &mut Vault<T>, clock: &Clock, ctx: &TxContext) {
    assert!(ctx.sender() == v.owner, EOwner);
    v.round = v.round + 1;
    v.eligible_ms = clock.timestamp_ms() + v.delay_ms;
    v.approvals = vec_set::empty();
}

fun check_round<T>(v: &Vault<T>, round: u64, clock: &Clock) {
    assert!(round == v.round, EStale);
    assert!(clock.timestamp_ms() >= v.eligible_ms, EActive);
}

public fun approve<T>(v: &mut Vault<T>, round: u64, clock: &Clock, ctx: &TxContext) {
    check_round(v, round, clock);
    let guardian = ctx.sender();
    assert!(v.guardians.contains(&guardian), EGuardian);
    assert!(!v.approvals.contains(&guardian), EDuplicate);
    v.approvals.insert(guardian);
}

/// Anyone can relay once eligible. No caller can supply a different recipient.
public fun recover<T>(v: Vault<T>, round: u64, clock: &Clock) {
    check_round(&v, round, clock);
    assert!(v.approvals.length() >= v.threshold, EQuorum);
    let destination = v.destination;
    close(v, destination);
}

/// Owner exits enrollment and retrieves the coin before recovery executes.
public fun cancel<T>(v: Vault<T>, ctx: &TxContext) {
    let owner = v.owner;
    assert!(ctx.sender() == owner, EOwner);
    close(v, owner);
}

fun close<T>(v: Vault<T>, recipient: address) {
    let Vault { id, funds, .. } = v;
    id.delete();
    transfer::public_transfer(funds, recipient);
}
