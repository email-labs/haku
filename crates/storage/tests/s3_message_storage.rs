//! Exercises the Message Storage interface against a disposable S3 bucket.

use haku_storage::{InstanceId, MessageStorage};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires a disposable S3 bucket; see deploy/docker/README.md"]
async fn message_objects_are_created_once_and_scoped() -> Result<(), Box<dyn std::error::Error>> {
    let store = MessageStorage::s3_from_settings(
        |name| match std::env::var(name) {
            Ok(value) => Ok(Some(value)),
            Err(std::env::VarError::NotPresent) => Ok(None),
            Err(error) => Err(Box::<dyn std::error::Error>::from(error)),
        },
        std::time::SystemTime::now,
    )?
    .ok_or("HAKU_S3_BUCKET is required")?;
    let instance = InstanceId::from(Uuid::new_v4());
    let other_instance = InstanceId::from(Uuid::new_v4());
    let test_sends = store.test_sends();
    let message = b"Subject: storage test\r\n\r\n\x00\xff\r\n";

    let (first, retry) = tokio::join!(store.put(instance, message), store.put(instance, message));
    let key = first?;
    assert_eq!(key, retry?);
    assert_eq!(store.get(instance, &key).await?, message);
    let mut delivered = Vec::new();
    store
        .open(instance, &key)
        .await?
        .read_to_end(&mut delivered)
        .await?;
    assert_eq!(delivered, message);
    assert!(store.get(other_instance, &key).await.is_err());
    assert!(test_sends.get(instance, &key).await.is_err());

    assert_eq!(test_sends.put(instance, message).await?, key);
    test_sends.remove(instance, &key).await?;
    test_sends.remove(instance, &key).await?;
    assert!(test_sends.get(instance, &key).await.is_err());
    assert_eq!(store.get(instance, &key).await?, message);
    store.remove(instance, &key).await?;
    Ok(())
}

#[tokio::test]
async fn corrupt_objects_cannot_be_read_or_accepted_as_duplicates()
-> Result<(), Box<dyn std::error::Error>> {
    use axum::{
        Router,
        http::{HeaderMap, StatusCode},
        routing::put,
    };
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    let uploads = Arc::new(AtomicUsize::new(0));
    let instance = InstanceId::from(Uuid::from_u128(1));
    // SHA-256 of "hello", independently computed with sha256sum.
    let key = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824".parse()?;
    let object = put({
        let uploads = Arc::clone(&uploads);
        move |headers: HeaderMap| {
            let uploads = Arc::clone(&uploads);
            async move {
                assert_eq!(headers["if-none-match"], "*");
                assert_eq!(
                    headers["x-amz-content-sha256"],
                    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
                );
                if uploads.fetch_add(1, Ordering::Relaxed) == 0 {
                    StatusCode::CONFLICT
                } else {
                    StatusCode::PRECONDITION_FAILED
                }
            }
        }
    })
    .get(|| async { "wrong payload" });
    let server = Router::new().route(&format!("/test-bucket/messages/{instance}/{key}"), object);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let endpoint = format!("http://{}", listener.local_addr()?);
    let serving = tokio::spawn(async move { axum::serve(listener, server).await });
    let store = MessageStorage::s3_from_settings(
        |name| -> Result<_, Box<dyn std::error::Error>> {
            Ok(match name {
                "HAKU_S3_BUCKET" => Some("test-bucket"),
                "HAKU_S3_ENDPOINT" => Some(endpoint.as_str()),
                "HAKU_S3_REGION" => Some("us-east-1"),
                "HAKU_S3_ACCESS_KEY_ID" => Some("test-access-key"),
                "HAKU_S3_SECRET_ACCESS_KEY" => Some("test-secret-key"),
                _ => None,
            }
            .map(str::to_owned))
        },
        std::time::SystemTime::now,
    )?
    .ok_or("test S3 settings must select a bucket")?;

    for error in [
        store
            .get(instance, &key)
            .await
            .expect_err("the GET returned corrupt bytes"),
        store
            .put(instance, b"hello")
            .await
            .expect_err("the existing object has corrupt bytes"),
    ] {
        let cause = std::error::Error::source(&error).ok_or("expected an I/O cause")?;
        assert_eq!(
            cause
                .downcast_ref::<std::io::Error>()
                .map(std::io::Error::kind),
            Some(std::io::ErrorKind::InvalidData)
        );
    }
    assert_eq!(uploads.load(Ordering::Relaxed), 2);
    serving.abort();
    Ok(())
}
