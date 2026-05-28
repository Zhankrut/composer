#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# warm.sh — Provisioned Concurrency Manager
#
# Usage:
#   bash warm.sh publish   → publish a new version for all functions (run once)
#   bash warm.sh on        → enable provisioned concurrency (run before test)
#   bash warm.sh status    → check if all functions are READY
#   bash warm.sh off       → disable provisioned concurrency (run after test)
#
# Cost: ~$1.57/hour for all 10 functions. Turn off immediately after testing.
# ─────────────────────────────────────────────────────────────────────────────

REGION="ap-south-1"
CONCURRENCY=20

FUNCTIONS=(
  "composer-dev-api"
  "ecommerce-api-dev-admin-lambda"
  "ecommerce-api-dev-cart-lambda"
  "ecommerce-api-dev-categories-lambda"
  "ecommerce-api-dev-inventory-lambda"
  "ecommerce-api-dev-order-lambda"
  "ecommerce-api-dev-payment-lambda"
  "ecommerce-api-dev-product-lambda"
  "ecommerce-api-dev-reviews-lambda"
  "ecommerce-api-dev-user-lambda"
)

ACTION=$1

if [ -z "$ACTION" ]; then
  echo "Usage: bash warm.sh [publish|on|off|status]"
  echo ""
  echo "  publish  → publish a new version for all functions (run once before first use)"
  echo "  on       → enable provisioned concurrency ($CONCURRENCY per function)"
  echo "  status   → check if all functions are READY"
  echo "  off      → disable provisioned concurrency"
  exit 1
fi

# ─── Helper: get latest published version ────────────────────────────────────

get_version() {
  local fn=$1
  aws lambda list-versions-by-function \
    --function-name "$fn" \
    --region "$REGION" \
    --query 'Versions[-1].Version' \
    --output text 2>/dev/null
}

# ─── publish ─────────────────────────────────────────────────────────────────

if [ "$ACTION" = "publish" ]; then
  echo "Publishing new versions for all functions..."
  echo ""
  for fn in "${FUNCTIONS[@]}"; do
    VERSION=$(aws lambda publish-version \
      --function-name "$fn" \
      --region "$REGION" \
      --query 'Version' \
      --output text 2>/dev/null)
    if [ $? -eq 0 ]; then
      echo "  ✓ $fn → version $VERSION"
    else
      echo "  ✗ $fn → FAILED (does the function exist?)"
    fi
  done
  echo ""
  echo "Done. Now run: bash warm.sh on"
fi

# ─── on ──────────────────────────────────────────────────────────────────────

if [ "$ACTION" = "on" ]; then
  echo "Enabling provisioned concurrency ($CONCURRENCY) for all functions..."
  echo ""
  for fn in "${FUNCTIONS[@]}"; do
    VERSION=$(get_version "$fn")
    if [ -z "$VERSION" ] || [ "$VERSION" = "None" ]; then
      echo "  ✗ $fn → no published version found. Run: bash warm.sh publish"
      continue
    fi
    aws lambda put-provisioned-concurrency-config \
      --function-name "$fn" \
      --qualifier "$VERSION" \
      --provisioned-concurrent-executions $CONCURRENCY \
      --region "$REGION" \
      > /dev/null 2>&1
    if [ $? -eq 0 ]; then
      echo "  ✓ $fn → provisioning started (version $VERSION)"
    else
      echo "  ✗ $fn → FAILED"
    fi
  done
  echo ""
  echo "Provisioning takes ~1-2 min. Check readiness with: bash warm.sh status"
fi

# ─── status ──────────────────────────────────────────────────────────────────

if [ "$ACTION" = "status" ]; then
  echo "Checking provisioned concurrency status..."
  echo ""
  all_ready=true
  for fn in "${FUNCTIONS[@]}"; do
    VERSION=$(get_version "$fn")
    if [ -z "$VERSION" ] || [ "$VERSION" = "None" ]; then
      echo "  ✗ $fn → no published version"
      all_ready=false
      continue
    fi
    STATUS=$(aws lambda get-provisioned-concurrency-config \
      --function-name "$fn" \
      --qualifier "$VERSION" \
      --region "$REGION" \
      --query 'Status' \
      --output text 2>/dev/null)
    ALLOCATED=$(aws lambda get-provisioned-concurrency-config \
      --function-name "$fn" \
      --qualifier "$VERSION" \
      --region "$REGION" \
      --query 'AllocatedProvisionedConcurrentExecutions' \
      --output text 2>/dev/null)
    if [ "$STATUS" = "READY" ]; then
      echo "  ✓ $fn → READY ($ALLOCATED allocated)"
    elif [ "$STATUS" = "IN_PROGRESS" ]; then
      echo "  ⏳ $fn → IN_PROGRESS ($ALLOCATED/$CONCURRENCY allocated so far)"
      all_ready=false
    else
      echo "  ✗ $fn → $STATUS (run: bash warm.sh on)"
      all_ready=false
    fi
  done
  echo ""
  if [ "$all_ready" = true ]; then
    echo "✅ All functions READY — safe to start the load test."
  else
    echo "⏳ Not all ready yet — wait 30s and run: bash warm.sh status"
  fi
fi

# ─── off ─────────────────────────────────────────────────────────────────────

if [ "$ACTION" = "off" ]; then
  echo "Disabling provisioned concurrency for all functions..."
  echo ""
  for fn in "${FUNCTIONS[@]}"; do
    VERSION=$(get_version "$fn")
    if [ -z "$VERSION" ] || [ "$VERSION" = "None" ]; then
      echo "  - $fn → no published version, skipping"
      continue
    fi
    aws lambda delete-provisioned-concurrency-config \
      --function-name "$fn" \
      --qualifier "$VERSION" \
      --region "$REGION" \
      > /dev/null 2>&1
    if [ $? -eq 0 ]; then
      echo "  ✓ $fn → provisioned OFF"
    else
      echo "  - $fn → already off or not found"
    fi
  done
  echo ""
  echo "Done. Billing for provisioned concurrency has stopped."
fi