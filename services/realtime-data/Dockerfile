FROM rust:1-bookworm AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release
FROM debian:bookworm-slim
RUN useradd --system --uid 10001 barber
COPY --from=builder /app/target/release/barber-realtime-data /usr/local/bin/realtime-data
USER barber
ENV PORT=8080
EXPOSE 8080
CMD ["realtime-data"]
