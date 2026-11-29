import { beforeEach, expect, test } from "bun:test";
import tokenArtifact from "@uniswap/v2-core/build/ERC20.json";
import { eq } from "drizzle-orm";
import { erc20Abi, getAddress, parseAbi } from "viem";
import { foundry } from "viem/chains";
import { invoices, transfers } from "../../src/db/schema";
import { truncateAll } from "../helpers/db";
import { createDeps, createWatcherDeps } from "../helpers/deps";
import { createApp } from "../../src/api/app";
import { createMerchant } from "../helpers/merchant";
import { createInvoice } from "../helpers/invoice";
import { tickChain } from "../../src/watcher/processor";
import { anvil, runtime } from "../fixtures/watcher";

beforeEach(async () => {
  await truncateAll();
});

const deployAnvilContract = async (amount: bigint) => {
  expect(await anvil.getChainId()).toBe(foundry.id);

  const [, payer] = await anvil.getAddresses();
  if (!payer) throw new Error("Expected a second unlocked Anvil account");

  const deployHash = await anvil.deployContract({
    account: payer,
    abi: parseAbi(["constructor(uint256 totalSupply)"]),
    bytecode: `0x${tokenArtifact.bytecode}`,
    args: [amount],
  });

  const deploy = await anvil.waitForTransactionReceipt({ hash: deployHash });
  expect(deploy.status).toBe("success");

  const tokenAddress = deploy.contractAddress;
  if (!tokenAddress) throw new Error("Missing token address in deploy receipt");

  return { tokenAddress, payer };
};

test("invoice reorg watcher", async () => {
  const apiDeps = createDeps({ allowInsecureWebhooks: true });
  const watcherDeps = createWatcherDeps();
  const app = createApp(apiDeps);
  const amount = 1_000_000n;

  const { tokenAddress, payer } = await deployAnvilContract(amount);

  const { apiKey } = await createMerchant(app, apiDeps);
  const invoice = await createInvoice(app, apiKey, apiDeps, {
    chainId: foundry.id,
    tokenAddress,
    amount: amount.toString(),
  });

  const readInvoice = async () =>
    (
      await apiDeps.db
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoice.id))
    )[0];
  const tick = () => tickChain(foundry.id, runtime, watcherDeps);
  const readTransfers = () =>
    apiDeps.db
      .select()
      .from(transfers)
      .where(eq(transfers.invoiceId, invoice.id));

  await tick();
  expect((await readInvoice())?.status).toBe("pending");

  const beforePayment = await anvil.snapshot();

  const hash = await anvil.writeContract({
    account: payer,
    address: tokenAddress,
    abi: erc20Abi,
    functionName: "transfer",
    args: [getAddress(invoice.address), amount],
  });

  const payment = await anvil.waitForTransactionReceipt({ hash });
  expect(payment.status).toBe("success");

  await tick();
  expect((await readInvoice())?.status).toBe("detected");
  expect(await readTransfers()).toMatchObject([
    { txHash: hash, blockHash: payment.blockHash, status: "seen" },
  ]);

  await anvil.revert({ id: beforePayment });
  await anvil.mine({ blocks: Number(runtime.config.confirmations) });

  const replacement = await anvil.getBlock({
    blockNumber: payment.blockNumber,
  });
  expect(replacement.transactions).toHaveLength(0);
  expect(replacement.hash).not.toBe(payment.blockHash);

  await tick();
  expect(await readTransfers()).toMatchObject([
    { txHash: hash, blockHash: payment.blockHash, status: "orphaned" },
  ]);
  expect(await readInvoice()).toMatchObject({
    status: "pending",
    amountReceived: "0",
    paidAt: null,
  });
}, 15_000);

test("invoice happy path pending -> paid", async () => {
  const apiDeps = createDeps({ allowInsecureWebhooks: true });
  const watcherDeps = createWatcherDeps();
  const app = createApp(apiDeps);
  const amount = 1_000_000n;

  const { tokenAddress, payer } = await deployAnvilContract(amount);

  const { apiKey } = await createMerchant(app, apiDeps);
  const invoice = await createInvoice(app, apiKey, apiDeps, {
    chainId: foundry.id,
    tokenAddress,
    amount: amount.toString(),
  });

  const readInvoice = async () =>
    (
      await apiDeps.db
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoice.id))
    )[0];
  const tick = () => tickChain(foundry.id, runtime, watcherDeps);

  await tick();
  expect((await readInvoice())?.status).toBe("pending");

  const hash = await anvil.writeContract({
    account: payer,
    address: tokenAddress,
    abi: erc20Abi,
    functionName: "transfer",
    args: [getAddress(invoice.address), amount],
  });

  const payment = await anvil.waitForTransactionReceipt({ hash });
  expect(payment.status).toBe("success");

  await tick();
  expect((await readInvoice())?.status).toBe("detected");

  await anvil.mine({ blocks: Number(runtime.config.confirmations - 1n) });
  await tick();

  expect(await readInvoice()).toMatchObject({
    status: "paid",
    amountReceived: amount.toString(),
  });
}, 15_000);
