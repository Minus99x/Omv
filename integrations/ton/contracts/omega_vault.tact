// OmegaVault policy candidate; native TON internal-message authorization.
// A new vault is instantiated with one explicitly funded enrollment. No upgrade
// or arbitrary send path; the program pays only the enrolled principal.
message Enroll {}
message Heartbeat { round: Int as uint64; }
message Approve { round: Int as uint64; }
message Recover { round: Int as uint64; }
message Cancel { round: Int as uint64; }

struct VaultStatus {
    phase: Int;
    round: Int;
    eligibleAt: Int;
    approvals: Int;
    threshold: Int;
    amount: Int;
    owner: Address;
    destination: Address;
}

contract OmegaVault {
    owner: Address;
    destination: Address;
    guardians: map<Address, Bool>;
    approvals: map<Address, Bool>;
    threshold: Int as uint16;
    count: Int as uint16;
    delay: Int as uint32;
    amount: Int as coins;
    salt: Int as uint256;
    round: Int as uint64;
    lastHeartbeat: Int as uint64;
    phase: Int as uint8; // 0 awaiting enrollment, 1 active, 2 recovered, 3 cancelled

    init(owner: Address, destination: Address, guardians: map<Address, Bool>, threshold: Int, delay: Int, amount: Int, salt: Int) {
        require(owner != destination, "owner and destination must differ");
        let n: Int = 0;
        foreach (guardian, enabled in guardians) {
            require(enabled && guardian != owner && guardian != destination, "invalid guardian");
            n = n + 1;
        }
        require(n > 0 && n <= 16 && threshold > 0 && threshold <= n, "invalid threshold");
        require(delay > 0 && delay <= 4294967295, "invalid delay");
        require(amount > 0, "invalid principal");
        self.owner = owner;
        self.destination = destination;
        self.guardians = guardians;
        self.approvals = emptyMap();
        self.threshold = threshold;
        self.count = 0;
        self.delay = delay;
        self.amount = amount;
        self.salt = salt;
        self.round = 0;
        self.lastHeartbeat = 0;
        self.phase = 0;
    }

    receive(msg: Enroll) {
        require(self.phase == 0 && sender() == self.owner, "owner enrollment only");
        require(context().value >= self.amount + ton("0.1"), "principal and gas reserve required");
        self.phase = 1;
        self.round = 1;
        self.lastHeartbeat = now();
    }

    receive(msg: Heartbeat) {
        self.assertOwner(msg.round);
        require(self.round < 18446744073709551615, "round exhausted");
        self.round = self.round + 1;
        self.lastHeartbeat = now();
        self.approvals = emptyMap();
        self.count = 0;
    }

    receive(msg: Approve) {
        self.assertActive(msg.round);
        require(self.guardians.get(sender()) == true, "guardian only");
        require(self.approvals.get(sender()) == null, "duplicate guardian");
        self.approvals.set(sender(), true);
        self.count = self.count + 1;
    }

    receive(msg: Recover) {
        self.assertActive(msg.round);
        require(self.guardians.get(sender()) == true, "guardian only");
        require(now() >= self.lastHeartbeat + self.delay, "owner not inactive");
        require(self.count >= self.threshold, "guardian quorum required");
        self.phase = 2;
        self.payout(self.destination);
    }

    receive(msg: Cancel) {
        self.assertOwner(msg.round);
        self.phase = 3;
        self.payout(self.owner);
    }

    fun assertActive(round: Int) {
        require(self.phase == 1 && round == self.round, "inactive or stale round");
    }

    fun assertOwner(round: Int) {
        self.assertActive(round);
        require(sender() == self.owner, "owner only");
    }

    fun payout(recipient: Address) {
        // Do not ignore action errors: an unsuccessful send must roll back closure.
        // The enrolled principal is fixed, and gas/storage reserve is separate.
        send(SendParameters{to: recipient, value: self.amount, bounce: false, mode: SendPayGasSeparately});
    }

    get fun status(): VaultStatus {
        return VaultStatus{phase:self.phase, round:self.round, eligibleAt:self.lastHeartbeat + self.delay,
            approvals:self.count, threshold:self.threshold, amount:self.amount,
            owner:self.owner, destination:self.destination};
    }
}
