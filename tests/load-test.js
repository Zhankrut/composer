/**
 * k6 Load Test — Composer Lambda
 *
 * Mirrors composer2/k6-test.js so k6 CSV output is comparable across deployments.
 *
 * Usage
 * ─────
 * k6 run -e SCENARIO=smoke -e BASE_URL=https://your-api.example.com -e AUTH_TOKEN="Bearer eyJ..." tests/load-test.js
 * k6 run -e SCENARIO=load   -e BASE_URL=https://your-api.example.com -e AUTH_TOKEN="Bearer eyJ..." tests/load-test.js
 * k6 run -e SCENARIO=stress -e BASE_URL=https://your-api.example.com -e AUTH_TOKEN="Bearer eyJ..." tests/load-test.js
 * k6 run -e SCENARIO=spike  -e BASE_URL=https://your-api.example.com -e AUTH_TOKEN="Bearer eyJ..." tests/load-test.js
 *
 * Generate a fresh token before running:
 * ────────────────────────────────────────
 * TOKEN=$(curl -s -X POST https://your-api.example.com/auth/login \
 *   -H "Content-Type: application/json" \
 *   -d '{"email":"you@example.com","password":"yourpassword"}' \
 *   | python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")
 *
 * k6 run -e SCENARIO=load -e AUTH_TOKEN="Bearer $TOKEN" tests/load-test.js
 *
 * Mode:  k6 run -e OPTIMIZE=cost   (default: speed)
 * Group: k6 run -e ONLY=dag_reads  (dag_reads | dag_writes | dag_admin | legacy | errors)
 */

import http from "k6/http";
import { check, group, sleep } from "k6";
import { Rate, Trend, Counter } from "k6/metrics";
import { randomIntBetween } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";
import { vu } from "k6/execution";

// ─── Configuration ────────────────────────────────────────────────────────────

const BASE_URL = (__ENV.BASE_URL || "https://kq83oqky09.execute-api.ap-south-1.amazonaws.com/").replace(/\/$/, "");
const ENDPOINT = `${BASE_URL}/composer`;
const OPTIMIZE = __ENV.OPTIMIZE || "speed";
const ONLY = __ENV.ONLY || "all";

// AUTH_TOKEN must be passed via CLI — no hardcoded fallback so expired tokens
// are caught immediately rather than silently causing 401s mid-test.
// Generate a fresh token before running (see usage above).
const AUTH = __ENV.AUTH_TOKEN;

// ─── Custom metrics (aligned with k6-test.js) ───────────────────────────────

const errorRate = new Rate("composer_error_rate");
const dagReadsDuration = new Trend("dag_reads_duration", true);
const dagWritesDuration = new Trend("dag_writes_duration", true);
const dagAdminDuration = new Trend("dag_admin_duration", true);
const legacyDuration = new Trend("legacy_duration", true);
const totalCostCounter = new Counter("total_invocation_cost_units");

// ─── Scenario matrix ─────────────────────────────────────────────────────────

const SCENARIOS = {
  smoke: {
    executor: "constant-vus",
    vus: 1,
    duration: "30s",
  },
  load: {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "1m", target: 20 },
      { duration: "5m", target: 50 },
      { duration: "1m", target: 0 },
    ],
  },
  stress: {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "2m", target: 50 },
      { duration: "3m", target: 100 },
      { duration: "3m", target: 200 },
      { duration: "2m", target: 0 },
    ],
  },
  spike: {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "10s", target: 300 },
      { duration: "1m", target: 300 },
      { duration: "10s", target: 0 },
    ],
  },
};

const scenario = SCENARIOS[__ENV.SCENARIO] || SCENARIOS.smoke;

export const options = {
  scenarios: { composer: { ...scenario, exec: "composerTest" } },
  setupTimeout: "120s",

  thresholds: {
    http_req_duration: ["p(95)<3000"],
    composer_error_rate: ["rate<0.05"],
    dag_reads_duration: ["p(95)<3500"],
    dag_writes_duration: ["p(95)<2500"],
    dag_admin_duration: ["p(95)<3000"],
    legacy_duration: ["p(95)<3000"],
  },
};

// ─── Shared helpers ───────────────────────────────────────────────────────────

function headers(auth = true) {
  return {
    "Content-Type": "application/json",
    "x-optimize": OPTIMIZE,
    ...(auth && AUTH ? { Authorization: AUTH.startsWith("Bearer ") ? AUTH : `Bearer ${AUTH}` } : {}),
  };
}

