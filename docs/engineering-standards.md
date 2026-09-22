# Engineering Standards

Follow these on every task. If a requirement conflicts with one of them, say so before proceeding.

## 1. Data design
- One value per field (first_name and last_name, never full_name).
- Store facts, not derived values (date_of_birth, not age; compute totals and ages on read).
- Store each fact once. Use foreign keys instead of copying data (3NF).
- Use correct data types: dates as dates, money as integers in the smallest unit or DECIMAL (never float), phone numbers as strings.
- Enforce integrity in the database itself: NOT NULL, UNIQUE, CHECK, foreign keys.
- Store all timestamps in UTC. Convert only when displaying.
- Use soft deletes (deleted_at) for business records. Add created_at and updated_at to every table.
- Use UUIDs or non-guessable IDs for anything exposed publicly.
- All schema changes go through versioned migrations. Never edit the database by hand.

## 2. Input validation
- Validate on the client for convenience and on the server for security. Never trust the client.
- Validate type, length, format and range. Reject bad input early, whitelist rather than blacklist.
- Normalize input (trim whitespace, lowercase emails, standardize phone formats).

## 3. Error handling and UX
- Error messages say what went wrong and how to fix it ("Password must be 8 to 64 characters and include a number", not "Password is short").
- Show requirements upfront, before the user makes the mistake.
- Exception: login and password reset errors stay vague ("Invalid email or password") so attackers cannot learn which accounts exist.
- Show system status: loading states, progress, success confirmations.
- Never show stack traces or internal errors to users. Log them internally.
- Fail gracefully. The app should degrade, not crash.
- Confirm before destructive actions. Make actions reversible where possible.
- Sensible defaults, consistent patterns, mobile-first, accessible (WCAG basics: contrast, labels, keyboard use).

## 4. Security
- Hash passwords with bcrypt or argon2. Never store or log plain text.
- Use parameterized queries only (prevents SQL injection). Escape output (prevents XSS).
- Least privilege: role-based access control, checked on the server for every request.
- Secrets live in environment variables, never in code or Git.
- HTTPS everywhere. Rate-limit login and sensitive endpoints. Add CSRF protection.
- Keep sessions and tokens short-lived. Support logout and revocation.
- Collect only the data you need (data minimization). Encrypt sensitive data at rest.
- Keep an audit log of sensitive actions (who, what, when).
- Follow OWASP Top 10. Comply with the Ghana Data Protection Act, 2012 (Act 843) when handling personal data.

## 5. Architecture
- Separate concerns: UI, business logic, data access and configuration live in separate layers.
- DRY (no duplicated logic), KISS (simplest thing that works), YAGNI (do not build unrequested features).
- Small functions with one responsibility. Descriptive names. No magic numbers.
- Configuration through environment files, not hardcoded values.
- Design for change: depend on interfaces, not concrete implementations.
- Make critical operations idempotent (a retried payment must not charge twice) and wrap multi-step writes in transactions.

## 6. APIs
- RESTful, consistent naming, versioned (/api/v1).
- Correct HTTP status codes and one consistent error format: { "error": { "code", "message", "fields" } }.
- Paginate all list endpoints. Support filtering and sorting.
- Validate every request body. Document every endpoint (OpenAPI).

## 7. Reliability and performance
- Index columns used in WHERE, JOIN and ORDER BY. Avoid N+1 queries.
- Cache only when measured to be needed.
- Use timeouts and retries with backoff for external calls.
- Structured logging with levels (info, warn, error) and request IDs. Never log secrets or personal data.
- Health check endpoint. Automated backups with tested restores.

## 8. Testing and quality
- Unit tests for business logic, integration tests for API and database, end-to-end tests for critical flows.
- Test edge cases: empty input, huge input, duplicates, invalid dates, concurrent requests.
- Linting and formatting enforced. No dead code, no unused dependencies.
- Every change must pass the tests before it is considered done.

## 9. Workflow and documentation
- README covers setup, environment variables, how to run, how to test.
- Small focused commits with clear messages. Feature branches, reviewed merges.
- Comments explain why, not what.
- Before writing code for a new feature: state the plan, the tables affected and the edge cases. After: list what changed and how to verify it.
