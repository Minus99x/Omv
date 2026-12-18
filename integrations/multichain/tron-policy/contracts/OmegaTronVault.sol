// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.31;
import {ReentrancyGuard} from "@openzeppelin/tron-contracts/utils/ReentrancyGuard.sol";

/// @notice Dedicated TRX vault; never grants authority over an existing external account.
contract OmegaTronVault is ReentrancyGuard {
    address public immutable owner;
    address payable public immutable rescue;
    uint256 public immutable inactivity;
    uint256 public immutable threshold;
    uint256 public lastHeartbeat;
    uint256 public epoch = 1;
    uint256 public approvals;
    bool public recovered;
    bool public cancelled;
    mapping(address => bool) public guardian;
    mapping(address => uint256) public approvedEpoch;
    event Reset(uint256 indexed epoch);
    event Approved(address indexed guardian, uint256 indexed epoch);
    event Recovered(uint256 amount);
    event Cancelled(uint256 amount);
    constructor(address payable destination, address[] memory contacts, uint256 quorum, uint256 delay) payable {
        require(destination != address(0) && destination != msg.sender && destination != address(this), "destination");
        require(quorum > 0 && quorum <= contacts.length && contacts.length <= 32 && delay > 0 && delay <= type(uint64).max, "policy");
        owner = msg.sender; rescue = destination; inactivity = delay; threshold = quorum;
        lastHeartbeat = block.timestamp;
        for (uint256 i; i < contacts.length; ++i) {
            address g = contacts[i];
            require(g != address(0) && g != owner && g != destination && g != address(this) && !guardian[g], "guardian");
            guardian[g] = true;
        }
    }
    receive() external payable { require(!recovered && !cancelled, "closed"); }
    function heartbeat() public {
        require(msg.sender == owner && !recovered && !cancelled, "owner");
        lastHeartbeat = block.timestamp; ++epoch; approvals = 0;
        emit Reset(epoch);
    }
    /// @notice Permanently close the vault and return its native balance to the owner.
    /// A heartbeat is the non-terminal veto of any pending recovery.
    function cancel() external nonReentrant {
        require(msg.sender == owner && !recovered && !cancelled, "owner");
        cancelled = true; ++epoch; approvals = 0;
        uint256 amount = address(this).balance;
        if (amount != 0) {
            (bool ok,) = payable(owner).call{value:amount}("");
            require(ok, "transfer");
        }
        emit Cancelled(amount);
    }
    function withdraw(uint256 amount) external nonReentrant {
        heartbeat();
        (bool ok,) = payable(owner).call{value:amount}("");
        require(ok, "transfer");
    }
    function approve(uint256 expectedEpoch) external {
        require(!recovered && !cancelled && guardian[msg.sender] && expectedEpoch == epoch, "authorization");
        require(block.timestamp >= lastHeartbeat && block.timestamp - lastHeartbeat >= inactivity, "active");
        require(approvedEpoch[msg.sender] != epoch, "duplicate");
        approvedEpoch[msg.sender] = epoch; ++approvals;
        emit Approved(msg.sender, epoch);
    }
    function recover(uint256 expectedEpoch) external nonReentrant {
        require(!recovered && !cancelled && expectedEpoch == epoch && approvals >= threshold, "quorum");
        require(block.timestamp >= lastHeartbeat && block.timestamp - lastHeartbeat >= inactivity, "active");
        uint256 amount = address(this).balance;
        require(amount > 0, "empty");
        recovered = true; ++epoch; approvals = 0;
        (bool ok,) = rescue.call{value:amount}("");
        require(ok, "transfer");
        emit Recovered(amount);
    }
}
