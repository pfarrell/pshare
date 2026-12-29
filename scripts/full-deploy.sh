#!/bin/bash
set -e

echo "🚀 Full Deploy - Frontend + Backend"
echo ""

# Build the frontend before the backend goes live, so that a frontend that
# does not build changes nothing in production.
echo "📦 Building Frontend..."
NODE_ENV=production npm run build

echo ""

# Deploy Backend
echo "📦 Deploying Backend..."
cd server
npm run build
./scripts/deploy.sh
cd ..

echo ""
echo "📦 Deploying Frontend..."
./scripts/deploy.sh

echo ""
echo "✨ Full deployment complete!"
echo ""
echo "💡 API service was automatically restarted during backend deployment"
