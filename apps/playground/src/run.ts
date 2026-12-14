import assert from "node:assert/strict";
import {
  createTestClient,
  createWalletClient,
  formatEther,
  getAddress,
  http,
  parseAbi,
  parseEther,
  publicActions,
  toHex,
  type Address,
  type Hash,
} from "viem";
import {
  english,
  generateMnemonic,
  generatePrivateKey,
  mnemonicToAccount,
  privateKeyToAccount,
} from "viem/accounts";
import { foundry, sepolia } from "viem/chains";
import { deriveAddress, xpubFromMnemonic } from "../../api/src/lib/hd";
import { compile } from "./compile";
import { sepoliaRelayer } from "./relayer";

const abi = parseAbi([
  "constructor(address eoaTreasury, address cloneTreasury)",
  "function token() view returns (address)",
  "function delegate() view returns (address)",
  "function implementation() view returns (address)",
  "function predict(bytes32 salt) view returns (address)",
  "function sweepEOAs(address[] invoices)",
  "function deployAndSweep(bytes32[] salts)",
]);

const tokenAbi = parseAbi([
  "function pay(address[] invoices, uint256 amount)",
  "function balanceOf(address account) view returns (uint256)",
]);

const mode = process.argv[2];
assert(
  mode === "local" || mode === "sepolia" || mode === "check",
  "Выбери local, check или sepolia",
);

const local = mode === "local";
const chain = local ? foundry : sepolia;

const transport = http(local ? undefined : process.env.PLAYGROUND_RPC_URL, {
  batch: { batchSize: 6 },
});

const account = local
  ? privateKeyToAccount(generatePrivateKey())
  : sepoliaRelayer();

const client = createWalletClient({
  account,
  chain,
  transport,
  pollingInterval: local ? 100 : 4000,
  cacheTime: 0,
}).extend(publicActions);

assert.equal(await client.getChainId(), chain.id, "Неожиданный chainId RPC");

if (local) {
  const anvil = createTestClient({ chain: foundry, mode: "anvil", transport });

  await anvil.setBalance({ address: account.address, value: parseEther("1") });
}

const balance = await client.getBalance({ address: account.address });
console.log(
  chain.name,
  "relayer",
  account.address,
  formatEther(balance),
  "ETH",
);

if (!local) {
  /* Approximate full run based on the Anvil receipts, including setup and payments. */
  const gasPrice = await client.getGasPrice();

  console.log(
    "Ориентир для 2,1 млн газа по текущей цене:",
    formatEther(2_100_000n * gasPrice),
    "Sepolia ETH",
  );

  if (mode === "check") {
    process.exit(0);
  }

  assert(balance > 0n, "Пополни relayer тестовым Sepolia ETH");
}

const results: { step: string; gas: string; ETH: string }[] = [];

async function confirm(step: string, hash: Hash) {
  console.log(
    step,
    local ? hash : `${sepolia.blockExplorers.default.url}/tx/${hash}`,
  );

  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 240_000,
  });
  assert.equal(receipt.status, "success", `Транзакция не прошла: ${hash}`);

  results.push({
    step,
    gas: receipt.gasUsed.toString(),
    ETH: formatEther(receipt.gasUsed * receipt.effectiveGasPrice),
  });

  return receipt;
}

/* Test merchant and invoice keys live only in this process. */
const mnemonic = generateMnemonic(english);

const xpub = xpubFromMnemonic(mnemonic);
const indices = [0, 1, 2];

const eoas = indices.map((index) => getAddress(deriveAddress(xpub, index)));
const signers = indices.map((addressIndex) =>
  mnemonicToAccount(mnemonic, { addressIndex }),
);

assert.deepEqual(
  eoas,
  signers.map((signer) => signer.address),
);

const eoaTreasury = mnemonicToAccount(mnemonic, { accountIndex: 1 }).address;
const cloneTreasury = mnemonicToAccount(mnemonic, { accountIndex: 2 }).address;

