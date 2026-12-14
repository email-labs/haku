//! The failure notice Haku stores in the sender's INBOX: an RFC 3464-style delivery report. Its
//! readable part is a `multipart/alternative` of plain text and HTML, both rendered from one
//! [`Report`], followed by a structured status part. It names the original Message and never
//! carries its body.

use std::fmt;

use haku_core::{
    delivery::{Outcome, RecipientDelivery},
    email_address::EmailAddress,
    submission::SubmissionId,
};

/// Longest piece of the original Message's headers quoted in a notice, in characters. Four bytes
/// each still fits RFC 5322's line limit of 998.
const QUOTED_LIMIT: usize = 200;

/// What one notice reports.
pub struct FailureNotice<'a> {
    /// The Submission that carried the original Message.
    pub submission_id: SubmissionId,
    /// Place of the recipient in the Submission's envelope.
    pub position: u32,
    /// The submitting Mail Account, which receives the notice.
    pub mail_account: &'a EmailAddress,
    /// The recipient Haku stopped trying.
    pub recipient: &'a EmailAddress,
    /// When the Submission was accepted, in Unix seconds.
    pub accepted_at: i64,
    /// When the notice was written, in Unix seconds.
    pub created_at: i64,
    /// The original `Message-ID`, without angle brackets.
    pub original_message_id: Option<&'a str>,
    /// The original decoded `Subject`.
    pub original_subject: Option<&'a str>,
    /// How delivery ended.
    pub delivery: &'a RecipientDelivery,
}

impl fmt::Debug for FailureNotice<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("FailureNotice")
            .field("submission_id", &self.submission_id)
            .field("position", &self.position)
            .finish_non_exhaustive()
    }
}

/// Writes the notice. Its `Message-ID` is the same for every copy written for this Submission and
/// recipient.
///
/// # Panics
///
/// Panics if the outcome of `notice.delivery` is one that [`Outcome::needs_failure_notice`] rejects.
#[must_use]
pub fn failure_notice(notice: &FailureNotice<'_>) -> Vec<u8> {
    let FailureNotice {
        submission_id,
        position,
        mail_account,
        ..
    } = notice;
    let domain = mail_account.domain();
    let boundary = format!("haku-notice-{submission_id}-{position}");
    let alternative = format!("{boundary}-readable");
    let subject = if notice.delivery.outcome == Outcome::Unconfirmed {
        "Delivery unconfirmed"
    } else {
        "Delivery failed"
    };
    let date = rfc822(notice.created_at);
    let status_fields = delivery_status(notice, domain);
    let report = Report::new(notice, &status_fields);
    let text = report.text();
    let html = report.html();
    let status = block(&status_fields);
    format!(
        "From: Mail Delivery System <mailer-daemon@{domain}>\r\n\
         To: <{mail_account}>\r\n\
         Subject: {subject}\r\n\
         Date: {date}\r\n\
         Message-ID: <{submission_id}.{position}.notice@{domain}>\r\n\
         Auto-Submitted: auto-replied\r\n\
         MIME-Version: 1.0\r\n\
         Content-Type: multipart/report; report-type=delivery-status;\r\n\
         \tboundary=\"{boundary}\"\r\n\
         \r\n\
         --{boundary}\r\n\
         Content-Type: multipart/alternative;\r\n\
         \tboundary=\"{alternative}\"\r\n\
         \r\n\
         --{alternative}\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         Content-Transfer-Encoding: 8bit\r\n\
         \r\n\
         {text}\
         --{alternative}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Transfer-Encoding: 8bit\r\n\
         \r\n\
         {html}\
         --{alternative}--\r\n\
         \r\n\
         --{boundary}\r\n\
         Content-Type: message/delivery-status\r\n\
         Content-Disposition: attachment\r\n\
         \r\n\
         {status}\
         --{boundary}--\r\n"
    )
    .into_bytes()
}

/// How a notice is coloured: colour only carries meaning.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Tone {
    /// The message was not delivered.
    Failure,
    /// The outcome is uncertain, or nothing has ended yet.
    Caution,
}

