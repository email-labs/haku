//! Google Postmaster `Feedback-ID` attribution headers and RFC 5965 ARF complaint parsing.
//!
//! Haku Cloud prepends a `Feedback-ID` header at Relay handoff (outside the DKIM signed
//! header set) so mailbox-provider Abuse Reporting Format (ARF) feedback loops can be
//! attributed back to the originating Instance without exposing PII or email addresses.

use std::fmt;

use uuid::Uuid;

use super::IpPool;

/// Header name defined by the Google Postmaster Tools Feedback Loop specification.
pub const FEEDBACK_ID_HEADER_NAME: &str = "Feedback-ID";

/// Default mail-type token emitted in Haku Relay `Feedback-ID` headers.
pub const RELAY_MAIL_TYPE: &str = "mail";

/// Default sender-identifier token emitted in Haku Relay `Feedback-ID` headers.
pub const RELAY_SENDER_ID: &str = "haku";

/// Maximum length in ASCII bytes of a single colon-delimited `Feedback-ID` token.
///
/// Sized above a canonical UUID (36 bytes) while keeping header lines bounded per the
/// Google Postmaster Tools Feedback Loop specification.
pub const FEEDBACK_ID_MAX_TOKEN_LEN: usize = 64;

/// Maximum total length in ASCII bytes of a `Feedback-ID` header value.
///
/// Bounds the four colon-separated tokens to a compact single-line header value.
pub const FEEDBACK_ID_MAX_VALUE_LEN: usize = 255;

/// Expected number of colon-delimited fields in a Haku `Feedback-ID` header value.
const FEEDBACK_ID_FIELD_COUNT: usize = 4;

/// Validated `Feedback-ID` value in Google Postmaster Tools format:
/// `<instance_id>:<pool_or_tag>:<mail_type>:<sender_id>`.
///
/// Every token contains only ASCII alphanumeric characters, hyphens, or underscores,
/// ensuring no PII or email addresses can appear in the header.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeedbackId {
    instance_id: Uuid,
    pool_or_tag: String,
    mail_type: String,
    sender_id: String,
}

/// Validation failure while constructing a [`FeedbackId`].
#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error)]
#[error("invalid Feedback-ID value")]
pub struct FeedbackIdError {
    #[source]
    source: FeedbackIdErrorKind,
}

#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error)]
enum FeedbackIdErrorKind {
    #[error("Feedback-ID token must not be empty")]
    EmptyToken,
    #[error("Feedback-ID token exceeds {FEEDBACK_ID_MAX_TOKEN_LEN} ASCII bytes")]
    TokenTooLong,
    #[error("Feedback-ID token may contain only ASCII letters, digits, hyphens, and underscores")]
    InvalidTokenCharacter,
    #[error("Feedback-ID header value exceeds {FEEDBACK_ID_MAX_VALUE_LEN} ASCII bytes")]
    ValueTooLong,
}

impl FeedbackId {
    /// Constructs a validated `Feedback-ID` from its four colon-delimited components.
    ///
    /// # Errors
    ///
    /// Returns [`FeedbackIdError`] if any token is empty, exceeds
    /// [`FEEDBACK_ID_MAX_TOKEN_LEN`], contains characters outside `[A-Za-z0-9_-]`,
    /// or causes the combined header value to exceed [`FEEDBACK_ID_MAX_VALUE_LEN`].
    pub fn new(
        instance_id: Uuid,
        pool_or_tag: impl Into<String>,
        mail_type: impl Into<String>,
        sender_id: impl Into<String>,
    ) -> Result<Self, FeedbackIdError> {
        let pool_or_tag = pool_or_tag.into();
        let mail_type = mail_type.into();
        let sender_id = sender_id.into();

        validate_token(&pool_or_tag)?;
        validate_token(&mail_type)?;
        validate_token(&sender_id)?;

        // Canonical hyphenated UUID is always 36 ASCII bytes, plus 3 ':' separators.
        let total_len = uuid::fmt::Hyphenated::LENGTH
            + (FEEDBACK_ID_FIELD_COUNT - 1)
            + pool_or_tag.len()
            + mail_type.len()
            + sender_id.len();
        if total_len > FEEDBACK_ID_MAX_VALUE_LEN {
            return Err(FeedbackIdError {
                source: FeedbackIdErrorKind::ValueTooLong,
            });
        }

        Ok(Self {
            instance_id,
            pool_or_tag,
            mail_type,
            sender_id,
        })
    }

