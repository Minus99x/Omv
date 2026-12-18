tolk 1.5.0

// Original OmegaVault policy, supported Tolk compiler. Immutable config cell;
// native internal sender, TVM time and dictionaries, no upgrade/arbitrary send.
struct Config {
    owner: address
    destination: address
    guardians: map<address, bool>
    threshold: uint16
    delay: uint32
    amount: coins
    salt: uint256
}
struct Storage {
    config: Cell<Config>
    approvals: map<address, bool>
    count: uint16
    round: uint64
    lastHeartbeat: uint64
    phase: uint8
}

const OP_ENROLL = 0x4F560001
const OP_HEARTBEAT = 0x4F560002
const OP_APPROVE = 0x4F560003
const OP_RECOVER = 0x4F560004
const OP_CANCEL = 0x4F560005

fun assertConfig(cfg: Config) {
    assert (cfg.owner != cfg.destination) throw 410;
    var n = 0;
    var member = cfg.guardians.findFirst();
    while (member.isFound) {
        val address = member.getKey();
        assert (member.loadValue() && address != cfg.owner && address != cfg.destination) throw 411;
        n += 1;
        assert (n <= 16) throw 412;
        member = cfg.guardians.iterateNext(member);
    }
    assert (n > 0 && cfg.threshold > 0 && cfg.threshold <= n) throw 412;
    assert (cfg.delay > 0 && cfg.amount > 0) throw 413;
}

fun payout(recipient: address, amount: coins) {
    // Do not ignore action errors; failed sends roll back closure.
    val outbound = createMessage({bounce: BounceMode.NoBounce, value: amount, dest: recipient});
    outbound.send(SEND_MODE_PAY_FEES_SEPARATELY);
}

fun onInternalMessage(in: InMessage) {
    var body = in.body;
    val op = body.loadUint(32);
    var st = Storage.fromCell(contract.getData());
    val cfg = st.config.load();
    if (op == OP_ENROLL) {
        body.assertEnd();
        assert (st.phase == 0 && in.senderAddress == cfg.owner) throw 401;
        assertConfig(cfg);
        assert (in.valueCoins >= cfg.amount + grams("0.1")) throw 402;
        // StateInit may be proposed by an untrusted party; only normal empty
        // enrollment state is accepted, signed by the configured owner.
        assert (st.round == 0 && st.lastHeartbeat == 0 && st.count == 0 && st.approvals.isEmpty()) throw 414;
        st.phase = 1;
        st.round = 1;
        st.lastHeartbeat = blockchain.now();
        contract.setData(st.toCell());
        return;
    }
    val round = body.loadUint(64);
    body.assertEnd();
    assert (st.phase == 1 && round == st.round) throw 403;
    if (op == OP_HEARTBEAT || op == OP_CANCEL) {
        assert (in.senderAddress == cfg.owner) throw 404;
        if (op == OP_HEARTBEAT) {
            assert (st.round < 18446744073709551615) throw 409;
            st.round += 1;
            st.lastHeartbeat = blockchain.now();
            st.approvals = [];
            st.count = 0;
        } else {
            st.phase = 3;
            payout(cfg.owner, cfg.amount);
        }
    } else if (op == OP_APPROVE || op == OP_RECOVER) {
        assert (cfg.guardians.exists(in.senderAddress)) throw 405;
        if (op == OP_APPROVE) {
            assert (!st.approvals.exists(in.senderAddress)) throw 406;
            st.approvals.set(in.senderAddress, true);
            st.count += 1;
        } else {
            assert (blockchain.now() >= st.lastHeartbeat + cfg.delay) throw 407;
            assert (st.count >= cfg.threshold) throw 408;
            st.phase = 2;
            payout(cfg.destination, cfg.amount);
        }
    } else {
        throw 415;
    }
    contract.setData(st.toCell());
}

get fun status(): (int, int, int, int, int, int, address, address) {
    val st = Storage.fromCell(contract.getData());
    val cfg = st.config.load();
    return (st.phase, st.round, st.lastHeartbeat + cfg.delay, st.count, cfg.threshold, cfg.amount, cfg.owner, cfg.destination);
}
