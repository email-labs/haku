-- The schema of one Instance Database. Every ID is a prefixed TypeID minted by the writer.

CREATE TABLE mail_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    address TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    change_counter INTEGER NOT NULL DEFAULT 0 CHECK (change_counter >= 0),
    -- Keeps UIDVALIDITY increasing when a Mailbox is deleted and created again.
    last_uid_validity INTEGER NOT NULL DEFAULT 0,
    storage_usage INTEGER NOT NULL DEFAULT 0
        CHECK (typeof(storage_usage) = 'integer' AND storage_usage >= 0)
);

CREATE TABLE mailboxes (
    id TEXT PRIMARY KEY NOT NULL,
    mail_account_id TEXT NOT NULL REFERENCES mail_accounts (id),
    name TEXT NOT NULL,
    parent_id TEXT REFERENCES mailboxes (id),
    role TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    is_subscribed INTEGER NOT NULL DEFAULT 1 CHECK (is_subscribed IN (0, 1)),
    uid_validity INTEGER NOT NULL DEFAULT (unixepoch()) CHECK (uid_validity > 0),
    uid_next INTEGER NOT NULL DEFAULT 1 CHECK (uid_next > 0),
    UNIQUE (mail_account_id, role)
);
CREATE UNIQUE INDEX mailboxes_by_parent_and_name
    ON mailboxes (mail_account_id, coalesce(parent_id, ''), name);

-- IMAP subscriptions, which outlive a deleted Mailbox.
CREATE TABLE subscriptions (
    mail_account_id TEXT NOT NULL REFERENCES mail_accounts (id),
    name TEXT NOT NULL,
    PRIMARY KEY (mail_account_id, name)
);

CREATE TABLE messages (
    id TEXT PRIMARY KEY NOT NULL,
    mail_account_id TEXT NOT NULL REFERENCES mail_accounts (id),
    thread_id TEXT NOT NULL,
    message_object TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size >= 0),
    received_at INTEGER NOT NULL,
    subject TEXT,
    base_subject TEXT NOT NULL,
    header_message_id TEXT,
    -- Recognises a message a sender delivers again after a partial failure.
    delivery_fingerprint TEXT,
    imap_envelope BLOB,
    imap_body_structure BLOB
);
CREATE INDEX messages_by_thread ON messages (mail_account_id, thread_id);
CREATE INDEX messages_by_delivery_fingerprint
    ON messages (mail_account_id, delivery_fingerprint, received_at);

-- Every Message-ID a message carries: its own, In-Reply-To and References.
CREATE TABLE message_thread_keys (
    mail_account_id TEXT NOT NULL REFERENCES mail_accounts (id),
    header_message_id TEXT NOT NULL,
    message_id TEXT NOT NULL REFERENCES messages (id),
    PRIMARY KEY (mail_account_id, header_message_id, message_id)
);

CREATE TABLE mailbox_messages (
    mailbox_id TEXT NOT NULL REFERENCES mailboxes (id),
    message_id TEXT NOT NULL REFERENCES messages (id),
    uid INTEGER NOT NULL CHECK (uid > 0),
    change INTEGER NOT NULL CHECK (change > 0),
    -- IMAP's \Deleted is set per Mailbox.
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    PRIMARY KEY (mailbox_id, uid),
    UNIQUE (mailbox_id, message_id)
);

CREATE TABLE message_keywords (
    message_id TEXT NOT NULL REFERENCES messages (id),
    keyword TEXT NOT NULL COLLATE NOCASE,
    PRIMARY KEY (message_id, keyword)
);

-- Decoded headers and the Date header's calendar date, for SEARCH in plain SQL.
CREATE TABLE message_headers (
    message_id TEXT NOT NULL REFERENCES messages (id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (message_id, position)
);
CREATE INDEX message_headers_by_name ON message_headers (name, message_id);

CREATE TABLE message_sent_dates (
    message_id TEXT PRIMARY KEY NOT NULL REFERENCES messages (id),
    sent_date TEXT NOT NULL
);

-- What each change did, so /changes can tell created objects from updated ones and
-- Mailbox/changes can return updatedProperties when only counts changed (RFC 8621 section 2.2).
CREATE TABLE changes (
    mail_account_id TEXT NOT NULL REFERENCES mail_accounts (id),
    change INTEGER NOT NULL CHECK (change > 0),
    data_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'updated'
        CHECK (kind IN ('created', 'updated', 'counts', 'destroyed')),
    PRIMARY KEY (mail_account_id, change, data_type, entity_id)
);

-- JMAP blobs uploaded but not yet referenced by a Message.
CREATE TABLE uploads (
    mail_account_id TEXT NOT NULL REFERENCES mail_accounts (id),
    blob_id TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size >= 0),
    media_type TEXT NOT NULL,
    uploaded_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (mail_account_id, blob_id)
);
CREATE INDEX uploads_by_expiry ON uploads (expires_at);

