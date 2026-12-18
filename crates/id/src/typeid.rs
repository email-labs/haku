//! The TypeID text form: a type prefix, `_`, and 128 bits in 26 base32 characters.
//!
//! [TypeID specification 0.3](https://github.com/jetify-com/typeid/tree/main/spec)

use std::fmt;

use uuid::Uuid;

use crate::ParseIdError;

/// The base32 alphabet of a TypeID suffix: Crockford's, lowercase only.
const ALPHABET: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";

/// Characters in a TypeID suffix: 128 bits with two leading zero bits, in 5-bit groups.
const SUFFIX_LENGTH: usize = 26;

/// Longest TypeID prefix the specification allows.
const MAX_PREFIX_LENGTH: usize = 63;

/// Bits each base32 character carries.
const BITS_PER_CHARACTER: usize = 5;

/// Why text is not a TypeID.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Malformed {
    /// The prefix breaks the specification's `[a-z]([a-z_]*[a-z])?` rule or is too long.
    Prefix,
    /// The text is an ID with no prefix, read as a type of ID that has one.
    MissingPrefix,
    /// The text has a `_` separator but nothing before it.
    EmptyPrefix,
    /// The suffix is not 26 characters of the alphabet, or it exceeds 128 bits.
    Suffix,
    /// The prefix is valid but names another type of ID.
    WrongPrefix,
}

/// Whether `prefix` is a valid TypeID prefix. The empty prefix is valid.
#[must_use]
pub const fn is_valid_prefix(prefix: &str) -> bool {
    let bytes = prefix.as_bytes();
    if bytes.is_empty() {
        return true;
    }
    if bytes.len() > MAX_PREFIX_LENGTH
        || !bytes[0].is_ascii_lowercase()
        || !bytes[bytes.len() - 1].is_ascii_lowercase()
    {
        return false;
    }
    let mut index = 0;
    while index < bytes.len() {
        if !(bytes[index].is_ascii_lowercase() || bytes[index] == b'_') {
            return false;
        }
        index += 1;
    }
    true
}

/// Splits a TypeID into its prefix and the UUID its suffix encodes.
///
/// # Errors
///
/// Returns an error when the text is not a TypeID.
pub fn decode(text: &str) -> Result<(&str, Uuid), ParseIdError> {
    parse(text).map_err(|reason| ParseIdError::new(None, reason))
}

/// `uuid` as a TypeID with `prefix`, or `None` when the prefix is invalid.
#[must_use]
pub fn encode(prefix: &str, uuid: Uuid) -> Option<String> {
    is_valid_prefix(prefix).then(|| {
        let suffix = encode_suffix(uuid);
        if prefix.is_empty() {
            suffix.as_str().to_owned()
        } else {
            format!("{prefix}_{}", suffix.as_str())
        }
    })
}

/// Checks that `text` is a TypeID and decodes its prefix and UUID.
fn parse(text: &str) -> Result<(&str, Uuid), Malformed> {
    let (prefix, suffix) = match text.rsplit_once('_') {
        Some(("", _)) => return Err(Malformed::EmptyPrefix),
        Some((prefix, suffix)) => (prefix, suffix),
        None => ("", text),
    };
    if !is_valid_prefix(prefix) {
        return Err(Malformed::Prefix);
    }
    Ok((prefix, decode_suffix(suffix)?))
}

/// The UUID in a TypeID whose prefix must be `expected`.
pub(crate) fn decode_with_prefix(text: &str, expected: &str) -> Result<Uuid, Malformed> {
    let (prefix, uuid) = parse(text)?;
    if prefix == expected {
        Ok(uuid)
    } else if prefix.is_empty() {
        Err(Malformed::MissingPrefix)
    } else {
        Err(Malformed::WrongPrefix)
    }
}

fn decode_suffix(suffix: &str) -> Result<Uuid, Malformed> {
    let bytes = suffix.as_bytes();
    // A first character above `7` would need more than 128 bits.
    if bytes.len() != SUFFIX_LENGTH || bytes[0] > b'7' {
        return Err(Malformed::Suffix);
    }
    let mut value: u128 = 0;
    for &character in bytes {
        let digit = ALPHABET
            .iter()
            .position(|&symbol| symbol == character)
            .ok_or(Malformed::Suffix)?;
        value = (value << BITS_PER_CHARACTER) | u128::from(digit_value(digit));
    }
    Ok(Uuid::from_u128(value))
}

/// A base32 digit's value; the alphabet has 32 entries, so it always fits.
fn digit_value(digit: usize) -> u8 {
    u8::try_from(digit).expect("a position in the 32-symbol alphabet fits in a byte")
}

/// Writes `uuid` as a TypeID with `prefix`, which must be valid.
pub(crate) fn write(formatter: &mut fmt::Formatter<'_>, prefix: &str, uuid: Uuid) -> fmt::Result {
    if !prefix.is_empty() {
        formatter.write_str(prefix)?;
        formatter.write_str("_")?;
    }
    formatter.write_str(encode_suffix(uuid).as_str())
}

/// The 26-character suffix of `uuid`.
fn encode_suffix(uuid: Uuid) -> Suffix {
    let value = uuid.as_u128();
    let mut characters = [0; SUFFIX_LENGTH];
    for (index, character) in characters.iter_mut().enumerate() {
        let shift = BITS_PER_CHARACTER * (SUFFIX_LENGTH - 1 - index);
        let digit =
            usize::try_from((value >> shift) & 0b1_1111).expect("a 5-bit group fits in usize");
        *character = ALPHABET[digit];
    }
    Suffix(characters)
}

/// An encoded suffix, kept on the stack.
#[derive(Clone, Copy, Debug)]
struct Suffix([u8; SUFFIX_LENGTH]);

impl Suffix {
    /// The suffix as text.
    fn as_str(&self) -> &str {
        std::str::from_utf8(&self.0).expect("the base32 alphabet is ASCII")
    }
}

/// A version 7 UUID (RFC 9562 section 5.7): 48 bits of Unix milliseconds, the version, 74 of the
/// random bits and the variant. Built by hand so it needs no `uuid` feature.
pub(crate) const fn uuid_v7(unix_millis: u64, random: [u8; 10]) -> Uuid {
    let time = unix_millis.to_be_bytes();
    Uuid::from_bytes([
        time[2],
        time[3],
        time[4],
        time[5],
        time[6],
        time[7],
        0x70 | (random[0] & 0x0f),
        random[1],
        0x80 | (random[2] & 0x3f),
        random[3],
        random[4],
        random[5],
        random[6],
        random[7],
        random[8],
        random[9],
    ])
}