function post(body, auth = true) {
  return http.post(ENDPOINT, JSON.stringify(body), { headers: headers(auth) });
}

function checkDag(res, flowId) {
  const ok = check(res, {
    [`${flowId}: status 200`]: (r) => r.status === 200,
    [`${flowId}: success=true`]: (r) => { try { return JSON.parse(r.body).success === true; } catch { return false; } },
    [`${flowId}: type=dag_flow`]: (r) => { try { return JSON.parse(r.body).type === "dag_flow"; } catch { return false; } },
    [`${flowId}: has results`]: (r) => { try { return typeof JSON.parse(r.body).results === "object"; } catch { return false; } },
    [`${flowId}: has totalDuration`]: (r) => { try { return typeof JSON.parse(r.body).totalDuration === "number"; } catch { return false; } },
    [`${flowId}: has totalCost`]: (r) => { try { return typeof JSON.parse(r.body).totalCost === "number"; } catch { return false; } },
  });
  errorRate.add(!ok);
  return ok;
}

function checkError(res, expectedStatus, tag) {
  const ok = check(res, {
    [`${tag}: status ${expectedStatus}`]: (r) => r.status === expectedStatus,
    [`${tag}: success=false`]: (r) => { try { return JSON.parse(r.body).success === false; } catch { return false; } },
  });
  errorRate.add(!ok);
}

function parseCost(res) {
  try { return JSON.parse(res.body).totalCost || 0; } catch { return 0; }
}

function randomItem(arr) {
  return arr[randomIntBetween(0, arr.length - 1)];
}

// ─── Static data pools ───────────────────────────────────────────────────────

const PRODUCT_IDS = [1, 2, 3, 4, 5, 10, 15, 20];
const CATEGORY_IDS = [1, 2, 3, 4, 5];

// ORDER_IDS and CART_ITEM_IDS are intentionally not defined as shared constants
// anymore — each VU derives its own ID to avoid ownership conflicts (403s).
// See vuOrderId / vuCartItemId below.

// ─── Main test function ───────────────────────────────────────────────────────

