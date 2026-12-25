-- Index core JMAP change delta, received-time email ordering, and
-- per-Message Mailbox membership lookups.

CREATE INDEX changes_by_data_type
    ON changes (mail_account_id, data_type, change, entity_id, kind);

CREATE INDEX changes_created_by_entity
    ON changes (mail_account_id, data_type, entity_id, change)
    WHERE kind = 'created';

CREATE INDEX messages_by_received_at
    ON messages (mail_account_id, received_at DESC, id, thread_id);

CREATE INDEX mailbox_messages_by_message
    ON mailbox_messages (message_id, mailbox_id, uid, change);
