#!/usr/bin/env bash
# Sourced by the test scripts. Fills "$HAKU_SMTP_FIXTURES" with what smtp-receiver.py reads: its
# certificate, the test CA that signed it (ca.pem) and the password of fixture@example.net.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve \
  -nodes -days 1 -sha256 \
  -subj /CN=Haku-Compose-Test-CA -addext 'basicConstraints=critical,CA:TRUE' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout "$HAKU_SMTP_FIXTURES/ca-key.pem" -out "$HAKU_SMTP_FIXTURES/ca.pem"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve -nodes \
  -subj /CN=smtp-receiver -keyout "$HAKU_SMTP_FIXTURES/server-key.pem" \
  -out "$HAKU_SMTP_FIXTURES/server.csr"
printf '%s\n' 'subjectAltName=DNS:smtp-receiver' 'extendedKeyUsage=serverAuth' \
  'basicConstraints=critical,CA:FALSE' > "$HAKU_SMTP_FIXTURES/extensions"
openssl x509 -req -sha256 -in "$HAKU_SMTP_FIXTURES/server.csr" -CA "$HAKU_SMTP_FIXTURES/ca.pem" \
  -CAkey "$HAKU_SMTP_FIXTURES/ca-key.pem" -CAcreateserial -days 1 \
  -extfile "$HAKU_SMTP_FIXTURES/extensions" -out "$HAKU_SMTP_FIXTURES/server.pem"
printf 'sentinel-password-164-%s\n' "$(openssl rand -hex 32)" > "$HAKU_SMTP_FIXTURES/password"
