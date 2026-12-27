import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DIFF_ORDERS, type DiffOrderType } from "../constants";

function isDiffOrder(value: string | null): value is DiffOrderType {
  return DIFF_ORDERS.some((order) => {
    return order === value;
  });
}

/** The file order kept in `?order=`; unknown values fall back to Smart order. */
export function useDiffOrder(): { order: DiffOrderType; setOrder: (nextOrder: DiffOrderType) => void } {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requestedOrder = searchParams.get("order");
  const order: DiffOrderType = isDiffOrder(requestedOrder) ? requestedOrder : DIFF_ORDERS[0];

  const setOrder = (nextOrder: DiffOrderType) => {
    const nextParams = new URLSearchParams(searchParams.toString());

    // The default order leaves no parameter behind.
    if (nextOrder === DIFF_ORDERS[0]) {
      nextParams.delete("order");
    } else {
      nextParams.set("order", nextOrder);
    }

    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  };

  return { order, setOrder };
}
