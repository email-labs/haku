#!/usr/bin/env bash
# Sourced by the test scripts. Fills "$HAKU_TLS_DIRECTORY" with a self-signed certificate for Edge,
# which clients trust by its own chain.pem.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve -nodes -days 1 \
  -subj /CN=mx.example.test -addext subjectAltName=DNS:mx.example.test,IP:127.0.0.1 \
  -keyout "$HAKU_TLS_DIRECTORY/key.pem" \
  -out "$HAKU_TLS_DIRECTORY/chain.pem"
# The test key is ephemeral and Edge runs as a non-root container user.
chmod 755 "$HAKU_TLS_DIRECTORY"
chmod 644 "$HAKU_TLS_DIRECTORY/key.pem"
