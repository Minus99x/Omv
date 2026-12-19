#!/usr/bin/env python3
"""Disposable Bitcoin Core 28.0 regtest only; no external node or user keys."""
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

DELAY = 6
AMOUNT = 1.0
FEE = 0.0001


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def exercise(datadir, signer=None, review=None):
    def rpc(method, *args, wallet=None):
        command = ['bitcoin-cli', '-regtest', f'-datadir={datadir}']
        if wallet:
            command.append(f'-rpcwallet={wallet}')
        # Avoid putting disposable private descriptors on the command line.
        command += ['-stdin', method]
        payload = '\n'.join(a if isinstance(a, str) else json.dumps(a) for a in args)
        result = subprocess.run(command, input=payload + '\n' if args else '',
                                text=True, capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError(f'RPC {method} failed' + (': '+result.stderr.strip() if method in ('sendtoaddress','testmempoolaccept','createpsbt','generatetoaddress') else ' (details withheld to protect keys)'))
        output = result.stdout.strip()
        if not output:
            return None
        try:
            return json.loads(output)
        except ValueError:
            return output

    require(rpc('getblockchaininfo')['chain'] == 'regtest', 'Wrong chain')
    require(rpc('getnetworkinfo')['version'] == 280000, 'Expected Core 28.0')
    require(rpc('getblockcount') == 0, 'Expected fresh chain')
    evidence = {'coreVersion': rpc('getnetworkinfo')['version'], 'genesis': rpc('getblockhash', 0), 'delayBlocks': DELAY, 'receipts': {}, 'denials': {}}
    rpc('createwallet', 'funder')
    miner = rpc('getnewaddress', wallet='funder')
    destination = rpc('getnewaddress', wallet='funder')
    alternate = rpc('getnewaddress', wallet='funder')
    rpc('generatetoaddress', 101, miner)

    def keypair(name):
        rpc('createwallet', name)
        entries = rpc('listdescriptors', True, wallet=name)['descriptors']
        entry = next(e for e in entries if e['active'] and not e['internal']
                     and e['desc'].startswith('wpkh('))
        private = entry['desc'].split('#')[0][5:-1].replace('*', str(entry['next_index']))
        require('tprv' in private and '*' not in private, 'Expected regtest private key')
        addr = rpc('getnewaddress', '', 'bech32', wallet=name)
        info = rpc('getdescriptorinfo', f'wpkh({private})')
        require(rpc('deriveaddresses', f'wpkh({private})#{info["checksum"]}')[0] == addr, 'Key derivation mismatch')
        public = rpc('getaddressinfo', addr, wallet=name)['pubkey']
        return public, private

    def call_worker(worker, message):
        worker.stdin.write(json.dumps(message) + '\n')
        worker.stdin.flush()
        result = json.loads(worker.stdout.readline())
        require('error' not in result, 'Detached PSBT: ' + result.get('error', ''))
        return result

    if signer:
        identity = json.loads(signer.stdout.readline())
        keys = [(pub, None) for pub in identity['keys']]
        require(len(set(identity['keys'])) == 4, 'Unique disposable public keys required')
        evidence['detachedNativePSBT'] = True
        evidence['detachedSignatureChecks'] = 0
    else:
        keys = [keypair(name) for name in ('owner', 'guardian1', 'guardian2', 'guardian3')]

    def descriptor(signers=()):
        o, a, b, c = [pair[int(i in signers)] for i, pair in enumerate(keys)]
        expr = f'wsh(or_d(pk({o}),and_v(v:multi(2,{a},{b},{c}),older({DELAY}))))'
        info = rpc('getdescriptorinfo', expr)
        require(info['issolvable'] and not info['isrange'], 'Invalid recovery descriptor')
        return expr + '#' + info['checksum']

    public = descriptor()
    address = rpc('deriveaddresses', public)[0]
    require(address.startswith('bcrt1'), 'Expected regtest address')

    def fund():
        txid = rpc('sendtoaddress', address, AMOUNT, wallet='funder')
        block = rpc('generatetoaddress', 1, miner)[0]
        tx = rpc('getrawtransaction', txid, True, block)
        output = next(v for v in tx['vout'] if v['scriptPubKey'].get('address') == address)
        return {'txid': txid, 'vout': output['n']}

    def spend(point, target, sequence, signers):
        utxo = rpc('gettxout', point['txid'], point['vout'])
        amount = utxo['value']
        raw = rpc('createpsbt', [dict(point, sequence=sequence)], [{target: round(amount-FEE, 8)}], 0, False)
        # Each signer receives the same unsigned PSBT; combine only their partial signatures.
        if signer:
            enriched = rpc('descriptorprocesspsbt', raw, [public], 'ALL', False, False)['psbt']
            scope = dict(psbt=enriched, genesis=evidence['genesis'], txid=point['txid'], vout=point['vout'],
                         valueSatoshis=str(round(amount*100_000_000)), feeSatoshis=str(round(FEE*100_000_000)),
                         inputScript=utxo['scriptPubKey']['hex'], target=target, sequence=sequence)
            if 'reviewScopeDenials' not in evidence:
                changes = [{'target': alternate if target != alternate else destination},
                           {'txid': '00'*32}, {'vout': point['vout']+1},
                           {'valueSatoshis': str(round(amount*100_000_000)+1)},
                           {'feeSatoshis': str(round(FEE*100_000_000)+1)},
                           {'sequence': sequence+1}, {'inputScript': '0020'+'00'*32},
                           {'genesis': '00'*32}]
                for change in changes:
                    msg = {'scope': dict(scope, publicKey=keys[signers[0]][0])}
                    msg['scope'].update(change)
                    review.stdin.write(json.dumps(msg) + '\n')
                    review.stdin.flush()
                    require('error' in json.loads(review.stdout.readline()), 'Tampered Bitcoin review accepted')
                evidence['reviewScopeDenials'] = len(changes)
            partials = []
            for i in signers:
                reviewed = call_worker(review, {'scope': dict(scope, publicKey=keys[i][0])})['request']
                signed = call_worker(signer, {'index': i, 'request': reviewed})
                accepted = call_worker(review, {'response': signed, 'negative': True})
                require(accepted['negativeChecked'], 'Missing changed-response checks')
                evidence['detachedSignatureChecks'] += 1
                partials.append(accepted['signed'])
        else:
            partials = [rpc('descriptorprocesspsbt', raw, [descriptor((i,))], 'ALL', True, False)['psbt']
                        for i in signers]
        return rpc('finalizepsbt', rpc('combinepsbt', partials) if len(partials) > 1 else partials[0])

    def allowed(tx):
        require(tx['complete'], 'Expected fully signed transaction')
        return rpc('testmempoolaccept', [tx['hex']])[0]['allowed']

    def confirm(tx, point, target, label):
        require(allowed(tx), 'Expected consensus/policy acceptance')
        amount = rpc('gettxout', point['txid'], point['vout'])['value']
        txid = rpc('sendrawtransaction', tx['hex'])
        block = rpc('generatetoaddress', 1, miner)[0]
        actual = rpc('getrawtransaction', txid, True, block)
        require(actual['vin'][0]['txid'] == point['txid'] and actual['vin'][0]['vout'] == point['vout'], 'Wrong input')
        require(rpc('gettxout', point['txid'], point['vout']) is None, 'Original UTXO remains')
        output = next(v for v in actual['vout'] if v['scriptPubKey'].get('address') == target)
        require(abs(output['value'] - (amount-FEE)) < 0.000000005, 'Wrong output amount')
        receipt = {'txid': txid, 'vout': output['n'], 'blockHash': block, 'blockHeight': rpc('getblockcount'), 'spent': point, 'recipient': target, 'receivedSatoshis': round(output['value']*100_000_000)}
        require(rpc('gettxout', txid, output['n'])['confirmations'] >= 1, 'New output unconfirmed')
        evidence['receipts'][label] = receipt
        print('BTC_CONFIRMED', label, txid, block, flush=True)
        return {'txid': txid, 'vout': output['n']}

    point = fund()
    early = spend(point, destination, DELAY, (1, 2))
    require(not allowed(early), 'Premature guardian recovery accepted')
    evidence['denials']['early'] = rpc('testmempoolaccept', [early['hex']])[0]
    print('PASS: quorum cannot spend an immature UTXO', flush=True)
    if signer:
        rpc('generatetoaddress', DELAY-1, miner)
        evidence['ordinaryWalletActivityTest'] = 'unchanged previous Core-wallet baseline; not rerun'
    else:
        owner_regular = rpc('getnewaddress', wallet='owner')
        rpc('sendtoaddress', owner_regular, AMOUNT, wallet='funder')
        rpc('generatetoaddress', 1, miner)
        before_age = rpc('gettxout', point['txid'], point['vout'])['confirmations']
        activity = rpc('sendtoaddress', alternate, 0.1, wallet='owner')
        activity_block = rpc('generatetoaddress', 1, miner)[0]
        require(rpc('gettxout', point['txid'], point['vout'])['confirmations'] == before_age+1,
                'Unrelated owner spend reset enrolled outpoint age')
        evidence['ownerUnrelatedActivity'] = {'txid': activity, 'blockHash': activity_block, 'beforeAge': before_age, 'afterAge': before_age+1}
        rpc('generatetoaddress', DELAY-3, miner)
    require(not spend(point, destination, DELAY, (1,))['complete'], 'Single guardian signed a complete spend')
    evidence['denials']['singleGuardianIncomplete'] = True
    require(allowed(early), 'Mature quorum spend rejected')
    confirm(early, point, destination, 'guardianRecovery')
    require(not allowed(early), 'Confirmed transaction replay accepted')
    evidence['denials']['replay'] = rpc('testmempoolaccept', [early['hex']])[0]
    print('PASS: quorum recovered confirmed output; replay rejected', flush=True)

    point = fund()
    stale = spend(point, destination, DELAY, (1, 3))
    owner = spend(point, address, 0xffffffff, (0,))
    renewed = confirm(owner, point, address, 'ownerRenewal')
    rpc('generatetoaddress', DELAY-1, miner)
    require(not allowed(stale), 'Owner renewal did not invalidate old recovery')
    require(rpc('gettxout', renewed['txid'], renewed['vout']) is not None, 'Renewed UTXO missing')
    evidence['denials']['staleRecovery'] = rpc('testmempoolaccept', [stale['hex']])[0]
    # The guardian script can pay an arbitrary destination after the renewed
    # UTXO matures; a wallet display cannot make this a fixed payout.
    alternate_spend = spend(renewed, alternate, DELAY, (1, 3))
    require(allowed(alternate_spend), 'Expected native arbitrary destination')
    confirm(alternate_spend, renewed, alternate, 'nativeArbitraryRecipient')
    # Owner can permanently remove the enrolled outpoint by spending to their
    # own normal address; previously signed guardian spending cannot replay.
    point = fund()
    pending = spend(point, destination, DELAY, (2, 3))
    owner_destination = identity['ownerAddress'] if signer else rpc('getnewaddress', wallet='owner')
    confirm(spend(point, owner_destination, 0xffffffff, (0,)), point, owner_destination, 'ownerCancel')
    require(not allowed(pending), 'Canceled input still spendable')
    evidence['denials']['cancelledOutpoint'] = rpc('testmempoolaccept', [pending['hex']])[0]
    evidence['nativeArbitraryRecipient'] = True
    if not signer:
        evidence['ordinaryWalletActivityDoesNotResetUTXOAge'] = True
    evidence['fixedRecipientUnsupported'] = True
    print('OMEGAVAULT_BITCOIN_RECOVERY '+json.dumps(evidence), flush=True)


def main():
    for tool in ('bitcoind', 'bitcoin-cli'):
        if not shutil.which(tool):
            raise SystemExit(f'BLOCKED: {tool} missing; install Bitcoin Core 28.0 for this fixture')
    with tempfile.TemporaryDirectory(prefix='omega-btc-regtest-') as directory:
        datadir = Path(directory)
        # Default regtest RPC port must be free.
        node = subprocess.Popen(['bitcoind', '-regtest', f'-datadir={datadir}',
                                 '-listen=0', '-connect=0', '-dnsseed=0', '-discover=0',
                                 '-networkactive=0', '-fallbackfee=0.0002', '-server=1', '-printtoconsole=0'],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            subprocess.run(['bitcoin-cli', '-regtest', f'-datadir={datadir}', '-rpcwait',
                            '-rpcwaittimeout=30', 'getblockchaininfo'], check=True, timeout=40,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            detached = os.environ.get('OMEGA_BTC_DETACHED') == '1'
            signer = review = None
            try:
                if detached:
                    here = Path(__file__).resolve().parent
                    signer = subprocess.Popen(['node', str(here/'disposable-psbt-signer.mjs')],
                                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
                    review = subprocess.Popen(['node', str(here/'psbt-review-worker.mjs')],
                                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
                exercise(datadir, signer, review)
            finally:
                for worker in (signer, review):
                    if worker:
                        worker.terminate()
                        worker.wait(timeout=10)
        finally:
            if node.poll() is None:
                node.terminate()
                try:
                    node.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    node.kill()
                    node.wait()


if __name__ == '__main__':
    main()