    /// Builds the standard Relay `Feedback-ID` for an Instance and its assigned IP pool:
    /// `<instance_id>:<pool>:mail:haku`.
    #[must_use]
    pub fn for_relay(instance_id: Uuid, pool: IpPool) -> Self {
        Self {
            instance_id,
            pool_or_tag: pool.as_str().to_owned(),
            mail_type: RELAY_MAIL_TYPE.to_owned(),
            sender_id: RELAY_SENDER_ID.to_owned(),
        }
    }

    /// Originating Instance identifier encoded in the first token.
    #[must_use]
    pub const fn instance_id(&self) -> Uuid {
        self.instance_id
    }

    /// IP pool or domain hash tag encoded in the second token.
    #[must_use]
    pub fn pool_or_tag(&self) -> &str {
        &self.pool_or_tag
    }

    /// Mail type encoded in the third token.
    #[must_use]
    pub fn mail_type(&self) -> &str {
        &self.mail_type
    }

    /// Sender identifier encoded in the fourth token.
    #[must_use]
    pub fn sender_id(&self) -> &str {
        &self.sender_id
    }

    /// Formats the complete header line without trailing CRLF:
    /// `Feedback-ID: <instance_id>:<pool_or_tag>:<mail_type>:<sender_id>`.
    #[must_use]
    pub fn format_header(&self) -> String {
        format!("{FEEDBACK_ID_HEADER_NAME}: {self}")
    }

    /// Parses a `Feedback-ID` header value (or full `Feedback-ID: ...` header line) and
    /// validates all four tokens.
    #[must_use]
    pub fn parse(header_value: &str) -> Option<Self> {
        let trimmed = strip_header_prefix(header_value.trim());
        if trimmed.len() > FEEDBACK_ID_MAX_VALUE_LEN {
            return None;
        }
        let mut parts = trimmed.split(':');
        let instance_str = parts.next()?;
        let pool_or_tag = parts.next()?;
        let mail_type = parts.next()?;
        let sender_id = parts.next()?;
        if parts.next().is_some() {
            return None;
        }
        let instance_id = Uuid::parse_str(instance_str).ok()?;
        Self::new(instance_id, pool_or_tag, mail_type, sender_id).ok()
    }
}

impl fmt::Display for FeedbackId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "{}:{}:{}:{}",
            self.instance_id, self.pool_or_tag, self.mail_type, self.sender_id
        )
    }
}

fn validate_token(token: &str) -> Result<(), FeedbackIdError> {
    if token.is_empty() {
        return Err(FeedbackIdError {
            source: FeedbackIdErrorKind::EmptyToken,
        });
    }
    if token.len() > FEEDBACK_ID_MAX_TOKEN_LEN {
        return Err(FeedbackIdError {
            source: FeedbackIdErrorKind::TokenTooLong,
        });
    }
    if !token
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err(FeedbackIdError {
            source: FeedbackIdErrorKind::InvalidTokenCharacter,
        });
    }
    Ok(())
}

fn strip_header_prefix(value: &str) -> &str {
    let prefix_len = FEEDBACK_ID_HEADER_NAME.len();
    if value.len() > prefix_len
        && value.is_char_boundary(prefix_len)
        && value[..prefix_len].eq_ignore_ascii_case(FEEDBACK_ID_HEADER_NAME)
        && value.as_bytes()[prefix_len] == b':'
    {
        return value[prefix_len + 1..].trim();
    }
    value
}

/// Returns true if the message's header block already contains a `Feedback-ID` header.
#[must_use]
pub fn has_feedback_id_header(raw_message: &[u8]) -> bool {
    let header_block = split_header_block_bytes(raw_message);
    for line in header_block.split(|&byte| byte == b'\n') {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if line.is_empty() || matches!(line[0], b' ' | b'\t') {
            continue;
        }
        if let Some(colon) = line.iter().position(|&byte| byte == b':')
            && line[..colon].eq_ignore_ascii_case(FEEDBACK_ID_HEADER_NAME.as_bytes())
        {
            return true;
        }
    }
    false
}

