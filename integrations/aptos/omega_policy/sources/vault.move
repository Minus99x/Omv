module omega::vault {
    use std::signer;
    use std::vector;
    use aptos_framework::aptos_coin::AptosCoin;
    use aptos_framework::coin::{Self, Coin};
    use aptos_framework::aptos_account;
    use aptos_framework::timestamp;

    const E_POLICY: u64 = 1;
    const E_ALREADY: u64 = 2;
    const E_CLOSED: u64 = 3;
    const E_OWNER: u64 = 4;
    const E_GUARDIAN: u64 = 5;
    const E_STALE: u64 = 6;
    const E_EARLY: u64 = 7;
    const E_DUPLICATE: u64 = 8;
    const E_QUORUM: u64 = 9;

    // One immutable policy resource per owner, retained as a terminal marker.
    // The stored native AptosCoin is never available through an arbitrary call.
    struct Vault has key {
        destination: address,
        guardians: vector<address>,
        threshold: u64,
        delay_seconds: u64,
        eligible_at: u64,
        round: u64,
        approvals: vector<address>,
        funds: Coin<AptosCoin>,
        closed: bool,
    }

    public entry fun enroll(owner: &signer, destination: address,
        guardians: vector<address>, threshold: u64, delay_seconds: u64, amount: u64) {
        let sender = signer::address_of(owner);
        assert!(!exists<Vault>(sender), E_ALREADY);
        let count = vector::length(&guardians);
        assert!(destination != @0x0 && destination != sender &&
            count > 0 && count <= 32 && threshold > 0 && threshold <= count &&
            delay_seconds > 0 && amount > 0, E_POLICY);
        let i = 0;
        while (i < count) {
            let g = *vector::borrow(&guardians, i);
            assert!(g != @0x0 && g != sender, E_POLICY);
            let j = 0;
            while (j < i) {
                assert!(*vector::borrow(&guardians, j) != g, E_POLICY);
                j = j + 1;
            };
            i = i + 1;
        };
        move_to(owner, Vault {
            destination, guardians, threshold, delay_seconds,
            eligible_at: timestamp::now_seconds() + delay_seconds,
            round: 0, approvals: vector::empty(),
            funds: coin::withdraw<AptosCoin>(owner, amount),
            closed: false,
        });
    }

    fun active(v: &Vault, round: u64) {
        assert!(!v.closed, E_CLOSED);
        assert!(v.round == round, E_STALE);
    }

    public entry fun heartbeat(owner: &signer, vault_owner: address, round: u64) acquires Vault {
        assert!(signer::address_of(owner) == vault_owner, E_OWNER);
        let v = borrow_global_mut<Vault>(vault_owner);
        active(v, round);
        v.eligible_at = timestamp::now_seconds() + v.delay_seconds;
        v.round = v.round + 1;
        v.approvals = vector::empty();
    }

    public entry fun approve(guardian: &signer, vault_owner: address, round: u64) acquires Vault {
        let g = signer::address_of(guardian);
        let v = borrow_global_mut<Vault>(vault_owner);
        active(v, round);
        assert!(vector::contains(&v.guardians, &g), E_GUARDIAN);
        assert!(timestamp::now_seconds() >= v.eligible_at, E_EARLY);
        assert!(!vector::contains(&v.approvals, &g), E_DUPLICATE);
        vector::push_back(&mut v.approvals, g);
    }

    public entry fun recover(guardian: &signer, vault_owner: address, round: u64) acquires Vault {
        let g = signer::address_of(guardian);
        let v = borrow_global_mut<Vault>(vault_owner);
        active(v, round);
        assert!(vector::contains(&v.guardians, &g), E_GUARDIAN);
        assert!(timestamp::now_seconds() >= v.eligible_at, E_EARLY);
        assert!(vector::length(&v.approvals) >= v.threshold, E_QUORUM);
        v.closed = true;
        aptos_account::deposit_coins(v.destination, coin::extract_all(&mut v.funds));
    }

    public entry fun cancel(owner: &signer, vault_owner: address, round: u64) acquires Vault {
        assert!(signer::address_of(owner) == vault_owner, E_OWNER);
        let v = borrow_global_mut<Vault>(vault_owner);
        active(v, round);
        v.closed = true;
        aptos_account::deposit_coins(vault_owner, coin::extract_all(&mut v.funds));
    }

    #[view]
    public fun state(vault_owner: address): (address, vector<address>, u64, u64, u64, u64, vector<address>, u64, bool) acquires Vault {
        let v = borrow_global<Vault>(vault_owner);
        (v.destination, v.guardians, v.threshold, v.delay_seconds, v.eligible_at,
            v.round, v.approvals, coin::value(&v.funds), v.closed)
    }
}
