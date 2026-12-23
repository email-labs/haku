"""Delivers a message to a Mail Account and reads it as a mail app does, for the browser tests.

Reads {"address": ..., "password": ..., "subject": ...} from standard input, so the password is in
no argument, which a failure would print. It connects to the hostname that the console shows, over
IMAP with TLS, and over SMTP with TLS and with STARTTLS. Prints the message that IMAP returned.

Without a subject it delivers nothing, and prints whether IMAP "accepted" or "refused" the password.
"""

import imaplib
import json
import smtplib
import ssl
import sys

# Where Edge listens inside the Compose network.
HOST = "mx.example.test"
SMTP_PORT = 2525
SUBMISSIONS_PORT = 2465
SUBMISSION_PORT = 2587
IMAPS_PORT = 1993


def try_login(address, password, context):
    with imaplib.IMAP4_SSL(HOST, IMAPS_PORT, timeout=10, ssl_context=context) as imap:
        try:
            imap.login(address, password)
        except imaplib.IMAP4.abort:
            # The connection broke, which says nothing about the password.
            raise
        except imaplib.IMAP4.error as error:
            if "AUTHENTICATIONFAILED" not in str(error):
                raise
            return "refused"
    return "accepted"


def main():
    given = json.load(sys.stdin)
    address, password = given["address"], given["password"]
    context = ssl.create_default_context(cafile="/edge-certificate.pem")
    if "subject" not in given:
        print(try_login(address, password, context))
        return

    with smtplib.SMTP(HOST, SMTP_PORT, timeout=10) as sender:
        sender.sendmail(
            "sender@outside.example",
            [address],
            f"From: <sender@outside.example>\r\nTo: <{address}>\r\n"
            f"Subject: {given['subject']}\r\nMessage-ID: <1@outside.example>\r\n\r\nHello\r\n",
        )

    with smtplib.SMTP_SSL(HOST, SUBMISSIONS_PORT, timeout=10, context=context) as smtp:
        smtp.login(address, password)
    with smtplib.SMTP(HOST, SUBMISSION_PORT, timeout=10) as smtp:
        smtp.starttls(context=context)
        smtp.login(address, password)

    with imaplib.IMAP4_SSL(HOST, IMAPS_PORT, timeout=10, ssl_context=context) as imap:
        imap.login(address, password)
        imap.select("INBOX")
        status, messages = imap.fetch("1", "(RFC822)")
        if status != "OK" or messages[0] is None:
            raise SystemExit("INBOX has no message")
        print(messages[0][1].decode())


main()
