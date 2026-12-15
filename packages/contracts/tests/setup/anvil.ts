import { createTestClient, http, publicActions, walletActions } from "viem";
import { foundry } from "viem/chains";

export const anvil = createTestClient({
  chain: foundry,
  mode: "anvil",
  transport: http("http://127.0.0.1:8545"),
  cacheTime: 0,
  pollingInterval: 100,
})
  .extend(publicActions)
  .extend(walletActions);
