# RabbitMQ runtime configuration (mounted in later phases if needed).
# The management plugin ships enabled in the rabbitmq:*-management image.
# Durable queues, DLX, and bindings are declared by the services at startup
# (see @traceguard/shared-contracts MESSAGING topology) rather than here, so the
# broker stays a dumb pipe and the topology lives with the code that owns it.

# Management UI:  http://localhost:15672  (user/pass from .env)
# AMQP endpoint:  amqp://rabbitmq:5672
