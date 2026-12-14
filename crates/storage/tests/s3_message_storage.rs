//! Exercises the Message Storage interface against a disposable S3 bucket.

use haku_storage::{InstanceId, MessageStorage};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires a disposable S3 bucket; see deploy/docker/README.md"]
async fn message_objects_are_created_once_and_scoped() -> Result<(), Box<dyn std::error::Error>> {
    let store = MessageStorage::s3_from_settings(
        std::env::vars_os(),
        std::time::SystemTime::now,
        haku_contract::DEFAULT_MAX_MESSAGE_SIZE,
    )?
    .ok_or("HAKU_S3_BUCKET is required")?;
    let instance = InstanceId::from(Uuid::new_v4());
    let other_instance = InstanceId::from(Uuid::new_v4());
    let test_sends = store.test_sends();
    let message = b"Subject: storage test\r\n\r\n\x00\xff\r\n";

    let (first, retry) = tokio::join!(
        store.put(instance, message),
        store.put_owned(instance, bytes::Bytes::from_static(message)),
    );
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
    assert!(
        store
            .get(other_instance, &key)
            .await
            .expect_err("the Message Object belongs to another instance")
            .is_not_found()
    );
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
    let store = local_storage(&endpoint, haku_contract::DEFAULT_MAX_MESSAGE_SIZE)?;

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
        assert!(error.is_invalid_data());
    }
    assert_eq!(uploads.load(Ordering::Relaxed), 2);
    serving.abort();
    Ok(())
}

fn local_storage(endpoint: &str, limit: u64) -> Result<MessageStorage, Box<dyn std::error::Error>> {
    MessageStorage::s3_from_settings(
        [
            ("HAKU_S3_BUCKET", "test-bucket"),
            ("HAKU_S3_ENDPOINT", endpoint),
            ("HAKU_S3_REGION", "us-east-1"),
            ("HAKU_S3_ACCESS_KEY_ID", "test-access-key"),
            ("HAKU_S3_SECRET_ACCESS_KEY", "test-secret-key"),
        ]
        .map(|(name, value)| (name.into(), value.into())),
        std::time::SystemTime::now,
        limit,
    )?
    .ok_or_else(|| "test S3 settings must select a bucket".into())
}

#[tokio::test]
async fn retries_http_failures_and_delete_allows_missing_objects()
-> Result<(), Box<dyn std::error::Error>> {
    use axum::{Router, http::StatusCode, response::IntoResponse, routing::get};
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    let attempts = Arc::new(AtomicUsize::new(0));
    let calls = Arc::clone(&attempts);
    let route = get(move || {
        let calls = Arc::clone(&calls);
        async move {
            match calls.fetch_add(1, Ordering::Relaxed) {
                0 => StatusCode::CONFLICT.into_response(),
                1 => StatusCode::TOO_MANY_REQUESTS.into_response(),
                2 => StatusCode::SERVICE_UNAVAILABLE.into_response(),
                3 => "hello".into_response(),
                _ => StatusCode::FORBIDDEN.into_response(),
            }
        }
    })
    .delete(|| async { StatusCode::NOT_FOUND });
    let server = Router::new().fallback_service(route);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let store = local_storage(&format!("http://{}", listener.local_addr()?), 5)?;
    let server = tokio::spawn(async move { axum::serve(listener, server).await });
    let key = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824".parse()?;
    let instance = InstanceId::from(Uuid::nil());
    assert_eq!(store.get(instance, &key).await?, b"hello");
    assert!(
        store
            .get(instance, &key)
            .await
            .expect_err("the server denied access")
            .is_permission_denied()
    );
    assert_eq!(attempts.load(Ordering::Relaxed), 5);
    store.remove(instance, &key).await?;
    server.abort();
    Ok(())
}

#[tokio::test]
async fn rejects_oversized_reads_before_or_during_buffering()
-> Result<(), Box<dyn std::error::Error>> {
    use axum::{
        Router,
        body::Body,
        http::{HeaderValue, header::CONTENT_LENGTH},
        response::Response,
        routing::get,
    };
    use bytes::Bytes;
    use futures_util::{StreamExt, stream};
    use std::convert::Infallible;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    use std::time::Duration;

    let attempts = Arc::new(AtomicUsize::new(0));
    let route = get(move || {
        let attempts = Arc::clone(&attempts);
        async move {
            if attempts.fetch_add(1, Ordering::Relaxed) == 0 {
                let body = Body::from_stream(stream::pending::<Result<Bytes, Infallible>>());
                let mut response = Response::new(body);
                response
                    .headers_mut()
                    .insert(CONTENT_LENGTH, HeaderValue::from_static("5"));
                response
            } else {
                let chunks = stream::iter([
                    Ok::<_, Infallible>(Bytes::from_static(b"he")),
                    Ok(Bytes::from_static(b"llo")),
                ]);
                Response::new(Body::from_stream(chunks.chain(stream::pending())))
            }
        }
    });
    let server = Router::new().fallback_service(route);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let store = local_storage(&format!("http://{}", listener.local_addr()?), 4)?;
    let server = tokio::spawn(async move { axum::serve(listener, server).await });
    let key = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824".parse()?;
    for _ in 0..2 {
        let error = tokio::time::timeout(
            Duration::from_secs(2),
            store.get(InstanceId::from(Uuid::nil()), &key),
        )
        .await?
        .expect_err("five bytes exceed the four-byte limit");
        assert!(error.is_invalid_data());
        let source = std::error::Error::source(&error).ok_or("expected an I/O cause")?;
        assert!(source.to_string().contains("byte limit"));
    }
    server.abort();
    Ok(())
}

#[tokio::test]
async fn retries_when_the_connection_closes_without_a_response()
-> Result<(), Box<dyn std::error::Error>> {
    use axum::{Router, routing::get};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let store = local_storage(&format!("http://{}", listener.local_addr()?), 5)?;
    let server = tokio::spawn(async move {
        let (first, _) = listener.accept().await?;
        drop(first);
        axum::serve(listener, Router::new().fallback(get(|| async { "hello" }))).await
    });
    let key = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824".parse()?;
    assert_eq!(
        store.get(InstanceId::from(Uuid::nil()), &key).await?,
        b"hello"
    );
    server.abort();
    Ok(())
}
