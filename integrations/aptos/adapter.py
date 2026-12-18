"""Aptos SDK transaction adapter for disposable local-chain tests only."""
from urllib.parse import urlsplit


def local_url(url):
    parsed = urlsplit(url)
    if (parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', '::1')
            or parsed.username or parsed.password or parsed.query or parsed.fragment
            or parsed.port is None):
        raise ValueError('explicit loopback HTTP endpoint required')
    return url.rstrip('/')


def verify_receipt(receipt, tx_hash, sender):
    if (receipt.get('type') != 'user_transaction' or receipt.get('success') is not True
            or receipt.get('hash') != tx_hash or receipt.get('sender') != sender
            or not str(receipt.get('version', '')).isdigit()):
        raise RuntimeError('unconfirmed, failed or mismatched transaction')
    return receipt


async def transfer(client, account, recipient, amount, expected_chain_id):
    from aptos_sdk.bcs import Serializer
    from aptos_sdk.transactions import EntryFunction, TransactionArgument, TransactionPayload
    local_url(client.base_url)
    if type(amount) is not int or not 0 < amount < 2**64:
        raise ValueError('invalid octa amount')
    if int((await client.info())['chain_id']) != expected_chain_id:
        raise RuntimeError('wrong chain')
    payload = TransactionPayload(EntryFunction.natural('0x1::aptos_account', 'transfer', [], [
        TransactionArgument(recipient, Serializer.struct), TransactionArgument(amount, Serializer.u64)]))
    signed = await client.create_bcs_signed_transaction(account, payload)
    if not signed.verify():
        raise RuntimeError('invalid local signature')
    tx_hash = await client.submit_bcs_transaction(signed)
    await client.wait_for_transaction(tx_hash)
    return verify_receipt(await client.transaction_by_hash(tx_hash), tx_hash, str(account.address()))
