#[test_only]
module omega_policy::omega_policy_tests;

use omega_policy::omega_policy::{Self as policy, Vault};
use sui::clock;
use sui::coin::{Self, Coin};
use sui::sui::SUI;
use sui::test_scenario::{Self as scenario, Scenario};

fun setup(members: vector<address>): Scenario {
    let mut s = scenario::begin(@0xA);
    let coin = coin::mint_for_testing<SUI>(500, s.ctx());
    policy::enroll(coin, @0xB, members, 2, 100, clock::borrow(), s.ctx());
    s
}

// The following vote starts another transaction, advancing the test clock by 1 ms.
fun advance(s: &mut Scenario, delta: u64) {
    let builder = s.ctx_builder().increment_clock_timestamp(delta);
    s.next_with_context(builder);
}

fun vote(s: &mut Scenario, actor: address, round: u64) {
    s.next_tx(actor);
    let mut v = s.take_shared<Vault<SUI>>();
    policy::approve(&mut v, round, clock::borrow(), s.ctx());
    scenario::return_shared(v);
}

fun finish(mut s: Scenario, recipient: address) {
    s.next_tx(recipient);
    let funds = s.take_from_sender<Coin<SUI>>();
    assert!(coin::burn_for_testing(funds) == 500, 100);
    s.end();
}

#[test]
fun fixed_destination_after_quorum() {
    let mut s = setup(vector[@0xC, @0xD, @0xE]);
    advance(&mut s, 99);
    vote(&mut s, @0xC, 0);
    vote(&mut s, @0xE, 0);
    s.next_tx(@0xF);
    policy::recover(s.take_shared<Vault<SUI>>(), 0, clock::borrow());
    finish(s, @0xB);
}

#[test]
fun owner_cancels_after_approval() {
    let mut s = setup(vector[@0xC, @0xD]);
    advance(&mut s, 99);
    vote(&mut s, @0xC, 0);
    s.next_tx(@0xA);
    policy::cancel(s.take_shared<Vault<SUI>>(), s.ctx());
    finish(s, @0xA);
}

fun deny(case: u64) {
    let members = if (case == 1) vector[@0xC, @0xC] else vector[@0xC, @0xD];
    let mut s = setup(members);
    advance(&mut s, if (case == 5) 98 else 99);
    vote(&mut s, @0xC, 0);
    if (case == 2) {
        s.next_tx(@0xF);
        policy::cancel(s.take_shared<Vault<SUI>>(), s.ctx());
        abort 101
    };
    if (case == 3) vote(&mut s, @0xF, 0);
    if (case == 6) vote(&mut s, @0xC, 0);
    if (case == 4 || case >= 8) {
        s.next_tx(if (case == 10) @0xF else @0xA);
        let mut v = s.take_shared<Vault<SUI>>();
        policy::heartbeat(&mut v, clock::borrow(), s.ctx());
        scenario::return_shared(v);
        if (case != 9) advance(&mut s, 99);
        vote(&mut s, @0xD, if (case == 4) 0 else 1);
    };
    s.next_tx(@0xF);
    policy::recover(s.take_shared<Vault<SUI>>(), if (case >= 8) 1 else 0, clock::borrow());
    finish(s, @0xB);
}
#[test, expected_failure(abort_code = 1, location = omega_policy::omega_policy)]
fun duplicate_members() { deny(1) }
#[test, expected_failure(abort_code = 2, location = omega_policy::omega_policy)]
fun foreign_cancel() { deny(2) }
#[test, expected_failure(abort_code = 3, location = omega_policy::omega_policy)]
fun outsider() { deny(3) }
#[test, expected_failure(abort_code = 4, location = omega_policy::omega_policy)]
fun stale_vote() { deny(4) }
#[test, expected_failure(abort_code = 5, location = omega_policy::omega_policy)]
fun too_early() { deny(5) }
#[test, expected_failure(abort_code = 6, location = omega_policy::omega_policy)]
fun duplicate_vote() { deny(6) }
#[test, expected_failure(abort_code = 7, location = omega_policy::omega_policy)]
fun one_vote() { deny(7) }
#[test, expected_failure(abort_code = 7, location = omega_policy::omega_policy)]
fun reset_clears_votes() { deny(8) }
#[test, expected_failure(abort_code = 5, location = omega_policy::omega_policy)]
fun reset_restarts_delay() { deny(9) }
#[test, expected_failure(abort_code = 2, location = omega_policy::omega_policy)]
fun foreign_heartbeat() { deny(10) }

// A second distinct coin type takes the identical native policy path.
public struct TEST_ASSET has drop {}
#[test]
fun typed_asset_recovery() {
    let mut s = scenario::begin(@0xA);
    let coin = coin::mint_for_testing<TEST_ASSET>(713, s.ctx());
    policy::enroll(coin, @0xB, vector[@0xC, @0xD], 2, 100, clock::borrow(), s.ctx());
    advance(&mut s, 99);
    s.next_tx(@0xC);
    let mut v = s.take_shared<Vault<TEST_ASSET>>();
    policy::approve(&mut v, 0, clock::borrow(), s.ctx());
    scenario::return_shared(v);
    s.next_tx(@0xD);
    let mut v = s.take_shared<Vault<TEST_ASSET>>();
    policy::approve(&mut v, 0, clock::borrow(), s.ctx());
    scenario::return_shared(v);
    s.next_tx(@0xF);
    policy::recover(s.take_shared<Vault<TEST_ASSET>>(), 0, clock::borrow());
    s.next_tx(@0xB);
    assert!(coin::burn_for_testing(s.take_from_sender<Coin<TEST_ASSET>>()) == 713, 102);
    s.end();
}
