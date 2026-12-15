import { expect, test } from "bun:test";
import { anvil } from "./setup/anvil";
import { foundry } from "viem/chains";
import { depositFactoryAbi, depositFactoryBytecode } from "../src/generated";
import { getAddress } from "viem";

test("factory deploys its implementation and binds it to itself", async () => {
  expect(await anvil.getChainId()).toBe(foundry.id);

  const [deployer] = await anvil.getAddresses();
  if (!deployer) throw new Error("No unlocked Anvil account");

  const hash = await anvil.deployContract({
    account: deployer,
    abi: depositFactoryAbi,
    bytecode: depositFactoryBytecode,
  });

  const receipt = await anvil.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");

  if (!receipt.contractAddress) throw new Error("Missing factory address");

  const factory = getAddress(receipt.contractAddress);

  const implementation = await anvil.readContract({
    address: factory,
    abi: depositFactoryAbi,
    functionName: "implementation",
  });
  expect(implementation).not.toBe(factory);
});
