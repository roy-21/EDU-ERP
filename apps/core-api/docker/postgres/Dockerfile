# The Core ERP database: PostgreSQL 16 (Alpine, as before, so existing data and text sorting
# stay exactly the same) with the pgvector extension added. The assistant uses pgvector to rank
# knowledge-base passages by meaning inside Postgres; without it, it ranks them in the API.
FROM postgres:16-alpine

ARG PGVECTOR_VERSION=v0.8.0

# Built without LLVM bitcode (only used for JIT) and without -march=native, so the image runs
# on any x86-64 or ARM server, not only the one that built it.
RUN apk add --no-cache --virtual .build-deps git build-base \
 && git clone --branch "$PGVECTOR_VERSION" --depth 1 https://github.com/pgvector/pgvector.git /tmp/pgvector \
 && cd /tmp/pgvector \
 && make OPTFLAGS="" with_llvm=no \
 && make install with_llvm=no \
 && cd / && rm -rf /tmp/pgvector \
 && apk del .build-deps
