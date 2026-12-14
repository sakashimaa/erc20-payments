type Network = { name: string; icon: "ethereum" | "base"; testnet?: boolean };

const networks: Readonly<Partial<Record<number, Network>>> = {
  1: { name: "Ethereum", icon: "ethereum" },
  8453: { name: "Base", icon: "base" },
  11155111: { name: "Ethereum Sepolia", icon: "ethereum", testnet: true },
  84532: { name: "Base Sepolia", icon: "base", testnet: true },
};

export function NetworkLabel({ chainId }: { chainId: number }) {
  const network = networks[chainId];

  return (
    <span className="flex min-w-0 items-center gap-4">
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0">
        {network?.icon === "ethereum" ? (
          <>
            <path fill="#7885c5" d="M16 1 6.5 16.5 16 22l9.5-5.5z" />
            <path fill="#48578d" d="M16 1v21l9.5-5.5z" />
            <path fill="#7885c5" d="m6.5 18.5 9.5 13 9.5-13L16 24z" />
          </>
        ) : network?.icon === "base" ? (
          <rect x="2" y="2" width="28" height="28" fill="#0052ff" />
        ) : (
          <g fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m16 3 11 6.5v13L16 29 5 22.5v-13zM5 9.5 16 16l11-6.5M16 16v13" />
          </g>
        )}
      </svg>
      <span>
        <span className="block font-semibold">
          {network?.name ?? `Сеть #${chainId}`}
        </span>
        {network?.testnet && (
          <span className="block text-sm text-slate-600">Тестовая сеть</span>
        )}
      </span>
    </span>
  );
}
