# syntax=docker/dockerfile:1
# TraceGuard threat-intel service — Python gRPC server.
# The only non-Node service in the platform (deliberately polyglot).
FROM python:3.12-slim AS base
WORKDIR /app

# Install deps first for layer caching.
COPY services/threat-intel/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Generate gRPC stubs from the shared proto at build time (kept out of git).
COPY packages/proto/threat_intel.proto ./proto/threat_intel.proto
RUN python -m grpc_tools.protoc \
      -I./proto \
      --python_out=. \
      --grpc_python_out=. \
      ./proto/threat_intel.proto

# Service source.
COPY services/threat-intel/server.py services/threat-intel/watchlist.py services/threat-intel/health_check.py ./

ENV PORT=50051
EXPOSE 50051
HEALTHCHECK --interval=15s --timeout=5s --start-period=8s --retries=5 \
  CMD ["python", "health_check.py"]
CMD ["python", "server.py"]
