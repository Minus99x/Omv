// Thin OmegaVault infrastructure adapter. Native signing and serialization are upstream SDK responsibilities.
export * from '@aptos-labs/ts-sdk';
import { Aptos, AptosConfig, Network } from '@aptos-labs/ts-sdk';

export function localClient() {
  return new Aptos(new AptosConfig({
    network: Network.LOCAL,
    fullnode: 'http://127.0.0.1:8080/v1',
    faucet: 'http://127.0.0.1:8081',
  }));
}

export async function buildNativeTransfer(client, sender, recipient, octas) {
  if (typeof octas !== 'bigint' || octas <= 0n || octas > 18446744073709551615n)
    throw new RangeError('Amount must be a positive u64 bigint in octas');
  return client.transaction.build.simple({
    sender,
    data: { function: '0x1::aptos_account::transfer', functionArguments: [recipient, octas] },
  });
}
