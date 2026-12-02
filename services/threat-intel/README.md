# threat-intel (Python, gRPC)

The only non-Node service in TraceGuard — a deliberately polyglot microservice
demonstrating cross-language gRPC.

It exposes one synchronous RPC, `CheckThreat`, defined in
[`packages/proto/threat_intel.proto`](../../packages/proto/threat_intel.proto).
The `risk-correlation` service (a Node gRPC client) calls it **while scoring** —
it needs the threat verdict before it can finalize a risk assessment, which is
exactly the use case gRPC fits (synchronous request/response) and a message
queue does not.

A match against the synthetic watchlist (`watchlist.py`) adds a transparent
`THREAT_INTEL_MATCH` factor to the risk score. Every point traces back to a named
list entry — no ML, no opaque numbers.

## Run standalone (local)

```bash
cd services/threat-intel
pip install -r requirements.txt
python -m grpc_tools.protoc -I../../packages/proto \
  --python_out=. --grpc_python_out=. ../../packages/proto/threat_intel.proto
python server.py            # listens on :50051
```

## In the stack

`docker compose up --build` builds and runs it automatically; `risk-correlation`
connects to it at `threat-intel:50051`.
