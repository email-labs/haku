ALTER TABLE mail_accounts ADD COLUMN storage_usage INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(storage_usage) = 'integer' AND storage_usage >= 0);
UPDATE mail_accounts SET storage_usage = coalesce(
    (SELECT sum(size) FROM messages WHERE mail_account_id = mail_accounts.id), 0
);

CREATE TABLE instance_storage_usage (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    bytes INTEGER NOT NULL CHECK (typeof(bytes) = 'integer' AND bytes >= 0)
);

CREATE TABLE message_object_references (
    message_object TEXT PRIMARY KEY NOT NULL,
    size INTEGER NOT NULL CHECK (size >= 0),
    reference_count INTEGER NOT NULL CHECK (reference_count >= 0)
);

DELETE FROM uploads WHERE expires_at <= unixepoch();

INSERT INTO message_object_references (message_object, size, reference_count)
SELECT message_object, max(size), count(*)
FROM (
    SELECT message_object, size FROM messages
    UNION ALL SELECT blob_id, size FROM uploads
    UNION ALL SELECT message_object, message_size FROM submissions WHERE delivery_ended_at IS NULL
    UNION ALL SELECT s.message_object, s.message_size FROM outbox o JOIN submissions s ON s.id = o.submission_id
)
GROUP BY message_object;
INSERT INTO instance_storage_usage VALUES (
    1, (SELECT coalesce(sum(size), 0) FROM message_object_references)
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
