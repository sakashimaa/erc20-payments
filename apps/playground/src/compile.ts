import { readFileSync } from "node:fs";
import solc from "solc";
import type { Hex } from "viem";

type Output = {
  errors?: { severity: string; formattedMessage: string }[];
  contracts: {
    "Playground.sol": { Playground: { evm: { bytecode: { object: string } } } };
  };
};

export function compile(): Hex {
  const input = {
    language: "Solidity",
    sources: {
      "Playground.sol": {
        content: readFileSync(
          new URL("../contracts/Playground.sol", import.meta.url),
          "utf8",
        ),
      },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "prague",
      outputSelection: { "*": { Playground: ["evm.bytecode.object"] } },
    },
  };

  const compileSolidity = solc.compile as (
    source: string,
    callbacks: {
      import: (path: string) => { contents: string };
    },
  ) => string;
  const output = JSON.parse(
    compileSolidity(JSON.stringify(input), {
      import: (path) => ({
        contents: readFileSync(new URL(import.meta.resolve(path)), "utf8"),
      }),
    }),
  ) as Output;
  const error = output.errors?.find((item) => item.severity === "error");

  if (error) {
    throw new Error(error.formattedMessage);
  }

  return `0x${output.contracts["Playground.sol"].Playground.evm.bytecode.object}`;
}
