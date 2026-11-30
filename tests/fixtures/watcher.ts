import {
  createPublicClient,
  createTestClient,
  http,
  publicActions,
  walletActions,
} from "viem";
import { foundry } from "viem/chains";

const rpc = {
  chain: foundry,
  transport: http("http://127.0.0.1:8545"),
  cacheTime: 0,
};

export const anvil = createTestClient({ ...rpc, mode: "anvil" })
  .extend(publicActions)
  .extend(walletActions);

export const runtime = {
  config: {
    chain: foundry,
    confirmations: 3n,
    maxBlockRange: 100_000n,
    pollIntervalMs: 500,
    blockTimeMs: 1_000,
  },
  client: createPublicClient(rpc),
};
