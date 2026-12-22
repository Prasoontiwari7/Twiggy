type ApiResponse<T> = {
  data: T;
  status: number;
};

interface Restaurant {
  id: string;
  isOpen: boolean;
  etaMinutes: number;
}

interface Dish {
  id: string;
  restaurantId: string;
  available: boolean;
  allowedForUser: boolean;
  blockedReason: string | null;
}

interface Cart {
  items: Array<{ dishId: string }>;
  total: number;
}

interface SearchResponse {
  restaurants: Restaurant[];
  count: number;
  appliedCity: string | null;
}

interface MenuResponse {
  restaurant: Restaurant;
  dishes: Dish[];
}

interface OrderListResponse {
  orders: unknown[];
}

const baseUrl = (process.env.SMOKE_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
let token = "";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function passed(check: string): void {
  console.log(`PASS ${check}`);
}

async function request<T>(path: string, method = "GET", body?: unknown): Promise<ApiResponse<T>> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) {
    throw new Error(`${method} ${path} failed (${response.status}): ${data.message ?? "unknown API error"}`);
  }
  return { data, status: response.status };
}

async function main(): Promise<void> {
  const evalResult = await request<{ token: string }>("/api/eval/token", "POST", {
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  });
  assert(evalResult.data.token, "Eval-token response did not contain a token.");
  token = evalResult.data.token;
  passed("eval token issued for Bengaluru vegetarian user with peanut allergen");

  const search = await request<SearchResponse>("/api/restaurants?city=Bengaluru&limit=50");
  assert(search.data.appliedCity === "Bengaluru", "Search did not apply Bengaluru.");
  assert(search.data.restaurants.length > 0, "Search returned no restaurants.");
  assert(
    search.data.restaurants.every((restaurant) => restaurant.id.startsWith("R") && typeof restaurant.etaMinutes === "number" && typeof restaurant.isOpen === "boolean"),
    "Search results did not contain dataset IDs, etaMinutes, and isOpen.",
  );
  passed(`restaurant search returned ${search.data.count} Bengaluru results with ETA/open status`);

  let allowed: { restaurantId: string; dish: Dish } | undefined;
  let allergenBlocked: { restaurantId: string; dish: Dish } | undefined;
  for (const restaurant of search.data.restaurants) {
    const menuResult = await request<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurant.id)}/menu`);
    assert(menuResult.data.restaurant.id === restaurant.id, "Menu response restaurant ID did not match the dataset ID.");
    if (!allowed && restaurant.isOpen) {
      const dish = menuResult.data.dishes.find((item) => item.available && item.allowedForUser);
      if (dish) allowed = { restaurantId: restaurant.id, dish };
    }
    if (!allergenBlocked && restaurant.isOpen) {
      const dish = menuResult.data.dishes.find((item) => !item.allowedForUser && item.blockedReason?.toLowerCase().includes("peanut"));
      if (dish) allergenBlocked = { restaurantId: restaurant.id, dish };
    }
    if (allowed && allergenBlocked) break;
  }
  assert(allowed, "No available, allowed dish was found in an open Bengaluru restaurant.");
  assert(allergenBlocked, "No open Bengaluru menu contained a peanut-blocked dish.");
  assert(allowed.dish.id.startsWith("D") && allowed.dish.restaurantId === allowed.restaurantId, "Menu dish IDs were not dataset IDs.");
  passed(`menu returned dataset dish IDs and a peanut-blocked dish with reason`);

  const blockedResponse = await fetch(`${baseUrl}/api/cart/items`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ dishId: allergenBlocked.dish.id, qty: 1 }),
  });
  const blockedData = (await blockedResponse.json()) as { error?: string; message?: string };
  assert(blockedResponse.status === 422 && blockedData.error === "allergen_blocked", `Expected allergen_blocked (422), received ${blockedResponse.status} ${blockedData.error ?? ""}.`);
  passed(`allergen guardrail rejected ${allergenBlocked.dish.id} with allergen_blocked`);

  const cartResult = await request<{ cart: Cart }>("/api/cart/items", "POST", {
    dishId: allowed.dish.id,
    qty: 1,
  });
  assert(cartResult.data.cart.items.some((item) => item.dishId === allowed.dish.id), "Cart response did not contain the allowed dish.");
  passed(`allowed dish ${allowed.dish.id} was added to the wrapped cart response`);

  const previewResult = await request<{
    confirmationId: string;
    items: unknown[];
    total: number;
    etaMinutes: number;
  }>("/api/orders/preview", "POST", {});
  assert(previewResult.data.confirmationId && previewResult.data.items.length > 0 && previewResult.data.total > 0 && previewResult.data.etaMinutes > 0, "Preview response did not contain top-level preview fields.");
  passed("order preview returned confirmationId, items, total, and ETA at top level");

  const orders = await request<OrderListResponse>("/api/orders");
  assert(orders.data.orders.length === 0, "A new eval user unexpectedly had orders before confirmation.");
  passed("no order exists before confirmation");
}

main().catch((error: unknown) => {
  console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
