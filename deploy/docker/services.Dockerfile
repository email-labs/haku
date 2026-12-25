# Builds Edge, Compute, Worker and Relay in one stage for their separate images.
FROM lukemathwalker/cargo-chef:0.1.79-rust-1.100.1-slim-trixie AS chef
WORKDIR /src
# The toolchain file asks for components and the WebAssembly target that
# service binaries do not need.
ENV RUSTUP_TOOLCHAIN=1.100.1

FROM chef AS planner
COPY Cargo.toml Cargo.lock clippy.toml ./
COPY crates crates
COPY infra infra
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS cacher
ARG CARGO_PROFILE=release
COPY --from=planner /src/recipe.json recipe.json
# cargo-chef strips workspace targets in its skeleton, so --locked is enforced
# in the build stage below against the real workspace and Cargo.lock.
RUN --mount=type=cache,id=cargo-registry-services,target=/usr/local/cargo/registry \
    --mount=type=cache,id=cargo-git-services,target=/usr/local/cargo/git \
    cargo chef cook --profile "$CARGO_PROFILE" --recipe-path recipe.json \
      --bin haku-edge --bin haku-compute --bin haku-worker --bin haku-relay

FROM cacher AS build
ARG CARGO_PROFILE=release
COPY Cargo.toml Cargo.lock clippy.toml ./
COPY crates crates
COPY infra infra
COPY deploy/docker/healthcheck.rs /src/healthcheck.rs
# Git worktrees can supply source files older than artifacts in the cacher layer.
RUN --mount=type=cache,id=cargo-registry-services,target=/usr/local/cargo/registry \
    --mount=type=cache,id=cargo-git-services,target=/usr/local/cargo/git \
    find crates infra -type f -exec touch {} + \
    && cargo build --locked --profile "$CARGO_PROFILE" \
      --bin haku-edge --bin haku-compute --bin haku-worker --bin haku-relay \
    && rustc -O /src/healthcheck.rs -o /out-healthcheck \
    && mkdir -p /out/instances \
    && cp /out-healthcheck /out/healthcheck \
    && cp "target/$CARGO_PROFILE/haku-edge" \
          "target/$CARGO_PROFILE/haku-compute" \
          "target/$CARGO_PROFILE/haku-worker" \
          "target/$CARGO_PROFILE/haku-relay" /out/

# Test-only stages that build the DKIM SMTP verifier in parallel with the services
# and with its own cargo-chef cache layer, so code edits only recompile haku-auth.
FROM chef AS dkim-verifier-cacher
ARG CARGO_PROFILE=release
COPY --from=planner /src/recipe.json recipe.json
RUN --mount=type=cache,id=cargo-registry-dkim,target=/usr/local/cargo/registry \
    --mount=type=cache,id=cargo-git-dkim,target=/usr/local/cargo/git \
    cargo chef cook --profile "$CARGO_PROFILE" --recipe-path recipe.json \
      --tests -p haku-auth

FROM dkim-verifier-cacher AS dkim-verifier-build
ARG CARGO_PROFILE=release
COPY Cargo.toml Cargo.lock clippy.toml ./
COPY crates crates
COPY infra infra
RUN --mount=type=cache,id=cargo-registry-dkim,target=/usr/local/cargo/registry \
    --mount=type=cache,id=cargo-git-dkim,target=/usr/local/cargo/git \
    find crates/auth crates/telemetry -type f -exec touch {} + \
    && cargo test --locked --profile "$CARGO_PROFILE" -p haku-auth --test dkim_smtp --no-run \
    && bin=$(find "target/$CARGO_PROFILE" -type f -executable -name 'dkim_smtp-*' ! -name '*.d' | head -n 1) \
    && test -n "$bin" \
    && mkdir -p /out \
    && cp "$bin" /out/dkim-verifier

FROM scratch AS artifacts
COPY --from=build /out /out

FROM gcr.io/distroless/cc-debian13:nonroot AS dkim-verifier
COPY --from=dkim-verifier-build /out/dkim-verifier /usr/local/bin/dkim-verifier
ENTRYPOINT ["/usr/local/bin/dkim-verifier", "--ignored"]

FROM gcr.io/distroless/cc-debian13:nonroot AS edge
COPY --from=artifacts /out/healthcheck /usr/local/bin/healthcheck
COPY --from=artifacts /out/haku-edge /usr/local/bin/haku-edge
ENTRYPOINT ["/usr/local/bin/haku-edge"]

FROM gcr.io/distroless/cc-debian13:nonroot AS compute
COPY --from=artifacts /out/healthcheck /usr/local/bin/healthcheck
# A new named volume copies this directory and its nonroot owner.
COPY --from=artifacts --chown=nonroot:nonroot /out/instances /var/lib/haku/instances
COPY --from=artifacts /out/haku-compute /usr/local/bin/haku-compute
ENTRYPOINT ["/usr/local/bin/haku-compute"]


FROM gcr.io/distroless/cc-debian13:nonroot AS worker
COPY --from=artifacts /out/haku-worker /usr/local/bin/haku-worker
ENTRYPOINT ["/usr/local/bin/haku-worker"]

FROM gcr.io/distroless/cc-debian13:nonroot AS relay
COPY --from=artifacts /out/healthcheck /usr/local/bin/healthcheck
COPY --from=artifacts /out/haku-relay /usr/local/bin/haku-relay
ENTRYPOINT ["/usr/local/bin/haku-relay"]
