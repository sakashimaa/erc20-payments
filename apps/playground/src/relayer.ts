import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const path = new URL("../.sepolia-key", import.meta.url);

export function sepoliaRelayer() {
  if (!existsSync(path)) {
    throw new Error("Сначала выполни bun run init в apps/playground.");
  }

  const key = readFileSync(path, "utf8").trim();

  if (!isHex(key) || key.length !== 66) {
    throw new Error("Повреждён файл .sepolia-key");
  }

  return privateKeyToAccount(key);
}

if (import.meta.main) {
  if (!existsSync(path)) {
    writeFileSync(path, generatePrivateKey(), { flag: "wx", mode: 0o600 });
  }

  console.log("Пополняй только тестовым ETH в Ethereum Sepolia.");
  console.log("Relayer:", sepoliaRelayer().address);
}
