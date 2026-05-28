/**
 * Lambda ARN Registry
 *
 * ARNs are injected by Serverless Framework at deploy time via
 * environment variables in serverless.yml.
 *
 * Format:
 * arn:aws:lambda:<region>:<account-id>:function:<service>-<stage>-<name>
 *
 * In serverless.yml each function exposes its own ARN to the
 * orchestrator via CloudFormation cross-references — no hardcoding.
 */

function requireEnv(key: string): string {
    const val = process.env[key];
    if (!val) throw new Error(`Missing required environment variable: ${key}`);
    return val;
}

// Loaded once at module scope — persists across warm Lambda invocations
export const LAMBDA_ARNS: Record<string, string> = {
    user: requireEnv("LAMBDA_ARN_USER"),
    reviews: requireEnv("LAMBDA_ARN_REVIEWS"),
    products: requireEnv("LAMBDA_ARN_PRODUCTS"),
    payments: requireEnv("LAMBDA_ARN_PAYMENTS"),
    orders: requireEnv("LAMBDA_ARN_ORDERS"),
    inventory: requireEnv("LAMBDA_ARN_INVENTORY"),
    categories: requireEnv("LAMBDA_ARN_CATEGORIES"),
    cart: requireEnv("LAMBDA_ARN_CART"),
    admin: requireEnv("LAMBDA_ARN_ADMIN"),
};

export function getArn(registryKey: string): string {
    const module = registryKey.split(":")[0];
    const arn = LAMBDA_ARNS[module];
    if (!arn) throw new Error(`No ARN registered for module: "${module}" (key: "${registryKey}")`);
    return arn;
}