/// Prepends `Feedback-ID: ...\r\n` to `raw_message` unless a `Feedback-ID` header is
/// already present in the message's header block.
///
/// Preserves the original message bytes and CRLF line endings intact. Because Haku's DKIM
/// signatures do not sign `Feedback-ID`, prepending this header at Relay handoff preserves
/// DKIM validity.
#[must_use]
pub fn prepend_feedback_id_header(raw_message: &[u8], feedback_id: &FeedbackId) -> Vec<u8> {
    if has_feedback_id_header(raw_message) {
        return raw_message.to_vec();
    }
    let header_line = format!("{}\r\n", feedback_id.format_header());
    let mut output = Vec::with_capacity(header_line.len() + raw_message.len());
    output.extend_from_slice(header_line.as_bytes());
    output.extend_from_slice(raw_message);
    output
}

fn split_header_block_bytes(raw: &[u8]) -> &[u8] {
    if let Some(pos) = find_subslice(raw, b"\r\n\r\n") {
        return &raw[..pos];
    }
    if let Some(pos) = find_subslice(raw, b"\n\n") {
        return &raw[..pos];
    }
    raw
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// Failure while parsing an RFC 5965 Abuse Reporting Format (ARF) feedback report.
#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error)]
#[error("could not parse RFC 5965 ARF feedback report")]
pub struct ArfParseError {
    #[source]
    source: ArfParseErrorKind,
}

#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error)]
enum ArfParseErrorKind {
    #[error("missing top-level Content-Type header")]
    MissingContentType,
    #[error("message is not multipart/report with report-type=feedback-report")]
    NotFeedbackReport,
    #[error("multipart/report Content-Type header is missing a boundary parameter")]
    MissingBoundary,
    #[error("ARF report is missing a message/feedback-report MIME part")]
    MissingFeedbackReportPart,
    #[error("message/feedback-report part is missing a Feedback-Type field")]
    MissingFeedbackType,
}

impl ArfParseError {
    /// Returns true when the input is not a `multipart/report; report-type=feedback-report`.
    #[must_use]
    pub const fn is_not_feedback_report(&self) -> bool {
        matches!(
            self.source,
            ArfParseErrorKind::MissingContentType | ArfParseErrorKind::NotFeedbackReport
        )
    }

    /// Returns true when the `message/feedback-report` MIME part was absent.
    #[must_use]
    pub const fn is_missing_feedback_report(&self) -> bool {
        matches!(self.source, ArfParseErrorKind::MissingFeedbackReportPart)
    }

    /// Returns true when `Feedback-Type` was absent or empty in the report part.
    #[must_use]
    pub const fn is_missing_feedback_type(&self) -> bool {
        matches!(self.source, ArfParseErrorKind::MissingFeedbackType)
    }
}

/// Structured fields extracted from an RFC 5965 ARF `feedback-report` message.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ArfReport {
    /// Normalized lowercase `Feedback-Type` value (for example `"abuse"` or `"not-spam"`).
    pub feedback_type: String,
    /// `Original-Rcpt-To` address from the report part, trimmed of angle brackets if present.
    pub original_rcpt_to: Option<String>,
    /// `User-Agent` value from the report part, if present.
    pub user_agent: Option<String>,
    /// Parsed `Feedback-ID` from the attached original message or headers part, if valid.
    pub feedback_id: Option<FeedbackId>,
}

impl ArfReport {
    /// Returns true when `feedback_type` is `"abuse"` or `"fraud"` (RFC 5965 Section 7.3).
    #[must_use]
    pub fn is_abuse_complaint(&self) -> bool {
        matches!(self.feedback_type.as_str(), "abuse" | "fraud")
    }
}