/// What a notice says, with every value already redacted. The plain-text and HTML parts are both
/// rendered from it, so redaction happens once and the two parts cannot disagree.
struct Report {
    tone: Tone,
    headline: &'static str,
    /// The recipient, the original `Subject` and anything else that names the message.
    message: Vec<(&'static str, String)>,
    explanation: &'static str,
    next_step: &'static str,
    /// The rows below the summary: the reference that finds the Submission.
    details: Vec<(&'static str, String)>,
    /// The standard fields of the `message/delivery-status` part, shown again under "Technical
    /// information" because clients keep that part as an attachment. The `X-` fields are left
    /// out: their values are already under the details, and their names would brand the notice.
    technical: Vec<String>,
}

/// The fixed copy for one outcome.
struct Summary {
    tone: Tone,
    headline: &'static str,
    explanation: &'static str,
    next_step: &'static str,
}

impl Summary {
    /// # Panics
    ///
    /// Panics for an outcome that [`Outcome::needs_failure_notice`] rejects: only the caller can
    /// know it asked for a notice nobody is owed.
    fn of(outcome: Outcome) -> Self {
        match outcome {
            Outcome::ConfirmedFailed => Self {
                tone: Tone::Failure,
                headline: "Message rejected",
                explanation: "The recipient's server rejected this message, so it was not delivered. It will not be tried again.",
                next_step: "Check the address and the server reply below. If the message is still needed, fix the cause and send it again.",
            },
            Outcome::RetryExhausted => Self {
                tone: Tone::Failure,
                headline: "Message not delivered",
                explanation: "The recipient's server did not accept this message before the retry window ended, so it was not delivered. It will not be tried again.",
                next_step: "You can send the message again. If it keeps failing, check the address or reach the recipient another way.",
            },
            Outcome::Unconfirmed => Self {
                tone: Tone::Caution,
                headline: "Delivery not confirmed",
                explanation: "An attempt ended without a clear answer from the recipient's server, so we could not confirm whether the message arrived. The recipient may already have it.",
                next_step: "Ask the recipient whether they received it before you send it again. Sending it again may create a duplicate.",
            },
            Outcome::AcceptedByRemote
            | Outcome::TemporaryFailed
            | Outcome::DeferredNotReady
            | Outcome::RelaySaturated
            | Outcome::HandoffUnconfirmedRetrying => {
                unreachable!("a notice is written only when `needs_failure_notice` holds")
            }
        }
    }
}

impl Report {
    fn new(notice: &FailureNotice<'_>, status_fields: &[String]) -> Self {
        let delivery = notice.delivery;
        let Summary {
            tone,
            headline,
            explanation,
            next_step,
        } = Summary::of(delivery.outcome);
        let mut message = vec![("Recipient", notice.recipient.to_string())];
        if let Some(subject) = notice.original_subject {
            message.push(("Subject", quoted(subject)));
        }
        let details = vec![("Reference", notice.submission_id.to_string())];
        Self {
            tone,
            headline,
            message,
            explanation,
            next_step,
            details,
            technical: status_fields
                .iter()
                .filter(|field| !field.is_empty() && !field.starts_with("X-"))
                .cloned()
                .collect(),
        }
    }

    /// The plain-text part: the summary first, then the technical details.
    fn text(&self) -> String {
        let rows = |rows: &[(&str, String)]| {
            rows.iter()
                .map(|(label, value)| format!("{label}: {value}"))
                .collect::<Vec<_>>()
        };
        let mut lines = vec![self.headline.to_owned()];
        lines.extend(rows(&self.message));
        lines.extend([
            String::new(),
            wrapped(self.explanation),
            String::new(),
            "What to do next".to_owned(),
            wrapped(self.next_step),
            String::new(),
            "Details".to_owned(),
        ]);
        lines.extend(rows(&self.details));
        lines.extend([String::new(), "Technical information".to_owned()]);
        lines.extend(self.technical.iter().cloned());
        block(&lines)
    }

    /// The HTML part. Styles are inline, because mail clients ignore the UI library's CSS, and the
    /// values are the `@haku/ui` tokens. The only `<style>` rules are the dark-mode overrides.
    fn html(&self) -> String {
        let (accent, class) = match self.tone {
            Tone::Failure => (light::DESTRUCTIVE, "destructive"),
            Tone::Caution => (light::WARNING, "warning"),
        };
        let rows = |rows: &[(&str, String)], size: &str| {
            rows.iter()
                .map(|(label, value)| {
                    format!(
                        "<div style=\"margin:0 0 10px 0;\">\r\n\
                         <div class=\"muted-text\" style=\"font-size:12px;line-height:16px;color:{};\">{label}</div>\r\n\
                         <div style=\"font-size:{size};line-height:20px;overflow-wrap:anywhere;word-break:break-word;\">{}</div>\r\n\
                         </div>\r\n",
                        light::MUTED_FOREGROUND,
                        escape_html(value),
                    )
                })
                .collect::<Vec<_>>()
                .concat()
        };
        let heading = |text: &str| {
            format!(
                "<div class=\"muted-text\" style=\"margin:0 0 10px 0;font-size:12px;line-height:16px;letter-spacing:0.2em;text-transform:uppercase;color:{};\">{text}</div>\r\n",
                light::MUTED_FOREGROUND,
            )
        };
        let headline = escape_html(self.headline);
        let explanation = escape_html(self.explanation);
        let next_step = escape_html(self.next_step);
        let message = rows(&self.message, "14px");
        let details = rows(&self.details, "12px");
        let next_heading = heading("What to do next");
        let details_heading = heading("Details");
        let technical = self.technical_html(&heading("Technical information"));
        format!(
            "<!DOCTYPE html>\r\n\
             <html lang=\"en\">\r\n\
             <head>\r\n\
             <meta charset=\"utf-8\">\r\n\
             <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\r\n\
             <meta name=\"color-scheme\" content=\"light dark\">\r\n\
             <meta name=\"supported-color-schemes\" content=\"light dark\">\r\n\
             <title>{headline}</title>\r\n\
             <style>\r\n\
             :root {{ color-scheme: light dark; supported-color-schemes: light dark; }}\r\n\
             @media (prefers-color-scheme: dark) {{\r\n\
             .page {{ background-color: {dark_background} !important; color: {dark_foreground} !important; }}\r\n\
             .card {{ background-color: {dark_card} !important; border-color: {dark_border} !important; }}\r\n\
             .panel {{ background-color: {dark_muted} !important; border-color: {dark_border} !important; }}\r\n\
             .rule {{ border-color: {dark_border} !important; }}\r\n\
             .muted-text {{ color: {dark_muted_foreground} !important; }}\r\n\
             .destructive {{ color: {dark_destructive} !important; border-color: {dark_destructive} !important; }}\r\n\
             .warning {{ color: {dark_warning} !important; border-color: {dark_warning} !important; }}\r\n\
             }}\r\n\
             </style>\r\n\
             </head>\r\n\
             <body class=\"page\" style=\"margin:0;padding:0;background-color:{background};color:{foreground};font-family:{FONT};\">\r\n\
             <table role=\"presentation\" class=\"page\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"width:100%;background-color:{background};color:{foreground};\">\r\n\
             <tr><td align=\"center\" style=\"padding:16px;\">\r\n\
             <table role=\"presentation\" class=\"card\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"width:100%;max-width:560px;background-color:{card};border:1px solid {border};border-radius:0;\">\r\n\
             <tr><td style=\"padding:20px;font-family:{FONT};color:inherit;\">\r\n\
             <div class=\"{class}\" style=\"margin:0 0 16px 0;padding:0 0 0 12px;border-left:4px solid {accent};color:{accent};font-size:16px;line-height:24px;font-weight:bold;letter-spacing:0.2em;text-transform:uppercase;\">{headline}</div>\r\n\
             {message}\
             <div class=\"rule\" style=\"margin:6px 0 16px 0;border-top:1px solid {border};font-size:0;line-height:0;\">&nbsp;</div>\r\n\
             <div style=\"margin:0 0 16px 0;font-size:14px;line-height:22px;\">{explanation}</div>\r\n\
             {next_heading}\
             <div style=\"margin:0 0 16px 0;font-size:14px;line-height:22px;\">{next_step}</div>\r\n\
             <div class=\"panel rule\" style=\"padding:12px 12px 2px 12px;background-color:{muted};border:1px solid {border};border-radius:0;\">\r\n\
             {details_heading}\
             {details}\
             </div>\r\n\
             {technical}\
             </td></tr>\r\n\
             </table>\r\n\
             </td></tr>\r\n\
             </table>\r\n\
             </body>\r\n\
             </html>\r\n",
            background = light::BACKGROUND,
            foreground = light::FOREGROUND,
            card = light::CARD,
            muted = light::MUTED,
            border = light::BORDER,
            dark_background = dark::BACKGROUND,
            dark_foreground = dark::FOREGROUND,
            dark_card = dark::CARD,
            dark_muted = dark::MUTED,
            dark_muted_foreground = dark::MUTED_FOREGROUND,
            dark_border = dark::BORDER,
            dark_destructive = dark::DESTRUCTIVE,
            dark_warning = dark::WARNING,
        )
    }
}

impl Report {
    /// The "Technical information" panel: the delivery-status fields, one to a line.
    fn technical_html(&self, heading: &str) -> String {
        let fields = self
            .technical
            .iter()
            .map(|field| escape_html(field))
            .collect::<Vec<_>>()
            .join("<br>\r\n");
        format!(
            "<div class=\"panel rule\" style=\"margin:16px 0 0 0;padding:12px;background-color:{muted};border:1px solid {border};border-radius:0;\">\r\n\
             {heading}\
             <div class=\"muted-text\" style=\"font-size:12px;line-height:18px;color:{muted_foreground};overflow-wrap:anywhere;word-break:break-word;\">{fields}</div>\r\n\
             </div>\r\n",
            muted = light::MUTED,
            border = light::BORDER,
            muted_foreground = light::MUTED_FOREGROUND,
        )
    }
}

/// The `@haku/ui` tokens for light mode, copied from `packages/ui/src/styles/globals.css`.
mod light {
    pub(super) const BACKGROUND: &str = "#fafafa";
    pub(super) const FOREGROUND: &str = "#0e0e11";
    pub(super) const CARD: &str = "#ffffff";
    pub(super) const MUTED: &str = "#f0f0f3";
    pub(super) const MUTED_FOREGROUND: &str = "#5a5a66";
    pub(super) const BORDER: &str = "#e2e2e8";
    pub(super) const DESTRUCTIVE: &str = "#b91c1c";
    pub(super) const WARNING: &str = "#9a6008";
}

/// The `@haku/ui` tokens for dark mode, copied from `packages/ui/src/styles/globals.css`.
mod dark {
    pub(super) const BACKGROUND: &str = "#09090b";
    pub(super) const FOREGROUND: &str = "#ececf1";
    pub(super) const CARD: &str = "#0e0e11";
    pub(super) const MUTED: &str = "#15151a";
    pub(super) const MUTED_FOREGROUND: &str = "#8a8a96";
    pub(super) const BORDER: &str = "#24242b";
    pub(super) const DESTRUCTIVE: &str = "#ff5f5f";
    pub(super) const WARNING: &str = "#f5b544";
}

/// `CommitMono` first, since remote fonts cannot load in a mail client.
const FONT: &str = "'CommitMono','Commit Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/// Longest run of bytes an escaped value puts on one line, so the part stays under RFC 5322's
/// limit of 998 whatever the markup around it.
const HTML_FOLD: usize = 700;

/// Text safe inside HTML. A value is one run, so it is folded with a line break, which HTML reads
/// as a space, rather than left to pass the line limit.
fn escape_html(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    let mut line = 0;
    for character in value.chars() {
        let mut buffer = [0; 4];
        let piece = match character {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            '"' => "&quot;",
            '\'' => "&#39;",
            other => other.encode_utf8(&mut buffer),
        };
        if line + piece.len() > HTML_FOLD {
            escaped.push_str("\r\n");
            line = 0;
        }
        escaped.push_str(piece);
        line += piece.len();
    }
    escaped
}

/// Longest line of copy in the plain-text part, in bytes. It leaves room under RFC 5322's
/// recommended 78 characters a line (section 2.1.1) for clients that quote the notice in a reply.
const TEXT_WIDTH: usize = 72;

/// Copy folded at word boundaries for a plain-text part.
fn wrapped(copy: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    for word in copy.split_whitespace() {
        match lines.last_mut() {
            Some(line) if line.len() + 1 + word.len() <= TEXT_WIDTH => {
                line.push(' ');
                line.push_str(word);
            }
            Some(_) | None => lines.push(word.to_owned()),
        }
    }
    lines.join("\r\n")
}

/// The `message/delivery-status` fields (RFC 3464 §2). `X-` fields name the original Message:
/// `Original-Envelope-Id` is reserved for an ID the sender supplied.
fn delivery_status(notice: &FailureNotice<'_>, domain: &str) -> Vec<String> {
    let mut lines = vec![
        format!("Reporting-MTA: dns; {domain}"),
        format!("Arrival-Date: {}", rfc822(notice.accepted_at)),
        format!("X-Haku-Submission-ID: {}", notice.submission_id),
    ];
    if let Some(message_id) = notice.original_message_id {
        lines.push(format!(
            "X-Haku-Original-Message-ID: <{}>",
            token(message_id)
        ));
    }
    let delivery = notice.delivery;
    lines.extend([
        String::new(),
        format!("Final-Recipient: rfc822; {}", notice.recipient),
        "Action: failed".to_owned(),
        format!("Status: {}", status_code(delivery)),
        format!("X-Haku-Outcome: {}", delivery.outcome.as_str()),
    ]);
    if let Some(reply) = server_reply(delivery) {
        lines.push(format!("Diagnostic-Code: smtp; {reply}"));
    }
    if let Some(reason) = &delivery.reason {
        lines.push(format!("X-Haku-Reason: {}", token(reason)));
    }
    lines
}

/// CRLF lines followed by the blank line that ends a block of fields.
fn block(lines: &[String]) -> String {
    format!("{}\r\n\r\n", lines.join("\r\n"))
}

/// A certain failure keeps the server's `5.x.x`. Everything else is a `4.x.x`, so software does
/// not read an uncertain ending as a certain one.
fn status_code(delivery: &RecipientDelivery) -> String {
    match delivery.outcome {
        Outcome::ConfirmedFailed => match &delivery.enhanced_status {
            Some(code) if code.starts_with("5.") => token(code),
            Some(_) | None => "5.0.0".to_owned(),
        },
        Outcome::RetryExhausted => "4.4.7".to_owned(),
        Outcome::Unconfirmed
        | Outcome::AcceptedByRemote
        | Outcome::TemporaryFailed
        | Outcome::DeferredNotReady
        | Outcome::RelaySaturated
        | Outcome::HandoffUnconfirmedRetrying => "4.0.0".to_owned(),
    }
}

/// The SMTP code and redacted summary of the last reply, if a server sent one.
fn server_reply(delivery: &RecipientDelivery) -> Option<String> {
    let code = delivery.smtp_code?;
    Some(match &delivery.smtp_reply_summary {
        Some(summary) => format!("{code} {}", ascii(summary)),
        None => code.to_string(),
    })
}

fn rfc822(timestamp: i64) -> String {
    mail_parser::DateTime::from_timestamp(timestamp).to_rfc822()
}

/// One line of readable text: control characters become spaces.
fn quoted(value: &str) -> String {
    value
        .chars()
        .take(QUOTED_LIMIT)
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect()
}

/// Printable ASCII for the structured part.
fn ascii(value: &str) -> String {
    quoted(value)
        .chars()
        .map(|character| if character.is_ascii() { character } else { '?' })
        .collect()
}

/// A value with no spaces or line breaks, for identifiers and codes.
fn token(value: &str) -> String {
    value
        .chars()
        .filter(char::is_ascii_graphic)
        .take(QUOTED_LIMIT)
        .collect()
}
