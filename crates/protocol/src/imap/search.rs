//! Translating IMAP `SEARCH` criteria into portable metadata and header filters.

use haku_core::{imap::MailboxSearch, message::Uid};
use imap_types::{core::AString, search::SearchKey};

use haku_core::imap::MailboxContents;

use super::{date::parse_naive_date, mailbox::resolve};

/// Unsupported `SEARCH` criterion (such as full-text body search).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct UnsupportedSearch;

/// Converts an IMAP `SEARCH` key list into [`MailboxSearch`].
pub(super) fn compile_search(
    snapshot: &MailboxContents,
    criteria: &[SearchKey<'_>],
) -> Result<MailboxSearch, UnsupportedSearch> {
    if criteria.len() == 1 {
        return compile_key(snapshot, &criteria[0]);
    }
    let compiled = criteria
        .iter()
        .map(|key| compile_key(snapshot, key))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(MailboxSearch::And(compiled))
}

fn compile_key(
    snapshot: &MailboxContents,
    key: &SearchKey<'_>,
) -> Result<MailboxSearch, UnsupportedSearch> {
    match key {
        SearchKey::And(keys) => compile_and(snapshot, keys.as_ref()),
        SearchKey::Or(left, right) => Ok(MailboxSearch::Or(
            Box::new(compile_key(snapshot, left)?),
            Box::new(compile_key(snapshot, right)?),
        )),
        SearchKey::Not(inner) => Ok(MailboxSearch::Not(Box::new(compile_key(snapshot, inner)?))),
        SearchKey::SequenceSet(set) => Ok(resolve_uids(snapshot, set, false)),
        SearchKey::Uid(set) => Ok(resolve_uids(snapshot, set, true)),
        SearchKey::All | SearchKey::Old => Ok(MailboxSearch::All),
        SearchKey::Recent | SearchKey::New => Ok(MailboxSearch::Not(Box::new(MailboxSearch::All))),
        SearchKey::Answered => Ok(keyword_criteria("$answered", true)),
        SearchKey::Unanswered => Ok(keyword_criteria("$answered", false)),
        SearchKey::Deleted => Ok(MailboxSearch::Deleted(true)),
        SearchKey::Undeleted => Ok(MailboxSearch::Deleted(false)),
        SearchKey::Draft => Ok(keyword_criteria("$draft", true)),
        SearchKey::Undraft => Ok(keyword_criteria("$draft", false)),
        SearchKey::Flagged => Ok(keyword_criteria("$flagged", true)),
        SearchKey::Unflagged => Ok(keyword_criteria("$flagged", false)),
        SearchKey::Seen => Ok(keyword_criteria("$seen", true)),
        SearchKey::Unseen => Ok(keyword_criteria("$seen", false)),
        SearchKey::Keyword(atom) => Ok(keyword_criteria(atom_str(atom)?, true)),
        SearchKey::Unkeyword(atom) => Ok(keyword_criteria(atom_str(atom)?, false)),
        SearchKey::Larger(size) => Ok(MailboxSearch::Larger(u64::from(*size))),
        SearchKey::Smaller(size) => Ok(MailboxSearch::Smaller(u64::from(*size))),
        SearchKey::Before(date) => Ok(MailboxSearch::ReceivedBefore(naive_date(date)?.1)),
        SearchKey::On(date) => {
            let (_, start, end) = naive_date(date)?;
            Ok(MailboxSearch::ReceivedOn { start, end })
        }
        SearchKey::Since(date) => Ok(MailboxSearch::ReceivedSince(naive_date(date)?.1)),
        SearchKey::SentBefore(date) => Ok(MailboxSearch::SentBefore(naive_date(date)?.0)),
        SearchKey::SentOn(date) => Ok(MailboxSearch::SentOn(naive_date(date)?.0)),
        SearchKey::SentSince(date) => Ok(MailboxSearch::SentSince(naive_date(date)?.0)),
        SearchKey::From(value) => header_criteria("from", value),
        SearchKey::To(value) => header_criteria("to", value),
        SearchKey::Cc(value) => header_criteria("cc", value),
        SearchKey::Bcc(value) => header_criteria("bcc", value),
        SearchKey::Subject(value) => header_criteria("subject", value),
        SearchKey::Header(name, value) => Ok(MailboxSearch::Header {
            name: astring_str(name)?,
            value: astring_str(value)?,
        }),
        SearchKey::Body(_) | SearchKey::Text(_) => Err(UnsupportedSearch),
    }
}

fn compile_and(
    snapshot: &MailboxContents,
    keys: &[SearchKey<'_>],
) -> Result<MailboxSearch, UnsupportedSearch> {
    let compiled = keys
        .iter()
        .map(|sub| compile_key(snapshot, sub))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(MailboxSearch::And(compiled))
}

fn resolve_uids(
    snapshot: &MailboxContents,
    set: &imap_types::sequence::SequenceSet,
    uid: bool,
) -> MailboxSearch {
    let uids: Vec<Uid> = resolve(snapshot, set, uid)
        .into_iter()
        .map(|target| target.message.uid)
        .collect();
    MailboxSearch::UidRanges(collapse_uid_ranges(&uids))
}

fn keyword_criteria(name: &str, present: bool) -> MailboxSearch {
    MailboxSearch::Keyword {
        keyword: name.to_owned(),
        present,
    }
}

fn atom_str<'a>(atom: &'a imap_types::core::Atom<'_>) -> Result<&'a str, UnsupportedSearch> {
    std::str::from_utf8(atom.as_ref().as_bytes()).map_err(|_utf8| UnsupportedSearch)
}

fn astring_str(value: &AString<'_>) -> Result<String, UnsupportedSearch> {
    std::str::from_utf8(value.as_ref())
        .map(str::to_owned)
        .map_err(|_utf8| UnsupportedSearch)
}

fn naive_date(
    date: &imap_types::datetime::NaiveDate,
) -> Result<(String, i64, i64), UnsupportedSearch> {
    parse_naive_date(date).ok_or(UnsupportedSearch)
}

fn header_criteria(name: &str, value: &AString<'_>) -> Result<MailboxSearch, UnsupportedSearch> {
    Ok(MailboxSearch::Header {
        name: name.to_owned(),
        value: astring_str(value)?,
    })
}

/// Collapses sorted UIDs into inclusive `(start, end)` ranges.
pub(super) fn collapse_uid_ranges(uids: &[Uid]) -> Vec<(u32, u32)> {
    let mut ranges: Vec<(u32, u32)> = Vec::new();
    for &uid in uids {
        let value = uid.get();
        if let Some((_, end)) = ranges.last_mut()
            && *end + 1 == value
        {
            *end = value;
            continue;
        }
        ranges.push((value, value));
    }
    ranges
}

/// Formats UIDs as an RFC 4315 `uid-set` (collapsing consecutive runs with `:`).
pub(super) fn format_uid_set(uids: &[Uid]) -> String {
    collapse_uid_ranges(uids)
        .into_iter()
        .map(|(start, end)| {
            if start == end {
                start.to_string()
            } else {
                format!("{start}:{end}")
            }
        })
        .collect::<Vec<_>>()
        .join(",")
}