const deployed = await confirm(
  "Setup",
  await client.deployContract({
    abi,
    bytecode: compile(),
    args: [eoaTreasury, cloneTreasury],
  }),
);
assert(deployed.contractAddress);

const factory = { abi, address: deployed.contractAddress };

function readAddress(functionName: "token" | "delegate" | "implementation") {
  return client.readContract({
    ...factory,
    functionName,
    blockNumber: deployed.blockNumber,
  });
}

const [token, delegate, implementation] = await Promise.all([
  readAddress("token"),
  readAddress("delegate"),
  readAddress("implementation"),
]);

const asset = { address: token, abi: tokenAbi };
const salts = indices.map((i) => toHex(i, { size: 32 }));

const clones = await Promise.all(
  salts.map((salt) =>
    client.readContract({
      ...factory,
      functionName: "predict",
      args: [salt],
      blockNumber: deployed.blockNumber,
    }),
  ),
);
const invoices = [...eoas, ...clones];

console.log({
  factory: factory.address,
  token,
  delegate,
  implementation,
  eoaTreasury,
  cloneTreasury,
});
console.table(
  indices.map((i) => ({ invoice: i, "EIP-7702": eoas[i], CREATE2: clones[i] })),
);

async function checkBalances(
  addresses: Address[],
  expected: bigint,
  blockNumber: bigint,
) {
  await Promise.all(
    addresses.map(async (address) => {
      const value = await client.readContract({
        ...asset,
        functionName: "balanceOf",
        args: [address],
        blockNumber,
      });
      assert.equal(value, expected, `Неверный баланс DEMO у ${address}`);
    }),
  );
}

async function checkCode(blockNumber: bigint, active: boolean) {
  await Promise.all(
    invoices.map(async (address) => {
      const code = await client.getCode({ address, blockNumber });

      const expected = eoas.includes(address)
        ? `0xef0100${delegate.slice(2)}`
        : `0x363d3d373d3d3d363d73${implementation.slice(2)}5af43d82803e903d91602b57fd5bf3`;

      assert.equal(
        code,
        active ? expected.toLowerCase() : undefined,
        `Неожиданный код ${address}`,
      );
      assert.equal(
        await client.getBalance({ address, blockNumber }),
        0n,
        `На инвойсе есть ETH: ${address}`,
      );
    }),
  );
}

let total = 0n;

for (const round of [1, 2]) {
  const first = round === 1;
  const amount = (first ? 10n : 1n) * 10n ** 6n;

  const paid = await confirm(
    `Payment #${round}`,
    await client.writeContract({
      ...asset,
      functionName: "pay",
      args: [invoices, amount],
    }),
  );

  await checkBalances(invoices, amount, paid.blockNumber);
  await checkCode(paid.blockNumber, !first);

  console.log(
    `На каждом адресе ${first ? 10 : 1} DEMO, 0 ETH. ${first ? "Кода пока нет." : "Код сохранился."}`,
  );

  const authorizationList = first
    ? await Promise.all(
        signers.map((signer) =>
          client.signAuthorization({
            account: signer,
            contractAddress: delegate,
            chainId: chain.id,
          }),
        ),
      )
    : undefined;

  const swept = await confirm(
    `EIP-7702 #${round}`,
    await client.writeContract({
      ...factory,
      functionName: "sweepEOAs",
      args: [eoas],
      authorizationList,
    }),
  );
  assert.equal(swept.type, first ? "eip7702" : "eip1559");

  const collected = await confirm(
    `CREATE2 #${round}`,
    await client.writeContract({
      ...factory,
      functionName: "deployAndSweep",
      args: [salts],
    }),
  );

  total += amount * BigInt(indices.length);
  await checkBalances(invoices, 0n, collected.blockNumber);
  await checkBalances(
    [eoaTreasury, cloneTreasury],
    total,
    collected.blockNumber,
  );
  await checkCode(collected.blockNumber, true);
  console.log(
    `Оба получателя накопили по ${total / 10n ** 6n} DEMO, инвойсы пусты.`,
  );
}

console.table(results);
