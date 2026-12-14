# Provider-agnostic Instance Databases, with PostgreSQL as an optional backend

Each Instance's mail metadata lives in its own Instance Database. SQLite is the preferred backend. Cloudflare D1, Turso and PostgreSQL are equal managed backends behind the same storage interface. Haku must not depend on any one provider, and some platforms have no safe home for SQLite: AWS Lambda can only reach SQLite over EFS, where file locking is unreliable and would break the serialization guarantee in [ADR 0008](0008-instance-database-is-the-serialization-point.md). PostgreSQL lets a Deployment Template such as AWS keep every Instance Database inside one provider.

On PostgreSQL, each Instance Database is its own schema in a shared database. That keeps each Instance's data as separate as a SQLite file would, without one database per Instance.

## Considered Options

- **SQLite, D1 and Turso only (the previous decision)**: it kept one SQL dialect, but it left AWS with only Turso (a second vendor) or SQLite on EFS (unsafe).
- **One PostgreSQL database per Instance**: this isolates Instances best, but it is expensive on RDS and uses up connections as Instances grow.
- **Shared PostgreSQL tables with an `instance_id` column**: this is the simplest to run, but a single missing filter exposes another Instance's mail, and it removes the Instance Database as the point that serializes writes.

## Consequences

- The storage interface is limited to what every backend supports: domain-level operations, atomic conditional writes, and the UID and change counter guards from [ADR 0008](0008-instance-database-is-the-serialization-point.md) and [ADR 0011](0011-one-change-counter-per-mail-account.md). Provider-specific features stay inside adapters.
- PostgreSQL has its own migrations, which must match the SQLite-compatible schema. Migrations run once for each Instance schema.
- Every managed backend must be validated for dynamic per-Instance access, transaction semantics, latency, limits and migrations before it is used in production.
