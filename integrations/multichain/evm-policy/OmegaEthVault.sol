// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Dedicated native ETH vault with immutable enrollment. No Safe module,
/// proxy, generic execution, or authority over assets outside this contract.
contract OmegaEthVault is ReentrancyGuard {
    address payable public immutable owner;
    address payable public immutable rescue;
    uint64 public immutable inactivity;
    uint8 public immutable threshold;
    uint256 public eligibleAt;
    uint256 public round = 1;
    uint8 public approvals;
    enum Status { Active, Recovered, Cancelled }
    Status public status;
    mapping(address => bool) public isGuardian;
    mapping(address => uint256) public approvedRound;

    error InvalidPolicy();
    error OwnerRequired();
    error GuardianRequired();
    error InactiveVault();
    error StaleRound();
    error TooEarly();
    error DuplicateApproval();
    error QuorumNotMet();
    error EmptyVault();

    event Enrolled(address indexed owner, address indexed rescue, uint256 amount, uint256 eligibleAt);
    event Heartbeat(uint256 indexed round, uint256 eligibleAt);
    event Approved(address indexed guardian, uint256 indexed round);
    event Recovered(address indexed rescue, uint256 amount, uint256 indexed round);
    event Cancelled(address indexed owner, uint256 amount, uint256 indexed round);

    constructor(address payable destination, address[] memory guardians, uint8 quorum, uint64 delay) payable {
        if (destination == address(0) || destination == msg.sender || destination == address(this) ||
            guardians.length == 0 || guardians.length > 32 || quorum == 0 ||
            quorum > guardians.length || delay == 0 || msg.value == 0) revert InvalidPolicy();
        owner = payable(msg.sender);
        rescue = destination;
        inactivity = delay;
        threshold = quorum;
        eligibleAt = block.timestamp + delay;
        for (uint256 i; i < guardians.length; ++i) {
            address guardian = guardians[i];
            if (guardian == address(0) || guardian == owner || guardian == destination ||
                guardian == address(this) || isGuardian[guardian]) revert InvalidPolicy();
            isGuardian[guardian] = true;
        }
        emit Enrolled(owner, rescue, msg.value, eligibleAt);
    }

    modifier active(uint256 expectedRound) {
        if (status != Status.Active) revert InactiveVault();
        if (round != expectedRound) revert StaleRound();
        _;
    }

    function heartbeat(uint256 expectedRound) external active(expectedRound) {
        if (msg.sender != owner) revert OwnerRequired();
        ++round;
        approvals = 0;
        eligibleAt = block.timestamp + inactivity;
        emit Heartbeat(round, eligibleAt);
    }

    function approve(uint256 expectedRound) external active(expectedRound) {
        if (!isGuardian[msg.sender]) revert GuardianRequired();
        if (block.timestamp < eligibleAt) revert TooEarly();
        if (approvedRound[msg.sender] == round) revert DuplicateApproval();
        approvedRound[msg.sender] = round;
        ++approvals;
        emit Approved(msg.sender, round);
    }

    function recover(uint256 expectedRound) external active(expectedRound) nonReentrant {
        if (!isGuardian[msg.sender]) revert GuardianRequired();
        if (block.timestamp < eligibleAt) revert TooEarly();
        if (approvals < threshold) revert QuorumNotMet();
        uint256 amount = address(this).balance;
        if (amount == 0) revert EmptyVault();
        status = Status.Recovered;
        approvals = 0;
        ++round;
        Address.sendValue(rescue, amount);
        emit Recovered(rescue, amount, expectedRound);
    }

    function cancel(uint256 expectedRound) external active(expectedRound) nonReentrant {
        if (msg.sender != owner) revert OwnerRequired();
        uint256 amount = address(this).balance;
        status = Status.Cancelled;
        approvals = 0;
        ++round;
        Address.sendValue(owner, amount);
        emit Cancelled(owner, amount, expectedRound);
    }
}
