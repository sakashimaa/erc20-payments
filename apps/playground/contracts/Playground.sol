// SPDX-License-Identifier: MIT
pragma solidity >=0.8.30 <0.9.0;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

contract TestToken is ERC20 {
    constructor() ERC20("Sweep Playground", "DEMO") {
        _mint(msg.sender, 1_000 * 1e6);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function pay(address[] calldata invoices, uint256 amount) external {
        for (uint256 i; i < invoices.length; ++i) {
            _transfer(msg.sender, invoices[i], amount);
        }
    }
}

// Immutables are part of the bytecode. Neither the EOA nor the clone needs initialization.
contract Sweeper {
    TestToken public immutable token;
    address public immutable treasury;

    constructor(TestToken asset, address recipient) {
        token = asset;
        treasury = recipient;
    }

    function sweep() external {
        uint256 amount = token.balanceOf(address(this));
        require(amount > 0 && token.transfer(treasury, amount), "sweep failed");
    }
}

contract Playground {
    TestToken public immutable token;
    Sweeper public immutable delegate;
    Sweeper public immutable implementation;

    constructor(address eoaTreasury, address cloneTreasury) {
        token = new TestToken();
        delegate = new Sweeper(token, eoaTreasury);
        implementation = new Sweeper(token, cloneTreasury);
        require(token.transfer(msg.sender, token.balanceOf(address(this))));
    }

    function sweepEOAs(address[] calldata invoices) external {
        for (uint256 i; i < invoices.length; ++i) {
            Sweeper(invoices[i]).sweep();
        }
    }

    function predict(bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(address(implementation), salt);
    }

    function deployAndSweep(bytes32[] calldata salts) external {
        for (uint256 i; i < salts.length; ++i) {
            address invoice = predict(salts[i]);

            if (invoice.code.length == 0) {
                Clones.cloneDeterministic(address(implementation), salts[i]);
            }

            Sweeper(invoice).sweep();
        }
    }
}
