//! S3 Signature Version 4 for requests with an empty query and a hashed body.

use std::{collections::BTreeMap, io, time::SystemTime};

use hmac::{Hmac, KeyInit, Mac};
use reqwest::{
    Method, Url,
    header::{AUTHORIZATION, HeaderMap, HeaderValue},
};
use secrecy::{ExposeSecret, SecretString};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;

use crate::message_storage::hex;

use super::Region;

/// Algorithm identifier in the `SigV4` authorization header and string to sign.
const ALGORITHM: &str = "AWS4-HMAC-SHA256";

#[derive(Debug)]
pub(super) struct Signer {
    region: Region,
    access_key: SecretString,
    secret_key: SecretString,
    session_token: Option<SecretString>,
    now: fn() -> SystemTime,
}

impl Signer {
    pub(super) fn new(
        region: Region,
        access_key: SecretString,
        secret_key: SecretString,
        session_token: Option<SecretString>,
        now: fn() -> SystemTime,
    ) -> Self {
        Self {
            region,
            access_key,
            secret_key,
            session_token,
            now,
        }
    }

    pub(super) fn headers(
        &self,
        method: &Method,
        url: &Url,
        payload: &str,
        create_once: bool,
    ) -> io::Result<HeaderMap> {
        let now = OffsetDateTime::from((self.now)());
        let date = format!(
            "{:04}{:02}{:02}",
            now.year(),
            u8::from(now.month()),
            now.day()
        );
        let timestamp = format!(
            "{date}T{:02}{:02}{:02}Z",
            now.hour(),
            now.minute(),
            now.second()
        );
        let host = url.authority();
        let mut canonical = BTreeMap::from([
            ("host", host),
            ("x-amz-content-sha256", payload),
            ("x-amz-date", timestamp.as_str()),
        ]);
        if create_once {
            canonical.insert("if-none-match", "*");
        }
        if let Some(token) = &self.session_token {
            canonical.insert("x-amz-security-token", token.expose_secret());
        }

        let signed = canonical.keys().copied().collect::<Vec<_>>().join(";");
        let mut header_lines = String::new();
        for (name, value) in &canonical {
            header_lines.push_str(name);
            header_lines.push(':');
            header_lines.push_str(value);
            header_lines.push('\n');
        }
        let request = format!(
            "{method}\n{}\n\n{header_lines}\n{signed}\n{payload}",
            canonical_path(url)?
        );
        let signature = self.signature(&request, &date, &timestamp);
        let scope = format!("{date}/{}/s3/aws4_request", self.region.0);
        let authorization = format!(
            "{ALGORITHM} Credential={}/{scope},SignedHeaders={signed},Signature={signature}",
            self.access_key.expose_secret(),
        );

        let mut headers = HeaderMap::new();
        for (name, value) in canonical {
            headers.insert(name, header_value(value, name == "x-amz-security-token")?);
        }
        headers.insert(AUTHORIZATION, header_value(&authorization, true)?);
        Ok(headers)
    }

    fn signature(&self, request: &str, date: &str, timestamp: &str) -> String {
        let scope = format!("{date}/{}/s3/aws4_request", self.region.0);
        let request_hash = hex(&Sha256::digest(request));
        let to_sign = format!("{ALGORITHM}\n{timestamp}\n{scope}\n{request_hash}");
        let secret = SecretString::from(format!("AWS4{}", self.secret_key.expose_secret()));
        let mut key = hmac(secret.expose_secret().as_bytes(), date);
        for component in [self.region.0.as_str(), "s3", "aws4_request"] {
            key = hmac(&key, component);
        }
        hex(&hmac(&key, &to_sign))
    }
}

fn canonical_path(url: &Url) -> io::Result<&str> {
    let path = url.path();
    if path.bytes().all(|byte| {
        byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/')
    }) {
        Ok(path)
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "S3 Message Storage paths must contain only unreserved URI characters and separators.",
        ))
    }
}

fn hmac(key: &[u8], message: &str) -> [u8; 32] {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts keys of any length");
    mac.update(message.as_bytes());
    mac.finalize().into_bytes().into()
}

fn header_value(value: &str, sensitive: bool) -> io::Result<HeaderValue> {
    let mut header = HeaderValue::from_str(value)
        .map_err(|cause| io::Error::other(SigningHeaderError(cause)))?;
    header.set_sensitive(sensitive);
    Ok(header)
}

#[derive(Debug, thiserror::Error)]
#[error("Could not encode an S3 Message Storage signing header.")]
struct SigningHeaderError(#[source] reqwest::header::InvalidHeaderValue);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::message_storage::s3::EMPTY_SHA256;

    #[test]
    fn signatures_match_aws_s3_examples() {
        // https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html
        let signer = Signer::new(
            Region("us-east-1".into()),
            SecretString::from("AKIAIOSFODNN7EXAMPLE"),
            SecretString::from("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
            None,
            || SystemTime::UNIX_EPOCH,
        );
        let date = "20130524";
        let timestamp = "20130524T000000Z";
        let common = format!("x-amz-content-sha256:{EMPTY_SHA256}\nx-amz-date:{timestamp}\n");
        let get = format!(
            "GET\n/test.txt\n\nhost:examplebucket.s3.amazonaws.com\nrange:bytes=0-9\n{common}\nhost;range;x-amz-content-sha256;x-amz-date\n{EMPTY_SHA256}"
        );
        let lifecycle = format!(
            "GET\n/\nlifecycle=\nhost:examplebucket.s3.amazonaws.com\n{common}\nhost;x-amz-content-sha256;x-amz-date\n{EMPTY_SHA256}"
        );
        for (request, signature) in [
            (
                get,
                "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
            ),
            (
                lifecycle,
                "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
            ),
        ] {
            assert_eq!(signer.signature(&request, date, timestamp), signature);
        }
    }

    #[test]
    fn canonical_path_allows_unreserved_segments_only() -> Result<(), Box<dyn std::error::Error>> {
        let origin = "https://example.test";
        let path = "/test-bucket/messages/test-sends/a-Z_~.0";
        assert_eq!(
            canonical_path(&Url::parse(&format!("{origin}{path}"))?)?,
            path
        );
        for path in ["/test sends", "/a+b", "/a%2Fb", "/café", "/a:b"] {
            assert!(canonical_path(&Url::parse(&format!("{origin}{path}"))?).is_err());
        }
        Ok(())
    }
}
