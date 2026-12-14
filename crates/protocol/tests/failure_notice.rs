//! The RFC 3464-style notice a sender gets for a recipient Haku stopped trying.

use haku_core::{
    delivery::{Outcome, RecipientDelivery, TerminalReason},
    email_address::EmailAddress,
    submission::SubmissionId,
};
use haku_protocol::notice::{FailureNotice, failure_notice};
use mail_parser::{Message, MessageParser};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

const SUBMISSION: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

fn rejected() -> RecipientDelivery {
    RecipientDelivery {
        outcome: Outcome::ConfirmedFailed,
        terminal_reason: Some(TerminalReason::PermanentFailure),
        stage: Some("rcpt".into()),
        reason: Some("rejected".into()),
        smtp_code: Some(550),
        enhanced_status: Some("5.1.1".into()),
        smtp_reply_summary: Some("No such user é".into()),
    }
}

fn parse(notice: &str) -> Result<Message<'_>> {
    Ok(MessageParser::new().parse(notice).ok_or("unparsable")?)
}

fn text_part(notice: &str) -> Result<String> {
    let message = parse(notice)?;
    Ok(message.body_text(0).ok_or("no text part")?.into_owned())
}

fn html_part(notice: &str) -> Result<String> {
    let message = parse(notice)?;
    Ok(message.body_html(0).ok_or("no HTML part")?.into_owned())
}

