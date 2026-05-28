/**
 * Full API Registry
 * Covers: User, Reviews, Products, Payments, Orders, Inventory, Categories, Cart, Admin
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
export type ContentType = "application/json" | "multipart/form-data" | "none";

export interface FieldDef {
  type: "string" | "number" | "integer" | "boolean" | "file";
  required: boolean;
  description?: string;
  enum?: string[];
  format?: string;
  in: "body" | "path" | "query";
  min?: number;
  max?: number;
}

export interface RouteRegistryEntry {
  path: string;
  method: HttpMethod;
  tag: string;
  requiresAuth: boolean;
  contentType: ContentType;
  params: Record<string, FieldDef>;   // path + query params
  body: Record<string, FieldDef>;
  description: string;
  successStatus: number;
  errorStatuses: number[];
  serviceFunction: string;
  costPerInvocation: number;
  estimatedLatency: number;
  notes?: string;
}

export const apiRegistry: Record<string, RouteRegistryEntry> = {

  // ══════════════════════════════════════════════════════════
  // USER
  // ══════════════════════════════════════════════════════════

  "user:register": {
    path: "/user/register",
    method: "POST",
    tag: "User",
    requiresAuth: false,
    contentType: "application/json",
    params: {},
    body: {
      username: { type: "string", required: true, in: "body" },
      email: { type: "string", required: true, in: "body", format: "email" },
      password: { type: "string", required: true, in: "body" },
      firstname: { type: "string", required: false, in: "body" },
      lastname: { type: "string", required: false, in: "body" },
    },
    description: "Register a new user. Creates an unverified account and sends OTP to email.",
    successStatus: 200,
    errorStatuses: [400, 403],
    serviceFunction: "registerUser",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "User is isVerified=false until /user/verify-otp (type=REGISTER) is called.",
  },

  "user:verify-otp": {
    path: "/user/verify-otp",
    method: "POST",
    tag: "User",
    requiresAuth: false,
    contentType: "application/json",
    params: {},
    body: {
      email: { type: "string", required: true, in: "body", format: "email" },
      code: { type: "string", required: true, in: "body", description: "6-digit OTP" },
      type: { type: "string", required: true, in: "body", enum: ["REGISTER", "RESET_PASSWORD"] },
    },
    description: "Verify OTP. REGISTER type marks user as verified. RESET_PASSWORD type unlocks password reset.",
    successStatus: 200,
    errorStatuses: [400, 404, 429],
    serviceFunction: "verifyOtp",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "Rate-limited to 5 attempts. OTP TTL is 10 minutes.",
  },

  "user:resend-otp": {
    path: "/user/resend-otp",
    method: "POST",
    tag: "User",
    requiresAuth: false,
    contentType: "application/json",
    params: {},
    body: {
      email: { type: "string", required: true, in: "body", format: "email" },
      type: { type: "string", required: true, in: "body", enum: ["REGISTER", "RESET_PASSWORD"] },
    },
    description: "Resend a fresh OTP to the user's email, replacing the previous one in Redis.",
    successStatus: 200,
    errorStatuses: [404, 429],
    serviceFunction: "resendOtp",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "Max 3 resend attempts per email.",
  },

  "user:login": {
    path: "/user/login",
    method: "POST",
    tag: "User",
    requiresAuth: false,
    contentType: "application/json",
    params: {},
    body: {
      username: { type: "string", required: false, in: "body", description: "Provide username OR email" },
      email: { type: "string", required: false, in: "body", format: "email" },
      password: { type: "string", required: true, in: "body" },
    },
    description: "Login with username/email + password. Returns JWT. Only verified users can login.",
    successStatus: 200,
    errorStatuses: [400, 401, 403, 404],
    serviceFunction: "loginUser",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "JWT expires 24h. Session stored in Redis TTL 86400s. At least one of username/email required.",
  },

  "user:logout": {
    path: "/user/logout",
    method: "POST",
    tag: "User",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Logout the current user. Deletes session from Redis.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "logoutUser",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "user:forgot-password": {
    path: "/user/forgot-password",
    method: "POST",
    tag: "User",
    requiresAuth: false,
    contentType: "application/json",
    params: {},
    body: {
      email: { type: "string", required: true, in: "body", format: "email" },
    },
    description: "Send a RESET_PASSWORD OTP to the user's email.",
    successStatus: 200,
    errorStatuses: [404],
    serviceFunction: "forgotPassword",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "Follow up with /user/verify-otp (RESET_PASSWORD), then /user/reset-password.",
  },

  "user:reset-password": {
    path: "/user/reset-password",
    method: "POST",
    tag: "User",
    requiresAuth: false,
    contentType: "application/json",
    params: {},
    body: {
      email: { type: "string", required: true, in: "body", format: "email" },
      code: { type: "string", required: true, in: "body" },
      newPassword: { type: "string", required: true, in: "body" },
    },
    description: "Reset password using a verified OTP. OTP must be verified via /user/verify-otp first.",
    successStatus: 200,
    errorStatuses: [400, 404],
    serviceFunction: "resetPassword",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "OTP is deleted from Redis after success.",
  },

  "user:change-password": {
    path: "/user/change-password",
    method: "POST",
    tag: "User",
    requiresAuth: true,
    contentType: "application/json",
    params: {},
    body: {
      email: { type: "string", required: true, in: "body" },
      password: { type: "string", required: true, in: "body", description: "Current password" },
      newPassword: { type: "string", required: true, in: "body" },
    },
    description: "Change password for authenticated user. Invalidates current session on success.",
    successStatus: 200,
    errorStatuses: [403, 404],
    serviceFunction: "changePassword",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "User must re-login after this.",
  },

  "user:get-profile": {
    path: "/user/profile",
    method: "GET",
    tag: "User",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get authenticated user's profile. Cached in Redis for 10 minutes.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "getProfile",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "Cache key: user:profile:<userId>. TTL 600s.",
  },

  "user:update-profile": {
    path: "/user/profile",
    method: "PUT",
    tag: "User",
    requiresAuth: true,
    contentType: "multipart/form-data",
    params: {},
    body: {
      username: { type: "string", required: false, in: "body" },
      firstname: { type: "string", required: false, in: "body" },
      lastname: { type: "string", required: false, in: "body" },
      profileImage: { type: "file", required: false, in: "body", description: "JPEG. Old S3 image is deleted." },
    },
    description: "Update profile fields and/or upload a new profile image to S3. Invalidates cache.",
    successStatus: 200,
    errorStatuses: [401, 403, 500],
    serviceFunction: "updateProfile",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "user:delete-account": {
    path: "/user/account",
    method: "DELETE",
    tag: "User",
    requiresAuth: true,
    contentType: "application/json",
    params: {},
    body: {
      email: { type: "string", required: true, in: "body" },
      password: { type: "string", required: true, in: "body" },
    },
    description: "Permanently delete account. Validates ownership and password. Clears session and cache.",
    successStatus: 200,
    errorStatuses: [401, 403, 404],
    serviceFunction: "deleteAccount",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // REVIEWS
  // ══════════════════════════════════════════════════════════

  "reviews:create": {
    path: "/reviews",
    method: "POST",
    tag: "Review",
    requiresAuth: true,
    contentType: "application/json",
    params: {},
    body: {
      product_id: { type: "integer", required: true, in: "body" },
      rating: { type: "integer", required: true, in: "body", min: 1, max: 5 },
      comment: { type: "string", required: false, in: "body" },
    },
    description: "Create a review for a product.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "createReview",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "reviews:get-by-product": {
    path: "/reviews/product/:product_id",
    method: "GET",
    tag: "Review",
    requiresAuth: false,
    contentType: "none",
    params: {
      product_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get all reviews for a product with average rating. Cached.",
    successStatus: 200,
    errorStatuses: [],
    serviceFunction: "getProductReviews",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "reviews:update": {
    path: "/reviews/:review_id",
    method: "PUT",
    tag: "Review",
    requiresAuth: true,
    contentType: "application/json",
    params: {
      review_id: { type: "integer", required: true, in: "path" },
    },
    body: {
      rating: { type: "integer", required: false, in: "body", min: 1, max: 5 },
      comment: { type: "string", required: false, in: "body" },
    },
    description: "Update an existing review. Only the author can update it.",
    successStatus: 200,
    errorStatuses: [401, 403, 404],
    serviceFunction: "updateReview",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "reviews:delete": {
    path: "/reviews/:review_id",
    method: "DELETE",
    tag: "Review",
    requiresAuth: true,
    contentType: "none",
    params: {
      review_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Delete a review. Only the author can delete it.",
    successStatus: 200,
    errorStatuses: [401, 403, 404],
    serviceFunction: "deleteReview",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // PRODUCTS
  // ══════════════════════════════════════════════════════════

  "products:create": {
    path: "/product",
    method: "POST",
    tag: "Product",
    requiresAuth: true,
    contentType: "multipart/form-data",
    params: {},
    body: {
      name: { type: "string", required: true, in: "body" },
      price: { type: "number", required: true, in: "body" },
      stock_quantity: { type: "integer", required: true, in: "body" },
      description: { type: "string", required: false, in: "body" },
      categoryId: { type: "integer", required: false, in: "body" },
      image: { type: "file", required: false, in: "body", description: "Product image, uploaded to S3" },
    },
    description: "Create a new product with optional image upload.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "createProduct",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:get-all": {
    path: "/product",
    method: "GET",
    tag: "Product",
    requiresAuth: false,
    contentType: "none",
    params: {},
    body: {},
    description: "Get all products. Cached.",
    successStatus: 200,
    errorStatuses: [],
    serviceFunction: "getAllProducts",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:search": {
    path: "/product/search",
    method: "GET",
    tag: "Product",
    requiresAuth: false,
    contentType: "none",
    params: {
      query: { type: "string", required: true, in: "query", description: "Search term for name/description" },
    },
    body: {},
    description: "Search products by name or description.",
    successStatus: 200,
    errorStatuses: [],
    serviceFunction: "searchProducts",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:price-range": {
    path: "/product/price-range",
    method: "GET",
    tag: "Product",
    requiresAuth: false,
    contentType: "none",
    params: {
      min: { type: "number", required: false, in: "query", description: "Minimum price (default 0)" },
      max: { type: "number", required: false, in: "query", description: "Maximum price (default MAX_SAFE_INTEGER)" },
    },
    body: {},
    description: "Filter products by price range.",
    successStatus: 200,
    errorStatuses: [],
    serviceFunction: "getProductsByPriceRange",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:get-by-category": {
    path: "/product/category/:category_id",
    method: "GET",
    tag: "Product",
    requiresAuth: false,
    contentType: "none",
    params: {
      category_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get all products belonging to a category.",
    successStatus: 200,
    errorStatuses: [404],
    serviceFunction: "getProductsByCategory",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:get-by-id": {
    path: "/product/:product_id",
    method: "GET",
    tag: "Product",
    requiresAuth: false,
    contentType: "none",
    params: {
      product_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get a product by ID. Cached.",
    successStatus: 200,
    errorStatuses: [404],
    serviceFunction: "getProductById",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:update": {
    path: "/product/:product_id",
    method: "PUT",
    tag: "Product",
    requiresAuth: true,
    contentType: "multipart/form-data",
    params: {
      product_id: { type: "integer", required: true, in: "path" },
    },
    body: {
      name: { type: "string", required: false, in: "body" },
      description: { type: "string", required: false, in: "body" },
      price: { type: "number", required: false, in: "body" },
      stock_quantity: { type: "integer", required: false, in: "body" },
      categoryId: { type: "integer", required: false, in: "body" },
      image: { type: "file", required: false, in: "body" },
    },
    description: "Update product fields with optional image replacement.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "updateProduct",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "products:delete": {
    path: "/product/:product_id",
    method: "DELETE",
    tag: "Product",
    requiresAuth: true,
    contentType: "none",
    params: {
      product_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Delete a product by ID.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "deleteProduct",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // PAYMENTS
  // ══════════════════════════════════════════════════════════

  "payments:initiate": {
    path: "/payment/initiate",
    method: "POST",
    tag: "Payment",
    requiresAuth: true,
    contentType: "application/json",
    params: {},
    body: {
      order_id: { type: "integer", required: true, in: "body" },
      payment_method: {
        type: "string", required: true, in: "body",
        enum: ["credit_card", "debit_card", "upi", "net_banking", "cod"],
      },
    },
    description: "Initiate a payment for an order.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "initiatePayment",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "payments:confirm": {
    path: "/payment/confirm",
    method: "POST",
    tag: "Payment",
    requiresAuth: true,
    contentType: "application/json",
    params: {},
    body: {
      payment_id: { type: "integer", required: true, in: "body" },
    },
    description: "Confirm a pending payment.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "confirmPayment",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "payments:get-by-id": {
    path: "/payment/:payment_id",
    method: "GET",
    tag: "Payment",
    requiresAuth: true,
    contentType: "none",
    params: {
      payment_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get payment details by payment ID.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "getPaymentById",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "payments:get-by-order": {
    path: "/payment/order/:order_id",
    method: "GET",
    tag: "Payment",
    requiresAuth: true,
    contentType: "none",
    params: {
      order_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get payment(s) associated with an order.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "getPaymentByOrder",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // ORDERS
  // ══════════════════════════════════════════════════════════

  "orders:create": {
    path: "/orders/create",
    method: "POST",
    tag: "Order",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Create an order from the user's cart. Uses distributed lock + DB transaction. Validates stock.",
    successStatus: 200,
    errorStatuses: [400, 401],
    serviceFunction: "createOrder",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
    notes: "Returns 400 if cart is empty or any item has insufficient stock.",
  },

  "orders:get-all": {
    path: "/orders",
    method: "GET",
    tag: "Order",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get all orders for the authenticated user. Cached.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "getUserOrders",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "orders:get-by-id": {
    path: "/orders/:order_id",
    method: "GET",
    tag: "Order",
    requiresAuth: true,
    contentType: "none",
    params: {
      order_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get a specific order by ID.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "getOrderById",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "orders:cancel": {
    path: "/orders/:order_id/cancel",
    method: "PUT",
    tag: "Order",
    requiresAuth: true,
    contentType: "none",
    params: {
      order_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Cancel an order and restore stock quantities.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "cancelOrder",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // INVENTORY
  // ══════════════════════════════════════════════════════════

  "inventory:get": {
    path: "/inventory/:product_id",
    method: "GET",
    tag: "Inventory",
    requiresAuth: true,
    contentType: "none",
    params: {
      product_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get current stock level for a product. Cached with short TTL.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "getInventory",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "inventory:update": {
    path: "/inventory/update/:product_id",
    method: "PUT",
    tag: "Inventory",
    requiresAuth: true,
    contentType: "application/json",
    params: {
      product_id: { type: "integer", required: true, in: "path" },
    },
    body: {
      stock_quantity: { type: "integer", required: true, in: "body" },
    },
    description: "Update stock quantity for a product. Uses distributed lock to prevent race conditions.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "updateInventory",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // CATEGORIES
  // ══════════════════════════════════════════════════════════

  "categories:create": {
    path: "/categories",
    method: "POST",
    tag: "Category",
    requiresAuth: true,
    contentType: "multipart/form-data",
    params: {},
    body: {
      categoryName: { type: "string", required: true, in: "body" },
      image: { type: "file", required: false, in: "body", description: "Category image, uploaded to S3" },
    },
    description: "Create a new category with optional image.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "createCategory",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "categories:get-all": {
    path: "/categories",
    method: "GET",
    tag: "Category",
    requiresAuth: false,
    contentType: "none",
    params: {},
    body: {},
    description: "Get all categories. Cached.",
    successStatus: 200,
    errorStatuses: [],
    serviceFunction: "getAllCategories",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "categories:get-by-id": {
    path: "/categories/:category_id",
    method: "GET",
    tag: "Category",
    requiresAuth: false,
    contentType: "none",
    params: {
      category_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Get a category by ID. Cached.",
    successStatus: 200,
    errorStatuses: [404],
    serviceFunction: "getCategoryById",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "categories:update": {
    path: "/categories/:category_id",
    method: "PUT",
    tag: "Category",
    requiresAuth: true,
    contentType: "multipart/form-data",
    params: {
      category_id: { type: "integer", required: true, in: "path" },
    },
    body: {
      categoryName: { type: "string", required: false, in: "body" },
      image: { type: "file", required: false, in: "body" },
    },
    description: "Update category name and/or image.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "updateCategory",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "categories:delete": {
    path: "/categories/:category_id",
    method: "DELETE",
    tag: "Category",
    requiresAuth: true,
    contentType: "none",
    params: {
      category_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Delete a category by ID.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "deleteCategory",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // CART
  // ══════════════════════════════════════════════════════════

  "cart:add": {
    path: "/cart/add",
    method: "POST",
    tag: "Cart",
    requiresAuth: true,
    contentType: "application/json",
    params: {},
    body: {
      product_id: { type: "integer", required: true, in: "body" },
      quantity: { type: "integer", required: true, in: "body" },
    },
    description: "Add an item to the authenticated user's cart.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "addToCart",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "cart:get": {
    path: "/cart",
    method: "GET",
    tag: "Cart",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get the authenticated user's cart. Cached.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "getCart",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "cart:update-item": {
    path: "/cart/update/:cart_item_id",
    method: "PUT",
    tag: "Cart",
    requiresAuth: true,
    contentType: "application/json",
    params: {
      cart_item_id: { type: "integer", required: true, in: "path" },
    },
    body: {
      quantity: { type: "integer", required: true, in: "body" },
    },
    description: "Update the quantity of a specific cart item.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "updateCartItem",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "cart:remove-item": {
    path: "/cart/remove/:cart_item_id",
    method: "DELETE",
    tag: "Cart",
    requiresAuth: true,
    contentType: "none",
    params: {
      cart_item_id: { type: "integer", required: true, in: "path" },
    },
    body: {},
    description: "Remove a specific item from the cart.",
    successStatus: 200,
    errorStatuses: [401, 404],
    serviceFunction: "removeCartItem",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "cart:clear": {
    path: "/cart/clear",
    method: "DELETE",
    tag: "Cart",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Clear all items from the authenticated user's cart.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "clearCart",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  // ══════════════════════════════════════════════════════════
  // ADMIN
  // ══════════════════════════════════════════════════════════

  "admin:get-users": {
    path: "/admin/users",
    method: "GET",
    tag: "Admin",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get all registered users.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "getAllUsers",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "admin:get-orders": {
    path: "/admin/orders",
    method: "GET",
    tag: "Admin",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get all orders across all users.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "getAllOrders",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "admin:get-payments": {
    path: "/admin/payments",
    method: "GET",
    tag: "Admin",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get all payments across all users.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "getAllPayments",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },

  "admin:sales-report": {
    path: "/admin/reports/sales",
    method: "GET",
    tag: "Admin",
    requiresAuth: true,
    contentType: "none",
    params: {},
    body: {},
    description: "Get aggregated sales report.",
    successStatus: 200,
    errorStatuses: [401],
    serviceFunction: "getSalesReport",
    costPerInvocation: 0.0002,
    estimatedLatency: 150,
  },
};

// ══════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════

/** All registry keys grouped by tag */
export const registryByTag: Record<string, string[]> = Object.entries(apiRegistry).reduce(
  (acc, [key, entry]) => {
    if (!acc[entry.tag]) acc[entry.tag] = [];
    acc[entry.tag].push(key);
    return acc;
  },
  {} as Record<string, string[]>
);

/** Quick set of registry keys that require auth */
export const authRequiredKeys = new Set(
  Object.entries(apiRegistry)
    .filter(([, e]) => e.requiresAuth)
    .map(([k]) => k)
);

/** Resolve a registry key by method + exact path */
export function resolveKey(method: string, path: string): string | null {
  const m = method.toUpperCase();
  const p = path.replace(/\/$/, "").toLowerCase();
  for (const [key, entry] of Object.entries(apiRegistry)) {
    if (entry.method === m && entry.path.toLowerCase() === p) return key;
  }
  return null;
}
