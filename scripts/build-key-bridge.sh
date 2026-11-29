#!/usr/bin/env bash
# Builds native/key-bridge (net48, needs the .NET SDK; reference assemblies come from NuGet,
# so it also compiles on Linux and macOS). Output: native/key-bridge/bin/Release/net48/key-bridge.exe
set -euo pipefail
cd "$(dirname "$0")/../native/key-bridge"
dotnet build KeyBridge.csproj -c Release --nologo
echo "built: $(pwd)/bin/Release/net48/key-bridge.exe"
