// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IVault {
    function deposit() external payable;
}

contract Vault is IVault {
    struct Entry {
        uint256 amount;
    }

    enum Status { Active, Closed }

    event Deposited(address indexed sender, uint256 amount);
    error ZeroAmount();

    constructor() {}

    modifier nonZero() {
        if (msg.value == 0) revert ZeroAmount();
        _;
    }

    receive() external payable {
        deposit();
    }

    function deposit() public payable nonZero {
        emit Deposited(msg.sender, msg.value);
    }
}
