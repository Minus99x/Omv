use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval.{Finite}
use cardano/address.{Address, VerificationKey, from_verification_key}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction, find_input}

pub type Policy {
  owner: VerificationKeyHash,
  rescue: Address,
  guardians: List<VerificationKeyHash>,
  threshold: Int,
  delay_ms: Int,
  last_active_ms: Int,
}

pub type Action {
  Heartbeat
  Recover
  Cancel
}

fn valid_policy(p: Policy) -> Bool {
  expect VerificationKey(rescue_key) = p.rescue.payment_credential
  and {
    p.threshold > 0,
    p.threshold <= list.length(p.guardians),
    list.length(list.unique(p.guardians)) == list.length(p.guardians),
    !list.has(p.guardians, p.owner),
    rescue_key != p.owner,
    p.delay_ms > 0,
    p.last_active_ms >= 0,
  }
}

fn full_payout(outputs: List<Output>, target: Address, own: Output) -> Bool {
  // One exact payment with the entire locked Value; external wallet must pay
  // transaction fees. Do not allow another continuation under this credential.
  and {
    list.count(outputs, fn(o) { o.address == target && o.value == own.value }) == 1,
    !list.any(outputs, fn(o) {
      o.address.payment_credential == own.address.payment_credential
    }),
  }
}

validator omega_policy {
  spend(datum: Option<Policy>, action: Action, own_ref: OutputReference, tx: Transaction) {
    expect Some(p) = datum
    expect Some(input) = find_input(tx.inputs, own_ref)
    let own = input.output
    // Prevent double satisfaction across vault inputs (including different stake
    // credentials attached to the same validator). Each transaction spends one.
    expect list.count(tx.inputs, fn(i) {
      i.output.address.payment_credential == own.address.payment_credential
    }) == 1
    expect valid_policy(p)
    // Enrolled vaults cannot contain datum hashes supplied by another party.
    expect InlineDatum(_) = own.datum
    let owner_signed = list.has(tx.extra_signatories, p.owner)
    when action is {
      Heartbeat -> {
        expect owner_signed
        // Upper bound is conservative: actual execution cannot occur later
        // than the recorded liveness timestamp. No unbounded updates.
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
        expect Finite(lower) = tx.validity_range.lower_bound.bound_type
        and {
          lower >= p.last_active_ms + p.delay_ms,
          list.count(p.guardians, fn(g) { list.has(tx.extra_signatories, g) }) >= p.threshold,
          full_payout(tx.outputs, p.rescue, own),
        }
      }
      Cancel -> {
        and {
          owner_signed,
          full_payout(tx.outputs, from_verification_key(p.owner), own),
        }
      }
    }
  }
  else(_) { fail }
}
