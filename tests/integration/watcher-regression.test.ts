/*
 * Регрессионные тесты на баги из ревью ветки feature/watcher.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import tokenArtifact from "@uniswap/v2-core/build/ERC20.json";
import { eq } from "drizzle-orm";
import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  parseAbi,
  type Hex,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { createApp } from "../../src/api/app";
import { EXPIRY_GRACE_MS } from "../../src/config/invoice";
import { chainCursors, invoices, transfers } from "../../src/db/schema";
import type { ChainClient, ChainRuntime } from "../../src/watcher/config";
import { tickChain } from "../../src/watcher/processor";
import {
  expireInvoices,
  getWatchedInvoicesOnChain,
  obtainStartBlock,
  preflight,
  setCursor,
} from "../../src/watcher/utils";
import { anvil, runtime } from "../fixtures/watcher";
import { ANVIL } from "../fixtures/wallets";
import { truncateAll } from "../helpers/db";
import { createDeps, createWatcherDeps } from "../helpers/deps";
import { createInvoice } from "../helpers/invoice";
import { createMerchant } from "../helpers/merchant";

const CHAIN_ID = foundry.id;
const CONFIRMATIONS = Number(runtime.config.confirmations);
const AMOUNT = 1_000_000n;

/* второй дефолтный аккаунт anvil — тот же, что getAddresses()[1] */
const payerAccount = mnemonicToAccount(ANVIL.mnemonic, { addressIndex: 1 });

beforeEach(async () => {
  await truncateAll();
});

/* ошибка, с которой реджектится промис (или undefined, если он зарезолвился) */
const rejectionOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e;
  }
};

/* клиент, у которого выбранные методы RPC падают */
const failingClient = (
  ...methods: ("getLogs" | "getBlock")[]
): ChainClient => {
  const client: ChainClient = { ...runtime.client };
  for (const m of methods) {
    client[m] = () => Promise.reject(new Error(`${m} down`));
  }
  return client;
};

/* ---------------------------------------------------------------- helpers */

const setup = async (supply = AMOUNT * 10n) => {
  const apiDeps = createDeps({ allowInsecureWebhooks: true });
  const watcherDeps = createWatcherDeps();
  const app = createApp(apiDeps);

  const [, payer] = await anvil.getAddresses();
  if (!payer) throw new Error("Expected a second unlocked Anvil account");
  expect(getAddress(payerAccount.address)).toBe(getAddress(payer));

  const deployHash = await anvil.deployContract({
    account: payer,
    abi: parseAbi(["constructor(uint256 totalSupply)"]),
    bytecode: `0x${tokenArtifact.bytecode}`,
    args: [supply],
  });
  const deploy = await anvil.waitForTransactionReceipt({ hash: deployHash });
  const tokenAddress = deploy.contractAddress;
  if (!tokenAddress) throw new Error("Missing token address");

  const { apiKey } = await createMerchant(app, apiDeps);
  const invoice = await createInvoice(app, apiKey, apiDeps, {
    chainId: CHAIN_ID,
    tokenAddress,
    amount: AMOUNT.toString(),
  });

  const readInvoice = async () =>
    (
      await apiDeps.db
        .select()
        .from(invoices)
        .where(eq(invoices.id, invoice.id))
    )[0];

  const readTransfers = () =>
    apiDeps.db
      .select()
      .from(transfers)
      .where(eq(transfers.invoiceId, invoice.id));

  const tick = (rt: ChainRuntime = runtime) =>
    tickChain(CHAIN_ID, rt, watcherDeps);

  const pay = async (amount = AMOUNT) => {
    const hash = await anvil.writeContract({
      account: payer,
      address: tokenAddress,
      abi: erc20Abi,
      functionName: "transfer",
      args: [getAddress(invoice.address), amount],
    });
    return anvil.waitForTransactionReceipt({ hash });
  };

  /* подписанный локально перевод — можно отправить повторно после revert с тем же hash */
  const signPayment = async (amount = AMOUNT): Promise<Hex> => {
    const request = await anvil.prepareTransactionRequest({
      account: payerAccount,
      chain: foundry,
      to: tokenAddress,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [getAddress(invoice.address), amount],
      }),
    });
    return payerAccount.signTransaction({
      type: "eip1559",
      chainId: foundry.id,
      to: tokenAddress,
      data: request.data,
      nonce: request.nonce,
      gas: request.gas,
      maxFeePerGas: request.maxFeePerGas,
      maxPriorityFeePerGas: request.maxPriorityFeePerGas,
    });
  };

  return {
    apiDeps,
    watcherDeps,
    invoice,
    tokenAddress,
    readInvoice,
    readTransfers,
    tick,
    pay,
    signPayment,
  };
};

