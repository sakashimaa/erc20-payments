/* SPDX-License-Identifier: MIT */
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

contract Deposit {
  using SafeERC20 for IERC20;

  error Unauthorized();

  address public immutable factory;

  uint256 public totalSwept;

  constructor() {
    factory = msg.sender;
  }

  modifier onlyFactory() {
    if (msg.sender != factory) {
      revert Unauthorized();
    }

    _;
  }

  function getConfig() public view returns (address payoutAddress, IERC20 token) {
    bytes memory args = Clones.fetchCloneArgs(address(this));

    return abi.decode(args, (address, IERC20));
  }

  function sweep(uint256 targetAmount) external onlyFactory returns (uint256 amount) {
    uint256 alreadySwept = totalSwept;
    if (targetAmount <= alreadySwept) return 0;

    (address payoutAddress, IERC20 token) = getConfig();

    uint256 balance = token.balanceOf(address(this));
    uint256 remaining = targetAmount - alreadySwept;

    amount = balance < remaining ? balance : remaining;

    if (amount == 0) return 0;

    totalSwept = alreadySwept + amount;
    token.safeTransfer(payoutAddress, amount);

    return amount;
  }
}