/// Parses an RFC 5965 `multipart/report; report-type=feedback-report` message.
///
/// Extracts `Feedback-Type`, `Original-Rcpt-To`, and `User-Agent` from the
/// `message/feedback-report` part, and `Feedback-ID` from the attached `message/rfc822`
/// or `text/rfc822-headers` part when present.
///
/// # Errors
///
/// Returns [`ArfParseError`] if the message is not a valid ARF `multipart/report`,
/// lacks a MIME boundary, lacks a `message/feedback-report` part, or omits
/// `Feedback-Type`.
pub fn parse_arf_report(raw_arf: &[u8]) -> Result<ArfReport, ArfParseError> {
    let text = String::from_utf8_lossy(raw_arf);
    let (top_headers_raw, body) = split_headers_and_body(&text);
    let top_headers = parse_headers(top_headers_raw);

    let content_type = find_header(&top_headers, "content-type").ok_or(ArfParseError {
        source: ArfParseErrorKind::MissingContentType,
    })?;
    let boundary = parse_arf_boundary(content_type)?;

    let mut feedback_fields: Option<Vec<(String, String)>> = None;
    let mut feedback_id: Option<FeedbackId> = None;

    for part in split_multipart_parts(body, &boundary) {
        let (part_headers_raw, part_body) = split_headers_and_body(&part);
        let part_headers = parse_headers(part_headers_raw);
        let Some(part_ct) = find_header(&part_headers, "content-type") else {
            continue;
        };
        let media_type = media_type_of(part_ct);
        if media_type.eq_ignore_ascii_case("message/feedback-report") {
            let (fields_block, _) = split_headers_and_body(part_body);
            feedback_fields = Some(parse_headers(fields_block));
        } else if media_type.eq_ignore_ascii_case("message/rfc822")
            || media_type.eq_ignore_ascii_case("text/rfc822-headers")
        {
            let (orig_headers_raw, _) = split_headers_and_body(part_body);
            let orig_headers = parse_headers(orig_headers_raw);
            if let Some(raw_id) = find_header(&orig_headers, FEEDBACK_ID_HEADER_NAME) {
                feedback_id = FeedbackId::parse(raw_id);
            }
        }
    }

    let report_fields = feedback_fields.ok_or(ArfParseError {
        source: ArfParseErrorKind::MissingFeedbackReportPart,
    })?;
    let feedback_type = find_header(&report_fields, "feedback-type")
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty())
        .ok_or(ArfParseError {
            source: ArfParseErrorKind::MissingFeedbackType,
        })?;
    let original_rcpt_to = find_header(&report_fields, "original-rcpt-to")
        .map(clean_rcpt_address)
        .filter(|value| !value.is_empty());
    let user_agent = find_header(&report_fields, "user-agent")
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());

    Ok(ArfReport {
        feedback_type,
        original_rcpt_to,
        user_agent,
        feedback_id,
    })
}

fn parse_arf_boundary(content_type: &str) -> Result<String, ArfParseError> {
    if !media_type_of(content_type).eq_ignore_ascii_case("multipart/report") {
        return Err(ArfParseError {
            source: ArfParseErrorKind::NotFeedbackReport,
        });
    }
    let mut is_feedback_report = false;
    let mut boundary: Option<String> = None;

    for param in content_type.split(';').skip(1) {
        let Some((name, raw_value)) = param.split_once('=') else {
            continue;
        };
        let name = name.trim();
        let value = unquote(raw_value.trim());
        if name.eq_ignore_ascii_case("report-type") {
            is_feedback_report = value.eq_ignore_ascii_case("feedback-report");
        } else if name.eq_ignore_ascii_case("boundary") && !value.is_empty() {
            boundary = Some(value.to_owned());
        }
    }

    if !is_feedback_report {
        return Err(ArfParseError {
            source: ArfParseErrorKind::NotFeedbackReport,
        });
    }
    boundary.ok_or(ArfParseError {
        source: ArfParseErrorKind::MissingBoundary,
    })
}

fn media_type_of(content_type: &str) -> &str {
    content_type.split(';').next().map_or("", str::trim)
}

fn unquote(value: &str) -> &str {
    value
        .strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
        .unwrap_or(value)
}

fn clean_rcpt_address(value: &str) -> String {
    let trimmed = value.trim();
    trimmed
        .strip_prefix('<')
        .and_then(|rest| rest.strip_suffix('>'))
        .unwrap_or(trimmed)
        .trim()
        .to_owned()
}

fn split_headers_and_body(input: &str) -> (&str, &str) {
    if let Some(pos) = input.find("\r\n\r\n") {
        return (&input[..pos], &input[pos + 4..]);
    }
    if let Some(pos) = input.find("\n\n") {
        return (&input[..pos], &input[pos + 2..]);
    }
    (input, "")
}

/// Parses RFC 5322 headers into `(name, unfolded_value)` pairs.
fn parse_headers(header_block: &str) -> Vec<(String, String)> {
    let mut headers: Vec<(String, String)> = Vec::new();
    for raw_line in header_block.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if line.is_empty() {
            break;
        }
        if line.starts_with(' ') || line.starts_with('\t') {
            if let Some((_, value)) = headers.last_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_owned(), value.trim().to_owned()));
        }
    }
    headers
}

fn find_header<'a>(headers: &'a [(String, String)], target: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(target))
        .map(|(_, value)| value.as_str())
}