/* ------------------------------------------------------- 1 + 2: reorg */

describe("reorg: повторное включение той же транзакции", () => {
  test("tx переехала в блок с большим номером → старая orphaned, новая confirmed, инвойс paid (blockHash в уникальном ключе)", async () => {
    const { readInvoice, readTransfers, tick, signPayment } = await setup();

    await tick();
    const snap = await anvil.snapshot();

    const raw = await signPayment();
    const hash = await anvil.sendRawTransaction({ serializedTransaction: raw });
    const first = await anvil.waitForTransactionReceipt({ hash });

    await tick();
    expect((await readInvoice())?.status).toBe("detected");

    await anvil.revert({ id: snap });
    await anvil.mine({ blocks: 1 }); // пустой блок на месте старого
    await anvil.sendRawTransaction({ serializedTransaction: raw });
    const second = await anvil.waitForTransactionReceipt({ hash });

    expect(second.blockNumber).toBeGreaterThan(first.blockNumber);
    expect(second.blockHash).not.toBe(first.blockHash);

    await anvil.mine({ blocks: CONFIRMATIONS });
    await tick();

    const rows = await readTransfers();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          txHash: hash,
          blockHash: first.blockHash,
          status: "orphaned",
        }),
        expect.objectContaining({
          txHash: hash,
          blockHash: second.blockHash,
          status: "confirmed",
        }),
      ]),
    );
    expect(await readInvoice()).toMatchObject({
      status: "paid",
      amountReceived: AMOUNT.toString(),
    });
  }, 20_000);

  test("tx переехала в блок с тем же номером (≤ курсора) → рескан находит её, инвойс paid", async () => {
    const { readInvoice, readTransfers, tick, signPayment } = await setup();

    await tick();
    const snap = await anvil.snapshot();

    const raw = await signPayment();
    const hash = await anvil.sendRawTransaction({ serializedTransaction: raw });
    const first = await anvil.waitForTransactionReceipt({ hash });
    const firstBlock = await anvil.getBlock({ blockHash: first.blockHash });

    await tick(); /* курсор теперь >= first.blockNumber */
    expect((await readInvoice())?.status).toBe("detected");

    await anvil.revert({ id: snap });

    /* другой timestamp → тот же номер блока, но другой hash */
    await anvil.setNextBlockTimestamp({
      timestamp: firstBlock.timestamp + 100n,
    });
    await anvil.sendRawTransaction({ serializedTransaction: raw });

    const second = await anvil.waitForTransactionReceipt({ hash });

    expect(second.blockNumber).toBe(first.blockNumber);
    expect(second.blockHash).not.toBe(first.blockHash);

    const [cursor] = await createWatcherDeps()
      .db.select()
      .from(chainCursors)
      .where(eq(chainCursors.chainId, CHAIN_ID));
    expect(cursor?.lastProcessedBlock).toBeGreaterThanOrEqual(
      second.blockNumber,
    );

    await anvil.mine({ blocks: CONFIRMATIONS });
    await tick();

    expect(await readTransfers()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          blockHash: first.blockHash,
          status: "orphaned",
        }),
        expect.objectContaining({
          blockHash: second.blockHash,
          status: "confirmed",
        }),
      ]),
    );
    expect((await readInvoice())?.status).toBe("paid");
  }, 20_000);

  test("повторный скан того же канонического блока не создаёт дублей", async () => {
    const { readTransfers, tick, pay } = await setup();

    await tick();
    await pay();
    await tick();
    await tick(); /* рескан окна confirmations*2 */
    await tick();

    expect(await readTransfers()).toHaveLength(1);
  }, 15_000);
});

/* ------------------------------------------------- 4: late payment */

