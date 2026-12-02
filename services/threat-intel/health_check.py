"""Docker HEALTHCHECK probe — calls the standard gRPC health RPC.

Exits 0 if the server reports SERVING, 1 otherwise. Kept dependency-free beyond
grpcio/grpc_health which the server already needs.
"""

import os
import sys

import grpc
from grpc_health.v1 import health_pb2, health_pb2_grpc

PORT = int(os.environ.get("PORT", "50051"))

try:
    channel = grpc.insecure_channel(f"localhost:{PORT}")
    stub = health_pb2_grpc.HealthStub(channel)
    resp = stub.Check(health_pb2.HealthCheckRequest(service=""), timeout=3)
    sys.exit(0 if resp.status == health_pb2.HealthCheckResponse.SERVING else 1)
except Exception as err:  # noqa: BLE001 — any failure means unhealthy
    print(f"health check failed: {err}", file=sys.stderr)
    sys.exit(1)
