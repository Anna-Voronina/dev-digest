/* A `next/navigation` double whose address can change: `replace` and `push` update it,
   and components that read it render again. Use it with
   `vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule)`. */
import { useSyncExternalStore } from "react";
import { vi } from "vitest";

const listeners = new Set<() => void>();
let currentAddress = "/";

export function setAddress(address: string): void {
  currentAddress = address;
  listeners.forEach((listener) => listener());
}

export function getAddress(): string {
  return currentAddress;
}

export const router = {
  replace: vi.fn((address: string) => setAddress(address)),
  push: vi.fn((address: string) => setAddress(address)),
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function useAddress(): string {
  return useSyncExternalStore(subscribe, getAddress, getAddress);
}

export const navigationModule = {
  useRouter: () => router,
  usePathname: () => useAddress().split("?")[0]!,
  useSearchParams: () => new URLSearchParams(useAddress().split("?")[1] ?? ""),
};
