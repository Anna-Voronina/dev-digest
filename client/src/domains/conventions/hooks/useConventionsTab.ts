import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ConventionStatus } from "@devdigest/shared";
import { CONVENTION_TABS } from "../constants";

function isConventionTab(value: string | null): value is ConventionStatus {
  return CONVENTION_TABS.some((tab) => {
    return tab === value;
  });
}

/** The conventions status tab kept in `?tab=`; unknown values fall back to Pending. */
export function useConventionsTab() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requestedTab = searchParams.get("tab");
  const tab: ConventionStatus = isConventionTab(requestedTab) ? requestedTab : CONVENTION_TABS[0]!;

  const setTab = (nextTab: string) => {
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", nextTab);
    router.replace(`${pathname}?${nextParams.toString()}`);
  };

  return { tab, setTab };
}
