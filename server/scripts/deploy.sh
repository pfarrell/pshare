#!/bin/bash
set -e

# Configuration
REMOTE_HOST="${DEPLOY_HOST:-patf.com}"
REMOTE_USER="pfarrell"
REMOTE_PORT="10022"
DEPLOY_BASE="/var/www/bemused-node"
TIMESTAMP=$(date +%Y%m%d%H%M%S)
RELEASE_DIR="${DEPLOY_BASE}/releases/${TIMESTAMP}"
SHARED_DIR="${DEPLOY_BASE}/shared"
CURRENT_DIR="${DEPLOY_BASE}/current"

echo "🚀 Deploying Bemused Node.js API..."

# Check for the production .env before creating, uploading or migrating anything
echo "⚙️  Checking for production .env..."
if ! ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "test -f ${SHARED_DIR}/.env"; then
  echo "❌ ERROR: ${SHARED_DIR}/.env does not exist on ${REMOTE_HOST}, or the server could not be reached." >&2
  echo "   Nothing was deployed. It needs, for example:" >&2
  echo "   BEMUSED_DB=postgres://user:password@localhost:5432/bemused" >&2
  echo "   PORT=3000" >&2
  echo "   BEMUSED_PATH=https://patf.com/pshare" >&2
  exit 1
fi

# Build locally
echo "📦 Building TypeScript..."
./node_modules/.bin/tsc
node ~/.claude/skills/check-deploy/stamp-version.cjs dist/version.json

# Create directory structure on remote
echo "📁 Creating remote directories..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "mkdir -p ${RELEASE_DIR} ${SHARED_DIR}/public/images/artists ${SHARED_DIR}/public/images/albums ${SHARED_DIR}/public/images/photos"

# Upload built code and dependencies
echo "📤 Uploading server code..."
rsync -avz --delete \
  -e "ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT}" \
  --exclude 'node_modules' \
  --exclude '.env' \
  dist src package.json package-lock.json migrations scripts \
  ${REMOTE_USER}@${REMOTE_HOST}:${RELEASE_DIR}/

# Install production dependencies on remote
echo "📚 Installing production dependencies on remote..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "cd ${RELEASE_DIR} && npm ci --omit=dev"

# Run database migrations
echo "🔄 Running database migrations..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "cd ${RELEASE_DIR} && export \$(grep -vE '^[[:space:]]*(#|\$)' ${SHARED_DIR}/.env | xargs) && node scripts/run-migrations.js"

# Create symlink for public/images to shared directory
echo "🔗 Linking public/images to shared directory..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "rm -rf ${RELEASE_DIR}/public && mkdir -p ${RELEASE_DIR}/public && ln -nfs ${SHARED_DIR}/public/images ${RELEASE_DIR}/public/images"

# Link shared .env into release
echo "🔗 Linking shared .env..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "ln -nfs ${SHARED_DIR}/.env ${RELEASE_DIR}/.env"

# Update symlink to new release
echo "🔗 Updating current symlink..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "ln -nfs ${RELEASE_DIR} ${CURRENT_DIR}"

# Restart the API service
echo ""
echo "🔄 Restarting bemused-api service..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "sudo systemctl restart bemused-api"
echo "✅ Service restarted"
echo ""

# Restart the upload queue worker
# It's a long-running process pinned to whatever release was `current` when it
# started (Node resolves the `current` symlink once at startup, not per-require).
# Without this, old release directories it still depends on eventually get
# pruned by the cleanup step below, breaking any lazily-required module.
echo "🔄 Restarting bemused-queue-worker service..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "sudo systemctl restart bemused-queue-worker"
echo "✅ Worker restarted"
echo ""

# Clean up old releases (keep last 5)
echo "🧹 Cleaning up old releases..."
ssh ${DEPLOY_SSH_OPTS} -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} "cd ${DEPLOY_BASE}/releases && ls -t | tail -n +6 | xargs -r rm -rf"

echo ""
echo "✨ Deployment complete!"
echo "   Release: ${TIMESTAMP}"
ADDRESS="${REMOTE_HOST}"
if [[ "${REMOTE_HOST}" == "patf.com" ]]; then ADDRESS="https://${REMOTE_HOST}/pshare/api"; fi
echo "   API should be available at: ${ADDRESS}"
echo ""
echo "💡 To view logs: ssh -p ${REMOTE_PORT} ${REMOTE_USER}@${REMOTE_HOST} 'sudo journalctl -u bemused-api -f'"