describe("поздние платежи после paid", () => {
  test("повторная оплата в течение суток после paid → overpaid, paidAt не меняется", async () => {
    const { readInvoice, readTransfers, tick, pay } = await setup();

    await tick();
    await pay();
    await anvil.mine({ blocks: CONFIRMATIONS - 1 });
    await tick();

    const paid = await readInvoice();
    expect(paid?.status).toBe("paid");

    await pay();
    await tick();
    /* сканер не должен откатить paid -> detected */
    expect((await readInvoice())?.status).toBe("paid");

    await anvil.mine({ blocks: CONFIRMATIONS - 1 });
    await tick();

    expect(await readTransfers()).toHaveLength(2);
    expect(await readInvoice()).toMatchObject({
      status: "overpaid",
      amountReceived: (AMOUNT * 2n).toString(),
      paidAt: paid?.paidAt,
    });
  }, 20_000);

  test("оплата через >24ч после paid не отслеживается", async () => {
    const { apiDeps, invoice, readInvoice, readTransfers, tick, pay } =
      await setup();

    await tick();
    await pay();
    await anvil.mine({ blocks: CONFIRMATIONS - 1 });
    await tick();
    expect((await readInvoice())?.status).toBe("paid");

    await apiDeps.db
      .update(invoices)
      .set({ paidAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(invoices.id, invoice.id));

    await pay();
    await anvil.mine({ blocks: CONFIRMATIONS });
    await tick();

    expect(await readTransfers()).toHaveLength(1);
    expect((await readInvoice())?.status).toBe("paid");
  }, 20_000);

  test("getWatchedInvoicesOnChain: expired и старые paid не попадают в выборку", async () => {
    const { apiDeps, watcherDeps, invoice } = await setup();

    const watchedIds = async () =>
      (await getWatchedInvoicesOnChain(watcherDeps, CHAIN_ID)).map((i) => i.id);

    expect(await watchedIds()).toContain(invoice.id);

    await apiDeps.db
      .update(invoices)
      .set({ status: "expired" })
      .where(eq(invoices.id, invoice.id));
    expect(await watchedIds()).not.toContain(invoice.id);

    await apiDeps.db
      .update(invoices)
      .set({ status: "paid", paidAt: new Date() })
      .where(eq(invoices.id, invoice.id));
    expect(await watchedIds()).toContain(invoice.id);

    await apiDeps.db
      .update(invoices)
      .set({ paidAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(invoices.id, invoice.id));
    expect(await watchedIds()).not.toContain(invoice.id);
  });
});

/* ------------------------------------------------------ 5: preflight */

describe("preflight", () => {
  test("сеть есть в SUPPORTED_CHAIN_IDS, но нет RPC → ошибка", async () => {
    const deps = createWatcherDeps({
      supportedChainIds: new Set([CHAIN_ID, 1]),
    });
    expect(String(await rejectionOf(preflight(deps)))).toMatch(
      /missing RPC_URL_<id>.*\b1\b/,
    );
  });

  test("RPC есть, а сети нет в SUPPORTED_CHAIN_IDS → ошибка", async () => {
    const deps = createWatcherDeps({ supportedChainIds: new Set() });
    expect(String(await rejectionOf(preflight(deps)))).toMatch(
      /unsupported chains: 31337/,
    );
  });

  test("RPC отвечает другим chainId → ошибка", async () => {
    const deps = createWatcherDeps({
      supportedChainIds: new Set([1]),
      runtimes: new Map([[1, runtime]]),
    });
    expect(String(await rejectionOf(preflight(deps)))).toMatch(
      /chainId mismatch/,
    );
  });

  test("конфиг совпадает → ок", async () => {
    const deps = createWatcherDeps({ supportedChainIds: new Set([CHAIN_ID]) });
    expect(await rejectionOf(preflight(deps))).toBeUndefined();
  });
});

/* ---------------------------------------------------------- 6: expiry */

describe("expireInvoices", () => {
  const pastGrace = () => new Date(Date.now() - EXPIRY_GRACE_MS - 60_000);
  const withinGrace = () => new Date(Date.now() - EXPIRY_GRACE_MS / 2);

  test("pending после expiresAt + grace → expired", async () => {
    const { apiDeps, watcherDeps, invoice, readInvoice } = await setup();

    await apiDeps.db
      .update(invoices)
      .set({ expiresAt: pastGrace() })
      .where(eq(invoices.id, invoice.id));

    expect(await expireInvoices(watcherDeps)).toBe(1);
    expect((await readInvoice())?.status).toBe("expired");
  });

  test("pending внутри grace не трогаем", async () => {
    const { apiDeps, watcherDeps, invoice, readInvoice } = await setup();

    await apiDeps.db
      .update(invoices)
      .set({ expiresAt: withinGrace() })
      .where(eq(invoices.id, invoice.id));

    expect(await expireInvoices(watcherDeps)).toBe(0);
    expect((await readInvoice())?.status).toBe("pending");
  });

  test("detected/underpaid/paid с просроченным expiresAt не истекают", async () => {
    const { apiDeps, watcherDeps, invoice, readInvoice } = await setup();

    for (const status of ["detected", "underpaid", "paid"] as const) {
      await apiDeps.db
        .update(invoices)
        .set({ status, expiresAt: pastGrace() })
        .where(eq(invoices.id, invoice.id));

      expect(await expireInvoices(watcherDeps)).toBe(0);
      expect((await readInvoice())?.status).toBe(status);
    }
  });

  test("платёж прямо перед истечением, увиденный до конца grace → detected, не expired", async () => {
    const { apiDeps, watcherDeps, invoice, readInvoice, tick, pay } =
      await setup();

    await tick();
    await apiDeps.db
      .update(invoices)
      .set({ expiresAt: withinGrace() })
      .where(eq(invoices.id, invoice.id));

    await pay();
    await tick();
    await expireInvoices(watcherDeps);

    expect((await readInvoice())?.status).toBe("detected");
  }, 15_000);
});

/* ---------------------------------------- 7: scan failure ≠ no confirm */

describe("tickChain: изоляция фаз", () => {
  test("getLogs падает → confirm всё равно подтверждает seen, tick реджектится", async () => {
    const { readInvoice, readTransfers, tick, pay } = await setup();

    await tick();
    await pay();
    await tick();
    expect((await readTransfers())[0]?.status).toBe("seen");

    await anvil.mine({ blocks: CONFIRMATIONS - 1 });

    const err = await rejectionOf(
      tick({ ...runtime, client: failingClient("getLogs") }),
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("scan failed");

    expect((await readTransfers())[0]?.status).toBe("confirmed");
    expect((await readInvoice())?.status).toBe("paid");
  }, 15_000);

  test("падают обе фазы → AggregateError с двумя ошибками", async () => {
    const { tick } = await setup();
    await tick();

    /* seen-перевод, готовый к подтверждению, чтобы confirm дошёл до getBlock*/
    const deps = createWatcherDeps();
    const [inv] = await deps.db.select().from(invoices);
    if (!inv) throw new Error("expected invoice");

    await deps.db.insert(transfers).values({
      invoiceId: inv.id,
      chainId: CHAIN_ID,
      txHash: `0x${"ab".repeat(32)}`,
      logIndex: 0,
      blockNumber: 1n,
      blockHash: `0x${"cd".repeat(32)}`,
      fromAddress: payerAccount.address.toLowerCase(),
      amount: AMOUNT.toString(),
      status: "seen",
    });

    const err = await rejectionOf(
      tick({ ...runtime, client: failingClient("getLogs", "getBlock") }),
    );
    expect(err).toBeInstanceOf(AggregateError);
    expect((err as AggregateError).errors).toHaveLength(2);
  });
});

/* ------------------------------------------ 8: start without cursor */

describe("стартовый блок", () => {
  const cfg = (blockTimeMs: number) => ({ ...runtime.config, blockTimeMs });

  test("без курсора: lookback = 2 × (время жизни + grace) / blockTime", async () => {
    const deps = createWatcherDeps();

    /* 2 × (1ч + 30м) = 3ч = 10_800_000 мс / 12с = 900 блоков */
    expect(
      await obtainStartBlock(deps, CHAIN_ID, 1_000_000n, cfg(12_000)),
    ).toBe(1_000_000n - 900n);
  });

  test("без курсора: дробный результат деления не роняет BigInt", async () => {
    const deps = createWatcherDeps();
    const from = await obtainStartBlock(deps, CHAIN_ID, 1_000_000n, cfg(7_000));
    /* ceil(10_800_000 / 7_000) = 1543 */
    expect(from).toBe(1_000_000n - 1543n);
  });

  test("без курсора и короткая цепь → 0", async () => {
    const deps = createWatcherDeps();
    expect(await obtainStartBlock(deps, CHAIN_ID, 10n, cfg(12_000))).toBe(0n);
  });

  test("с курсором: рескан на confirmations × 2 назад", async () => {
    const deps = createWatcherDeps();
    await setCursor({ chainId: CHAIN_ID, lastProcessedBlock: 500n }, deps.db);

    expect(await obtainStartBlock(deps, CHAIN_ID, 1_000n, runtime.config)).toBe(
      500n + 1n - runtime.config.confirmations * 2n,
    );
  });

  test("setCursor не двигает курсор назад", async () => {
    const deps = createWatcherDeps();
    await setCursor({ chainId: CHAIN_ID, lastProcessedBlock: 500n }, deps.db);
    const row = await setCursor(
      { chainId: CHAIN_ID, lastProcessedBlock: 400n },
      deps.db,
    );
    expect(row.lastProcessedBlock).toBe(500n);
  });

  test("платёж до первого запуска watcher'а (курсора нет) находится через backfill", async () => {
    const { readInvoice, tick, pay } = await setup();

    expect(
      await createWatcherDeps().db.select().from(chainCursors),
    ).toHaveLength(0);

    const payment = await pay();
    /* один блок сверху: платёж позади latest (без backfill старт был бы с latest
       и его бы пропустили), но подтверждений ещё меньше чем нужно → detected */
    await anvil.mine({ blocks: 1 });
    expect(await anvil.getBlockNumber()).toBeGreaterThan(payment.blockNumber);

    await tick(); /* первый тик в жизни watcher'а */
    expect((await readInvoice())?.status).toBe("detected");
  }, 15_000);
});
