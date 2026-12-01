CREATE TABLE accounts (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL,
 name TEXT NOT NULL, location TEXT NOT NULL, area TEXT NOT NULL, skills TEXT, details TEXT,
 company TEXT, website TEXT, cv TEXT, stripe_customer TEXT
);
--> statement-breakpoint
CREATE INDEX account_area ON accounts(role, area);
--> statement-breakpoint
CREATE TABLE sessions (token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX session_expiry ON sessions(expires);
--> statement-breakpoint
CREATE TABLE auth_limits (key TEXT PRIMARY KEY, expires INTEGER NOT NULL, attempts INTEGER NOT NULL);