-- The DKIM mode each domain signs with. Provider-managed is the default, so a
-- domain without a row is provider-managed.
CREATE TABLE dkim_domains (
    domain TEXT PRIMARY KEY NOT NULL CHECK (domain <> ''),
    mode TEXT NOT NULL DEFAULT 'provider_managed'
        CHECK (mode IN ('provider_managed', 'haku_managed'))
);

-- A selector is never deleted, so its name stays reserved for its domain.
-- Private keys are kept only while the selector is pending or active, sealed
-- with the key-encryption key named by kek_id.
CREATE TABLE dkim_selectors (
    id INTEGER PRIMARY KEY,
    domain TEXT NOT NULL REFERENCES dkim_domains (domain),
    name TEXT NOT NULL CHECK (name <> ''),
    algorithm TEXT NOT NULL DEFAULT 'rsa_2048' CHECK (algorithm IN ('rsa_2048')),
    state TEXT NOT NULL CHECK (state IN ('pending', 'active', 'retiring', 'revoked', 'removed')),
    public_key_spki_der BLOB NOT NULL,
    private_key_nonce BLOB,
    private_key_ciphertext BLOB,
    kek_id TEXT,
    created_at INTEGER NOT NULL,
    activated_at INTEGER,
    retired_at INTEGER,
    revoked_at INTEGER,
    removed_at INTEGER,
    remove_dns_after INTEGER,
    UNIQUE (domain, name),
    CHECK ((private_key_nonce IS NULL) = (private_key_ciphertext IS NULL)),
    CHECK ((private_key_ciphertext IS NULL) = (kek_id IS NULL)),
    CHECK ((state IN ('pending', 'active')) = (private_key_ciphertext IS NOT NULL)),
    CHECK (state NOT IN ('retiring', 'revoked', 'removed') OR remove_dns_after IS NOT NULL)
);

-- At most one pending and one active selector per domain.
CREATE UNIQUE INDEX dkim_selectors_one_pending ON dkim_selectors (domain) WHERE state = 'pending';
CREATE UNIQUE INDEX dkim_selectors_one_active ON dkim_selectors (domain) WHERE state = 'active';

-- Delivery and the Instance quota outlive a removed Mail Account.
CREATE TABLE submissions (
    id TEXT PRIMARY KEY NOT NULL,
    mail_account_id TEXT NOT NULL,
    envelope_sender TEXT NOT NULL,
    message_object TEXT NOT NULL,
    message_size INTEGER NOT NULL CHECK (message_size > 0),
    has_8bit_body INTEGER NOT NULL CHECK (has_8bit_body IN (0, 1)),
    -- Only an outbound copy signed by Compute is eligible for the Haku relay.
    haku_dkim_signed INTEGER NOT NULL DEFAULT 0 CHECK (haku_dkim_signed IN (0, 1)),
    accepted_at INTEGER NOT NULL,
    recipient_count INTEGER NOT NULL CHECK (recipient_count BETWEEN 1 AND 100),
    -- What Worker reports about delivery, applied by version.
    status_version INTEGER NOT NULL DEFAULT 0 CHECK (status_version >= 0),
    delivery_ended_at INTEGER,
    -- Identify the Message in a failure notice, and are cleared once delivery has ended.
    original_message_id TEXT,
    original_subject TEXT
);
CREATE INDEX submissions_by_time ON submissions (accepted_at);
CREATE INDEX submissions_by_account ON submissions (mail_account_id, accepted_at, id);
CREATE INDEX submissions_delivery_ended_at ON submissions (delivery_ended_at)
    WHERE delivery_ended_at IS NOT NULL;

CREATE TABLE submission_recipients (
    submission_id TEXT NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    address TEXT NOT NULL,
    delivery TEXT,
    -- Set with the notice and kept when the notice is deleted, so it is never written again.
    notice_email_id TEXT,
    PRIMARY KEY (submission_id, position),
    UNIQUE (submission_id, address)
);

-- Keeps JMAP's source IDs even when the client deletes the Email or Thread.
CREATE TABLE jmap_submissions (
    submission_id TEXT PRIMARY KEY NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
    email_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    created_change INTEGER NOT NULL CHECK (created_change > 0)
);