/// HTML text as a person sees it, for the entities the notice writes.
fn unescaped(html: &str) -> String {
    html.replace("\r\n", "")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

fn exhausted() -> RecipientDelivery {
    RecipientDelivery {
        outcome: Outcome::RetryExhausted,
        terminal_reason: Some(TerminalReason::RetryWindowExpired),
        stage: None,
        reason: None,
        smtp_code: None,
        enhanced_status: None,
        smtp_reply_summary: None,
    }
}

fn unconfirmed() -> RecipientDelivery {
    RecipientDelivery {
        outcome: Outcome::Unconfirmed,
        ..rejected()
    }
}

fn compose(delivery: &RecipientDelivery, subject: Option<&str>) -> Result<String> {
    let sender: EmailAddress = "sender@example.test".parse()?;
    let id: SubmissionId = SUBMISSION.parse()?;
    let recipient: EmailAddress = "gone@remote.test".parse()?;
    Ok(String::from_utf8(failure_notice(&FailureNotice {
        submission_id: id,
        position: 3,
        mail_account: &sender,
        recipient: &recipient,
        accepted_at: 1_700_000_000,
        created_at: 1_700_000_100,
        original_message_id: Some("original@example.test"),
        original_subject: subject,
        delivery,
    }))?)
}

#[test]
fn the_notice_is_a_delivery_report_naming_the_message_recipient_and_reason() -> Result<()> {
    let notice = compose(&rejected(), Some("Quarterly plan"))?;
    let message = parse(&notice)?;
    let content_type = message.content_type().ok_or("no Content-Type")?;
    assert_eq!(
        (
            content_type.ctype(),
            content_type.subtype(),
            content_type.attribute("report-type")
        ),
        ("multipart", Some("report"), Some("delivery-status"))
    );
    let parts: Vec<_> = message
        .parts()
        .skip(1)
        .filter_map(|part| part.content_type())
        .map(|kind| format!("{}/{}", kind.ctype(), kind.subtype().unwrap_or_default()))
        .collect();
    assert_eq!(
        parts,
        [
            "multipart/alternative",
            "text/plain",
            "text/html",
            "message/delivery-status"
        ]
    );
    assert_eq!(
        message.message_id(),
        Some(format!("{SUBMISSION}.3.notice@example.test").as_str())
    );
    for line in [
        "Auto-Submitted: auto-replied",
        "Reporting-MTA: dns; example.test",
        "X-Haku-Original-Message-ID: <original@example.test>",
        &format!("X-Haku-Submission-ID: {SUBMISSION}"),
        "Final-Recipient: rfc822; gone@remote.test",
        "Action: failed",
        "Status: 5.1.1",
        "Diagnostic-Code: smtp; 550 No such user ?",
        "Subject: Quarterly plan",
    ] {
        assert!(
            notice.lines().any(|found| found.trim() == line),
            "{line}\n{notice}"
        );
    }
    assert!(notice.ends_with("\r\n"));
    assert!(!notice.replace("\r\n", "").contains(['\r', '\n']));
    Ok(())
}

#[test]
fn an_unconfirmed_notice_says_the_recipient_may_have_the_message_before_suggesting_a_resend()
-> Result<()> {
    let notice = compose(&unconfirmed(), None)?;
    let text = text_part(&notice)?;
    let flat = text.replace("\r\n", " ");
    let may_have = flat.find("may already have it").ok_or("no warning")?;
    let resend = flat
        .find("before you send it again")
        .ok_or("no next step")?;
    assert!(may_have < resend, "{text}");
    assert!(text.starts_with("Delivery not confirmed\r\n"), "{text}");
    assert!(!text.contains("was not delivered"), "{text}");
    // A 5.x.x status would tell the sender's software the failure is certain.
    assert!(notice.contains("Status: 4.0.0\r\n"), "{notice}");
    Ok(())
}

#[test]
fn an_exhausted_retry_window_reports_expiry_without_a_server_reply() -> Result<()> {
    let notice = compose(&exhausted(), None)?;
    assert!(notice.contains("Status: 4.4.7\r\n"), "{notice}");
    assert!(!notice.contains("Diagnostic-Code"), "{notice}");
    let text = text_part(&notice)?;
    assert!(text.starts_with("Message not delivered\r\n"), "{text}");
    assert!(
        text.replace("\r\n", " ").contains("retry window ended"),
        "{text}"
    );
    assert!(!text.contains("Last server reply"), "{text}");
    Ok(())
}

#[test]
fn a_hostile_subject_cannot_add_lines_or_overrun_the_line_limit() -> Result<()> {
    let subject = format!("a\r\nStatus: 2.0.0\r\n{}", "é".repeat(2_000));
    let notice = compose(&rejected(), Some(&subject))?;
    assert!(!notice.lines().any(|line| line.starts_with("Status: 2.0.0")));
    assert!(notice.lines().all(|line| line.len() <= 998));
    Ok(())
}

#[test]
fn each_outcome_leads_with_its_own_summary_recipient_and_subject() -> Result<()> {
    let cases = [
        (rejected(), "Message rejected", "rejected this message"),
        (exhausted(), "Message not delivered", "retry window ended"),
        (
            unconfirmed(),
            "Delivery not confirmed",
            "could not confirm whether the message arrived",
        ),
    ];
    for (delivery, headline, explanation) in cases {
        let notice = compose(&delivery, Some("Quarterly plan"))?;
        let text = text_part(&notice)?;
        assert!(
            text.starts_with(&format!(
                "{headline}\r\nRecipient: gone@remote.test\r\nSubject: Quarterly plan\r\n"
            )),
            "{text}"
        );
        assert!(text.replace("\r\n", " ").contains(explanation), "{text}");
        // The technical report comes after the summary.
        assert!(
            text.find("What to do next") < text.find("Details"),
            "{text}"
        );
        assert!(text.find("Details") < text.find("Reference:"), "{text}");
        let html = unescaped(&html_part(&notice)?);
        assert!(html.contains(headline), "{html}");
        assert!(html.contains(explanation), "{html}");
    }
    Ok(())
}

#[test]
fn the_text_and_html_parts_carry_the_same_facts() -> Result<()> {
    for delivery in [rejected(), exhausted(), unconfirmed()] {
        let notice = compose(&delivery, Some("Plan & \"budget\" <draft>"))?;
        let text = text_part(&notice)?;
        let html = unescaped(&html_part(&notice)?);
        let rows: Vec<(&str, &str)> = text
            .lines()
            .filter_map(|line| line.split_once(": "))
            .collect();
        assert!(rows.len() >= 4, "{text}");
        for (label, value) in rows {
            assert!(html.contains(label), "{label}\n{html}");
            assert!(html.contains(value), "{label}: {value}\n{html}");
        }
        // The outcome and the next step are the same sentences in both.
        let prose: Vec<String> = text
            .split("\r\n\r\n")
            .map(|paragraph| {
                paragraph
                    .lines()
                    .filter(|line| {
                        !line.contains(": ") && !["What to do next", "Details"].contains(line)
                    })
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .filter(|paragraph| paragraph.len() > 40)
            .collect();
        assert_eq!(prose.len(), 2, "{text}");
        for paragraph in prose {
            assert!(html.contains(&paragraph), "{paragraph}\n{html}");
        }
        for heading in ["What to do next", "Details"] {
            assert!(html.contains(heading), "{heading}\n{html}");
        }
    }
    Ok(())
}

#[test]
fn the_html_escapes_every_value_and_loads_nothing_remote() -> Result<()> {
    let subject = "<script>alert(1)</script> \"x\" & 'y'";
    let notice = compose(&rejected(), Some(subject))?;
    let html = html_part(&notice)?;
    assert!(!html.contains("<script"), "{html}");
    assert!(
        html.contains("&lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &amp; &#39;y&#39;"),
        "{html}"
    );
    // The same subject stays readable in the plain-text part.
    assert!(text_part(&notice)?.contains(&format!("Subject: {subject}")));
    for remote in [
        "http://", "https://", "<img", "<link", "<script", "url(", "@import",
    ] {
        assert!(!html.contains(remote), "{remote}\n{html}");
    }
    assert!(!html.contains("Haku") && !html.contains("haku"), "{html}");
    assert!(!text_part(&notice)?.contains("Haku"));
    Ok(())
}

#[test]
fn the_html_follows_the_ui_tokens_in_light_and_dark_mode() -> Result<()> {
    let html = html_part(&compose(&rejected(), Some("Plan"))?)?;
    for needle in [
        "'CommitMono'",
        "<meta name=\"color-scheme\" content=\"light dark\">",
        "color-scheme: light dark",
        "@media (prefers-color-scheme: dark)",
        "name=\"viewport\"",
        "max-width:560px",
        "border-radius:0",
        "#fafafa",
        "#09090b",
        "#b91c1c",
        "#ff5f5f",
    ] {
        assert!(html.contains(needle), "{needle}\n{html}");
    }
    assert!(!html.contains("box-shadow"), "{html}");
    let caution = html_part(&compose(&unconfirmed(), None)?)?;
    assert!(caution.contains("#9a6008"), "{caution}");
    assert!(
        !caution.contains("border-left:4px solid #b91c1c"),
        "{caution}"
    );
    Ok(())
}

#[test]
fn a_long_subject_of_quotes_stays_within_the_line_limit_in_both_parts() -> Result<()> {
    let notice = compose(&rejected(), Some(&"'".repeat(2_000)))?;
    assert!(notice.lines().all(|line| line.len() <= 998));
    assert!(html_part(&notice)?.contains("&#39;"));
    Ok(())
}

#[test]
fn both_parts_end_with_the_technical_information_and_the_status_part_is_an_attachment() -> Result<()>
{
    let notice = compose(&rejected(), Some("Plan"))?;
    let text = text_part(&notice)?;
    let html = unescaped(&html_part(&notice)?);
    for part in [&text, &html] {
        let section = part
            .split("Technical information")
            .nth(1)
            .ok_or("no technical information")?;
        for field in [
            "Reporting-MTA: dns; example.test",
            "Final-Recipient: rfc822; gone@remote.test",
            "Action: failed",
            "Status: 5.1.1",
            "Diagnostic-Code: smtp; 550 No such user",
        ] {
            assert!(section.contains(field), "{field}\n{part}");
        }
        assert!(!section.contains("X-Haku"), "{part}");
    }
    assert!(
        notice.contains(
            "Content-Type: message/delivery-status\r\nContent-Disposition: attachment\r\n"
        ),
        "{notice}"
    );
    Ok(())
}
