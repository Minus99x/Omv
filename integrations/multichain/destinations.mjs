// Offline syntax checks for recovery enrollment. No custody or transaction submission.
// The caller must separately verify control, network and any required memo or tag.
import { address, networks } from 'bitcoinjs-lib';
import { getAddress, ZeroAddress } from 'ethers';
import { isValidClassicAddress } from 'xrpl';
import { isAddress } from '@solana/kit';
import { StrKey } from '@stellar/stellar-sdk';
import * as Cardano from '@emurgo/cardano-serialization-lib-nodejs';
import { TronWeb } from 'tronweb';
import {tonAddress,cosmosAddress} from './ton-cosmos-proof.mjs';
import {aptosAddress} from './aptos-native.mjs';
import {polkadotAddress} from './substrate-native.mjs';
import { isValidSuiAddress, normalizeSuiAddress } from '@mysten/sui/utils';

function evm(value) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return;
  const canonical = getAddress(value);
  if (canonical !== ZeroAddress) return canonical;
}

function cardano(value) {
  if (!value.startsWith('addr1')) return;
  const addr = Cardano.Address.from_bech32(value);
  try {
    if (addr.network_id() === 1 && addr.to_bech32() === value) return value;
  } finally { addr.free(); }
}

const formats = new Map([
  ['ton',tonAddress],
  ['cosmos',cosmosAddress],
  ['aptos',aptosAddress],
  ['polkadot',polkadotAddress],
  ['bitcoin', v => address.fromOutputScript(address.toOutputScript(v, networks.bitcoin), networks.bitcoin)],
  ['ethereum', evm],
  ['xdc', v => {
    if (!v.startsWith('xdc')) return;
    const checked = evm('0x' + v.slice(3));
    if (checked) return 'xdc' + checked.slice(2).toLowerCase();
  }],
  ['xrpl', v => isValidClassicAddress(v) && v],
  ['solana', v => isAddress(v) && v !== '1'.repeat(32) && v],
  ['stellar', v => StrKey.isValidEd25519PublicKey(v) && v],
  ['cardano', cardano],
  ['tron', v => v.startsWith('T') && TronWeb.isAddress(v) && v],
  ['sui', v => /^0x[0-9a-fA-F]{64}$/.test(v) && !/^0x0+$/.test(v) &&
    isValidSuiAddress(v) && normalizeSuiAddress(v)],
]);

export function checkDestinations(entries) {
  return entries.map(entry => {
    const {chain, address: input} = entry ?? {};
    const parse = formats.get(chain);
    if (!parse) return {chain, error:'unsupported-chain'};
    if (typeof input === 'string' && input.length > 0 && input.length <= 128 && input.trim() === input) {
      try {
        const canonical = parse(input);
        if (canonical) return {chain, canonical};
      } catch { /* Invalid checksum or encoding. Continue the batch. */ }
    }
    return {chain, error:'invalid-format'};
  });
}