CREATE TABLE outbox (
    job_id TEXT PRIMARY KEY NOT NULL,
    submission_id TEXT NOT NULL UNIQUE REFERENCES submissions (id),
    flag_version INTEGER NOT NULL CHECK (flag_version > 0)
);
CREATE INDEX outbox_by_flag_version ON outbox (flag_version, job_id);

CREATE TABLE outbox_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    closed_through INTEGER NOT NULL CHECK (closed_through >= 0)
);
INSERT INTO outbox_state VALUES (1, 0);

-- The triggers below keep storage usage in step with the rows that reference Message Objects.
CREATE TABLE instance_storage_usage (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    bytes INTEGER NOT NULL CHECK (typeof(bytes) = 'integer' AND bytes >= 0)
);
INSERT INTO instance_storage_usage VALUES (1, 0);

CREATE TABLE message_object_references (
    message_object TEXT PRIMARY KEY NOT NULL,
    size INTEGER NOT NULL CHECK (size >= 0),
    reference_count INTEGER NOT NULL CHECK (reference_count >= 0)
);

CREATE TRIGGER storage_usage_new_object AFTER INSERT ON message_object_references
WHEN NEW.reference_count > 0
BEGIN
    UPDATE instance_storage_usage SET bytes = bytes + NEW.size;
END;

CREATE TRIGGER storage_usage_object_reference_changed
AFTER UPDATE OF reference_count ON message_object_references
WHEN (OLD.reference_count = 0) != (NEW.reference_count = 0)
BEGIN
    UPDATE instance_storage_usage
    SET bytes = bytes + CASE WHEN NEW.reference_count = 0 THEN -OLD.size ELSE NEW.size END;
END;

-- Charge the Message row once, irrespective of how many Mailboxes contain it.
CREATE TRIGGER storage_usage_message_added AFTER INSERT ON messages
BEGIN
    UPDATE mail_accounts SET storage_usage = storage_usage + NEW.size WHERE id = NEW.mail_account_id;
    INSERT INTO message_object_references VALUES (NEW.message_object, NEW.size, 1)
    ON CONFLICT (message_object) DO UPDATE SET reference_count = reference_count + 1;
END;

CREATE TRIGGER storage_usage_message_removed AFTER DELETE ON messages
BEGIN
    UPDATE mail_accounts SET storage_usage = storage_usage - OLD.size WHERE id = OLD.mail_account_id;
    UPDATE message_object_references SET reference_count = reference_count - 1
    WHERE message_object = OLD.message_object;
END;

-- Uploads keep their reference on refresh. Expiry removes the row and its reference together.
CREATE TRIGGER storage_usage_upload_added AFTER INSERT ON uploads
BEGIN
    INSERT INTO message_object_references VALUES (NEW.blob_id, NEW.size, 1)
    ON CONFLICT (message_object) DO UPDATE SET reference_count = reference_count + 1;
END;

CREATE TRIGGER storage_usage_upload_removed AFTER DELETE ON uploads
BEGIN
    UPDATE message_object_references SET reference_count = reference_count - 1
    WHERE message_object = OLD.blob_id;
END;

CREATE TRIGGER storage_usage_submission_added AFTER INSERT ON submissions
WHEN NEW.delivery_ended_at IS NULL
BEGIN
    INSERT INTO message_object_references VALUES (NEW.message_object, NEW.message_size, 1)
    ON CONFLICT (message_object) DO UPDATE SET reference_count = reference_count + 1;
END;

CREATE TRIGGER storage_usage_submission_ended AFTER UPDATE OF delivery_ended_at ON submissions
WHEN OLD.delivery_ended_at IS NULL AND NEW.delivery_ended_at IS NOT NULL
BEGIN
    UPDATE message_object_references SET reference_count = reference_count - 1
    WHERE message_object = OLD.message_object;
END;

CREATE TRIGGER storage_usage_pending_submission_removed AFTER DELETE ON submissions
WHEN OLD.delivery_ended_at IS NULL
BEGIN
    UPDATE message_object_references SET reference_count = reference_count - 1
    WHERE message_object = OLD.message_object;
END;

CREATE TRIGGER storage_usage_outbox_added AFTER INSERT ON outbox
BEGIN
    INSERT INTO message_object_references (message_object, size, reference_count)
    SELECT message_object, message_size, 1 FROM submissions WHERE id = NEW.submission_id
    ON CONFLICT (message_object) DO UPDATE SET reference_count = reference_count + 1;
END;

CREATE TRIGGER storage_usage_outbox_removed AFTER DELETE ON outbox
BEGIN
    UPDATE message_object_references SET reference_count = reference_count - 1
    WHERE message_object = (SELECT message_object FROM submissions WHERE id = OLD.submission_id);
END;
