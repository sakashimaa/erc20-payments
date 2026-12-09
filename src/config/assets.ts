import type { Address } from "viem";
import { baseSepolia, sepolia } from "viem/chains";

export type AssetConfig = {
  decimals: number;
  contracts: ReadonlyMap<number, Address>;
};

export type AssetRegistry = ReadonlyMap<string, AssetConfig>;

export const ASSETS: AssetRegistry = new Map([
  [
    "USDC",
    {
      decimals: 6,
      contracts: new Map<number, Address>([
        [sepolia.id, "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238"],
        [baseSepolia.id, "0x036cbd53842c5426634e7929541ec2318f3dcf7e"],
      ]),
    },
  ],
]);
