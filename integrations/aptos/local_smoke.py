"""Run only against an explicitly selected disposable local Aptos ledger."""
import argparse
import asyncio
import json
from adapter import local_url, transfer


async def main(args):
    from aptos_sdk.account import Account
    from aptos_sdk.async_client import RestClient, FaucetClient
    client = RestClient(local_url(args.node))
    try:
        if int((await client.info())['chain_id']) != args.chain_id:
            raise RuntimeError('wrong chain')
        faucet = FaucetClient(local_url(args.faucet), client)
        sender, recipient = Account.generate(), Account.generate()
        await faucet.fund_account(sender.address(), 100_000_000)
        await faucet.fund_account(recipient.address(), 1)
        before = await client.account_balance(recipient.address())
        receipt = await transfer(client, sender, recipient.address(), 1000, args.chain_id)
        after = await client.account_balance(recipient.address())
        if after - before != 1000:
            raise RuntimeError('recipient balance mismatch')
        try:
            await transfer(client, sender, recipient.address(), 1000, args.chain_id + 1)
        except RuntimeError as exc:
            if str(exc) != 'wrong chain':
                raise
        else:
            raise RuntimeError('wrong-chain request unexpectedly accepted')
        print(json.dumps({'receipt': receipt, 'recipient_balance_delta': after - before,
                          'wrong_chain_rejected': True}))
    finally:
        await client.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', required=True)
    parser.add_argument('--faucet', required=True)
    parser.add_argument('--chain-id', required=True, type=int)
    asyncio.run(main(parser.parse_args()))
