/**
 * Corrected API DAG
 *
 * Core rule: A flow only exists here if ALL its steps happen in ONE
 * single HTTP request with no human interaction between them.
 *
 * Steps that require human input between them (OTP entry, form fill,
 * payment redirect etc.) are SEPARATE requests and must NOT be chained.
 *
 * Classification of every route:
 *
 * WRITE operations (POST/PUT/DELETE) — serial only, never parallel.
 * Two writes that touch related data can corrupt state if run together.
 *
 * READ operations (GET) — parallel safe as long as they don't depend
 * on each other's output and don't require a preceding write in the
 * same request.
 *
 * WRITE → READ in same request — valid only when the read is fetching
 * the result of that write (e.g. add to cart → get updated cart).
 */

export interface DAGNode {
  key: string;
  dependsOn: string[];
  dataFrom?: Record<string, string>;   // { bodyField: "stepAlias.data.field" }
  description: string;
  alternatives?: string[];             // Alternative registry keys (e.g. for cost vs speed)
}

export type DAGFlow = Record<string, DAGNode>;

// ══════════════════════════════════════════════════════════
// READ-ONLY PARALLEL FLOWS
// These are the primary use case for the orchestrator.
// All GETs, all independent, all fire simultaneously.
// ══════════════════════════════════════════════════════════

/**
 * Product detail page — 4 independent GETs, all parallel.
 * No writes. No dependencies between them.
 * Single request, zero human interaction needed.
 */
export const productPageFlow: DAGFlow = {
  getProduct: {
    key: "products:get-by-id",
    dependsOn: [],
    description: "Product details",
  },
  getReviews: {
    key: "reviews:get-by-product",
    dependsOn: [],
    description: "Product reviews + avg rating",
  },
  getInventory: {
    key: "inventory:get",
    dependsOn: [],
    description: "Current stock level",
  },
  getCategory: {
    key: "categories:get-by-id",
    dependsOn: [],
    description: "Category info for breadcrumb",
  },
};

/**
 * App bootstrap / dashboard load after login.
 * Token already exists (user is already logged in).
 * All GETs, all parallel.
 */
export const dashboardLoadFlow: DAGFlow = {
  profile: {
    key: "user:get-profile",
    dependsOn: [],
    description: "User profile",
  },
  cart: {
    key: "cart:get",
    dependsOn: [],
    description: "Cart items",
  },
  orders: {
    key: "orders:get-all",
    dependsOn: [],
    description: "Order history",
  },
  categories: {
    key: "categories:get-all",
    dependsOn: [],
    description: "All categories",
  },
  products: {
    key: "products:get-all",
    dependsOn: [],
    description: "All products",
  },
};

/**
 * Admin dashboard — all GETs, all parallel.
 */
export const adminDashboardFlow: DAGFlow = {
  users: {
    key: "admin:get-users",
    dependsOn: [],
    description: "All users",
  },
  orders: {
    key: "admin:get-orders",
    dependsOn: [],
    description: "All orders",
  },
  payments: {
    key: "admin:get-payments",
    dependsOn: [],
    description: "All payments",
  },
  salesReport: {
    key: "admin:sales-report",
    dependsOn: [],
    description: "Sales report",
  },
};

/**
 * Browse page — search + price filter results + categories sidebar.
 * All public GETs, parallel.
 */
export const browsePageFlow: DAGFlow = {
  searchResults: {
    key: "products:search",
    dependsOn: [],
    description: "Search results",
  },
  categories: {
    key: "categories:get-all",
    dependsOn: [],
    description: "Category sidebar",
  },
};

/**
 * Order detail page — order info + payment status together.
 * Both GETs, parallel, no dependency between them.
 */
export const orderDetailFlow: DAGFlow = {
  order: {
    key: "orders:get-by-id",
    dependsOn: [],
    description: "Order details",
  },
  payment: {
    key: "payments:get-by-order",
    dependsOn: [],
    description: "Payment status for this order",
  },
};

// ══════════════════════════════════════════════════════════
// WRITE → READ FLOWS
// A write followed immediately by reading its result back.
// The READ depends on the WRITE completing first.
// Valid in a single request — no human input between steps.
// ══════════════════════════════════════════════════════════

/**
 * Add to cart → immediately fetch updated cart to reflect new state.
 * Frontend needs the updated cart total/items after adding.
 */
export const addToCartFlow: DAGFlow = {
  addItem: {
    key: "cart:add",
    dependsOn: [],
    description: "Add item",
  },
  getCart: {
    key: "cart:get",
    dependsOn: ["addItem"],        // must see post-write state, not cached stale
    description: "Fetch updated cart",
  },
};

/**
 * Update cart item quantity → fetch updated cart.
 */
