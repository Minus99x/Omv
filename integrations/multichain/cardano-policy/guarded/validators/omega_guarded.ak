// Original OmegaVault policy architecture, guarded enrollment version.
// A one-shot marker is native evidence of owner-authorized enrollment.
// The spend and mint purposes share one native validator hash.
use aiken/builtin
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval.{Finite}
use cardano/address.{Address, Script, VerificationKey, from_script, from_verification_key}
use cardano/assets
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction, find_input}

pub type Policy {
  owner: VerificationKeyHash,
  rescue: Address,
  guardians: List<VerificationKeyHash>,
  threshold: Int,
  delay_ms: Int,
  last_active_ms: Int,
  enrollment_ref: OutputReference,
}

pub type Action {
  Heartbeat
  Recover
  Cancel
}

pub type MarkerAction {
  Enroll
  Burn
}

fn marker(p: Policy) -> ByteArray {
  blake2b_256(builtin.serialise_data(p.enrollment_ref))
}

fn valid_policy(p: Policy) -> Bool {
  expect VerificationKey(rescue_key) = p.rescue.payment_credential
  and {
    p.threshold > 0,
    p.threshold <= list.length(p.guardians),
    list.length(p.guardians) <= 32,
    list.length(list.unique(p.guardians)) == list.length(p.guardians),
    !list.has(p.guardians, p.owner),
    rescue_key != p.owner,
    p.delay_ms > 0,
    p.last_active_ms >= 0,
  }
}

fn marked(o: Output, policy_id: ByteArray, name: ByteArray) -> Bool {
  and {
    o.address == from_script(policy_id),
    dict.size(assets.tokens(o.value, policy_id)) == 1,
    assets.quantity_of(o.value, policy_id, name) == 1,
    assets.lovelace_of(o.value) > 0,
  }
}

fn full_payout(outputs: List<Output>, target: Address, own: Output, policy_id: ByteArray, name: ByteArray) -> Bool {
  let payout = assets.add(own.value, policy_id, name, -1)
  and {
    list.count(outputs, fn(o) { o.address == target && o.value == payout }) == 1,
    !list.any(outputs, fn(o) { o.address.payment_credential == own.address.payment_credential }),
  }
}

validator omega_guarded {
  mint(action: MarkerAction, policy_id: ByteArray, tx: Transaction) {
    expect [Pair(name, quantity)] = dict.to_pairs(assets.tokens(tx.mint, policy_id))
    when action is {
      Enroll -> {
        expect quantity == 1
        expect [continuation] = list.filter(tx.outputs, fn(o) {
          o.address.payment_credential == Script(policy_id)
        })
        expect InlineDatum(data) = continuation.datum
        expect p: Policy = data
        expect valid_policy(p)
        expect name == marker(p)
        expect Some(seed) = find_input(tx.inputs, p.enrollment_ref)
        expect VerificationKey(seed_owner) = seed.output.address.payment_credential
        expect seed_owner == p.owner
        expect list.has(tx.extra_signatories, p.owner)
        expect Finite(lower) = tx.validity_range.lower_bound.bound_type
        expect Finite(upper) = tx.validity_range.upper_bound.bound_type
        and {
          upper > lower,
          p.last_active_ms == upper,
          marked(continuation, policy_id, name),
          !list.any(tx.inputs, fn(i) { i.output.address.payment_credential == Script(policy_id) }),
        }
      }
      Burn -> {
        expect quantity == -1
        expect [input] = list.filter(tx.inputs, fn(i) {
          i.output.address.payment_credential == Script(policy_id)
        })
        expect InlineDatum(data) = input.output.datum
        expect p: Policy = data
        and {
          marker(p) == name,
          marked(input.output, policy_id, name),
          !list.any(tx.outputs, fn(o) { o.address.payment_credential == Script(policy_id) }),
        }
      }
    }
  }

  spend(datum: Option<Policy>, action: Action, own_ref: OutputReference, tx: Transaction) {
    expect Some(p) = datum
    expect Some(input) = find_input(tx.inputs, own_ref)
    let own = input.output
    expect Script(policy_id) = own.address.payment_credential
    let name = marker(p)
    expect marked(own, policy_id, name)
    expect list.count(tx.inputs, fn(i) {
      i.output.address.payment_credential == own.address.payment_credential
    }) == 1
    expect valid_policy(p)
    expect InlineDatum(_) = own.datum
    let owner_signed = list.has(tx.extra_signatories, p.owner)
    let changes = assets.tokens(tx.mint, policy_id)
    when action is {
      Heartbeat -> {
        expect owner_signed
        expect dict.is_empty(changes)
        expect Finite(upper) = tx.validity_range.upper_bound.bound_type
        expect Finite(lower) = tx.validity_range.lower_bound.bound_type
        expect upper > lower && upper > p.last_active_ms
        expect [continuation] = list.filter(tx.outputs, fn(o) {
          o.address.payment_credential == own.address.payment_credential
        })
        expect InlineDatum(next_data) = continuation.datum
        expect next: Policy = next_data
        and {
          continuation.address == own.address,
          continuation.value == own.value,
          continuation.reference_script == own.reference_script,
          next == Policy { ..p, last_active_ms: upper },
        }
      }
      Recover -> {
        expect [Pair(burned, -1)] = dict.to_pairs(changes)
        expect burned == name
        expect Finite(lower) = tx.validity_range.lower_bound.bound_type
        and {
          lower >= p.last_active_ms + p.delay_ms,
          list.count(p.guardians, fn(g) { list.has(tx.extra_signatories, g) }) >= p.threshold,
          full_payout(tx.outputs, p.rescue, own, policy_id, name),
        }
      }
      Cancel -> {
        expect [Pair(burned, -1)] = dict.to_pairs(changes)
        and {
          burned == name,
          owner_signed,
          full_payout(tx.outputs, from_verification_key(p.owner), own, policy_id, name),
        }
      }
    }
  }
  else(_) { fail }
}
