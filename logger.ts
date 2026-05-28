import winston from "winston";

const { combine, timestamp, json, errors, printf, colorize } = winston.format;

const isLambda = !!process.env.AWS_LAMBDA_FUNCTION_NAME;
const isProd = process.env.NODE_ENV === "production" || isLambda;

const SENSITIVE_KEYS = /^(authorization|password|token|secret|cookie)$/i;

/** Strip secrets before they reach CloudWatch. */
export function redactMeta(meta: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(meta)) {
        if (SENSITIVE_KEYS.test(key)) {
            out[key] = "[REDACTED]";
            continue;
        }
        if (key === "authHeader" && typeof value === "string") {
            out[key] = value ? "[REDACTED]" : value;
            continue;
        }
        out[key] = value;
    }
    return out;
}

const localFormat = printf(({ level, message, timestamp: ts, stack, ...meta }) => {
    const safe = redactMeta(meta as Record<string, unknown>);
    const metaStr = Object.keys(safe).length ? ` ${JSON.stringify(safe)}` : "";
    const logOutput = stack || message;
    return `${ts} [${level}]: ${logOutput}${metaStr}`;
});

const prodFormat = combine(errors({ stack: true }), timestamp(), json());

const devFormat = combine(
    errors({ stack: true }),
    colorize(),
    timestamp({ format: "HH:mm:ss" }),
    localFormat
);

const logger = winston.createLogger({
    level: process.env.LOG_LEVEL || "info",
    defaultMeta: {
        service: process.env.SERVICE_NAME || "composer-lambda",
        env: process.env.NODE_ENV || "dev",
    },
    transports: [
        new winston.transports.Console({
            format: isProd ? prodFormat : devFormat,
        }),
    ],
});

logger.on("error", (error) => {
    console.error("Logger transport error:", error);
});

/** Bind correlation / request context for a single invocation. */
export function child(bindings: Record<string, unknown>) {
    return logger.child(redactMeta(bindings));
}

/** Structured event — message is the event name (e.g. dag:step:complete). */
export function logEvent(
    level: "debug" | "info" | "warn" | "error",
    event: string,
    meta: Record<string, unknown> = {}
) {
    logger.log(level, event, redactMeta(meta));
}

export default logger;