fn split_multipart_parts(body: &str, boundary: &str) -> Vec<String> {
    let delimiter = format!("--{boundary}");
    let closing = format!("--{boundary}--");
    let mut parts = Vec::new();
    let mut current: Option<String> = None;

    for raw_line in body.split_inclusive('\n') {
        let line = raw_line.trim_end_matches(['\r', '\n']);
        if line == closing {
            if let Some(part) = current.take() {
                parts.push(trim_trailing_line_ending(part));
            }
            break;
        }
        if line == delimiter {
            if let Some(part) = current.take() {
                parts.push(trim_trailing_line_ending(part));
            }
            current = Some(String::new());
            continue;
        }
        if let Some(buf) = current.as_mut() {
            buf.push_str(raw_line);
        }
    }

    parts
}

fn trim_trailing_line_ending(mut part: String) -> String {
    if part.ends_with("\r\n") {
        part.truncate(part.len() - 2);
    } else if part.ends_with('\n') {
        part.truncate(part.len() - 1);
    }
    part
}

#[cfg(test)]
mod tests {
    use std::fmt::Write as _;

    use uuid::Uuid;

    use crate::reputation::ProbationStage;

    use super::{
        FEEDBACK_ID_MAX_TOKEN_LEN, FeedbackId, IpPool, has_feedback_id_header, parse_arf_report,
        prepend_feedback_id_header,
    };

    fn sample_arf(
        feedback_type: &str,
        rcpt: Option<&str>,
        feedback_id_header: Option<&str>,
    ) -> Vec<u8> {
        let mut report_part = format!(
            "Feedback-Type: {feedback_type}\r\nUser-Agent: SyntheticFBL/1.0\r\nVersion: 1\r\n"
        );
        if let Some(address) = rcpt {
            write!(report_part, "Original-Rcpt-To: <{address}>\r\n")
                .expect("writing to an in-memory String cannot fail");
        }
        let mut orig_part = String::new();
        if let Some(header) = feedback_id_header {
            orig_part.push_str(header);
            orig_part.push_str("\r\n");
        }
        orig_part.push_str(
            "From: sender@example.test\r\nTo: rcpt@example.net\r\nSubject: Hello\r\n\r\nBody\r\n",
        );

        format!(
            "From: fbl@provider.example\r\n\
             To: abuse@haku.example\r\n\
             Subject: FW: Hello\r\n\
             MIME-Version: 1.0\r\n\
             Content-Type: multipart/report;\r\n\
             \x20report-type=feedback-report;\r\n\
             \x20boundary=\"arf-boundary-123\"\r\n\
             \r\n\
             --arf-boundary-123\r\n\
             Content-Type: text/plain; charset=\"us-ascii\"\r\n\
             \r\n\
             Synthetic abuse report.\r\n\
             --arf-boundary-123\r\n\
             Content-Type: message/feedback-report\r\n\
             \r\n\
             {report_part}\r\n\
             --arf-boundary-123\r\n\
             Content-Type: text/rfc822-headers\r\n\
             \r\n\
             {orig_part}\r\n\
             --arf-boundary-123--\r\n"
        )
        .into_bytes()
    }

    #[test]
    fn feedback_id_formats_and_round_trips_instance_id() {
        let instance_id = Uuid::new_v4();
        let id = FeedbackId::for_relay(instance_id, IpPool::Probation(ProbationStage::Stage1));

        let header = id.format_header();
        assert_eq!(
            header,
            format!("Feedback-ID: {instance_id}:probation_stage_1:mail:haku")
        );
        assert_eq!(FeedbackId::parse(&header), Some(id.clone()));
        assert_eq!(FeedbackId::parse(&id.to_string()), Some(id));
    }

    #[test]
    fn feedback_id_rejects_pii_invalid_chars_and_overlong_tokens() {
        let instance_id = Uuid::new_v4();
        // Email address / PII must be rejected because '@' and '.' are forbidden.
        assert!(FeedbackId::new(instance_id, "user@example.com", "mail", "haku").is_err());
        assert!(FeedbackId::new(instance_id, "", "mail", "haku").is_err());
        assert!(FeedbackId::new(instance_id, "pool", "mail\r\nBcc: x", "haku").is_err());

        let too_long = "a".repeat(FEEDBACK_ID_MAX_TOKEN_LEN + 1);
        assert!(FeedbackId::new(instance_id, too_long, "mail", "haku").is_err());

        assert_eq!(
            FeedbackId::parse(&format!("{instance_id}:user@example.com:mail:haku")),
            None
        );
        assert_eq!(FeedbackId::parse("not-a-uuid:standard:mail:haku"), None);
        assert_eq!(
            FeedbackId::parse(&format!("{instance_id}:standard:mail:haku:extra")),
            None
        );
    }

