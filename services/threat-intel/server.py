"""TraceGuard threat-intel gRPC service (Python).

A standalone, polyglot microservice — the only non-Node service in the platform.
Exposes a single synchronous RPC, CheckThreat, that risk-correlation calls while
scoring. Also registers the standard gRPC health service so Docker/K8s can probe
it. Plaintext (insecure) credentials: correct for in-cluster demo traffic; TLS
would be added for production.
"""

import logging
import os
import signal
from concurrent import futures

import grpc
from grpc_health.v1 import health, health_pb2, health_pb2_grpc

import threat_intel_pb2 as pb
import threat_intel_pb2_grpc as pb_grpc
import watchlist

logging.basicConfig(level=logging.INFO, format="%(asctime)s threat-intel %(levelname)s %(message)s")
log = logging.getLogger("threat-intel")

PORT = int(os.environ.get("PORT", "50051"))


class ThreatIntelServicer(pb_grpc.ThreatIntelServicer):
    def CheckThreat(self, request: pb.ThreatQuery, context: grpc.ServicerContext) -> pb.ThreatVerdict:
        verdict = watchlist.evaluate(
            user_id=request.user_id,
            user_role=request.user_role,
            application_ids=list(request.application_ids),
            resources=list(request.resources),
        )
        if verdict.on_watchlist or verdict.threat_score:
            log.info(
                "CheckThreat user=%s score=%d watchlist=%s",
                request.user_id,
                verdict.threat_score,
                verdict.on_watchlist,
            )
        return pb.ThreatVerdict(
            on_watchlist=verdict.on_watchlist,
            threat_score=verdict.threat_score,
            reasons=verdict.reasons,
        )


def serve() -> None:
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=10))
    pb_grpc.add_ThreatIntelServicer_to_server(ThreatIntelServicer(), server)

    # Standard gRPC health service — lets Docker HEALTHCHECK probe readiness.
    health_servicer = health.HealthServicer()
    health_pb2_grpc.add_HealthServicer_to_server(health_servicer, server)
    health_servicer.set("", health_pb2.HealthCheckResponse.SERVING)
    health_servicer.set("traceguard.threat.v1.ThreatIntel", health_pb2.HealthCheckResponse.SERVING)

    server.add_insecure_port(f"[::]:{PORT}")
    server.start()
    log.info("threat-intel gRPC server listening on :%d", PORT)

    def _shutdown(*_: object) -> None:
        log.info("shutting down")
        server.stop(grace=5)

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)
    server.wait_for_termination()


if __name__ == "__main__":
    serve()