export function composerTest() {

  // VU-scoped IDs — each virtual user operates on its own slice of data so
  // one VU never touches another VU's cart or orders (fixes 403 ownership errors).
  //
  // With 5 orders and 3 cart-item slots, VUs rotate through them deterministically:
  //   VU 1 → order 1, cart-item 1
  //   VU 2 → order 2, cart-item 2
  //   VU 3 → order 3, cart-item 3
  //   VU 4 → order 4, cart-item 1  ← wraps; still reduces contention vs random
  //   VU 5 → order 5, cart-item 2
  //   VU 6 → order 1, ...          ← cycles
  const vuId = vu.idInTest;                          // 1-based, stable per VU
  const vuOrderId = ((vuId - 1) % 5) + 1;                // 1 – 5
  const vuCartItemId = ((vuId - 1) % 3) + 1;                // 1 – 3

  // ── DAG Reads ───────────────────────────────────────────────────────────────

  if (ONLY === "all" || ONLY === "dag_reads") {
    group("dag_reads", () => {

      group("productPage", () => {
        const productId = randomItem(PRODUCT_IDS);
        const categoryId = randomItem(CATEGORY_IDS);
        const res = post({
          flowId: "productPage",
          payload: {
            "products:get-by-id": { product_id: productId },
            "reviews:get-by-product": { product_id: productId },
            "inventory:get": { product_id: productId },
            "categories:get-by-id": { category_id: categoryId },
          },
        }, false);  // public — no auth needed
        checkDag(res, "productPage");
        dagReadsDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.1);

      group("dashboardLoad", () => {
        const res = post({ flowId: "dashboardLoad", payload: {} });
        checkDag(res, "dashboardLoad");
        dagReadsDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.1);

      group("browsePage", () => {
        const res = post({
          flowId: "browsePage",
          payload: {
            "products:search": { query: "shirt", page: 1, limit: 20 },
          },
        }, false);  // public — no auth needed
        checkDag(res, "browsePage");
        dagReadsDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.1);

      group("orderDetail", () => {
        const res = post({
          flowId: "orderDetail",
          payload: {
            "orders:get-by-id": { order_id: vuOrderId },   // VU-scoped
            "payments:get-by-order": { order_id: vuOrderId },   // VU-scoped
          },
        });
        checkDag(res, "orderDetail");
        dagReadsDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });
    });
  }

  sleep(randomIntBetween(1, 2));

  // ── DAG Writes ──────────────────────────────────────────────────────────────

  if (ONLY === "all" || ONLY === "dag_writes") {
    group("dag_writes", () => {

      group("addToCart", () => {
        const res = post({
          flowId: "addToCart",
          payload: {
            "cart:add": {
              product_id: randomItem(PRODUCT_IDS),
              quantity: randomIntBetween(1, 3),
            },
          },
        });
        checkDag(res, "addToCart");
        dagWritesDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.2);

      group("updateCart", () => {
        const res = post({
          flowId: "updateCart",
          payload: {
            "cart:update-item": {
              cart_item_id: vuCartItemId,              // VU-scoped
              quantity: randomIntBetween(1, 5),
            },
          },
        });
        checkDag(res, "updateCart");
        dagWritesDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.2);

      group("removeFromCart", () => {
        const res = post({
          flowId: "removeFromCart",
          payload: {
            "cart:remove-item": { cart_item_id: vuCartItemId },  // VU-scoped
          },
        });
        checkDag(res, "removeFromCart");
        dagWritesDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.2);

      group("cancelOrder", () => {
        const res = post({
          flowId: "cancelOrder",
          payload: {
            "orders:cancel": { order_id: vuOrderId },  // VU-scoped
            "inventory:get": { product_id: randomItem(PRODUCT_IDS) },
          },
        });
        checkDag(res, "cancelOrder");
        dagWritesDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.2);

      group("createProduct", () => {
        const res = post({
          flowId: "createProduct",
          payload: {
            "products:create": {
              name: `Test Product ${Date.now()}_vu${vuId}`,  // unique name per VU
              description: "Load-test product",
              price: randomIntBetween(100, 5000),
              categoryId: randomItem(CATEGORY_IDS),
              stock_quantity: randomIntBetween(10, 200),
            },
            "inventory:update": {
              stock_quantity: randomIntBetween(10, 200),
            },
          },
        });
        checkDag(res, "createProduct");
        dagWritesDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });

      sleep(0.2);

      group("codPayment", () => {
        const res = post({
          flowId: "codPayment",
          payload: {
            "payments:initiate": {
              order_id: vuOrderId,    // VU-scoped
              method: "COD",
            },
          },
        });
        checkDag(res, "codPayment");
        dagWritesDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });
    });
  }

  sleep(randomIntBetween(1, 2));

  // ── DAG Admin ───────────────────────────────────────────────────────────────

  if (ONLY === "all" || ONLY === "dag_admin") {
    group("dag_admin", () => {
      group("adminDashboard", () => {
        const res = post({ flowId: "adminDashboard", payload: {} });
        checkDag(res, "adminDashboard");
        dagAdminDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });
    });
  }

  sleep(randomIntBetween(1, 2));

  // ── Legacy ──────────────────────────────────────────────────────────────────

  if (ONLY === "all" || ONLY === "legacy") {
    group("legacy", () => {
      group("legacy_two_reads", () => {
        const res = post({
          payload: {
            "/user/profile": { method: "GET", body: {} },
            "/cart": { method: "GET", body: {} },
          },
        });
        const ok = check(res, {
          "legacy: status 200": (r) => r.status === 200,
          "legacy: success=true": (r) => { try { return JSON.parse(r.body).success === true; } catch { return false; } },
          "legacy: type=sequential": (r) => { try { return JSON.parse(r.body).type === "sequential_legacy"; } catch { return false; } },
          "legacy: has results array": (r) => { try { return Array.isArray(JSON.parse(r.body).results); } catch { return false; } },
          "legacy: has totalDuration": (r) => { try { return typeof JSON.parse(r.body).totalDuration === "number"; } catch { return false; } },
        });
        errorRate.add(!ok);
        legacyDuration.add(res.timings.duration);
        totalCostCounter.add(parseCost(res));
      });
    });
  }

  sleep(randomIntBetween(1, 2));

  // ── Error scenarios (1-in-4 chance per iteration) ───────────────────────────

  if ((ONLY === "all" || ONLY === "errors") && randomIntBetween(1, 4) === 1) {
    group("errors", () => {

      group("unknown_flowId", () => {
        const res = post({ flowId: "nonExistentFlow_xyz", payload: {} });
        checkError(res, 404, "unknown_flowId");
      });

      sleep(0.1);

      group("missing_body", () => {
        const res = post({});
        checkError(res, 400, "missing_body");
      });

      sleep(0.1);

      group("malformed_json", () => {
        const res = http.post(ENDPOINT, "this is not json", {
          headers: {
            "Content-Type": "application/json",
            ...(AUTH ? { Authorization: AUTH.startsWith("Bearer ") ? AUTH : `Bearer ${AUTH}` } : {}),
          },
        });
        check(res, { "malformed_json: non-200": (r) => r.status !== 200 });
      });

      sleep(0.1);

      group("no_auth_on_dashboard", () => {
        const res = post({ flowId: "dashboardLoad", payload: {} }, false);
        const ok = check(res, {
          "no_auth: status 200 from composer": (r) => r.status === 200,
          "no_auth: dag_flow type": (r) => { try { return JSON.parse(r.body).type === "dag_flow"; } catch { return false; } },
          "no_auth: at least one step 401": (r) => {
            try {
              const body = JSON.parse(r.body);
              return Object.values(body.results).some((s) => s.status === 401);
            } catch { return false; }
          },
        });
        errorRate.add(!ok);
      });

      sleep(0.1);

      group("invalid_optimize_header", () => {
        const res = http.post(ENDPOINT, JSON.stringify({ flowId: "browsePage", payload: {} }), {
          headers: {
            "Content-Type": "application/json",
            "x-optimize": "invalid_value",
          },
        });
        check(res, { "bad_optimize: does not crash (200)": (r) => r.status === 200 });
      });
    });
  }

  sleep(randomIntBetween(1, 3));
}

// ─── Setup — health check + token validation ──────────────────────────────────

export function setup() {
  // Fail fast if no token provided
  if (!AUTH) {
    throw new Error(
      "AUTH_TOKEN is required.\n" +
      "Generate a fresh token and pass it via:\n" +
      "  k6 run -e AUTH_TOKEN=\"Bearer eyJ...\" tests/load-test.js\n"
    );
  }

  // Warn if token is close to expiry or already expired
  try {
    const payload = JSON.parse(atob(AUTH.replace("Bearer ", "").split(".")[1]));
    const expiresAt = new Date(payload.exp * 1000);
    const nowMs = Date.now();
    const minsLeft = Math.floor((payload.exp * 1000 - nowMs) / 60000);

    if (payload.exp * 1000 < nowMs) {
      throw new Error(
        `AUTH_TOKEN expired at ${expiresAt.toISOString()}. Generate a new one before running.`
      );
    }

    if (minsLeft < 30) {
      console.warn(`⚠ Token expires in ${minsLeft} min (${expiresAt.toISOString()}). Consider refreshing before a long run.`);
    } else {
      console.log(`✓ Token valid for ${minsLeft} min (expires ${expiresAt.toISOString()})`);
    }

    console.log(`  Role: ${payload.role || "unknown"}`);
  } catch (e) {
    if (e.message.includes("expired") || e.message.includes("Generate")) throw e;
    console.warn("Could not decode token expiry — make sure it is a valid JWT.");
  }

  // Health check
  const healthUrl = `${BASE_URL}/health`;
  const attempts = Number(__ENV.HEALTH_RETRIES || 3);
  const pauseSec = Number(__ENV.HEALTH_RETRY_PAUSE || 5);
  let res;

  for (let i = 1; i <= attempts; i++) {
    res = http.get(healthUrl, { timeout: "60s", tags: { name: "health_check" } });
    if (res.status === 200) break;
    if (i < attempts) sleep(pauseSec);
  }

  if (res.status !== 200) {
    const hint =
      res.status === 0
        ? `No TCP/HTTP response (firewall, VPN, DNS, or regional network). Try: curl ${healthUrl}`
        : `HTTP ${res.status}: ${res.body}`;
    throw new Error(`Health check failed after ${attempts} attempt(s). ${hint}`);
  }

  console.log(`✓ Health check passed. Target: ${BASE_URL}`);
  console.log(`  Scenario : ${__ENV.SCENARIO || "smoke"}`);
  console.log(`  Optimize : ${OPTIMIZE}`);
  console.log(`  Only     : ${ONLY}`);
}

export function teardown() {
  console.log("Load test complete.");
}

// Default export for `k6 run tests/load-test.js` without explicit exec name
export default composerTest;