export const updateCartFlow: DAGFlow = {
  updateItem: {
    key: "cart:update-item",
    dependsOn: [],
    description: "Update quantity",
  },
  getCart: {
    key: "cart:get",
    dependsOn: ["updateItem"],
    description: "Fetch updated cart",
  },
};

/**
 * Remove cart item → fetch updated cart.
 */
export const removeFromCartFlow: DAGFlow = {
  removeItem: {
    key: "cart:remove-item",
    dependsOn: [],
    description: "Remove item",
  },
  getCart: {
    key: "cart:get",
    dependsOn: ["removeItem"],
    description: "Fetch updated cart",
  },
};

/**
 * Cancel order → verify stock was restored.
 * Both happen atomically from the user's perspective in one action.
 */
export const cancelOrderFlow: DAGFlow = {
  cancelOrder: {
    key: "orders:cancel",
    dependsOn: [],
    description: "Cancel order",
  },
  verifyStock: {
    key: "inventory:get",
    dependsOn: ["cancelOrder"],
    description: "Confirm stock restored",
  },
};

/**
 * Create product → set its initial inventory.
 * Admin action, both happen in one form submission.
 * product_id is threaded from create response into inventory update.
 */
export const createProductFlow: DAGFlow = {
  createProduct: {
    key: "products:create",
    dependsOn: [],
    description: "Create product",
  },
  setInventory: {
    key: "inventory:update",
    dependsOn: ["createProduct"],
    dataFrom: { product_id: "createProduct.data.productId" },
    description: "Set initial stock",
  },
};

/**
 * Initiate payment → confirm payment.
 * Both triggered by user clicking "Pay Now" — no redirect in between.
 * Only valid for COD or direct payment methods.
 * For card/UPI where a redirect/OTP happens between initiate and confirm,
 * these MUST be separate requests.
 */
export const codPaymentFlow: DAGFlow = {
  initiatePayment: {
    key: "payments:initiate",
    dependsOn: [],
    description: "Initiate COD payment",
  },
  confirmPayment: {
    key: "payments:confirm",
    dependsOn: ["initiatePayment"],
    dataFrom: { payment_id: "initiatePayment.data.paymentId" },
    description: "Confirm COD payment",
  },
};

// ══════════════════════════════════════════════════════════
// FLOWS THAT DO NOT EXIST HERE AND WHY
// ══════════════════════════════════════════════════════════

/**
 * register → verifyOtp
 * INVALID. User must receive OTP on their device and type it.
 * That is a separate request. Cannot be chained.
 *
 * forgotPassword → verifyOtp → resetPassword
 * INVALID. Same reason. Three separate requests.
 *
 * verifyOtp → login
 * INVALID. User fills the login form after verification. Separate request.
 *
 * login → [profile, cart, orders]
 * INVALID here. Login is only needed when the user has no token.
 * If they have no token, they are on the login page — they aren't
 * loading the dashboard yet. These are sequential page navigations,
 * not a single request.
 * VALID as dashboardLoadFlow AFTER login has already happened
 * and the token exists.
 *
 * cart → createOrder → initiatePayment (card/UPI) → confirmPayment
 * INVALID as a single flow. createOrder is valid alone.
 * initiatePayment is valid alone.
 * confirmPayment is valid alone.
 * card/UPI requires a bank redirect between initiate and confirm —
 * that is a human interaction. Only COD can chain initiate + confirm.
 */
export const INVALID_FLOW_REASONS: Record<string, string> = {
  "register→verifyOtp":               "OTP delivered to user's device — human interaction required",
  "forgotPassword→verifyOtp":         "OTP delivered to user's device — human interaction required",
  "verifyOtp→login":                  "User fills login form after verify — separate request",
  "login→dashboard":                  "Page navigation — separate request",
  "initiatePayment→confirmPayment":   "Card/UPI requires bank redirect — separate request (COD only is chainable)",
  "getCart→createOrder":              "Checkout is a deliberate user action — separate request",
};

// ══════════════════════════════════════════════════════════
// Registry of all valid flows
// ══════════════════════════════════════════════════════════
export const allFlows: Record<string, DAGFlow> = {
  // pure parallel reads
  productPage:      productPageFlow,
  dashboardLoad:    dashboardLoadFlow,
  adminDashboard:   adminDashboardFlow,
  browsePage:       browsePageFlow,
  orderDetail:      orderDetailFlow,

  // write → read
  addToCart:        addToCartFlow,
  updateCart:       updateCartFlow,
  removeFromCart:   removeFromCartFlow,
  cancelOrder:      cancelOrderFlow,
  createProduct:    createProductFlow,
  codPayment:       codPaymentFlow,
};
