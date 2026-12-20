// Phase A: build and sign an ordinary ADA transaction with pinned upstream CSL.
// This utility only consumes keys created by the disposable Cardano testnet.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import CSL from "@emurgo/cardano-serialization-lib-nodejs";

const [env, txin, outdir] = process.argv.slice(2);
assert.ok(env && txin && outdir, "usage: build-transfer.mjs TESTNET_ENV GENESIS_TXIN OUTDIR");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const key = (n) => {
  const envelope = readJson(join(env, "utxo-keys", `utxo${n}`, "utxo.skey"));
  assert.equal(envelope.type, "GenesisUTxOSigningKey_ed25519");
  assert.match(envelope.cborHex, /^5820[0-9a-f]{64}$/);
  return CSL.PrivateKey.from_normal_bytes(Buffer.from(envelope.cborHex.slice(4), "hex"));
};
const address = (k) => CSL.EnterpriseAddress.new(0, CSL.Credential.from_keyhash(k.to_public().hash())).to_address();
const owner = key(1), stranger = key(3), recipient = CSL.PrivateKey.generate_ed25519();
const source = address(owner), target = address(recipient);
const genesis = readJson(join(env, "shelley-genesis.json"));
assert.equal(genesis.networkMagic, 424242);
const entries = genesis.extraConfig.initialFunds.data;
const value = BigInt(entries[source.to_hex()]);
const [hash, index] = txin.split("#");
assert.match(hash, /^[0-9a-f]{64}$/);
assert.equal(index, "0");
const fee = 200000n;
const amount = CSL.BigNum.from_str;
function transfer(name, signer, lovelace) {
  const inputs = CSL.TransactionInputs.new();
  inputs.add(CSL.TransactionInput.new(CSL.TransactionHash.from_hex(hash), Number(index)));
  const outputs = CSL.TransactionOutputs.new();
  outputs.add(CSL.TransactionOutput.new(target, CSL.Value.new(amount(lovelace.toString()))));
  outputs.add(CSL.TransactionOutput.new(source, CSL.Value.new(amount((value - lovelace - fee).toString()))));
  const body = CSL.TransactionBody.new_tx_body(inputs, outputs, amount(fee.toString()));
  const tx = CSL.FixedTransaction.new_from_body_bytes(body.to_bytes());
  tx.sign_and_add_vkey_signature(signer);
  const witness = tx.witness_set().vkeys().get(0);
  assert.ok(witness.vkey().public_key().verify(tx.transaction_hash().to_bytes(), witness.signature()));
  assert.equal(witness.vkey().public_key().hash().to_hex() === owner.to_public().hash().to_hex(), name === "good");
  writeFileSync(join(outdir, `${name}.cbor`), tx.to_bytes(), { mode: 0o600 });
  return tx.transaction_hash().to_hex();
}
const wrong = transfer("bad", stranger, 3000000n);
const good = transfer("good", owner, 2000000n);
assert.notEqual(wrong, good);
console.log(JSON.stringify({source:source.to_bech32(),destination:target.to_bech32(),genesisInput:txin,sourceLovelace:value.toString(),fee:fee.toString(),good,bad:wrong,expectedLovelace:"2000000",wrongWitnessDistinct:true}));
