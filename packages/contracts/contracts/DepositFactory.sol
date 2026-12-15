/* SPDX-License-Identifier: MIT */
pragma solidity 0.8.30;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Deposit} from "./Deposit.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract DepositFactory is ReentrancyGuard {
  error InvalidPayoutAddress();
  error InvalidTokenAddress();
  error OnlySelf();
  error InvalidBatchSize();
  error InsufficientBatchGas();

  uint256 public constant MAX_BATCH_SIZE = 20;
  uint256 public constant SWEEP_GAS_LIMIT = 300_000;

  event Swept(
    address indexed deposit,
    address indexed payoutAddress,
    address indexed tokenAddress,
    uint256 amount
  );

  event SweepSkipped(address indexed deposit);

  event SweepFailed(
    uint256 indexed requestIndex,
    bytes32 indexed salt
  );

  struct SweepRequest {
    bytes32 salt;

    address payoutAddress;
    address tokenAddress;

    uint256 targetAmount;
  }

  address public immutable implementation;

  constructor() {
    implementation = address(new Deposit());
  }

  function sweepOne(SweepRequest calldata request) external {
    if (msg.sender != address(this)) {
      revert OnlySelf();
    }

    Deposit deposit = _getOrDeploy(request);
    uint256 amount = deposit.sweep(request.targetAmount);

    if (amount == 0) {
      emit SweepSkipped(address(deposit));
      return;
    }

    emit Swept(
      address(deposit),
      request.payoutAddress,
      request.tokenAddress,
      amount
    );
  }

  function deployAndSweep(
    SweepRequest[] calldata requests
  ) external nonReentrant {
    uint256 count = requests.length;

    if (count == 0 || count > MAX_BATCH_SIZE)
      revert InvalidBatchSize();

    if (gasleft() < count * (SWEEP_GAS_LIMIT + 15_000) + 20_000)
      revert InsufficientBatchGas();

    for (uint256 i = 0; i < count; ++i) {
      SweepRequest calldata request = requests[i];

      try this.sweepOne{gas: SWEEP_GAS_LIMIT}(request) {
        /* result will be ommited by sweepOne */
      } catch {
        emit SweepFailed(i, request.salt);
      }
    }
  }
  
  function _prepare(bytes32 salt, address payoutAddress, address tokenAddress)
    private view returns (address predicted, bytes memory args) {
      if (payoutAddress == address(0))
        revert InvalidPayoutAddress();

      if (tokenAddress == address(0))
        revert InvalidTokenAddress();

      args = abi.encode(payoutAddress, tokenAddress);
      predicted = Clones.predictDeterministicAddressWithImmutableArgs(implementation, args, salt);
    }

  function predict(bytes32 salt, address payoutAddress, address tokenAddress)
    external view returns (address) {
      (address predicted, ) = _prepare(salt, payoutAddress, tokenAddress);

      return predicted;
    }

  function _getOrDeploy(SweepRequest calldata request)
    private returns (Deposit) {
      (address predicted, bytes memory args) = _prepare(
        request.salt,
        request.payoutAddress,
        request.tokenAddress
      );

      if (predicted.code.length != 0)
        return Deposit(predicted);

      address deployed = Clones.cloneDeterministicWithImmutableArgs(
        implementation,
        args,
        request.salt
      );

      return Deposit(deployed);
    }
}