    #[test]
    fn prepend_feedback_id_header_is_idempotent_and_preserves_crlf_body() {
        let instance_id = Uuid::new_v4();
        let id = FeedbackId::for_relay(instance_id, IpPool::Standard);
        let original = b"DKIM-Signature: v=1; a=rsa-sha256\r\nFrom: a@example.test\r\n\r\nLine 1\r\nLine 2\r\n";

        let with_header = prepend_feedback_id_header(original, &id);
        let expected_prefix = format!("{}\r\n", id.format_header());
        assert!(with_header.starts_with(expected_prefix.as_bytes()));
        assert_eq!(&with_header[expected_prefix.len()..], original);
        assert!(has_feedback_id_header(&with_header));

        // Second prepend must not duplicate the header.
        let again = prepend_feedback_id_header(&with_header, &id);
        assert_eq!(again, with_header);
    }

    #[test]
    fn prepend_feedback_id_header_ignores_feedback_id_in_body() {
        let instance_id = Uuid::new_v4();
        let id = FeedbackId::for_relay(instance_id, IpPool::Dedicated);
        let original = b"From: a@example.test\r\n\r\nFeedback-ID: fake-in-body\r\n";

        assert!(!has_feedback_id_header(original));
        let with_header = prepend_feedback_id_header(original, &id);
        assert!(with_header.starts_with(format!("{}\r\n", id.format_header()).as_bytes()));
    }

    #[test]
    fn parse_arf_report_extracts_valid_abuse_complaint() {
        let instance_id = Uuid::new_v4();
        let expected_id = FeedbackId::for_relay(instance_id, IpPool::Standard);
        let raw = sample_arf(
            "abuse",
            Some("complainer@example.net"),
            Some(&expected_id.format_header()),
        );

        let report = parse_arf_report(&raw).expect("valid ARF abuse report must parse");
        assert!(report.is_abuse_complaint());
        assert_eq!(report.feedback_type, "abuse");
        assert_eq!(
            report.original_rcpt_to.as_deref(),
            Some("complainer@example.net")
        );
        assert_eq!(report.user_agent.as_deref(), Some("SyntheticFBL/1.0"));
        assert_eq!(report.feedback_id, Some(expected_id));
    }

    #[test]
    fn parse_arf_report_classifies_non_abuse_and_missing_feedback_id() {
        let instance_id = Uuid::new_v4();
        let expected_id = FeedbackId::for_relay(instance_id, IpPool::Standard);

        let not_spam = sample_arf(
            "not-spam",
            Some("user@example.net"),
            Some(&expected_id.format_header()),
        );
        let report = parse_arf_report(&not_spam).expect("valid non-abuse ARF report must parse");
        assert!(!report.is_abuse_complaint());
        assert_eq!(report.feedback_type, "not-spam");

        let unattributed = sample_arf("fraud", Some("user@example.net"), None);
        let fraud_report =
            parse_arf_report(&unattributed).expect("ARF report without Feedback-ID must parse");
        assert!(fraud_report.is_abuse_complaint());
        assert_eq!(fraud_report.feedback_id, None);
    }

    #[test]
    fn parse_arf_report_rejects_malformed_inputs() {
        let plain = b"From: a@example.test\r\nContent-Type: text/plain\r\n\r\nhello\r\n";
        let err = parse_arf_report(plain).expect_err("plain text is not an ARF report");
        assert!(err.is_not_feedback_report());

        let missing_report_part = b"Content-Type: multipart/report; report-type=feedback-report; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nhi\r\n--b--\r\n";
        let err = parse_arf_report(missing_report_part)
            .expect_err("ARF without message/feedback-report must fail");
        assert!(err.is_missing_feedback_report());

        let missing_type = b"Content-Type: multipart/report; report-type=feedback-report; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: message/feedback-report\r\n\r\nUser-Agent: Test/1.0\r\n--b--\r\n";
        let err = parse_arf_report(missing_type).expect_err("ARF without Feedback-Type must fail");
        assert!(err.is_missing_feedback_type());
    }
}
